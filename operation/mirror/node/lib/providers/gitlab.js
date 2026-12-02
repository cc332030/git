const { BaseProvider } = require('../base-provider')
const { MirrorError, RepositoryNotFoundError } = require('../errors')
const { ownerTypeFromProbe } = require('../owner-type')
const { TOKEN_PLACEHOLDER } = require('../runtime/credentials')

class GitlabProvider extends BaseProvider {
  constructor(options) {
    super(options)
    this.version = options.version || 'v4'
  }

  apiUrl(pathname) {
    return `https://${this.host}/api/v4${pathname}`
  }

  authHeaders() {
    return { 'private-token': TOKEN_PLACEHOLDER }
  }

  isRepositoryLookupResponse(body) {
    if (!body) return true
    try {
      const json = JSON.parse(body)
      return json && typeof json.message === 'string' && json.message.toLowerCase().includes('404')
    } catch {
      return false
    }
  }

  // 按 GitLab API 探测 owner 类型：用户列表 vs 组详情。
  async detectOwnerType(owner) {
    const name = encodeURIComponent(owner)
    const [userProbe, orgProbe] = await Promise.all([
      this.probe(this.apiUrl(`/users?username=${name}`), { headers: this.authHeaders() }),
      this.probe(this.apiUrl(`/groups/${name}`), { headers: this.authHeaders() })
    ])
    const userExists = userProbe && Array.isArray(userProbe.json) ? userProbe.json.length > 0 : null
    return ownerTypeFromProbe(userExists === null ? this.exists(userProbe) : userExists, this.exists(orgProbe))
  }

  async checkRepository({ owner, repository }) {
    if (this.version !== 'v4') throw new MirrorError(`unsupported GitLab API version: ${this.version}`)

    const path = encodeURIComponent(`${owner}/${repository}`)
    const url = this.apiUrl(`/projects/${path}`)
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

  // GitLab 的 POST /projects 只接受 namespace_id（数字 ID），不接受 namespace 名称。
  // 组织目标需先用完整路径查到 group id；查不到则抛出，避免建到错误的命名空间。
  async resolveNamespaceId(owner) {
    const path = encodeURIComponent(owner)
    const result = await this.request(this.apiUrl(`/groups/${path}`), this.authOptions({
      headers: this.authHeaders()
    }))
    if (!result || !result.id) {
      throw new MirrorError(`unable to resolve GitLab namespace id for ${owner}`)
    }
    return result.id
  }

  async createRepository({ owner, repository, visibility = 'private', ownerType } = {}) {
    if (this.version !== 'v4') throw new MirrorError(`unsupported GitLab API version: ${this.version}`)

    const isOrg = await this.isOrganization(owner, ownerType)
    const namespaceId = isOrg ? await this.resolveNamespaceId(owner) : ''
    await this.request(this.apiUrl('/projects'), this.authOptions({
      method: 'POST',
      headers: { ...this.authHeaders(), 'content-type': 'application/json' },
      body: {
        name: repository,
        ...(namespaceId ? { namespace_id: namespaceId } : {}),
        visibility: visibility === 'private' ? 'private' : 'public'
      }
    }))
  }
}

module.exports = GitlabProvider
