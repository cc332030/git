const assert = require('node:assert/strict')
const { run } = require('../../operation/mirror/node/mirror.js')
const url = require('../../operation/mirror/node/lib/url')
const pushOptions = require('../../operation/mirror/node/lib/runtime/push-options')
const { syncRemotes, fetchArgs, upstreamRef, mergeRemoteUpdates } = require('../../operation/mirror/node/lib/runtime/sync')
const { mergeOptions, mergeArgs, DEFAULT_MERGE_OPTIONS } = require('../../operation/mirror/node/lib/runtime/merge')
const { sanitizeRemoteName } = require('../../operation/mirror/node/lib/runtime/remote-name')

const BASE_ENV = {
  SOURCE: 'https://cnb.cool/cc332030/agent.git',
  OWNER: 'cc332030',
  REPOSITORY: 'agent',
  BRANCH: 'main',
  PUSH_TAGS: 'false',
  HOSTS_MODE: 'never',
  MERGE_BEFORE_PUSH: 'true',
  A_TOKEN: 'x',
  B_TOKEN: 'x'
}

const ENV_KEYS = /^(SOURCE|OWNER|REPOSITORY|BRANCH|PUSH_TAGS|HOSTS_MODE|MERGE_BEFORE_PUSH|MIRROR_MERGE_OPTIONS|A_TOKEN|B_TOKEN)$/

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

function scenarioDestinations(extraEnv = {}) {
  if (extraEnv.SOURCE?.startsWith('https://cnb.cool/')) {
    return [
      { host: 'https://cnb.cool/cc332030', tokenEnv: 'A_TOKEN', owner: 'cc332030', repository: 'agent' },
      { host: 'https://github.com', tokenEnv: 'A_TOKEN' },
      { host: 'https://gitee.com', tokenEnv: 'B_TOKEN' }
    ]
  }
  return [
    { host: 'https://github.com', tokenEnv: 'A_TOKEN' },
    { host: 'https://gitee.com', tokenEnv: 'B_TOKEN' }
  ]
}

async function scenario({ remoteUpdates = {}, fetchFail = [], mergeFail = [], mergeBase = 'head-base', extraEnv = {} } = {}) {
  const calls = []
  const errorLogs = []
  const consoleCapture = captureConsole()
  const savedEnv = { ...process.env }
  for (const key of Object.keys(process.env)) {
    if (ENV_KEYS.test(key)) delete process.env[key]
  }
  Object.assign(process.env, BASE_ENV, extraEnv)
  process.exitCode = 0

  const targets = scenarioDestinations(extraEnv)
  const allTargets = targets.map(t => url.parseDestination(t, { owner: 'cc332030', repository: 'agent' }))
  const remotes = syncRemotes({
    source: url.parseGitUrl(process.env.SOURCE),
    targets: allTargets.map(t => ({ ...t, owner: 'cc332030', repository: 'agent' })),
    destinationUrl: url.destinationUrl
  })

  let head = 'head-local'
  const git = args => {
    calls.push(args)
    if (args[0] === 'config') return ''
    if ((args[0] === '-c' && args[2] === 'merge') || args[0] === 'merge') {
      const ref = args[args.length - 1]
      const remote = remotes.find(r => upstreamRef(r.url, 'main') === ref)
      if (mergeFail.includes(remote?.name)) throw new Error(`merge conflict: ${remote?.name}`)
      if (args[1] !== '--abort') head = `merged-${remote?.name || 'unknown'}`
      return ''
    }
    if (args[0] === 'fetch') {
      const remote = remotes.find(r => args[3].endsWith(r.url))
      if (fetchFail.includes(remote?.name)) throw new Error(`fetch failed: ${remote?.name}`)
      return ''
    }
    if (args[0] === 'rev-parse' && args[1] === 'HEAD') return head
    if (args[0] === 'rev-parse' && args[1] === '--verify') return remoteUpdates[args[2]] || ''
    if (args[0] === 'merge-base') return mergeBase
    return ''
  }

  const deps = {
    urls: url,
    request: async () => '{}',
    registry: { detectProvider: async () => ({ ensureRepository: async () => {}, checkRepository: async () => {} }) },
    git,
    credentials: { writeCredentials: () => {} },
    hosts: { writeHosts: () => {} },
    readDestinations: () => targets,
    pushOptions,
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
  return { calls, remotes, logs: consoleCapture.logs, errorLogs, exitCode }
}

async function test() {
  const result = await scenario({
    remoteUpdates: {
      [upstreamRef('https://github.com/cc332030/agent.git', 'main')]: 'head-github',
      [upstreamRef('https://gitee.com/cc332030/agent.git', 'main')]: 'head-gitee'
    }
  })

  const fetches = result.calls.filter(args => args[0] === 'fetch')
  assert.equal(fetches.length, 3, 'should fetch source and every destination')
  assert.deepEqual(fetches[0], fetchArgs('https://cnb.cool/cc332030/agent.git', 'main'))
  assert.deepEqual(fetches[1], fetchArgs('https://github.com/cc332030/agent.git', 'main'))
  assert.deepEqual(fetches[2], fetchArgs('https://gitee.com/cc332030/agent.git', 'main'))

  const merges = result.calls.filter(args => (args[0] === '-c' && args[2] === 'merge') || args[0] === 'merge')
  assert.equal(merges.length, 2, 'only remotes with newer commits are merged')
  assert.equal(merges[0][0], 'merge', 'no git config user -> plain merge args')
  assert.deepEqual(merges[0], mergeArgs(merges[0][merges[0].length - 1], DEFAULT_MERGE_OPTIONS))
  assert.equal(merges[0][merges[0].length - 1], upstreamRef('https://github.com/cc332030/agent.git', 'main'))
  assert.equal(merges[1][merges[1].length - 1], upstreamRef('https://gitee.com/cc332030/agent.git', 'main'))

  const pushes = result.calls.filter(args => args[0] === 'push' && args.includes('HEAD:refs/heads/main'))
  assert.equal(pushes.length, 2, 'should push to github/gitee when current source has no new commits')
  assert.deepEqual(pushes.map(args => args[args.length - 2]), [
    'https://github.com/cc332030/agent.git',
    'https://gitee.com/cc332030/agent.git'
  ])
  assert.equal(result.exitCode, 0)
  assert.equal(result.errorLogs.length, 0)
  assert.ok(result.logs.includes('SYNC SOURCES (3):'))
  assert.ok(result.logs.includes('  - cnb.cool/cc332030/agent'))
  assert.ok(result.logs.includes('  - github.com/cc332030/agent'))
  assert.ok(result.logs.includes('  - gitee.com/cc332030/agent'))
  assert.ok(result.logs.includes('MERGED FROM: github.com/cc332030/agent'))
  assert.ok(result.logs.includes('MERGED FROM: gitee.com/cc332030/agent'))
  assert.ok(result.logs.includes('MERGE RESULT: 2 merged, 0 failed, HEAD head-local -> merged-target-1'))

  // 当前源作为 DESTINATION 时，先合并其它源到当前源，再只推当前源，避免重复触发全量同步。
  const sourceFirst = await scenario({
    extraEnv: { SOURCE: 'https://cnb.cool/cc332030/agent.git' },
    remoteUpdates: {
      [upstreamRef('https://cnb.cool/cc332030/agent.git', 'main')]: 'head-cnb',
      [upstreamRef('https://github.com/cc332030/agent.git', 'main')]: 'head-github',
      [upstreamRef('https://gitee.com/cc332030/agent.git', 'main')]: 'head-gitee'
    }
  })
  assert.deepEqual(sourceFirst.calls.filter(args => args[0] === 'fetch').map(args => args[3]), [
    'https://cnb.cool/cc332030/agent.git'
  ], 'stop fetching after source merges other updates')
  const firstMerges = sourceFirst.calls.filter(args => (args[0] === '-c' && args[2] === 'merge') || args[0] === 'merge')
  assert.deepEqual(firstMerges.map(args => args[args.length - 1]), [
    upstreamRef('https://cnb.cool/cc332030/agent.git', 'main')
  ])
  const targetPushes = sourceFirst.calls.filter(args => args[0] === 'push' && args.includes('HEAD:refs/heads/main'))
  assert.equal(targetPushes.length, 1)
  assert.equal(targetPushes[0][targetPushes[0].length - 2], 'https://cnb.cool/cc332030/agent.git')
  assert.ok(sourceFirst.logs.includes('PUSH SOURCE ONLY: current source merged other updates; push triggers next sync'))
  assert.ok(sourceFirst.logs.includes('MERGE RESULT: 1 merged, 0 failed, HEAD head-local -> merged-source'))

  // 当前源仅快进（无新合并提交）时，不触发 PUSH SOURCE ONLY，仍照常处理所有目标。
  const sourceFastForward = await scenario({
    extraEnv: { SOURCE: 'https://cnb.cool/cc332030/agent.git' },
    remoteUpdates: {
      [upstreamRef('https://cnb.cool/cc332030/agent.git', 'main')]: 'head-cnb'
    },
    mergeBase: 'head-cnb'
  })
  assert.ok(sourceFastForward.logs.includes('UP TO DATE: cnb.cool/cc332030/agent'))
  assert.ok(sourceFastForward.logs.includes('MERGE RESULT: 0 merged, 0 failed, no new commits'))
  assert.equal(sourceFastForward.logs.filter(line => line.includes('PUSH SOURCE ONLY')).length, 0)
  assert.equal(sourceFastForward.calls.filter(args => (args[0] === '-c' && args[2] === 'merge') || args[0] === 'merge').length, 0)
  assert.equal(sourceFastForward.calls.filter(args => args[0] === 'push' && args.includes('HEAD:refs/heads/main')).length, 3)

  // fetch 失败被隔离：记错且退出码非零，但仍继续推送其它目标。
  const fetchFailed = await scenario({ fetchFail: ['target-0'] })
  assert.equal(fetchFailed.exitCode, 1)
  assert.ok(fetchFailed.errorLogs.some(line => line.includes('merge from github.com/cc332030/agent failed')))
  assert.ok(fetchFailed.logs.some(line => line.includes('MERGE RESULT: 0 merged, 1 failed')))
  assert.ok(fetchFailed.logs.some(line => line.includes('failure(s); other sources and targets were still synced')))
  assert.equal(fetchFailed.calls.filter(args => args[0] === 'push' && args.includes('HEAD:refs/heads/main')).length, 2)

  // 合并冲突被隔离：先 --abort 清理工作区，不中断后续源和推送。
  const mergeFailed = await scenario({
    mergeFail: ['target-0'],
    remoteUpdates: { [upstreamRef('https://github.com/cc332030/agent.git', 'main')]: 'head-github' }
  })
  assert.equal(mergeFailed.exitCode, 1)
  assert.ok(mergeFailed.errorLogs.some(line => line.includes('merge from github.com/cc332030/agent failed')))
  assert.ok(mergeFailed.calls.some(args => (args[0] === '-c' && args[3] === 'merge') || (args[0] === 'merge' && args[1] !== '--abort')))
  assert.ok(mergeFailed.calls.some(args => args.length === 2 && args[0] === 'merge' && args[1] === '--abort'))
  assert.ok(mergeFailed.calls.some(args => args[0] === 'fetch' && args[3].includes('gitee.com')))
  assert.equal(mergeFailed.calls.filter(args => args[0] === 'push' && args.includes('HEAD:refs/heads/main')).length, 2)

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
    ['merge', '--no-edit', '-m', DEFAULT_MERGE_OPTIONS.message, 'refs/remotes/x/main']
  )

  // 源仓库 hosted 在 gh 等其它 host 时，只要出现源合并提交就只推当前源。
  const sourceOnOtherHost = await scenario({
    extraEnv: { SOURCE: 'https://github.com/cc332030/agent.git' },
    remoteUpdates: {
      [upstreamRef('https://github.com/cc332030/agent.git', 'main')]: 'head-github',
      [upstreamRef('https://gitee.com/cc332030/agent.git', 'main')]: 'head-gitee'
    }
  })
  assert.ok(sourceOnOtherHost.logs.includes('PUSH SOURCE ONLY: current source merged other updates; push triggers next sync'))
  assert.equal(sourceOnOtherHost.calls.filter(args => args[0] === 'push' && args.includes('HEAD:refs/heads/main')).length, 1)
  assert.equal(sourceOnOtherHost.calls.find(args => args[0] === 'push' && args.includes('HEAD:refs/heads/main'))[3],
    'https://github.com/cc332030/agent.git')

  // MERGE_BEFORE_PUSH=false 时不做 fetch/merge，保持旧行为。
  const disabled = await scenario({ extraEnv: { MERGE_BEFORE_PUSH: 'false' } })
  assert.equal(disabled.calls.filter(args => args[0] === 'fetch').length, 0)
  assert.equal(disabled.calls.filter(args => (args[0] === '-c' && args[2] === 'merge') || args[0] === 'merge').length, 0)
  assert.equal(disabled.calls.filter(args => args[0] === 'push' && args.includes('HEAD:refs/heads/main')).length, 2)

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

  // 合并编排：远端无该分支时跳过；已是最新时不 merge；只有远端领先才 merge。
  function mergeScenario({ remoteHead = 'remote-head', base = 'head-base', env = {} } = {}) {
    const calls = []
    const git = args => {
      calls.push(args)
      if (args[0] === 'config') return 'Bot'
      if (args[0] === 'rev-parse' && args[1] === 'HEAD') return 'local-head'
      if (args[0] === 'rev-parse' && args[1] === '--verify') return remoteHead
      if (args[0] === 'merge-base') return base
      return ''
    }
    const result = withEnv({ MIRROR_MERGE_OPTIONS: '', ...env }, () => mergeRemoteUpdates({
      remotes: [{ name: 'target-0', url: 'https://github.com/cc332030/agent.git' }],
      branch: 'main', git
    }))
    return { ...result, calls }
  }

  const merged = mergeScenario()
  assert.deepEqual(merged.merged, ['target-0'])
  assert.deepEqual(merged.failed, [])
  assert.equal(merged.startHead, 'local-head')
  assert.equal(merged.finalHead, 'local-head')
  assert.deepEqual(merged.calls.filter(a => a[0] === 'merge' || a[0] === '-c'), [[
    '-c', 'user.name=Bot', '-c', 'user.email=Bot', 'merge', '--no-edit',
    '-m', DEFAULT_MERGE_OPTIONS.message, upstreamRef('https://github.com/cc332030/agent.git', 'main')
  ]])

  const upToDate = mergeScenario({ base: 'remote-head' })
  assert.deepEqual(upToDate.merged, [], 'up-to-date remote should skip merge')
  assert.equal(upToDate.calls.filter(a => a[0] === '-c' && a[2] === 'merge').length, 0)

  const noBranch = mergeScenario({ remoteHead: '' })
  assert.deepEqual(noBranch.merged, [], 'remote without branch should skip merge')
  assert.equal(noBranch.calls.filter(a => a[0] === 'fetch').length, 1)
  assert.equal(noBranch.calls.filter(a => a[0] === '-c' && a[2] === 'merge').length, 0)

  console.log('merge before push: ok')
}

test().catch(error => {
  console.error(error)
  process.exitCode = 1
})
