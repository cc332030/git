const assert = require('node:assert/strict')
const { run } = require('../../operation/mirror/node/mirror.js')
const {
  MirrorError,
  RepositoryNotFoundError
} = require('../../operation/mirror/node/lib/errors')

class RepoMissingProvider {
  async checkRepository() {
    throw new RepositoryNotFoundError('https://host/a/repo')
  }
  async ensureRepository() {
    // 模拟仓库不存在时自动建仓成功。
  }
}

class HealthyProvider {
  async checkRepository() {}
  async ensureRepository() {}
}

function interceptConsole() {
  const originalLog = console.log
  const originalError = console.error
  const logs = []
  const errors = []
  console.log = (...args) => logs.push(args.join(' '))
  console.error = (...args) => errors.push(args.join(' '))
  return {
    logs,
    errors,
    restore() {
      console.log = originalLog
      console.error = originalError
    }
  }
}

async function test() {
  const pushed = []
  const errorLogs = []
  const consoleCapture = interceptConsole()

  process.env.SOURCE = 'https://a.example.com/cc332030/git'
  process.env.OWNER = 'cc332030'
  process.env.REPOSITORY = 'git'
  process.env.BRANCH = 'master'
  process.env.PUSH_TAGS = 'false'
  process.env.HOSTS_MODE = 'never'
  process.env.MERGE_BEFORE_PUSH = 'true'
  process.env.MIRROR_WORKSPACE = '/tmp/mirror-isolation-test'
  process.env.MIRROR_FETCH_DEPTH = '1'
  process.exitCode = 0

  const dirs = new Map()
  const snapshotHeads = {}
  for (const u of ['https://a.example.com/cc332030/git.git', 'https://b.example.com/cc332030/git.git', 'https://c.example.com/cc332030/git.git']) snapshotHeads[u] = 'head-initial'
  const deps = {
    MirrorError,
    RepositoryNotFoundError,
    urls: {
      parseGitUrl: require('../../operation/mirror/node/lib/url').parseGitUrl,
      destinationUrl: require('../../operation/mirror/node/lib/url').destinationUrl,
      parseDestination: require('../../operation/mirror/node/lib/url').parseDestination
    },
    request: async () => '{}',
    registry: {
      detectProvider: async host => (host === 'a.example.com' ? new RepoMissingProvider() : new HealthyProvider())
    },
    git: args => {
      const cIndex = args.indexOf('-C')
      const cmd = cIndex === -1 ? args : args.slice(0, cIndex).concat(args.slice(cIndex + 2))
      if (cmd[0] === 'clone') {
        dirs.set(args[args.length - 1], cmd[cmd.length - 2])
        return ''
      }
      // 浅克隆深度 1，初始 HEAD 与远端 HEAD 一致
      if (cmd[0] === 'rev-parse' && cmd[1] === 'HEAD') {
        const u = dirs.get(args[cIndex + 1]) || ''
        return snapshotHeads[u] || 'head-initial'
      }
      if (cmd[0] === 'rev-parse' && cmd[1] === '--verify') return 'head-remote'
      if (cmd[0] === 'fetch') return ''
      if (cmd[0] === 'merge-base') return 'base-head'
      if (cmd[0] === 'merge' || (cmd[0] === '-c' && cmd[2] === 'merge')) {
        if (cmd[1] === '--abort') return ''
        const u = dirs.get(args[cIndex + 1]) || ''
        snapshotHeads[u] = 'head-merged'
        return ''
      }
      if (cmd[0] === 'push') {
        const dest = cmd[cmd.length - 2]
        if (dest.includes('b.example.com')) throw Object.assign(new Error('push rejected'), { status: 1 })
        pushed.push(dest)
      }
      return ''
    },
    credentials: { writeCredentials: () => {} },
    hosts: { writeHosts: () => {} },
    readDestinations: () => [
      { host: 'https://a.example.com', tokenEnv: 'A_TOKEN' },
      { host: 'https://b.example.com', tokenEnv: 'B_TOKEN' },
      { host: 'https://c.example.com', tokenEnv: 'C_TOKEN' }
    ],
    pushOptions: require('../../operation/mirror/node/lib/runtime/push-options'),
    logError: (context, error) => errorLogs.push(`${context}: ${error.message}`)
  }

  process.env.A_TOKEN = 'x'
  process.env.B_TOKEN = 'x'
  process.env.C_TOKEN = 'x'

  try {
    await run(deps)
  } finally {
    consoleCapture.restore()
  }

  const fullPathLines = consoleCapture.logs.filter(line => /^(https:\/\/|git@)/.test(line))
  assert.deepEqual(fullPathLines, [], 'destination full paths should not be printed')

  // a 缺仓但建仓成功，应正常推送。
  assert.ok(pushed.some(url => url.includes('a.example.com')), 'created repo should be pushed')
  assert.ok(!errorLogs.some(line => line.includes('a.example.com')), 'created repo should not log error')

  // b 的 push 失败被隔离，只记 error，不中断后续目标。
  assert.ok(
    errorLogs.some(line => line.includes('sync to b.example.com') && line.includes('failed')),
    'push failure should be caught per target'
  )
  assert.ok(!pushed.some(url => url.includes('b.example.com')), 'failed push should not be counted as pushed')

  // c 不受前面失败影响，正常同步。
  assert.ok(pushed.some(url => url.includes('c.example.com')), 'later target should still be pushed')
  assert.equal(errorLogs.filter(line => line.includes('sync to')).length, 1, 'exactly one failed target')

  // 有失败时设置退出码，但不 process.exit。
  assert.equal(process.exitCode, 1)
  process.exitCode = 0

  console.log('sync isolation: ok')
}

test().catch(error => {
  console.error(error)
  process.exit(1)
})
