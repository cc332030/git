const assert = require('node:assert/strict')
const GiteeProvider = require('../../operation/mirror/node/lib/providers/gitee')
const { HttpError, RepositoryNotFoundError } = require('../../operation/mirror/node/lib/errors')

const env = () => ''
const repoUrl = 'https://gitee.com/api/v5/repos/c332030/agent'

function makeProvider(request) {
  return new GiteeProvider({ host: 'gitee.com', env, request, tokenEnv: 'GITEE_TOKEN', version: 'v5' })
}

async function run() {
  // Gitee 对不存在的仓库返回 404 + {"message":"Not Found Project"}，
  // 应规范为 RepositoryNotFoundError，让 mirror 按「跳过该目标」处理，而不是计入失败。
  const missing = makeProvider(async () => {
    throw new HttpError(404, repoUrl, '{"message":"Not Found Project"}', 'GET')
  })
  await assert.rejects(
    () => missing.checkRepository({ owner: 'c332030', repository: 'agent' }),
    error => error instanceof RepositoryNotFoundError
  )

  // 其它语义的 404 不应被误判为仓库不存在。
  const other = makeProvider(async () => {
    throw new HttpError(404, repoUrl, '{"message":"bad request"}', 'GET')
  })
  await assert.rejects(
    () => other.checkRepository({ owner: 'c332030', repository: 'agent' }),
    error => error instanceof HttpError && !(error instanceof RepositoryNotFoundError)
  )

  console.log('gitee provider checkRepository: ok')
}

run().catch(error => {
  console.error(error)
  process.exit(1)
})
