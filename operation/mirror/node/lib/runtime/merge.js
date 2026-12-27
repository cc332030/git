const { MirrorError } = require('../errors')
const { truthy } = require('./context')

const DEFAULT_MERGE_OPTIONS = {
  allowUnrelatedHistories: false,
  strategy: '',
  message: 'Merge remote changes before mirror sync'
}

function mergeOptions(envReader = name => process.env[name] || '') {
  const raw = envReader('MIRROR_MERGE_OPTIONS')
  if (!raw) return { ...DEFAULT_MERGE_OPTIONS }
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('object expected')
    return {
      allowUnrelatedHistories: truthy(String(parsed.allowUnrelatedHistories ?? false), false),
      strategy: typeof parsed.strategy === 'string' ? parsed.strategy : '',
      message: typeof parsed.message === 'string' && parsed.message ? parsed.message : DEFAULT_MERGE_OPTIONS.message
    }
  } catch {
    throw new MirrorError(`invalid MIRROR_MERGE_OPTIONS: ${raw}`)
  }
}

const DEFAULT_MERGE_IDENTITY = { name: 'mirror', email: 'mirror@git.com' }

// git -c 必须位于子命令之前；先构造配置再追加 merge 参数。
// 合并提交必须有身份，CI 工作区往往没有全局 git config，因此始终注入 -c 覆盖。
function mergeArgs(ref, options = {}, user = DEFAULT_MERGE_IDENTITY) {
  const identity = user && user.name && user.email ? user : DEFAULT_MERGE_IDENTITY
  const config = ['-c', `user.name=${identity.name}`, '-c', `user.email=${identity.email}`]
  const args = [...config, 'merge', '--no-edit']
  if (options.allowUnrelatedHistories) args.push('--allow-unrelated-histories')
  if (options.strategy) args.push('-s', options.strategy)
  args.push('-m', options.message || DEFAULT_MERGE_OPTIONS.message, ref)
  return args
}

module.exports = { mergeOptions, mergeArgs, DEFAULT_MERGE_OPTIONS, DEFAULT_MERGE_IDENTITY }
