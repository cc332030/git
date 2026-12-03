const { MirrorError, RepositoryNotFoundError } = require('./errors')
const { TOKEN_PLACEHOLDER, tokenQuery } = require('./runtime/credentials')
const { explicitOwnerType, ownerTypeFromProbe, ownerTypeFromUserType } = require('./owner-type')

// provider 只持有 token 的环境变量名（tokenEnv），不持有 token 值。
// 真实 token 只在 request() 调用的瞬间由环境变量解析注入，provider 的 url/headers
// 里始终只有占位符，从结构上杜绝 token 进入字符串、日志或错误对象。
function authPlaceholder(prefix = '') {
  return `${prefix}${TOKEN_PLACEHOLDER}`
}

class BaseProvider {
  constructor({ host, env, request, tokenEnv }) {
    this.host = host
    this.env = env
    this.request = request
    this.tokenEnv = tokenEnv || ''
    this._ownerTypeCache = new Map()
  }

  // 自检：token 环境变量缺失时跳过管理操作，避免中断纯 git push。
  canManage() {
    return Boolean(this.tokenEnv && this.env(this.tokenEnv))
  }

  hasToken() {
    return this.canManage()
  }

  // provider 名由 registry 写入实例，避免凭据/管理 token 反推 provider。
  get providerName() {
    return this.constructor.name.replace(/Provider$/, '').toLowerCase()
  }

  // 统一的 token 引用：传给 http.request，由它在 fetch 瞬间替换占位符。
  authOptions(extra = {}) {
    return { tokenEnv: this.tokenEnv, env: this.env, ...extra }
  }

  // 某些 provider（Gitee/AtomGit）的 API 只接受 query token。这里用占位符构造带
  // access_token 的 URL；真实 token 在 request 内部注入，URL 字符串永远不含明文。
  authenticatedPath(pathname, params = {}) {
    return `${pathname}?${tokenQuery(params)}`
  }

  // 探测用户/组织端点的模板：各 provider 只需给出两个 URL 及可选 headers。
  // 结果视为「待验证信号」：先按响应 type 字段判型，再用端点存在性判型。
  async probeUserAndOrg(userUrl, orgUrl, headers = {}) {
    const userProbe = await this.probe(userUrl, { headers })
    const fromType = ownerTypeFromUserType(userProbe && userProbe.json)
    if (fromType) return fromType
    const orgProbe = await this.probe(orgUrl, { headers })
    return ownerTypeFromProbe(this.exists(userProbe), this.exists(orgProbe))
  }

  // 每个 provider 覆盖这里给出检测方式：默认按 owner 名称启发式，不写死具体 owner。
  // 返回 'user' / 'org' / ''（表示只能回退）。
  async detectOwnerType() {
    return ''
  }

  // 探测某个 URL。返回 { status, json } 或 null（网络错误）。
  // 401/403 视为「存在但无权访问」：json 通常没有，但 HTTP 语义说明资源存在。
  async probe(url, options = {}) {
    const result = await this.request(url, this.authOptions({ expectJson: true, ...options })).then(
      json => ({ status: 200, json }),
      error => {
        const status = error && error.status
        if (status === 401 || status === 403) return { status, json: null }
        if (status === 404) return { status, json: null }
        if (status) return { status, json: null }
        return null // 网络错误等，无法判断
      }
    )
    return result
  }

  // status 判断用户/组织是否存在：200/401/403 视为存在，404 视为不存在，其它视为无法判断。
  exists(probe) {
    if (!probe) return null
    if (probe.status === 200 || probe.status === 401 || probe.status === 403) return true
    if (probe.status === 404) return false
    return null
  }

  async isOrganization(owner, ownerType) {
    const explicit = explicitOwnerType(ownerType)
    if (explicit) return explicit === 'org'

    const key = String(owner || '')
    if (this._ownerTypeCache.has(key)) return this._ownerTypeCache.get(key) === 'org'

    const detected = await this.detectOwnerType(owner).catch(() => '')
    const resolved = explicitOwnerType(detected) || this.guessIsOrganization(owner)
    const result = resolved === 'org'
    this._ownerTypeCache.set(key, result ? 'org' : 'user')
    return result
  }

  // 最终回退：无法探测时按 owner 名称启发式判断。
  guessIsOrganization(owner) {
    return String(owner || '').includes('/')
  }

  normalizeRepositoryLookupError(error, url) {
    if (error && error.status === 404 && error.method === 'GET' && this.isRepositoryLookupResponse(error.body || '')) {
      return new RepositoryNotFoundError(url, error.body || '')
    }
    return error
  }

  isRepositoryLookupResponse() {
    return true
  }

  async checkRepository() {
    throw new MirrorError(`${this.constructor.name} does not support repository lookup`)
  }

  // 通用「仓库不存在则创建」流程：checkRepository 由各 provider 实现，
  // 404 的「不存在」语义由 isRepositoryLookupResponse 判定后统一归一化。
  async ensureRepository({ owner, repository, visibility = 'private', ownerType } = {}) {
    await this.checkRepository({ owner, repository }).catch(async error => {
      if (!(error instanceof RepositoryNotFoundError)) throw error
      await this.createRepository({ owner, repository, visibility, ownerType })
    })
  }

  authHeaders() {
    return {}
  }

  apiUrl(pathname) {
    return `https://${this.host}${pathname}`
  }
}

module.exports = { BaseProvider, authPlaceholder }
