const { execFileSync } = require('node:child_process')

// git push / pull 等数据操作走 git CLI，可能传输大量对象，公网推送默认给 5 分钟。
// 可由 MIRROR_GIT_TIMEOUT_MS 或单次 timeoutMs 覆盖。
const DEFAULT_DATA_OPERATION_TIMEOUT_MS = 300_000

function dataOperationTimeoutMs(env = name => process.env[name] || '') {
  const raw = env('MIRROR_GIT_TIMEOUT_MS')
  if (!raw) return DEFAULT_DATA_OPERATION_TIMEOUT_MS
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_DATA_OPERATION_TIMEOUT_MS
}

function git(args, { allowFailure = false, timeoutMs, env = name => process.env[name] || '' } = {}) {
  try {
    return execFileSync('git', args, {
      encoding: 'utf8',
      timeout: timeoutMs ?? dataOperationTimeoutMs(env),
      stdio: ['ignore', 'pipe', allowFailure ? 'ignore' : 'inherit']
    }).trim()
  } catch (error) {
    // 默认让调用方处理失败，避免一个目标失败直接终止整个进程；
    // allowFailure 时返回空串，仅用于「取信息」类命令。
    if (allowFailure) return ''
    throw error
  }
}

module.exports = { git, DEFAULT_DATA_OPERATION_TIMEOUT_MS, dataOperationTimeoutMs }
