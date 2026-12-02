const { HttpError, MirrorError } = require('./errors')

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

async function request(url, { method = 'GET', headers = {}, body, timeoutMs = MANAGE_REQUEST_TIMEOUT_MS, expectJson = true } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let response

  try {
    response = await fetch(url, {
      method,
      headers: { accept: 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal
    })
  } catch (error) {
    clearTimeout(timer)
    throw new MirrorError(`request failed: ${method} ${url}: ${error.message}`)
  }
  clearTimeout(timer)

  const text = await response.text()
  if (!response.ok) throw new HttpError(response.status, url, text, method)

  if (!expectJson) return text
  const json = parseBody(text)
  if (!json) throw new MirrorError(`invalid JSON response from ${url}`)
  return json
}

module.exports = { request, MANAGE_REQUEST_TIMEOUT_MS }
