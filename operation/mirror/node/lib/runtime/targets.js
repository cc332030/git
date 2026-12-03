const { MirrorError } = require('../errors')
const { env } = require('./context')

function throwEnvMissing(name) {
  throw new MirrorError(`environment variable ${name} is required by DESTINATIONS`)
}

// 把 DESTINATIONS 的每条配置解析为完整目标：补齐 owner/repository，
// 并对 HTTPS 目标校验管理 token 环境变量名存在。
function resolveTargets({ readDestinations, parseDestination, defaults }) {
  return readDestinations(process.env).map(item => {
    const target = parseDestination(item, defaults)
    const owner = target.ownerEnv
      ? env(target.ownerEnv) || throwEnvMissing(target.ownerEnv)
      : (target.owner || defaults.owner)
    const repository = target.repositoryEnv
      ? env(target.repositoryEnv) || throwEnvMissing(target.repositoryEnv)
      : (target.repository || defaults.repository)
    if (!owner || !repository) throw new MirrorError('unable to determine OWNER/REPOSITORY')
    return { ...target, owner, repository }
  })
}

// 管理 token 环境变量名：优先目标显式声明，未配置时回退到该目标自身的 tokenEnv。
function resolveManageTokenEnv(target) {
  const manageTokenEnv = target.manageTokenEnv || target.tokenVar
  if (!manageTokenEnv) throwEnvMissing(manageTokenEnv)
  return manageTokenEnv
}

module.exports = { resolveTargets, resolveManageTokenEnv }
