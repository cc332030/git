const { HttpError, MirrorError } = require('./errors')
const { TOKEN_PLACEHOLDER, resolveToken } = require('./runtime/credentials')

// HTTP 调用只用于各 provider 的管理 API（探测 owner、检查仓库是否存在）。
// 管理接口应快速响应，超时过长会让失败的 API 拖住同步；统一默认 3s，可由调用方显式覆盖。
const MANAGE_REQUEST_TIMEOUT_MS = 3000

function parseBody(text) {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

// 结构化注入：url/headers/body 里只允许出现占位符，真实 token 在 fetch 调用瞬间
// 从环境变量读取并替换。请求对象与日志里只有占位符或变量名，不会有明文 token。
function bindRequest(url, options, env) {
  const tokenEnv = options.tokenEnv || ''
  const headers = { ...options.headers }
  let body = options.body

  const inject = text => {
    if (!tokenEnv || typeof text !== 'string' || !text.includes(TOKEN_PLACEHOLDER)) return text
    return text.split(TOKEN_PLACEHOLDER).join(resolveToken(env, tokenEnv))
  }

  const boundUrl = inject(url)
  for (const key of Object.keys(headers)) {
    headers[key] = inject(headers[key])
  }
  if (body !== undefined && typeof body === 'object') {
    body = JSON.parse(inject(JSON.stringify(body)))
  }
  return { url: boundUrl, headers, body }
}

async function request(url, { method = 'GET', headers = {}, body, timeoutMs = MANAGE_REQUEST_TIMEOUT_MS, expectJson = true, tokenEnv = '', env = name => process.env[name] || '' } = {}) {
  const bound = bindRequest(url, { headers, body, tokenEnv }, env)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let response

  try {
    response = await fetch(bound.url, {
      method,
      headers: { accept: 'application/json', ...bound.headers },
      body: bound.body === undefined ? undefined : JSON.stringify(bound.body),
      signal: controller.signal
    })
  } catch (error) {
    clearTimeout(timer)
    throw new MirrorError(`request failed: ${method} ${url}: ${error.message}`)
  }
  clearTimeout(timer)

  const text = await response.text()
  // HttpError 传入的原始 url（含占位符）而非 bound.url，避免真实 token 进入错误对象。
  if (!response.ok) throw new HttpError(response.status, url, text, method)
  if (!expectJson) return text
  const json = parseBody(text)
  if (!json) throw new MirrorError(`invalid JSON response from ${url}`)
  return json
}

module.exports = { request, bindRequest, MANAGE_REQUEST_TIMEOUT_MS }
