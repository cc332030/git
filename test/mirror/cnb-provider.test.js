const assert = require('node:assert/strict')
const CnbProvider = require('../../operation/mirror/node/lib/providers/cnb')
const { HttpError, RepositoryNotFoundError, MirrorError } = require('../../operation/mirror/node/lib/errors')

const env = () => ''
const notFoundBody = '{"errcode":5,"errmsg":"Resource not found."}'

function makeProvider(request) {
  return new CnbProvider({ host: 'cnb.build', env, request, token: 'test-token', version: 'v1' })
}

async function run() {
  // CNB 仓库查询返回「资源不存在」的 404，应规范为 RepositoryNotFoundError，
  // 这样 ENSURE_REPOSITORY 才会触发自动创建。
  const notFound = makeProvider(async () => {
    throw new HttpError(404, 'https://api.cnb.build/c332030/git', notFoundBody, 'GET')
  })
  await assert.rejects(
    () => notFound.checkRepository({ owner: 'c332030', repository: 'git' }),
    RepositoryNotFoundError
  )

  // 非「不存在」语义的 404（如 API 路由变更）不应被误判为仓库不存在。
  const other404 = makeProvider(async () => {
    throw new HttpError(404, 'https://api.cnb.build/c332030/git', '{"errcode":1,"errmsg":"bad request"}', 'GET')
  })
  await assert.rejects(
    () => other404.checkRepository({ owner: 'c332030', repository: 'git' }),
    error => error instanceof HttpError && !(error instanceof RepositoryNotFoundError)
  )

  // 仓库存在（返回 JSON）时不应抛错。
  const exists = makeProvider(async () => '{"slug":"c332030/git"}')
  await exists.checkRepository({ owner: 'c332030', repository: 'git' })

  // 非 404 错误（如 500）应原样透传。
  const serverError = makeProvider(async () => {
    throw new HttpError(500, 'https://api.cnb.build/c332030/git', 'oops', 'GET')
  })
  await assert.rejects(
    () => serverError.checkRepository({ owner: 'c332030', repository: 'git' }),
    error => error instanceof HttpError && error.status === 500
  )

  console.log('cnb provider checkRepository: ok')
}

run().catch(error => {
  console.error(error)
  process.exit(1)
})
