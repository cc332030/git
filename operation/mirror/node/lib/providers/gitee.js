const { BaseProvider } = require('../base-provider')
const { MirrorError, RepositoryNotFoundError } = require('../errors')
const { ownerTypeFromProbe, ownerTypeFromUserType } = require('../owner-type')

class GiteeProvider extends BaseProvider {
  constructor(options) {
    super(options)
    this.version = options.version || 'v5'
  }

  apiUrl(pathname) {
    return `https://gitee.com/api/v5${pathname}`
  }

  isRepositoryLookupResponse(body) {
    if (!body) return true
    try {
      const json = JSON.parse(body)
      return json && typeof json.message === 'string' && /^(not found|repo not found|not found project)$/i.test(json.message.trim())
    } catch {
      return false
    }
  }

  // 按 Gitee API 探测 owner 类型：/users/{owner} 的 type 字段区分用户/组织。
  // token 走 query 占位符，真实值只在 request 内注入，URL 字符串永远不含明文。
  async detectOwnerType(owner) {
    const name = encodeURIComponent(owner)
    const suffix = this.hasToken() ? this.authenticatedPath('') : ''
    const userProbe = await this.probe(`${this.apiUrl(`/users/${name}`)}${suffix}`)
    const fromType = ownerTypeFromUserType(userProbe && userProbe.json)
    if (fromType) return fromType
    const orgProbe = await this.probe(`${this.apiUrl(`/orgs/${name}`)}${suffix}`)
    return ownerTypeFromProbe(this.exists(userProbe), this.exists(orgProbe))
  }

  async checkRepository({ owner, repository }) {
    if (this.version !== 'v5') throw new MirrorError(`unsupported Gitee API version: ${this.version}`)

    const url = `${this.apiUrl(`/repos/${owner}/${repository}`)}${this.authenticatedPath('')}`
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
    if (this.version !== 'v5') throw new MirrorError(`unsupported Gitee API version: ${this.version}`)

    // Gitee v5 创建仓库统一走 POST /user/repos，组织仓库通过 organization 参数指定；
    // /orgs/{org}/repos 不是 Gitee 的有效路由（实测 404）。
    const body = { name: repository, private: visibility === 'private' }
    if (await this.isOrganization(owner, ownerType)) body.organization = owner
    await this.request(`${this.apiUrl('/user/repos')}${this.authenticatedPath('')}`, this.authOptions({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body
    }))
  }
}

module.exports = GiteeProvider
