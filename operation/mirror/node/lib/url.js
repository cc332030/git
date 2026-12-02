const { MirrorError } = require('./errors')

function parseGitUrl(raw) {
  if (!raw || typeof raw !== 'string') return null

  if (raw.startsWith('https://')) {
    const tail = raw.slice('https://'.length)
    const slash = tail.indexOf('/')
    const host = slash === -1 ? tail : tail.slice(0, slash)
    const rest = slash === -1 ? '' : tail.slice(slash + 1)
    if (!host) return null
    const parts = rest.replace(/\.git$/, '').split('/').filter(Boolean)
    if (parts.length === 0) return null
    return { scheme: 'https', host: host.toLowerCase(), owner: parts[0], repository: parts.slice(1).join('/') }
  }

  if (raw.startsWith('git@')) {
    const tail = raw.slice('git@'.length)
    const colon = tail.indexOf(':')
    const host = colon === -1 ? tail : tail.slice(0, colon)
    const rest = colon === -1 ? '' : tail.slice(colon + 1)
    if (!host) return null
    const parts = rest.replace(/\.git$/, '').split('/').filter(Boolean)
    if (parts.length === 0) return null
    return { scheme: 'ssh', host: host.toLowerCase(), owner: parts[0], repository: parts.slice(1).join('/') }
  }

  return null
}

function destinationUrl({ scheme, host, owner, repository }) {
  if (scheme === 'https') return `https://${host}/${owner}/${repository}.git`
  return `git@${host}:${owner}/${repository}.git`
}

function parseDestination(item, defaults = {}) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw new MirrorError('each DESTINATIONS item must be an object')
  }

  const allowed = new Set(['host', 'tokenEnv', 'manageTokenEnv', 'owner', 'repository', 'ownerEnv', 'repositoryEnv', 'ownerType'])
  for (const key of Object.keys(item)) {
    if (!allowed.has(key)) throw new MirrorError(`unsupported destination field: ${key}`)
  }

  const target = item.host
  if (typeof target !== 'string' || !target) {
    throw new MirrorError('destination.host is required and must be a string')
  }

  const tokenVar = optionalString(item, 'tokenEnv')
  const manageTokenEnv = optionalString(item, 'manageTokenEnv')
  const owner = optionalString(item, 'owner')
  const repository = optionalString(item, 'repository')
  const ownerEnv = optionalString(item, 'ownerEnv')
  const repositoryEnv = optionalString(item, 'repositoryEnv')
  const ownerType = parseOwnerType(item, 'ownerType')

  const overrides = {}
  if (owner) overrides.owner = owner
  if (repository) overrides.repository = repository
  if (ownerEnv) overrides.ownerEnv = ownerEnv
  if (repositoryEnv) overrides.repositoryEnv = repositoryEnv
  if (tokenVar) overrides.tokenVar = tokenVar
  if (manageTokenEnv) overrides.manageTokenEnv = manageTokenEnv
  if (ownerType) overrides.ownerType = ownerType

  const parsed = parseDestinationTarget(target, { ...defaults, ...overrides }, {
    tokenVar,
    manageTokenEnv,
    ownerEnv,
    repositoryEnv,
    ownerType,
    raw: JSON.stringify(item)
  })

  return { ...parsed, ...overrides }
}

function optionalString(object, key) {
  const value = object[key]
  if (value === undefined) return ''
  if (typeof value !== 'string' || !value) {
    throw new MirrorError(`destination.${key} must be a non-empty string when set`)
  }
  return value
}

function parseOwnerType(object, key) {
  const value = object[key]
  if (value === undefined || value === '') return ''
  if (typeof value !== 'string' || !['user', 'org'].includes(value.toLowerCase())) {
    throw new MirrorError(`destination.${key} must be 'user' or 'org' when set`)
  }
  return value.toLowerCase()
}

function isEnvName(name) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)
}

function parseDestinationTarget(target, defaults = {}, meta = {}) {
  const objectForm = Boolean(meta.raw && meta.raw.startsWith('{'))

  if (target.startsWith('https://')) {
    const tokenVar = meta.tokenVar || defaults.tokenVar || ''
    if (!tokenVar || (objectForm && !validateEnvName(tokenVar, target))) {
      throw new MirrorError(`https destination requires token env name: ${meta.raw || target}`)
    }
    const manageTokenEnv = meta.manageTokenEnv || defaults.manageTokenEnv || ''
    if (manageTokenEnv && objectForm) validateEnvName(manageTokenEnv, target, 'manage token env name')

    const tail = target.slice('https://'.length)
    const slash = tail.indexOf('/')
    const host = slash === -1 ? tail : tail.slice(0, slash)
    const ownerPart = slash === -1 ? '' : tail.slice(slash + 1)
    if (!host) throw new MirrorError(`invalid destination: ${meta.raw || target}`)
    if (ownerPart.includes('/') || ownerPart.endsWith('.git')) {
      throw new MirrorError(`full repository URL is not supported: ${meta.raw || target}; use https://host or https://host/owner`)
    }

    return {
      scheme: 'https',
      host: host.toLowerCase(),
      owner: ownerPart || defaults.owner || '',
      repository: defaults.repository || '',
      tokenVar,
      manageTokenEnv: meta.manageTokenEnv || defaults.manageTokenEnv || '',
      ownerEnv: meta.ownerEnv || defaults.ownerEnv || '',
      repositoryEnv: meta.repositoryEnv || defaults.repositoryEnv || '',
      ownerType: meta.ownerType || defaults.ownerType || '',
      raw: meta.raw || target
    }
  }

  if (target.startsWith('git@')) {
    if (meta.tokenVar) throw new MirrorError(`ssh destination must not specify token env name: ${meta.raw || target}`)
    if (meta.manageTokenEnv) throw new MirrorError(`ssh destination must not specify manage token env name: ${meta.raw || target}`)
    if (meta.ownerEnv) validateEnvName(meta.ownerEnv, target, 'owner env name')
    if (meta.repositoryEnv) validateEnvName(meta.repositoryEnv, target, 'repository env name')

    const tail = target.slice('git@'.length)
    const colon = tail.indexOf(':')
    const host = colon === -1 ? tail : tail.slice(0, colon)
    const ownerPart = colon === -1 ? '' : tail.slice(colon + 1)
    if (!host) throw new MirrorError(`invalid destination: ${meta.raw || target}`)
    if (ownerPart && (ownerPart.includes('/') || ownerPart.endsWith('.git'))) {
      throw new MirrorError(`full repository URL is not supported: ${meta.raw || target}; use git@host or git@host:owner`)
    }

    return {
      scheme: 'ssh',
      host: host.toLowerCase(),
      owner: ownerPart || defaults.owner || '',
      repository: defaults.repository || '',
      ownerEnv: meta.ownerEnv || defaults.ownerEnv || '',
      repositoryEnv: meta.repositoryEnv || defaults.repositoryEnv || '',
      ownerType: meta.ownerType || defaults.ownerType || '',
      raw: meta.raw || target
    }
  }

  throw new MirrorError(`destination must include protocol: ${meta.raw || target}`)
}

function validateEnvName(name, target, label = 'token env name') {
  if (!name || !isEnvName(name)) {
    throw new MirrorError(`invalid ${label} for ${target}: ${name}`)
  }
  return name
}

module.exports = { parseGitUrl, destinationUrl, parseDestination }
