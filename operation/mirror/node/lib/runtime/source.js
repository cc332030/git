const { MirrorError } = require('../errors')
const { env, firstEnv } = require('./context')

// 源仓库：优先显式 SOURCE，否则取 origin remote；解析失败给出可操作错误。
function resolveSource({ parseGitUrl, git, log = () => {} }) {
  const source = firstEnv(['SOURCE', 'CNB_REPO_URL_HTTPS']) || git(['remote', 'get-url', 'origin'], { allowFailure: true })
  if (!source) throw new MirrorError('SOURCE is empty, please set SOURCE / CNB_REPO_URL_HTTPS or origin remote')
  log(`SOURCE: ${source}`)

  const parsed = parseGitUrl(source)
  if (!parsed) throw new MirrorError(`unsupported SOURCE format: ${source}`)
  return parsed
}

module.exports = { resolveSource }
