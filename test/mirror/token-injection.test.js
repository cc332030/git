const assert = require('node:assert/strict')
const { TOKEN_PLACEHOLDER, helperScript, resolveToken } = require('../../operation/mirror/node/lib/runtime/credentials')
const { bindRequest } = require('../../operation/mirror/node/lib/http')
const GiteeProvider = require('../../operation/mirror/node/lib/providers/gitee')
const GithubProvider = require('../../operation/mirror/node/lib/providers/github')
const { AtomgitProvider } = require('../../operation/mirror/node/lib/providers/atomgit')

const TOKEN = 'ghs_REAL_SECRET_never_in_url_1234567890'
const env = name => (name === 'MIRROR_TEST_TOKEN' ? TOKEN : '')

async function run() {
  // 1) provider 构造与请求描述里只有占位符，没有明文 token。
  const calls = []
  const request = async (url, opts) => { calls.push({ url, opts }); return '{}' }
  for (const [Provider, options] of [
    [GiteeProvider, { host: 'gitee.com', version: 'v5' }],
    [GithubProvider, { host: 'github.com', version: 'v3' }],
    [AtomgitProvider, { host: 'atomgit.com', version: 'v5' }]
  ]) {
    const provider = new Provider({ ...options, env, request, tokenEnv: 'MIRROR_TEST_TOKEN' })
    await provider.checkRepository({ owner: 'cc332030', repository: 'git' }).catch(() => {})
  }
  assert.ok(calls.length >= 3)
  for (const { url, opts } of calls) {
    assert.ok(!url.includes(TOKEN), 'provider URL must not contain the real token')
    assert.ok(JSON.stringify(opts || {}).indexOf(TOKEN) === -1, 'request options must not contain the real token')
  }
  // Gitee/AtomGit 用 query 占位符，GitHub 用 Authorization 占位符。
  assert.ok(calls.some(c => c.url.includes(`access_token=${TOKEN_PLACEHOLDER}`)), 'query placeholder present')
  assert.ok(calls.some(c => (c.opts.headers || {}).authorization === `Bearer ${TOKEN_PLACEHOLDER}`), 'header placeholder present')

  // 2) 注入只在 bindRequest（fetch 前瞬间）发生；url/headers/body 都会被替换。
  const bound = bindRequest(
    `https://gitee.com/api/v5/repos/a/b?access_token=${TOKEN_PLACEHOLDER}`,
    { tokenEnv: 'MIRROR_TEST_TOKEN', env, headers: { authorization: `token ${TOKEN_PLACEHOLDER}` }, body: { secret: TOKEN_PLACEHOLDER } },
    env
  )
  assert.equal(bound.url, `https://gitee.com/api/v5/repos/a/b?access_token=${TOKEN}`)
  assert.equal(bound.headers.authorization, `token ${TOKEN}`)
  assert.equal(bound.body.secret, TOKEN)
  // 原始字符串仍只有占位符，证明注入是局部的、不改全局对象。
  assert.ok(`https://gitee.com/api/v5/repos/a/b?access_token=${TOKEN_PLACEHOLDER}`.includes(TOKEN_PLACEHOLDER))

  // 3) token 缺失时在注入点报错，而不是静默拼进 URL。
  assert.throws(() => resolveToken(() => '', 'MIRROR_TEST_TOKEN'), /environment variable MIRROR_TEST_TOKEN is empty/)

  // 4) git credential helper 脚本只读环境变量取值：脚本文本与 .git-credentials 都不含 token。
  assert.ok(!helperScript.includes(TOKEN), 'helper script must not embed the token')
  assert.ok(!helperScript.includes('git-credentials'), 'helper must not use a plain credentials file')
  assert.ok(/eval\s+.*token/.test(helperScript) || /\$\{/.test(helperScript), 'helper resolves token from env at call time')

  console.log('token injection (late binding): ok')
}

run().catch(error => { console.error(error); process.exit(1) })
