const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { ensureLocalModules } = require('../../operation/mirror/node/lib/runtime/bootstrap-preload')

const root = path.resolve(__dirname, '../..')
const preloadSource = fs.readFileSync(path.join(root, 'operation/mirror/node/lib/runtime/bootstrap-preload.js'), 'utf8')
assert.match(preloadSource, /spawnSync\('git'/)
assert.doesNotMatch(preloadSource, /curl/)
assert.equal(fs.existsSync(path.join(root, 'operation/mirror/node/lib/runtime/bootstrap-modules.json')), false)

// 本地仓库路径走 git clone 补齐模块树，CNB_BRANCH 与远端默认分支不一致也能工作。
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-preload-test-'))
try {
  const scriptPath = path.join(tmp, 'operation/mirror/node/lib/runtime/bootstrap.js')
  assert.equal(ensureLocalModules(scriptPath, {
    MIRROR_SOURCE_REPO: root,
    MIRROR_SOURCE_REF: 'main',
    MIRROR_WORKSPACE: tmp
  }, () => {}), true)
  const runtimeDir = path.dirname(scriptPath)
  for (const rel of ['destinations.js', 'git.js', '../url.js', '../../mirror.js']) {
    assert.equal(fs.existsSync(path.resolve(runtimeDir, rel)), true, `missing ${rel}`)
  }
  assert.equal(ensureLocalModules(scriptPath, { MIRROR_WORKSPACE: tmp }, () => {}), false)
  assert.match(preloadSource, /GIT_TERMINAL_PROMPT: '0'/)
  assert.match(preloadSource, /bootstrap modules not found in cloned source/)

  // 克隆出的仓库缺少模块目录时明确报错，不落到 ENOENT 或误复用旧文件。
  const emptyRepo = path.join(tmp, 'empty-repo')
  fs.mkdirSync(emptyRepo)
  assert.equal(spawnSync('git', ['init', '--quiet', '-b', 'master', emptyRepo]).status, 0)
  assert.equal(spawnSync('git', ['-C', emptyRepo, 'commit', '--quiet', '--allow-empty', '-m', 'init']).status, 0)
  const emptyScript = path.join(tmp, 'empty', 'operation/mirror/node/lib/runtime/bootstrap.js')
  assert.throws(
    () => ensureLocalModules(emptyScript, { MIRROR_SOURCE_REPO: emptyRepo, MIRROR_WORKSPACE: tmp }, () => {}),
    /bootstrap modules not found in cloned source/
  )
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log('bootstrap preload: ok')
