// 错误详情输出：默认带上错误对象的退出状态、stdout/stderr 明细和堆栈，
// 便于排查 git push 失败这类只有一句 message 的问题。
const SENSITIVE_TEXT = [
  // git credential helper 的输出：password=<token>
  [/(password=)[^\s'"\\]+/gi, '$1<redacted>'],
  // https://<user>:<token>@host 形式的 URL 凭据
  [/(https:\/\/)[^/@\s]+@/gi, '$1<redacted>@']
]

// 只从环境变量里挑 token 类变量做精确值替换，避免短值误伤正常日志文本。
function tokenValues(env) {
  return Object.entries(env)
    .filter(([name, value]) => /token|secret|password|credential/i.test(name) && typeof value === 'string' && value.length >= 8)
    .map(([, value]) => value)
}

function redact(value, env = process.env) {
  if (typeof value !== 'string') return value
  let result = value
  for (const [pattern, replacement] of SENSITIVE_TEXT) {
    result = result.replace(pattern, replacement)
  }
  for (const token of tokenValues(env)) {
    result = result.split(token).join('<redacted>')
  }
  return result
}

function text(value) {
  if (value === undefined || value === null) return ''
  if (Buffer.isBuffer(value)) return value.toString('utf8')
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function detail(label, value, env) {
  const content = text(value).trim()
  if (!content) return ''
  return `\n    ${label}: ${redact(content, env)}`
}

// 生成不含 "ERROR: " 前缀的错误描述：标题 + 类型/状态 + stdout/stderr 明细 + 原始堆栈。
function describeError(error, env, seen = new Set()) {
  if (!error || typeof error !== 'object') {
    return redact(String(error), env)
  }
  // cause 链可能成环（A→B→A），只比对 error.cause !== error 挡不住多节点环。
  if (seen.has(error)) return '[Circular]'
  seen.add(error)

  const name = error.name && error.name !== 'Error' ? ` (${redact(error.name, env)})` : ''
  let message = redact(error.message || String(error), env) + name

  // execFileSync 等在 error 对象上带 status/signal；HTTP 错误带 status/method/url/body。
  if (error.status !== undefined) message += detail('status', error.status, env)
  if (error.signal) message += detail('signal', error.signal, env)
  if (error.killed) message += detail('killed', error.killed, env)
  if (error.code !== undefined && error.code !== error.status) message += detail('code', error.code, env)
  if (error.method) message += detail('method', error.method, env)
  if (error.url) message += detail('url', error.url, env)
  // git push 的 --porcelain 明细走 stdout，execFileSync 默认不会放进 message。
  message += detail('stdout', error.stdout, env)
  message += detail('stderr', error.stderr, env)
  if (error.body) message += detail('body', error.body, env)

  const stack = error.stack ? redact(String(error.stack), env) : ''
  if (stack) message += `\n${stack}`

  // error.cause 里常有底层信息（例如网络错误），递归带上但避免直接循环引用。
  if (error.cause && error.cause !== error) {
    message += `\n  cause: ${describeError(error.cause, env, seen)}`
  }
  return message
}

function formatError(error, env = process.env) {
  return `ERROR: ${describeError(error, env)}`
}

function logError(context, error) {
  console.error(`ERROR: ${context}: ${describeError(error, process.env)}`)
}

module.exports = { logError, formatError, redact }
