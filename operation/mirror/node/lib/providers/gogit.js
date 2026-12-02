const { BaseProvider } = require('../base-provider')
const { MirrorError, RepositoryNotFoundError } = require('../errors')
const { ownerTypeFromProbe, ownerTypeFromUserType } = require('../owner-type')
const { authPlaceholder } = require('../base-provider')

// 自建 Gitea 兼容服务：/api/v1/version 探测命中后走 Gitea v1 API。
class GiteaProvider extends BaseProvider {
  constructor(options) {
    super(options)
    this.version = options.version || 'v1'
  }

  apiUrl(pathname) {
    if (this.version !== 'v1') {
      throw new MirrorError(`unsupported Gitea API version: ${this.version}`)
    }
    return `https://${this.host}/api/v1${pathname}`
  }

  authHeaders() {
    return { authorization: authPlaceholder('token ') }
  }

  // 按 Gitea v1 API 探测 owner 类型。
  async detectOwnerType(owner) {
    const name = encodeURIComponent(owner)
    const headers = this.authHeaders()
    const userProbe = await this.probe(this.apiUrl(`/users/${name}`), { headers })
    const fromType = ownerTypeFromUserType(userProbe && userProbe.json)
    if (fromType) return fromType
    const orgProbe = await this.probe(this.apiUrl(`/orgs/${name}`), { headers })
    return ownerTypeFromProbe(this.exists(userProbe), this.exists(orgProbe))
  }

  async checkRepository({ owner, repository }) {
    const url = this.apiUrl(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`)
    await this.request(url, this.authOptions({
      headers: this.authHeaders(),
      expectJson: false
    })).catch(error => {
      if (error && error.status === 404 && error.method === 'GET' && (!error.body || /not found/i.test(error.body))) {
        throw new RepositoryNotFoundError(url, error.body)
      }
      throw error
    })
  }

  async ensureRepository({ owner, repository, visibility = 'private', ownerType } = {}) {
    await this.checkRepository({ owner, repository }).catch(async error => {
      if (!(error instanceof RepositoryNotFoundError)) throw error
      await this.createRepository({ owner, repository, visibility, ownerType })
    })
  }

  async createRepository({ owner, repository, visibility = 'private', ownerType } = {}) {
    // Gitea 没有 POST /repos/{owner}/{repo}（返回 405）。个人仓库走 /user/repos，
    // 组织仓库走 /org/{org}/repos，与普通 Gitea v1 路由一致。
    const path = (await this.isOrganization(owner, ownerType))
      ? `/org/${encodeURIComponent(owner)}/repos`
      : '/user/repos'
    await this.request(this.apiUrl(path), this.authOptions({
      method: 'POST',
      headers: { ...this.authHeaders(), 'content-type': 'application/json' },
      body: { name: repository, private: visibility === 'private' }
    }))
  }
}

module.exports = { GiteaProvider }
