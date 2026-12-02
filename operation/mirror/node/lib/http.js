const { HttpError, MirrorError } = require('./errors')

function parseBody(text) {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

async function request(url, { method = 'GET', headers = {}, body, timeoutMs = 10000, expectJson = true } = {}) {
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

module.exports = { request }
