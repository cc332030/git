const { execFileSync } = require('child_process')

function git(args, { allowFailure = false } = {}) {
  try {
    return execFileSync('git', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', allowFailure ? 'ignore' : 'inherit']
    }).trim()
  } catch (error) {
    // 默认让调用方处理失败，避免一个目标失败直接终止整个进程；
    // allowFailure 时返回空串，仅用于「取信息」类命令。
    if (allowFailure) return ''
    throw error
  }
}

module.exports = { git }
