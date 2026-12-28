const assert = require('node:assert/strict')
const { run } = require('../../operation/mirror/node/mirror.js')
const url = require('../../operation/mirror/node/lib/url')
const pushOptions = require('../../operation/mirror/node/lib/runtime/push-options')
const { syncRemotes, fetchArgs, upstreamRef, cloneArgs, headArgs, updateRemotes } = require('../../operation/mirror/node/lib/runtime/sync')
const { mergeOptions, mergeArgs, DEFAULT_MERGE_OPTIONS, DEFAULT_MERGE_IDENTITY } = require('../../operation/mirror/node/lib/runtime/merge')
const { sanitizeRemoteName } = require('../../operation/mirror/node/lib/runtime/remote-name')

const BASE_ENV = {
  SOURCE: 'https://cnb.cool/cc332030/agent.git',
  OWNER: 'cc332030',
  REPOSITORY: 'agent',
  BRANCH: 'main',
  PUSH_TAGS: 'false',
  HOSTS_MODE: 'never',
  MERGE_BEFORE_PUSH: 'true',
  MIRROR_WORKSPACE: '/tmp/mirror-test-workspace',
  A_TOKEN: 'x',
  B_TOKEN: 'x'
}

const ENV_KEYS = /^(SOURCE|OWNER|REPOSITORY|BRANCH|PUSH_TAGS|HOSTS_MODE|MERGE_BEFORE_PUSH|MIRROR_WORKSPACE|MIRROR_MERGE_OPTIONS|MIRROR_MERGE_USER_NAME|MIRROR_MERGE_USER_EMAIL|GIT_COMMITTER_NAME|GIT_COMMITTER_EMAIL|MIRROR_FETCH_DEPTH|A_TOKEN|B_TOKEN)$/

function captureConsole() {
  const originalLog = console.log
  const originalError = console.error
  const logs = []
  const errors = []
  console.log = (...args) => logs.push(args.join(' '))
  console.error = (...args) => errors.push(args.join(' '))
  return {
    logs, errors,
    restore() { console.log = originalLog; console.error = originalError }
  }
}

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

function scenarioDestinations() {
  return [
    { host: 'https://cnb.cool/cc332030', tokenEnv: 'A_TOKEN', owner: 'cc332030', repository: 'agent' },
    { host: 'https://github.com', tokenEnv: 'A_TOKEN' },
    { host: 'https://gitee.com', tokenEnv: 'B_TOKEN' }
  ]
}

// 虚拟 git：单个工作目录依次 fetch 各源并合并到事件分支，记录每次调用顺序。
function makeGit({ remotes, remoteHeads, fetchFail = [], mergeFail = [], pushFail = [], mergeBase = 'head-base' }) {
  const calls = []
  const heads = { ...remoteHeads }
  const state = { dir: '', head: '', refs: {}, branch: '' }
  const git = args => {
    calls.push(args)
    const cIndex = args.indexOf('-C')
    const dir = cIndex === -1 ? '' : args[cIndex + 1]
    const rest = cIndex === -1 ? args : args.slice(0, cIndex).concat(args.slice(cIndex + 2))
    const cmd = rest[0]
    const remoteOfUrl = u => remotes.find(r => r.url === u)
    const remoteOfRef = ref => remotes.find(r => upstreamRef(r.url, 'main') === ref)

    if (cmd === 'config') return ''
    if (cmd === 'init') { state.dir = dir; state.head = ''; state.refs = {}; return '' }
    if (cmd === 'clone') {
      state.dir = dir
      state.head = heads[rest[rest.length - 2]] || 'empty'
      state.refs = {}
      return ''
    }
    if (cmd === 'checkout') {
      if (rest.includes('-b')) {
        state.branch = rest[rest.indexOf('-b') + 1]
        state.head = rest[rest.length - 1]
      }
      return ''
    }
    if (cmd === 'rev-parse') {
      if (rest[1] === 'HEAD') return state.head
      if (rest[1] === '--verify') return state.refs[rest[2]] || ''
      return ''
    }
    if (cmd === 'fetch') {
      const r = remoteOfUrl(rest[3])
      if (fetchFail.includes(r?.name) || fetchFail.includes(r?.url)) throw new Error(`fetch failed: ${r?.name}`)
      state.refs[upstreamRef(rest[3], 'main')] = heads[rest[3]]
      return ''
    }
    if (cmd === 'merge-base') return mergeBase
    if (cmd === 'merge' || rest.includes('merge')) {
      const mergeIndex = rest.indexOf('merge')
      if (rest[mergeIndex + 1] === '--abort') return ''
      const r = remoteOfRef(rest[rest.length - 1])
      if (mergeFail.length) throw new Error(`merge conflict: ${r?.name}`)
      state.head = `merged-from-${r?.name || 'unknown'}`
      return ''
    }
    if (cmd === 'push') {
      const u = rest[rest.length - 2]
      const r = remoteOfUrl(u)
      if (pushFail.length) throw new Error(`push rejected: ${r?.name}`)
      heads[u] = state.head
      return ''
    }
    return ''
  }
  return { git, calls, heads, state }
}

async function scenario({ remoteHeads = {}, fetchFail = [], mergeFail = [], pushFail = [], mergeBase = 'head-base', extraEnv = {} } = {}) {
  const errorLogs = []
  const consoleCapture = captureConsole()
  const savedEnv = { ...process.env }
  for (const key of Object.keys(process.env)) {
    if (ENV_KEYS.test(key)) delete process.env[key]
  }
  Object.assign(process.env, BASE_ENV, extraEnv)
  process.exitCode = 0

  const targets = scenarioDestinations()
  const allTargets = targets.map(t => url.parseDestination(t, { owner: 'cc332030', repository: 'agent' }))
  const remotes = syncRemotes({
    source: url.parseGitUrl(process.env.SOURCE),
    targets: allTargets.map(t => ({ ...t, owner: 'cc332030', repository: 'agent' })),
    destinationUrl: url.destinationUrl
  })
  const initialHeads = {}
  for (const r of remotes) initialHeads[r.url] = remoteHeads[r.url] || `head-${r.name}`
  const fake = makeGit({ remotes, remoteHeads: initialHeads, fetchFail, mergeFail, pushFail, mergeBase })

  const deps = {
    urls: url,
    request: async () => '{}',
    registry: { detectProvider: async () => ({ ensureRepository: async () => {}, checkRepository: async () => {} }) },
    git: fake.git,
    credentials: { writeCredentials: () => {} },
    hosts: { writeHosts: () => {} },
    readDestinations: () => targets,
    pushOptions,
    mirrorWorkspace: () => '/tmp/mirror-test-workspace',
    ensureWorkspace: () => {},
    repoDir: ws => `${ws}/repo`,
    logError: (context, error) => errorLogs.push(`${context}: ${error.message}`)
  }

  try {
    await run(deps)
  } finally {
    consoleCapture.restore()
    process.env = savedEnv
  }
  const exitCode = process.exitCode
  process.exitCode = 0
  return { ...fake, calls: fake.calls, remotes, logs: consoleCapture.logs, errorLogs, exitCode }
}

async function test() {
  const result = await scenario()

  const inits = result.calls.filter(args => args[0] === 'init')
  assert.equal(inits.length, 1, 'only initialize one local repository')
  assert.equal(result.calls.filter(args => args[0] === 'clone').length, 0, 'merge mode does not clone per source')

  const fetches = result.calls.filter(args => args.includes('fetch'))
  assert.equal(fetches.length, 3, 'each source is fetched exactly once')
  assert.deepEqual(fetches.map(args => args[args.length - 2]), [
    'https://cnb.cool/cc332030/agent.git',
    'https://github.com/cc332030/agent.git',
    'https://gitee.com/cc332030/agent.git'
  ], 'fetch follows config order')
  for (const f of fetches) assert.deepEqual(f.slice(2), fetchArgs(f[f.length - 2], 'main'))

  const merges = result.calls.filter(args => args.includes('merge') && args[1] !== '--abort' && args[3] !== '--abort')
  assert.equal(merges.length, 2, 'remaining sources merged once')
  assert.equal(merges[0][6], 'merge', 'merge always injects identity via -c')
  assert.deepEqual(merges[0].slice(2), mergeArgs(merges[0][merges[0].length - 1], DEFAULT_MERGE_OPTIONS, DEFAULT_MERGE_IDENTITY))
  assert.deepEqual(merges[0].slice(2, 6), ['-c', `user.name=${DEFAULT_MERGE_IDENTITY.name}`, '-c', `user.email=${DEFAULT_MERGE_IDENTITY.email}`])
  assert.deepEqual(merges.map(args => args[args.length - 1]), [
    upstreamRef('https://github.com/cc332030/agent.git', 'main'),
    upstreamRef('https://gitee.com/cc332030/agent.git', 'main')
  ])

  const pushes = result.calls.filter(args => args.includes('push') && args.includes('HEAD:refs/heads/main'))
  assert.equal(pushes.length, 3, 'push every source after all updates finish')
  assert.deepEqual(pushes.map(args => args[args.length - 2]), [
    'https://cnb.cool/cc332030/agent.git',
    'https://github.com/cc332030/agent.git',
    'https://gitee.com/cc332030/agent.git'
  ])
  assert.ok(result.calls.indexOf(pushes[0]) > result.calls.indexOf(merges[merges.length - 1]), 'push only after all updates')
  assert.equal(new Set(pushes.map(args => args[args.length - 3])).size, 1, 'all pushes use the same local directory')
  assert.equal(result.exitCode, 0)
  assert.equal(result.errorLogs.length, 0)
  assert.ok(result.logs.includes('SYNC SOURCES (3):'))
  assert.ok(result.logs.includes('  - cnb.cool/cc332030/agent [main]'))
  assert.ok(result.logs.includes('  - github.com/cc332030/agent [main]'))
  assert.ok(result.logs.includes('  - gitee.com/cc332030/agent [main]'))
  assert.ok(result.logs.includes('UPDATE RESULT: 3 updated, 0 failed'))
  assert.ok(result.logs.includes('PUSH TARGETS (3):'))
  assert.equal(result.logs.filter(line => line.startsWith('MERGED INTO:') || line.startsWith('UP TO DATE:') || line.startsWith('CHECKED OUT:')).length, 3, 'concise update output')

  // fetch 失败被隔离：首个源失败后停止合并，仍 fetch 其余源但不推送任何源。
  const fetchFailed = await scenario({ fetchFail: ['source'] })
  assert.equal(fetchFailed.exitCode, 1)
  assert.ok(fetchFailed.errorLogs.some(line => line.includes('update cnb.cool/cc332030/agent failed')))
  assert.ok(fetchFailed.logs.some(line => line.includes('UPDATE RESULT: 0 updated, 1 failed')))
  assert.ok(fetchFailed.logs.some(line => line.includes('SKIP PUSH:')))
  assert.equal(fetchFailed.calls.filter(args => args.includes('fetch')).length, 3, 'still fetch remaining sources once')
  assert.equal(fetchFailed.calls.filter(args => args.includes('merge') && args[1] !== '--abort' && args[3] !== '--abort').length, 0, 'no merges after update failure')
  assert.equal(fetchFailed.calls.filter(args => args.includes('push') && args.includes('HEAD:refs/heads/main')).length, 0)

  // 冲突后其它源仍 fetch，但统一推送阶段全部跳过。
  const mergeFailed = await scenario({ mergeFail: ['source'] })
  assert.equal(mergeFailed.exitCode, 1)
  assert.ok(mergeFailed.errorLogs.some(line => line.includes('update github.com/cc332030/agent failed')))
  assert.ok(mergeFailed.calls.some(args => args.includes('--abort')), 'merge conflict aborts')
  assert.equal(mergeFailed.calls.filter(args => args[0] === 'init').length, 1)
  assert.equal(mergeFailed.calls.filter(args => args.includes('push') && args.includes('HEAD:refs/heads/main')).length, 0)

  // 推送失败被隔离：记错且退出码非零，但不中断后续目标。
  const pushFailed = await scenario({ pushFail: ['target-0'] })
  assert.equal(pushFailed.exitCode, 1)
  assert.ok(pushFailed.errorLogs.some(line => line.includes('sync to github.com/cc332030/agent failed')))
  assert.equal(pushFailed.calls.filter(args => args.includes('push') && args.includes('HEAD:refs/heads/main')).length, 3)
  assert.equal(pushFailed.calls.filter(args => args[0] === 'init').length, 1)

  // MERGE_BEFORE_PUSH=false 时只 clone 事件分支，不做 fetch/merge/push。
  const disabled = await scenario({ extraEnv: { MERGE_BEFORE_PUSH: 'false' } })
  assert.equal(disabled.calls.filter(args => args.includes('fetch')).length, 0)
  assert.equal(disabled.calls.filter(args => (args[0] === '-c' && args[2] === 'merge') || args[0] === 'merge').length, 0)
  assert.equal(disabled.calls.filter(args => args.includes('push') && args.includes('HEAD:refs/heads/main')).length, 0)

  // 合并选项可配置，-c 仍位于子命令之前。
  assert.deepEqual(mergeOptions(() => ''), DEFAULT_MERGE_OPTIONS)
  assert.deepEqual(mergeOptions(() => JSON.stringify({ allowUnrelatedHistories: true, strategy: 'ort', message: 'sync' })), {
    allowUnrelatedHistories: true, strategy: 'ort', message: 'sync'
  })
  assert.throws(() => mergeOptions(() => 'not-json'), /invalid MIRROR_MERGE_OPTIONS/)
  assert.deepEqual(
    mergeArgs('refs/remotes/x/main', { allowUnrelatedHistories: true, strategy: 'ort', message: 'sync' }, { name: 'Bot', email: 'bot@example.com' }),
    ['-c', 'user.name=Bot', '-c', 'user.email=bot@example.com', 'merge', '--no-edit', '--allow-unrelated-histories', '-s', 'ort', '-m', 'sync', 'refs/remotes/x/main']
  )
  assert.deepEqual(
    mergeArgs('refs/remotes/x/main', DEFAULT_MERGE_OPTIONS),
    ['-c', 'user.name=mirror', '-c', 'user.email=mirror@git.com', 'merge', '--no-edit', '-m', DEFAULT_MERGE_OPTIONS.message, 'refs/remotes/x/main']
  )

  // SOURCE 未显式配置时回退 origin，源列表仍包含 origin 与所有目标。
  const originFallback = syncRemotes({
    source: url.parseGitUrl('git@github.com:cc332030/origin.git'),
    targets: [
      { host: 'https://github.com', tokenEnv: 'A_TOKEN' },
      { host: 'https://gitee.com', tokenEnv: 'B_TOKEN' }
    ].map(t => ({ ...url.parseDestination(t, { owner: 'cc332030', repository: 'agent' }) })),
    destinationUrl: url.destinationUrl
  })
  assert.deepEqual(originFallback.map(r => r.url), [
    'git@github.com:cc332030/origin.git',
    'https://github.com/cc332030/agent.git',
    'https://gitee.com/cc332030/agent.git'
  ])

  // remote 名称对所有 URL 都是合法 refname，且不同 URL 不会碰撞。
  const names = ['https://github.com/a/b.git', 'https://github.com/a_b/c', 'git@gitlab.com:a/b.git', 'https://cnb.cool/a/b.git']
    .map(u => sanitizeRemoteName(u))
  assert.equal(new Set(names).size, names.length)
  for (const name of names) assert.match(name, /^[a-z0-9-]+$/)
  assert.equal(sanitizeRemoteName('git@github.com:cc332030/agent.git'), sanitizeRemoteName('git@github.com/cc332030/agent.git'))

  // 单元级 updateRemotes：远端无分支跳过，已是最新跳过，只有远端领先才 merge。
  function updateScenario({ remoteHead = 'remote-head', base = 'head-base', env = {}, extraEnv = {}, configUser = 'Bot', branch = 'dev' } = {}) {
    const calls = []
    const git = args => {
      calls.push(args)
      const cIndex = args.indexOf('-C')
      const dir = cIndex === -1 ? '' : args[cIndex + 1]
      const rest = cIndex === -1 ? args : args.slice(0, cIndex).concat(args.slice(cIndex + 2))
      if (rest[0] === 'config') return configUser
      if (rest[0] === 'rev-parse' && rest[1] === 'HEAD') return `local-head-${dir}`
      if (rest[0] === 'rev-parse' && rest[1] === '--verify') return remoteHead
      if (rest[0] === 'merge-base') return rest[2].includes('github') ? remoteHead : base
      return ''
    }
    const result = withEnv({ MIRROR_MERGE_OPTIONS: '', ...extraEnv, ...env }, () => updateRemotes({
      remotes: [{ name: 'target-0', url: 'https://github.com/cc332030/agent.git', label: 'github.com/cc332030/agent' },
        { name: 'target-1', url: 'https://gitee.com/cc332030/agent.git', label: 'gitee.com/cc332030/agent' }],
      branch, git,
      workspace: '/tmp/mirror-unit',
      repoDir: ws => `${ws}/repo`,
      ensureWorkspace: () => {}
    }))
    return { ...result, calls }
  }

  // 使用事件分支进行 fetch/merge，构造唯一工作目录。
  const devBranch = updateScenario()
  assert.equal(devBranch.dir, '/tmp/mirror-unit/repo')
  for (const f of devBranch.calls.filter(a => a.includes('fetch'))) {
    assert.ok(f[f.length - 1].endsWith('/dev'), 'fetch uses event branch')
  }
  for (const m of devBranch.calls.filter(a => a.includes('merge') && a[3] !== '--abort')) {
    assert.ok(m[m.length - 1].endsWith('/dev'), 'merge uses event branch')
  }

  // 无 git config 身份时按环境变量/默认值注入，避免 CI 上 merge 报 Committer identity unknown。
  const emptyConfig = updateScenario({ configUser: '' })
  assert.deepEqual(emptyConfig.calls.find(a => a.includes('merge') && a[0] === '-C').slice(2, 6),
    ['-c', `user.name=${DEFAULT_MERGE_IDENTITY.name}`, '-c', `user.email=${DEFAULT_MERGE_IDENTITY.email}`])
  const envIdentity = updateScenario({ configUser: '', extraEnv: { MIRROR_MERGE_USER_NAME: 'Custom', MIRROR_MERGE_USER_EMAIL: 'custom@example.com' } })
  assert.deepEqual(envIdentity.calls.find(a => a.includes('merge') && a[0] === '-C').slice(2, 6),
    ['-c', 'user.name=Custom', '-c', 'user.email=custom@example.com'])
  const committerEnv = updateScenario({ configUser: '', extraEnv: { GIT_COMMITTER_NAME: 'Fallback', GIT_COMMITTER_EMAIL: 'fallback@example.com' } })
  assert.deepEqual(committerEnv.calls.find(a => a.includes('merge') && a[0] === '-C').slice(2, 6),
    ['-c', 'user.name=Fallback', '-c', 'user.email=fallback@example.com'])

  const merged = updateScenario()
  assert.deepEqual(merged.updated, ['github.com/cc332030/agent', 'gitee.com/cc332030/agent'])
  assert.deepEqual(merged.failed, [])
  assert.deepEqual(merged.calls.filter(a => a.includes('merge') && a[3] !== '--abort' && !(a[0] === '-c' && a[4] === 'merge') && !(a[2] === '-c' && a[4] === 'merge')), [[
    '-C', '/tmp/mirror-unit/repo',
    '-c', 'user.name=Bot', '-c', 'user.email=Bot', 'merge', '--no-edit',
    '-m', DEFAULT_MERGE_OPTIONS.message, upstreamRef('https://gitee.com/cc332030/agent.git', 'dev')
  ]])

  const upToDate = updateScenario({ base: 'remote-head' })
  assert.deepEqual(upToDate.updated, ['github.com/cc332030/agent', 'gitee.com/cc332030/agent'])
  assert.equal(upToDate.calls.filter(a => a.includes('-c') && a.includes('merge')).length, 0)

  const noBranch = updateScenario({ remoteHead: '' })
  assert.deepEqual(noBranch.updated, ['github.com/cc332030/agent', 'gitee.com/cc332030/agent'])
  assert.equal(noBranch.calls.filter(a => a.includes('-c') && a.includes('merge')).length, 0)

  assert.deepEqual(cloneArgs('https://x/y.git', '/tmp/d', 'dev'), ['clone', '--quiet', '--no-single-branch', '--branch', 'dev', 'https://x/y.git', '/tmp/d'])
  assert.deepEqual(cloneArgs('https://x/y.git', '/tmp/d'), ['clone', '--quiet', '--no-single-branch', 'https://x/y.git', '/tmp/d'])
  assert.deepEqual(headArgs(['-C', '/tmp/d']), ['-C', '/tmp/d', 'rev-parse', 'HEAD'])

  console.log('merge before push: ok')
}

test().catch(error => {
  console.error(error)
  process.exitCode = 1
})
