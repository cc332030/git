const { execFileSync } = require('child_process')

// git push / pull 等数据操作走 git CLI，可能传输大量对象，给 1 分钟超时。
const DATA_OPERATION_TIMEOUT_MS = 60_000

function git(args, { allowFailure = false, timeoutMs = DATA_OPERATION_TIMEOUT_MS } = {}) {
  try {
    return execFileSync('git', args, {
      encoding: 'utf8',
      timeout: timeoutMs,
      stdio: ['ignore', 'pipe', allowFailure ? 'ignore' : 'inherit']
    }).trim()
  } catch (error) {
    // 默认让调用方处理失败，避免一个目标失败直接终止整个进程；
    // allowFailure 时返回空串，仅用于「取信息」类命令。
    if (allowFailure) return ''
    throw error
  }
}

module.exports = { git, DATA_OPERATION_TIMEOUT_MS }
