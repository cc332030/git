const { BaseProvider } = require('../base-provider')
const { MirrorError, RepositoryNotFoundError } = require('../errors')
const { ownerTypeFromProbe, ownerTypeFromUserType } = require('../owner-type')
const { TOKEN_PLACEHOLDER } = require('../runtime/credentials')

// AtomGit / GitCode 公开实例共用业务 API：https://api.atomgit.com/api/v5。
// 认证走 query.access_token 占位符；真实 token 只在 request() 注入。
class AtomgitProvider extends BaseProvider {
  constructor(options) {
    super(options)
    this.version = options.version || 'v5'
    this.customProviderName = options.providerName || 'atomgit'
  }

  get providerName() {
    return this.customProviderName
  }

  apiUrl(pathname, params = {}) {
    const pairs = [`access_token=${TOKEN_PLACEHOLDER}`]
    for (const [key, value] of Object.entries(params)) {
      pairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    }
    return `https://api.atomgit.com/api/${this.version}${pathname}?${pairs.join('&')}`
  }

  isRepositoryLookupResponse(body) {
    if (!body) return true
    try {
      const json = JSON.parse(body)
      return json && typeof (json.msg || json.message) === 'string' && /(not found|not exist|不存在)/i.test(json.msg || json.message)
    } catch {
      return false
    }
  }

  // 按 AtomGit/GitCode 公开 API 探测 owner 类型。
  async detectOwnerType(owner) {
    const name = encodeURIComponent(owner)
    const userProbe = await this.probe(this.apiUrl(`/users/${name}`))
    const fromType = ownerTypeFromUserType(userProbe && userProbe.json)
    if (fromType) return fromType
    const orgProbe = await this.probe(this.apiUrl(`/orgs/${name}`))
    return ownerTypeFromProbe(this.exists(userProbe), this.exists(orgProbe))
  }

  async checkRepository({ owner, repository }) {
    if (this.version !== 'v5') {
      throw new MirrorError(`unsupported ${this.providerName} API version: ${this.version}`)
    }

    const path = `${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`
    const url = this.apiUrl(`/repos/${path}`)
    await this.request(url, this.authOptions({ expectJson: false })).catch(error => {
      throw this.normalizeRepositoryLookupError(error, url)
    })
  }

  async ensureRepository({ owner, repository, visibility = 'private', ownerType } = {}) {
    await this.checkRepository({ owner, repository }).catch(async error => {
      if (!(error instanceof RepositoryNotFoundError)) throw error
      await this.createRepository({ owner, repository, visibility, ownerType })
    })
  }

  async createRepository({ owner, repository, visibility = 'private', ownerType } = {}) {
    if (this.version !== 'v5') {
      throw new MirrorError(`unsupported ${this.providerName} API version: ${this.version}`)
    }

    const isOrg = await this.isOrganization(owner, ownerType)
    const createPath = isOrg
      ? `/orgs/${encodeURIComponent(owner)}/repos`
      : '/user/repos'
    await this.request(this.apiUrl(createPath), this.authOptions({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: {
        name: repository,
        path: repository,
        private: visibility === 'private',
        repository_type: 'code',
        auto_init: false
      }
    }))
  }
}

class GitcodeProvider extends AtomgitProvider {
  constructor(options) {
    super({ ...options, providerName: 'gitcode' })
  }
}

module.exports = { AtomgitProvider, GitcodeProvider }
