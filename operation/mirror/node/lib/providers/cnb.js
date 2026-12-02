const { BaseProvider } = require('../base-provider')
const { MirrorError, RepositoryNotFoundError } = require('../errors')
const { ownerTypeFromProbe } = require('../owner-type')
const { authPlaceholder } = require('../base-provider')

// 版本 v1：CNB API 查询 /<owner>/<repo>，POST /<owner>/-/repos 创建。
// CNB 用户空间（网页 /u/<user>）与组织共用该创建端点，ownerType 不改变路径；
// detectOwnerType 仍按 host 探测用户/组织，与其它 provider 保持一致，便于后续差异化处理。
class CnbProvider extends BaseProvider {
  constructor(options) {
    super(options)
    this.version = options.version || 'v1'
    this.apiEndpoint = options.apiEndpoint || ''
  }

  apiUrl(pathname) {
    return `${this.apiBaseUrl()}${pathname}`
  }

  // CNB 构建环境内置的 CNB_API_ENDPOINT 指向 runner 所在实例（如 cnb.cool），
  // 不能直接拿它访问另一个实例（如 cnb.build）。仅当端点 host 与目标 host 一致时才采用，
  // 否则按目标 host 推导，保证多实例目标各自使用正确的 API 地址。
  apiBaseUrl() {
    const fallback = `https://api.${this.host}`.replace(/\/+$/, '')
    const configured = (this.apiEndpoint || this.env('CNB_API_ENDPOINT') || '').replace(/\/+$/, '')
    if (!configured) return fallback
    try {
      if (new URL(configured).host.toLowerCase() === this.host.toLowerCase()) return configured
    } catch {
      // 非法端点直接回退到按 host 推导的地址
    }
    return fallback
  }

  authHeaders() {
    return { authorization: authPlaceholder('Bearer ') }
  }

  // CNB 的仓库查询 404 响应形如 {"errcode":5,"errmsg":"Resource not found."}。
  // 只有这类「资源不存在」才算目标仓库尚未创建；鉴权/路由变更等其它 404 不当作不存在。
  isRepositoryLookupResponse(body) {
    if (!body) return true
    try {
      const json = JSON.parse(body)
      return Boolean(json) && (String(json.errcode) === '5' || /not found/i.test(json.errmsg || ''))
    } catch {
      return false
    }
  }

  // 按 CNB OpenAPI 探测 owner 类型：/users/{name} 与 /{group} 互斥。
  // 两个接口都需要相应读权限；401/403 视为「存在但不可见」。
  async detectOwnerType(owner) {
    const name = encodeURIComponent(owner)
    const headers = this.authHeaders()
    const [userProbe, orgProbe] = await Promise.all([
      this.probe(this.apiUrl(`/users/${name}`), { headers }),
      this.probe(this.apiUrl(`/${name}`), { headers })
    ])
    return ownerTypeFromProbe(this.exists(userProbe), this.exists(orgProbe))
  }

  async checkRepository({ owner, repository }) {
    if (this.version !== 'v1') throw new MirrorError(`unsupported CNB API version: ${this.version}`)

    const url = this.apiUrl(`/${owner}/${repository}`)
    const exists = await this.request(url, this.authOptions({
      headers: this.authHeaders(),
      expectJson: false
    })).catch(error => {
      throw this.normalizeRepositoryLookupError(error, url)
    })
    if (!exists || !exists.trim().startsWith('{')) {
      throw new RepositoryNotFoundError(url, exists)
    }
  }

  async ensureRepository({ owner, repository, visibility = 'private', ownerType } = {}) {
    await this.checkRepository({ owner, repository }).catch(async error => {
      if (!(error instanceof RepositoryNotFoundError)) throw error
      await this.createRepository({ owner, repository, visibility, ownerType })
    })
  }

  async createRepository({ owner, repository, visibility = 'private', ownerType } = {}) {
    if (this.version !== 'v1') throw new MirrorError(`unsupported CNB API version: ${this.version}`)

    await this.request(this.apiUrl(`/${owner}/-/repos`), this.authOptions({
      method: 'POST',
      headers: { ...this.authHeaders(), 'content-type': 'application/json' },
      body: { name: repository, visibility }
    }))
  }
}

module.exports = CnbProvider
