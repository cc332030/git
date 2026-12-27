const assert = require('node:assert/strict')
const { run } = require('../../operation/mirror/node/mirror.js')
const {
  MirrorError,
  RepositoryNotFoundError
} = require('../../operation/mirror/node/lib/errors')
const url = require('../../operation/mirror/node/lib/url')
const pushOptions = require('../../operation/mirror/node/lib/runtime/push-options')

async function scenario({ giteeMissing, ensureRepository = true, visibility, failCreate = false }) {
  const pushed = []
  const created = []
  const errorLogs = []
  const clones = new Map()
  const originalLog = console.log
  console.log = () => {}

  process.env.SOURCE = 'https://cnb.cool/cc332030/agent.git'
  process.env.OWNER = 'cc332030'
  process.env.REPOSITORY = 'agent'
  process.env.BRANCH = 'main'
  process.env.PUSH_TAGS = 'false'
  process.env.HOSTS_MODE = 'never'
  process.env.GITHUB_TOKEN = 'x'
  process.env.GITEE_TOKEN = 'x'
  process.env.MIRROR_WORKSPACE = '/tmp/mirror-ensure-test'
  if (ensureRepository === false) process.env.ENSURE_REPOSITORY = 'false'
  else delete process.env.ENSURE_REPOSITORY
  if (visibility) process.env.REPO_VISIBILITY = visibility
  else delete process.env.REPO_VISIBILITY
  process.exitCode = 0

  const deps = {
    MirrorError,
    RepositoryNotFoundError,
    urls: { parseGitUrl: url.parseGitUrl, destinationUrl: url.destinationUrl, parseDestination: url.parseDestination },
    request: async () => '{}',
    registry: {
      detectProvider: async host => ({
        async ensureRepository({ owner, repository, visibility: v }) {
          if (!host.includes('gitee.com')) return
          if (!giteeMissing) return
          if (failCreate) throw new Error('create rejected')
          created.push({ host, owner, repository, visibility: v })
        },
        async checkRepository() {
          if (host.includes('gitee.com') && giteeMissing) {
            throw new RepositoryNotFoundError(`https://${host}/c332030/agent: {"message":"Not Found Project"}`)
          }
        }
      })
    },
    git: args => {
      const cIndex = args.indexOf('-C')
      const cmd = cIndex === -1 ? args : args.slice(0, cIndex).concat(args.slice(cIndex + 2))
      const dir = cIndex === -1 ? '' : args[cIndex + 1]
      if (cmd[0] === 'rev-parse' && cmd[1] === 'HEAD') return `head-${clones.get(dir) || ''}`
      if (cmd[0] === 'clone') { clones.set(args[args.length - 1], cmd[cmd.length - 2]); return '' }
      if (cmd[0] === 'rev-parse' && cmd[1] === '--verify') return 'head-remote'
      if (cmd[0] === 'merge-base') return 'base-head'
      if (cmd[0] === 'merge' || (cmd[0] === '-c' && cmd[2] === 'merge')) return ''
      if (cmd[0] === 'push') pushed.push(cmd[cmd.length - 2])
      return ''
    },
    credentials: { writeCredentials: () => {} },
    hosts: { writeHosts: () => {} },
    readDestinations: () => [
      { host: 'https://github.com', tokenEnv: 'GITHUB_TOKEN' },
      { host: 'https://gitee.com/c332030', tokenEnv: 'GITEE_TOKEN' }
    ],
    pushOptions,
    logError: (context, error) => errorLogs.push(`${context}: ${error.message}`)
  }

  try {
    await run(deps)
  } finally {
    console.log = originalLog
  }
  const exitCode = process.exitCode
  process.exitCode = 0
  return { exitCode, pushed, created, errorLogs }
}

async function test() {
  // 仓库不存在时自动建仓，然后正常推送，整批同步成功。
  const created = await scenario({ giteeMissing: true })
  assert.equal(created.exitCode, 0, 'missing repository should be created and synced')
  assert.equal(created.created.length, 1, 'should create the missing gitee repository')
  assert.deepEqual(created.created[0], {
    host: 'gitee.com', owner: 'c332030', repository: 'agent', visibility: 'private'
  })
  assert.ok(created.pushed.some(u => u.includes('gitee.com')), 'created repo should still be pushed')
  assert.ok(created.pushed.some(u => u.includes('github.com')), 'other targets should still be pushed')

  // REPO_VISIBILITY 传给建仓接口。
  const publicRepo = await scenario({ giteeMissing: true, visibility: 'public' })
  assert.equal(publicRepo.created[0].visibility, 'public')

  // ENSURE_REPOSITORY=false 时不建仓，也不要再调用 ensureRepository。
  const disabled = await scenario({ giteeMissing: true, ensureRepository: false })
  assert.equal(disabled.created.length, 0, 'ENSURE_REPOSITORY=false should not create')
  assert.ok(!disabled.pushed.some(u => u.includes('gitee.com')), 'missing repo should be skipped when ensure disabled')
  assert.ok(disabled.errorLogs.some(l => l.includes('gitee.com') && l.includes('failed')), 'skip should be logged')

  // 建仓失败仍计入失败，退出码非零。
  const failed = await scenario({ giteeMissing: true, failCreate: true })
  assert.equal(failed.exitCode, 1, 'create failure must fail the build')
  assert.ok(failed.errorLogs.some(l => l.includes('gitee.com') && l.includes('failed')))

  console.log('ensure repository: ok')
}

test().catch(error => {
  console.error(error)
  process.exit(1)
})
