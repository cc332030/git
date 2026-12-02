const { MirrorError, RepositoryNotFoundError } = require('./errors')
const { explicitOwnerType, ownerTypeFromProbe, ownerTypeFromUserType } = require('./owner-type')

class BaseProvider {
  constructor({ host, env, request, token }) {
    this.host = host
    this.env = env
    this.request = request
    this.token = token
    this._ownerTypeCache = new Map()
  }

  // 自检：token 缺失时跳过 ensureRepository，避免在没有管理权限时中断纯 git push。
  canManage() {
    return Boolean(this.token)
  }

  // provider 名由 registry 写入实例，避免凭据/管理 token 反推 provider。
  get providerName() {
    return this.constructor.name.replace(/Provider$/, '').toLowerCase()
  }

  // 每个 provider 覆盖这里给出检测方式：默认按 owner 名称启发式，不写死具体 owner。
  // 返回 'user' / 'org' / ''（表示只能回退）。
  detectOwnerType() {
    return ''
  }

  // 探测某个 URL。返回 { status, json } 或 null（网络错误）。
  // 401/403 视为「存在但无权访问」：json 通常没有，但 HTTP 语义说明资源存在。
  async probe(url, headers = {}) {
    const result = await this.request(url, { expectJson: true, headers }).then(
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

  async ensureRepository() {
    throw new MirrorError(`${this.constructor.name} does not support repository management`)
  }

  authHeaders() {
    return {}
  }

  apiUrl(pathname) {
    return `https://${this.host}${pathname}`
  }
}

module.exports = { BaseProvider }
