const { MirrorError, RepositoryNotFoundError } = require('../errors')
const { ownerTypeFromProbe, ownerTypeFromUserType } = require('../owner-type')
const { BaseProvider, authPlaceholder } = require('../base-provider')

class GithubProvider extends BaseProvider {
  constructor(options) {
    super(options)
    this.version = options.version || 'v3'
  }

  isRepositoryLookupResponse(body) {
    if (!body) return true
    try {
      const json = JSON.parse(body)
      return json && typeof json.message === 'string' && /^(not found|not found\.)$/i.test(json.message)
    } catch {
      return false
    }
  }

  canManage() {
    // public_repo / repo 权限足够推送，但只有完整 token 才尝试创建仓库。
    return super.canManage() && ['v3', '2022-11-28'].includes(this.version)
  }

  // Authorization 头用占位符；真实 token 由 http.request 在 fetch 瞬间注入。
  authHeaders() {
    return {
      authorization: authPlaceholder('Bearer '),
      'x-github-api-version': this.version === 'v3' ? '2022-11-28' : this.version
    }
  }

  apiUrl(pathname) {
    return `https://api.github.com${pathname}`
  }

  // 按 GitHub API 探测 owner 类型。/users/{owner} 对用户和组织都返回 200，
  // 但响应体 type 字段能区分；type 缺失时再用 /orgs/{owner} 的存在性判断。
  async detectOwnerType(owner) {
    const name = encodeURIComponent(owner)
    const userProbe = await this.probe(this.apiUrl(`/users/${name}`), { headers: this.authHeaders() })
    const fromType = ownerTypeFromUserType(userProbe && userProbe.json)
    if (fromType) return fromType
    const orgProbe = await this.probe(this.apiUrl(`/orgs/${name}`), { headers: this.authHeaders() })
    return ownerTypeFromProbe(this.exists(userProbe), this.exists(orgProbe))
  }

  async checkRepository({ owner, repository }) {
    if (!['v3', '2022-11-28'].includes(this.version)) {
      throw new MirrorError(`unsupported GitHub API version: ${this.version}`)
    }

    const url = this.apiUrl(`/repos/${owner}/${repository}`)
    await this.request(url, this.authOptions({
      headers: this.authHeaders(),
      expectJson: false
    })).catch(error => {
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
    if (!['v3', '2022-11-28'].includes(this.version)) {
      throw new MirrorError(`unsupported GitHub API version: ${this.version}`)
    }

    const path = (await this.isOrganization(owner, ownerType)) ? `/orgs/${owner}/repos` : '/user/repos'
    await this.request(this.apiUrl(path), this.authOptions({
      method: 'POST',
      headers: { ...this.authHeaders(), 'content-type': 'application/json' },
      body: { name: repository, private: visibility === 'private' }
    }))
  }
}

module.exports = GithubProvider
