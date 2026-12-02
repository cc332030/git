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
}

class HealthyProvider {
  async checkRepository() {}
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
  const gitCalls = []
  const pushed = []
  const errorLogs = []
  const consoleCapture = interceptConsole()

  process.env.SOURCE = 'https://github.com/cc332030/git'
  process.env.OWNER = 'cc332030'
  process.env.REPOSITORY = 'git'
  process.env.BRANCH = 'master'
  process.env.PUSH_TAGS = 'false'
  process.env.HOSTS_MODE = 'never'
  process.exitCode = 0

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
      gitCalls.push(args)
      const url = args[args.length - 2]
      if (url && url.includes('b.example.com')) throw Object.assign(new Error('push rejected'), { status: 1 })
      if (args[0] === 'push') pushed.push(url)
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

  // 目标地址逐条打印完整路径，不再分别打印 OWNER / REPOSITORY。
  assert.ok(!consoleCapture.logs.some(line => /^OWNER:/.test(line)), 'OWNER line should be removed')
  assert.ok(!consoleCapture.logs.some(line => /^REPOSITORY:/.test(line)), 'REPOSITORY line should be removed')
  const fullPathLines = consoleCapture.logs.filter(line => /^(https:\/\/|git@)/.test(line))
  assert.deepEqual(fullPathLines, [
    'https://a.example.com/cc332030/git.git',
    'https://b.example.com/cc332030/git.git',
    'https://c.example.com/cc332030/git.git'
  ], 'each destination full path should be printed in order')

  // 仓库不存在的 a 被跳过，没有发起 push。
  assert.ok(
    errorLogs.some(line => line.includes('target repository not found') && line.includes('a.example.com')),
    'missing repo should log error-level skip'
  )
  assert.ok(!pushed.some(url => url.includes('a.example.com')), 'missing repo must not be pushed')

  // b 的 push 失败被隔离，只记 error，不中断后续目标。
  assert.ok(
    errorLogs.some(line => line.includes('sync to b.example.com') && line.includes('failed')),
    'push failure should be caught per target'
  )

  // c 不受前面失败影响，正常同步。
  assert.ok(pushed.some(url => url.includes('c.example.com')), 'later target should still be pushed')
  assert.equal(errorLogs.length, 2, 'exactly two failed targets')

  // 有失败时设置退出码，但不 process.exit。
  assert.equal(process.exitCode, 1)
  process.exitCode = 0

  console.log('sync isolation: ok')
}

test().catch(error => {
  console.error(error)
  process.exit(1)
})
