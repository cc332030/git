const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { checkEnv, cloneSource, bootstrap } = require('../../operation/mirror/node/lib/runtime/bootstrap')

function withEnv(vars, fn) {
  const saved = {}
  for (const key of Object.keys(vars)) {
    saved[key] = process.env[key]
    if (vars[key] === undefined) delete process.env[key]
    else process.env[key] = vars[key]
  }
  try {
    return fn()
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

// checkEnv：复用 DESTINATIONS 解析，缺失 token 时精确报错，正常时打印数量。
const logs = []
checkEnv({
  DESTINATIONS: '[{"host":"https://github.com","tokenEnv":"GH_TOKEN"}]',
  GH_TOKEN: 'x'
}, line => logs.push(line))
assert.deepEqual(logs, ['token env vars are injected: 1'])
assert.throws(
  () => checkEnv({ DESTINATIONS: '[{"host":"https://github.com","tokenEnv":"GH_TOKEN"}]' }, () => {}),
  /missing token env vars: GH_TOKEN/
)
assert.throws(() => checkEnv({}, () => {}), /DESTINATIONS must be a non-empty array/)

// 平铺格式（CNB 注入）同样通过校验；HTTPS 目标缺少 tokenEnv 时立即报错，不等到写凭据阶段。
checkEnv({
  DESTINATIONS_0_host: 'https://github.com',
  DESTINATIONS_0_tokenEnv: 'GH_TOKEN',
  GH_TOKEN: 'x'
}, () => {})
assert.throws(
  () => checkEnv({ DESTINATIONS: '[{"host":"https://github.com","owner":"c332030"}]' }, () => {}),
  /https destination requires token env name/
)

// cloneSource：首次 clone、再次 fetch/checkout、以及缺少入口文件时报错。
const root = path.resolve(__dirname, '../..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-bootstrap-test-'))
const repo = 'https://example.com/cc332030/git.git'
const ref = 'dev'
const srcDir = path.join(tmp, 'mirror-src')
const calls = []
const exec = (cmd, args, options) => {
  calls.push([cmd, args])
  if (cmd === 'git' && args[0] === 'clone') {
    fs.mkdirSync(path.join(args[args.length - 1], 'operation', 'mirror', 'node'), { recursive: true })
    fs.writeFileSync(path.join(args[args.length - 1], 'operation', 'mirror', 'node', 'mirror.js'), '')
  }
  return ''
}

const expectedEntry = path.join(srcDir, 'operation', 'mirror', 'node', 'mirror.js')
const entry = cloneSource({ repo, ref, dir: srcDir, exec, log: () => {} })
assert.equal(entry, expectedEntry)
assert.deepEqual(calls[0], ['git', ['clone', '--quiet', '--depth', '1', '--branch', ref, repo, srcDir]])

// 已有 .git 时改为 fetch + checkout，不重复 clone。
fs.mkdirSync(path.join(srcDir, '.git'), { recursive: true })
calls.length = 0
const refreshed = cloneSource({ repo, ref, dir: srcDir, exec, log: () => {} })
assert.equal(refreshed, expectedEntry)
assert.deepEqual(calls[0], ['git', ['-C', srcDir, 'fetch', '--quiet', '--depth', '1', 'origin', ref]])
assert.deepEqual(calls[1], ['git', ['-C', srcDir, 'checkout', '--quiet', '--force', 'FETCH_HEAD']])

// 缺少 operation/mirror/node/mirror.js 时明确报错。
const emptyDir = path.join(tmp, 'empty-src')
fs.mkdirSync(path.join(emptyDir, '.git'), { recursive: true })
assert.throws(
  () => cloneSource({ repo, ref, dir: emptyDir, exec: () => '', log: () => {} }),
  /mirror\.js not found in cloned source/
)

// bootstrap：完整串联 checkEnv -> clone -> 执行 mirror.js，并执行真实子进程。
const bootCalls = []
fs.rmSync(path.join(srcDir, '.git'), { recursive: true, force: true })
const child = spawnSync(process.execPath, [path.join(root, 'operation/mirror/node/lib/runtime/bootstrap.js')], {
  env: {
    ...process.env,
    DESTINATIONS: '[{"host":"https://github.com","tokenEnv":"MIRROR_BOOTSTRAP_MISSING_TOKEN"}]',
    MIRROR_WORKSPACE: tmp
  },
  encoding: 'utf8'
})
assert.equal(child.status, 1)
assert.match(child.stderr, /missing token env vars: MIRROR_BOOTSTRAP_MISSING_TOKEN/)

bootstrap({
  DESTINATIONS: '[{"host":"https://github.com","tokenEnv":"GH_TOKEN"}]',
  GH_TOKEN: 'x',
  MIRROR_SOURCE_REPO: repo,
  MIRROR_SOURCE_REF: ref,
  MIRROR_WORKSPACE: tmp
}, {
  exec: (cmd, args) => {
    bootCalls.push([cmd, args])
    if (cmd === 'git') return cloneSource({ repo, ref, dir: srcDir, exec, log: () => {} })
    return ''
  },
  log: () => {}
})
const ranEntry = bootCalls.find(([cmd]) => cmd === process.execPath)
assert.ok(ranEntry, 'bootstrap executes cloned mirror.js')
assert.equal(ranEntry[1][0], expectedEntry)

fs.rmSync(tmp, { recursive: true, force: true })
console.log('bootstrap: ok')

// bootstrap-preload：远程单文件场景在顶层相对 require 前补齐模块树。
const { ensureLocalModules } = require('../../operation/mirror/node/lib/runtime/bootstrap-preload')
const preloadTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-preload-test-'))
try {
  const scriptPath = path.join(preloadTmp, 'operation/mirror/node/lib/runtime/bootstrap.js')
  assert.equal(ensureLocalModules(scriptPath, {
    MIRROR_SOURCE_REPO: root,
    MIRROR_SOURCE_REF: 'master',
    MIRROR_WORKSPACE: preloadTmp
  }), true)
  const runtimeDir = path.dirname(scriptPath)
  for (const rel of ['destinations.js', 'git.js', '../url.js', '../../../../../operation/mirror/node/mirror.js']) {
    assert.equal(fs.existsSync(path.resolve(runtimeDir, rel)), true, `missing ${rel}`)
  }
  assert.equal(ensureLocalModules(scriptPath, { MIRROR_WORKSPACE: preloadTmp }), false)
} finally {
  fs.rmSync(preloadTmp, { recursive: true, force: true })
}
