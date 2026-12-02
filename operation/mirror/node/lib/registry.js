const { MirrorError } = require('./errors')
const { TOKEN_PLACEHOLDER } = require('./runtime/credentials')
const CnbProvider = require('./providers/cnb')
const GithubProvider = require('./providers/github')
const GitlabProvider = require('./providers/gitlab')
const GiteeProvider = require('./providers/gitee')
const { GitcodeProvider, AtomgitProvider } = require('./providers/atomgit')
const { GiteaProvider } = require('./providers/gogit')

const HOST_PROVIDERS = [
  { name: 'cnb', host: 'cnb.cool', Provider: CnbProvider, version: 'v1' },
  { name: 'cnb', host: 'cnb.build', Provider: CnbProvider, version: 'v1' },
  { name: 'github', host: 'github.com', Provider: GithubProvider, version: 'v3' },
  { name: 'gitlab', host: 'gitlab.com', Provider: GitlabProvider, version: 'v4' },
  { name: 'gitee', host: 'gitee.com', Provider: GiteeProvider, version: 'v5' },
  { name: 'gitcode', host: 'gitcode.com', Provider: GitcodeProvider, version: 'v5' },
  { name: 'atomgit', host: 'atomgit.com', Provider: AtomgitProvider, version: 'v5' }
]

const PROVIDER_CLASSES = {
  cnb: CnbProvider,
  github: GithubProvider,
  gitlab: GitlabProvider,
  gitee: GiteeProvider,
  gitcode: GitcodeProvider,
  atomgit: AtomgitProvider,
  gitea: GiteaProvider
}

const DEFAULT_VERSIONS = {
  cnb: 'v1',
  github: 'v3',
  gitlab: 'v4',
  gitee: 'v5',
  gitcode: 'v5',
  atomgit: 'v5',
  gitea: 'v1'
}

function knownProviderByHost(host) {
  return HOST_PROVIDERS.find(item => item.host === host.toLowerCase())
}

async function detectProvider(host, { env, request, tokenEnv }) {
  const explicit = env('PROVIDER')
  if (explicit) return createProvider(explicit, host, { env, request, tokenEnv })

  const known = knownProviderByHost(host)
  if (known) return createProvider(known.name, host, { env, request, tokenEnv })

  // 自建服务默认按 Gitea 兼容处理；探测仅用于日志/后续扩展，不改变默认策略。
  await probeGitea(host, { request, env, tokenEnv })
  return createProvider('gitea', host, { env, request, tokenEnv })
}

async function probeGitea(host, { request, env, tokenEnv }) {
  const hasToken = Boolean(tokenEnv && env(tokenEnv))
  const headers = hasToken ? { authorization: `token ${TOKEN_PLACEHOLDER}` } : {}
  try {
    await request(`https://${host}/api/v1/version`, { headers, expectJson: false, tokenEnv, env })
    return true
  } catch {
    return false
  }
}

function createProvider(name, host, { env, request, tokenEnv }) {
  const Provider = PROVIDER_CLASSES[name]
  if (!Provider) throw new MirrorError(`unsupported provider: ${name}`)

  const versionName = `PROVIDER_VERSION_${name.toUpperCase()}`
  const version = env(versionName) || env('PROVIDER_VERSION') || DEFAULT_VERSIONS[name]
  const apiEndpoint = name === 'cnb' ? env('CNB_API_ENDPOINT') : ''
  return new Provider({ host, env, request, tokenEnv, version, apiEndpoint })
}

module.exports = { createProvider, detectProvider, knownProviderByHost, PROVIDER_CLASSES }
