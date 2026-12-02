const assert = require('node:assert/strict')
const GithubProvider = require('../../operation/mirror/node/lib/providers/github')
const { AtomgitProvider, GitcodeProvider } = require('../../operation/mirror/node/lib/providers/atomgit')
const GitlabProvider = require('../../operation/mirror/node/lib/providers/gitlab')
const GiteeProvider = require('../../operation/mirror/node/lib/providers/gitee')
const CnbProvider = require('../../operation/mirror/node/lib/providers/cnb')
const { GiteaProvider } = require('../../operation/mirror/node/lib/providers/gogit')
const { parseDestination } = require('../../operation/mirror/node/lib/url')
const { ownerTypeFromProbe, ownerTypeFromUserType } = require('../../operation/mirror/node/lib/owner-type')

const env = () => ''

// 捕获 createRepository 的实际请求 URL 和 body
function capture(Provider, options = {}) {
  const calls = []
  const provider = new Provider({
    host: options.host || 'example.com',
    env,
    tokenEnv: 'TEST_TOKEN',
    version: options.version,
    request: async (url, opts) => {
      calls.push({ url, opts })
      return '{}'
    }
  })
  return { provider, calls }
}

async function assertCreate(Provider, options, ownerType, expected) {
  const { provider, calls } = capture(Provider, options)
  await provider.createRepository({ owner: 'team1', repository: 'git', visibility: 'private', ownerType })
  assert.equal(calls.length, 1)
  const call = calls[0]
  for (const [key, value] of Object.entries(expected)) {
    if (key === 'url') {
      assert.equal(call.url, value, `${Provider.name} ownerType=${ownerType} URL`)
    } else {
      if (key === 'body') {
        for (const [bk, bv] of Object.entries(value)) {
          assert.deepEqual(call.opts.body[bk], bv, `${Provider.name} body.${bk}`)
        }
      } else {
        assert.equal(call.opts[key], value)
      }
    }
  }
}

// 显式 ownerType 时按探测结果走；下面用探针请求断言各 provider 探测端点正确。
function probeProvider(Provider, options, owner) {
  const calls = []
  const provider = new Provider({
    host: options.host, env, tokenEnv: 'TEST_TOKEN', version: options.version,
    request: async (url, opts) => {
      calls.push({ url, opts })
      return '{}' // 两个探测端点都返回存在 -> 无法区分，走启发式
    }
  })
  return { provider, calls }
}

async function run() {
  // 显式 ownerType 的建仓端点（不探测，直接按明确值走）
  await assertCreate(GithubProvider, { host: 'github.com', version: 'v3' }, 'user', { url: 'https://api.github.com/user/repos' })
  await assertCreate(GithubProvider, { host: 'github.com', version: 'v3' }, 'org', { url: 'https://api.github.com/orgs/team1/repos' })

  for (const Provider of [AtomgitProvider, GitcodeProvider]) {
    await assertCreate(Provider, { host: 'atomgit.com', version: 'v5' }, 'user', {
      url: 'https://api.atomgit.com/api/v5/user/repos?access_token=${MIRROR_TOKEN}'
    })
    await assertCreate(Provider, { host: 'atomgit.com', version: 'v5' }, 'org', {
      url: 'https://api.atomgit.com/api/v5/orgs/team1/repos?access_token=${MIRROR_TOKEN}'
    })
  }

  await assertCreate(GiteeProvider, { host: 'gitee.com', version: 'v5' }, 'user', {
    url: 'https://gitee.com/api/v5/user/repos?access_token=${MIRROR_TOKEN}'
  })
  await assertCreate(GiteeProvider, { host: 'gitee.com', version: 'v5' }, 'org', {
    url: 'https://gitee.com/api/v5/user/repos?access_token=${MIRROR_TOKEN}',
    body: { name: 'git', private: true, organization: 'team1' }
  })

  await assertCreate(GitlabProvider, { host: 'gitlab.com', version: 'v4' }, 'user', {
    url: 'https://gitlab.com/api/v4/projects',
    body: { name: 'git', visibility: 'private' }
  })
  {
    const calls = []
    const provider = new GitlabProvider({
      host: 'gitlab.com', env, tokenEnv: 'TEST_TOKEN', version: 'v4',
      request: async (url, opts) => {
        calls.push({ url, opts })
        if (!opts.method || opts.method === 'GET') return { id: 42, path: 'team1' }
        return '{}'
      }
    })
    await provider.createRepository({ owner: 'team1', repository: 'git', visibility: 'private', ownerType: 'org' })
    assert.equal(calls.length, 2, 'GitLab org 应先查 group 再建项目')
    assert.equal(calls[0].url, 'https://gitlab.com/api/v4/groups/team1')
    assert.equal(calls[1].url, 'https://gitlab.com/api/v4/projects')
    assert.deepEqual(calls[1].opts.body, { name: 'git', namespace_id: 42, visibility: 'private' })
  }

  // 未设置 ownerType 时，每个 provider 都应向各服务 API 探测用户/组织端点。
  {
    const { provider, calls } = probeProvider(GithubProvider, { host: 'github.com', version: 'v3' }, 'team1')
    await provider.createRepository({ owner: 'team1', repository: 'git' })
    const urls = calls.filter(c => !c.opts.method || c.opts.method === 'GET').map(c => c.url).sort()
    assert.deepEqual(urls, ['https://api.github.com/orgs/team1', 'https://api.github.com/users/team1'])
  }
  {
    const { provider, calls } = probeProvider(AtomgitProvider, { host: 'atomgit.com', version: 'v5' }, 'team1')
    await provider.createRepository({ owner: 'team1', repository: 'git' })
    const urls = calls.filter(c => !c.opts.method || c.opts.method === 'GET').map(c => c.url).sort()
    assert.deepEqual(urls, [
      'https://api.atomgit.com/api/v5/orgs/team1?access_token=${MIRROR_TOKEN}',
      'https://api.atomgit.com/api/v5/users/team1?access_token=${MIRROR_TOKEN}'
    ])
  }
  {
    const { provider, calls } = probeProvider(GiteaProvider, { host: 'git.example.com', version: 'v1' }, 'team1')
    await provider.createRepository({ owner: 'team1', repository: 'git' })
    const urls = calls.filter(c => !c.opts.method || c.opts.method === 'GET').map(c => c.url).sort()
    assert.deepEqual(urls, ['https://git.example.com/api/v1/orgs/team1', 'https://git.example.com/api/v1/users/team1'])
  }
  {
    // CNB 的 createRepository 走同一端点，但 detectOwnerType 仍会探测用户/组织，
    // 供 ensureRepository 等链路判断是否可建仓。
    const { provider, calls } = probeProvider(CnbProvider, { host: 'cnb.build', version: 'v1' }, 'team1')
    await provider.detectOwnerType('team1')
    const urls = calls.map(c => c.url).sort()
    assert.deepEqual(urls, ['https://api.cnb.build/team1', 'https://api.cnb.build/users/team1'])
  }

  // 探测判定：用户端点存在、组织端点 404 -> user，反之 org；都无法判断时回退启发式。
  assert.equal(ownerTypeFromProbe(true, false), 'user')
  assert.equal(ownerTypeFromProbe(false, true), 'org')
  assert.equal(ownerTypeFromProbe(false, false), '')
  assert.equal(ownerTypeFromProbe(true, true), '')
  assert.equal(ownerTypeFromProbe(null, null), '')
  assert.equal(ownerTypeFromUserType({ type: 'User' }), 'user')
  assert.equal(ownerTypeFromUserType({ type: 'Organization' }), 'org')
  assert.equal(ownerTypeFromUserType(null), '')

  // 响应体 type 字段判型：GitHub /users/{org} 对组织也返回 200，靠 type 区分。
  {
    let secondProbe = false
    const provider = new GithubProvider({
      host: 'github.com', env, tokenEnv: 'TEST_TOKEN', version: 'v3',
      request: async (url, opts) => {
        if (opts.method === 'POST') return '{}'
        if (/\/users\//.test(url)) return { type: 'Organization', login: 'team1' }
        secondProbe = true
        throw Object.assign(new Error('404'), { status: 404, method: 'GET' })
      }
    })
    assert.equal(await provider.detectOwnerType('team1'), 'org')
    assert.equal(secondProbe, false, 'type 字段已能判定，无需再查 /orgs')
  }

  // Gitee 未配置 token 时探测 URL 不应带空的 access_token 参数（会误触发 401）。
  {
    const urls = []
    const provider = new GiteeProvider({
      host: 'gitee.com', env, tokenEnv: '', version: 'v5',
      request: async (url, opts) => {
        urls.push(url)
        if (/\/users\//.test(url)) return { type: 'User', login: 'c332030' }
        throw Object.assign(new Error('404'), { status: 404, method: 'GET' })
      }
    })
    assert.equal(await provider.detectOwnerType('c332030'), 'user')
    assert.ok(urls.every(u => !u.includes('access_token=')), `unexpected token query: ${urls.join(', ')}`)
  }

  // 探测结果驱动建仓路径，不靠写死 owner 名称。
  {
    async function createWithProbe(Provider, options, userStatus, orgStatus) {
      const calls = []
      const provider = new Provider({
        host: options.host, env, tokenEnv: 'TEST_TOKEN', version: options.version,
        request: async (url, opts) => {
          calls.push({ url, opts })
          if (opts.method === 'POST') return '{}'
          const isUser = /\/users\//.test(url) || /username=/.test(url)
          const status = isUser ? userStatus : orgStatus
          if (status !== 200) {
            const err = new Error('HTTP ' + status)
            err.status = status
            err.method = 'GET'
            throw err
          }
          return '{}'
        }
      })
      await provider.createRepository({ owner: 'ambiguous', repository: 'git' })
      return calls.find(c => c.opts.method === 'POST')
    }
    const ghUser = await createWithProbe(GithubProvider, { host: 'github.com', version: 'v3' }, 200, 404)
    assert.equal(ghUser.url, 'https://api.github.com/user/repos')
    const ghOrg = await createWithProbe(GithubProvider, { host: 'github.com', version: 'v3' }, 404, 200)
    assert.equal(ghOrg.url, 'https://api.github.com/orgs/ambiguous/repos')

    // CNB 用户空间：用户端点 200、组织端点 404 -> 仍使用同一创建端点，但不再需要配置写死。
    const cnbUser = await createWithProbe(CnbProvider, { host: 'cnb.build', version: 'v1' }, 200, 404)
    assert.equal(cnbUser.url, 'https://api.cnb.build/ambiguous/-/repos')
  }

  // ensureRepository 在仓库不存在时透传 ownerType（以 GitHub 为例）
  {
    const calls = []
    const provider = new GithubProvider({
      host: 'github.com', env, tokenEnv: 'TEST_TOKEN', version: 'v3',
      request: async (url, opts) => {
        calls.push({ url, method: opts.method })
        if (!opts.method) {
          const err = new Error('HTTP 404')
          err.status = 404
          err.method = 'GET'
          err.body = '{"message":"Not Found"}'
          throw err
        }
        return '{}'
      }
    })
    await provider.ensureRepository({ owner: 'team1', repository: 'git', ownerType: 'org' })
    assert.equal(calls.length, 2)
    assert.equal(calls[1].url, 'https://api.github.com/orgs/team1/repos')
  }

  // CNB 用户空间和组织都走同一个创建端点，不跳过
  for (const ownerType of ['user', 'org']) {
    let created = false
    const provider = new CnbProvider({
      host: 'cnb.build', env, tokenEnv: 'TEST_TOKEN', version: 'v1',
      request: async (url, opts) => {
        if (opts && opts.method === 'POST') {
          created = true
          assert.equal(url, 'https://api.cnb.build/c332030/-/repos')
          return '{}'
        }
        const err = new Error('HTTP 404')
        err.status = 404
        err.method = 'GET'
        err.body = '{"errcode":5,"errmsg":"Resource not found."}'
        throw err
      }
    })
    await provider.ensureRepository({ owner: 'c332030', repository: 'git', ownerType })
    assert.equal(created, true, `CNB ownerType=${ownerType} 应创建`)
  }

  // Gitea: 用户走 /user/repos，组织走 /org/{org}/repos
  {
    let created = false
    const provider = new GiteaProvider({
      host: 'git.example.com', env, tokenEnv: 'TEST_TOKEN', version: 'v1',
      request: async (url, opts) => {
        if (opts && opts.method === 'POST') {
          created = true
          assert.equal(url, 'https://git.example.com/api/v1/user/repos')
          return '{}'
        }
        const err = new Error('HTTP 404')
        err.status = 404
        err.method = 'GET'
        err.body = '{"message":"not found"}'
        throw err
      }
    })
    await provider.ensureRepository({ owner: 'team1', repository: 'git', ownerType: 'user' })
    assert.equal(created, true, 'Gitea 用户空间应创建')
  }
  await assertCreate(GiteaProvider, { host: 'git.example.com', version: 'v1' }, 'org', {
    url: 'https://git.example.com/api/v1/org/team1/repos'
  })

  // parseDestination 解析并校验 ownerType
  const parsed = parseDestination(
    { host: 'https://cnb.build/c332030', tokenEnv: 'TOKEN', ownerType: 'user' },
    { owner: 'default', repository: 'git' }
  )
  assert.equal(parsed.ownerType, 'user')
  assert.throws(
    () => parseDestination({ host: 'https://github.com', tokenEnv: 'TOKEN', ownerType: 'team' }),
    /ownerType must be 'user' or 'org'/
  )

  console.log('owner-type: ok')
}

run().catch(error => {
  console.error(error)
  process.exit(1)
})
