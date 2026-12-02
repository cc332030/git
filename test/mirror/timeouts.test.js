const assert = require('node:assert/strict')
const { request, MANAGE_REQUEST_TIMEOUT_MS } = require('../../operation/mirror/node/lib/http')
const { DATA_OPERATION_TIMEOUT_MS } = require('../../operation/mirror/node/lib/runtime/git')

// HTTP 管理接口（owner 探测、仓库检查）默认 3s 超时。
assert.equal(MANAGE_REQUEST_TIMEOUT_MS, 3000)

// git push / pull 数据接口默认 1 分钟超时。
assert.equal(DATA_OPERATION_TIMEOUT_MS, 60_000)

// 验证默认值真正接到 request：stub fetch，捕获 setTimeout 实际收到的毫秒数。
// 不用源码字符串匹配，避免默认值改回 10000 时测试仍通过。
async function testManageTimeoutWiring() {
  const originalFetch = globalThis.fetch
  const originalSetTimeout = globalThis.setTimeout
  let capturedMs = null
  globalThis.setTimeout = (fn, ms, ...args) => {
    capturedMs = ms
    return originalSetTimeout(fn, 0, ...args)
  }
  globalThis.fetch = async () => ({ ok: true, text: async () => '{}' })
  try {
    await request('https://example.invalid/api')
  } finally {
    globalThis.fetch = originalFetch
    globalThis.setTimeout = originalSetTimeout
  }
  assert.equal(capturedMs, MANAGE_REQUEST_TIMEOUT_MS)
}

testManageTimeoutWiring().then(() => {
  console.log('timeouts: ok')
}).catch(error => {
  console.error(error)
  process.exitCode = 1
})
