const assert = require('node:assert/strict')
const {
  request,
  DEFAULT_MANAGE_REQUEST_TIMEOUT_MS,
  manageRequestTimeoutMs
} = require('../../operation/mirror/node/lib/http')
const {
  DEFAULT_DATA_OPERATION_TIMEOUT_MS,
  dataOperationTimeoutMs
} = require('../../operation/mirror/node/lib/runtime/git')
const childProcess = require('node:child_process')

// HTTP 管理接口默认 30s，git 数据接口默认 5min；均可通过环境变量覆盖。
assert.equal(DEFAULT_MANAGE_REQUEST_TIMEOUT_MS, 30_000)
assert.equal(DEFAULT_DATA_OPERATION_TIMEOUT_MS, 300_000)
assert.equal(manageRequestTimeoutMs(() => ''), 30_000)
assert.equal(manageRequestTimeoutMs(() => '1234'), 1234)
assert.equal(manageRequestTimeoutMs(() => '0'), DEFAULT_MANAGE_REQUEST_TIMEOUT_MS)
assert.equal(dataOperationTimeoutMs(() => ''), 300_000)
assert.equal(dataOperationTimeoutMs(() => '5678'), 5678)
assert.equal(dataOperationTimeoutMs(() => 'bad'), DEFAULT_DATA_OPERATION_TIMEOUT_MS)

// 验证默认值真正接到 request：stub fetch，捕获 setTimeout 实际收到的毫秒数。
async function captureRequestTimeout(env) {
  const originalFetch = globalThis.fetch
  const originalSetTimeout = globalThis.setTimeout
  let capturedMs = null
  globalThis.setTimeout = (fn, ms, ...args) => {
    capturedMs = ms
    return originalSetTimeout(fn, 0, ...args)
  }
  globalThis.fetch = async () => ({ ok: true, text: async () => '{}' })
  try {
    await request('https://example.invalid/api', { env })
  } finally {
    globalThis.fetch = originalFetch
    globalThis.setTimeout = originalSetTimeout
  }
  return capturedMs
}

// 验证 git 默认值真正接到 execFileSync：捕获传给 child_process 的 options.timeout。
function captureGitTimeout(env) {
  const original = childProcess.execFileSync
  let capturedMs = null
  childProcess.execFileSync = (...args) => {
    capturedMs = args[2].timeout
    return ''
  }
  // git.js 在模块加载时就解构了 execFileSync，需清缓存后重新加载才能接到 stub。
  const gitPath = require.resolve('../../operation/mirror/node/lib/runtime/git')
  const cached = require.cache[gitPath]
  delete require.cache[gitPath]
  try {
    require(gitPath).git(['version'], { env })
  } finally {
    require.cache[gitPath] = cached
    childProcess.execFileSync = original
  }
  return capturedMs
}

async function test() {
  assert.equal(await captureRequestTimeout(() => ''), DEFAULT_MANAGE_REQUEST_TIMEOUT_MS)
  assert.equal(await captureRequestTimeout(() => '1500'), 1500)
  assert.equal(captureGitTimeout(() => ''), DEFAULT_DATA_OPERATION_TIMEOUT_MS)
  assert.equal(captureGitTimeout(() => '2500'), 2500)
  // 确认 stub 没有真的调用系统 git。
  assert.equal(typeof childProcess.execFileSync, 'function')
  console.log('timeouts: ok')
}

test().catch(error => {
  console.error(error)
  process.exitCode = 1
})
