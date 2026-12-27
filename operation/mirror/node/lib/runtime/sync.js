const { mergeOptions, mergeArgs } = require('./merge')
const { env: readEnv } = require('./context')
const { sanitizeRemoteName } = require('./remote-name')
const { parseGitUrl } = require('../url')

// 上游源顺序：先 SOURCE（当前仓库），再从 DESTINATIONS 读取其它源。
// https 目标使用 credential helper 提供的 token；ssh 目标依赖调用方私钥。
function syncRemotes({ source, targets, destinationUrl }) {
  const remotes = new Map()
  const add = (name, url) => {
    if (url && !remotes.has(url)) remotes.set(url, name)
  }
  add('source', destinationUrl(source))
  targets.forEach((target, index) => {
    add(`target-${index}`, destinationUrl(target))
  })
  return [...remotes].map(([url, name]) => ({ name, url, label: remoteLabel(url), isSource: name === 'source' }))
}

// 保留 lib/runtime 单职责拆分：URL 解析集中在 lib/url.js，这里只做展示文案。
function remoteLabel(url) {
  const repo = parseGitUrl(url)
  return repo ? `${repo.host}/${repo.owner}/${repo.repository}` : String(url || '')
}

function fetchArgs(url, branch) {
  return ['fetch', '--no-tags', '--quiet', url, `+refs/heads/${branch}:${upstreamRef(url, branch)}`]
}

function revParseHead() {
  return ['rev-parse', 'HEAD']
}

function revParseRef(ref) {
  return ['rev-parse', '--verify', ref]
}

function upstreamRef(url, branch) {
  return `refs/remotes/${sanitizeRemoteName(url)}/${branch}`
}

// 对每个源先 fetch 再合并：只有远端包含本地缺失的提交才产生合并提交。
// 任一源 fetch/merge 失败都记 error 并计入 failed；合并冲突时中止当前 merge 以保持工作区干净。
function mergeRemoteUpdates({ remotes, branch, git, env = readEnv, log = () => {}, logError = () => {}, result = null }) {
  const options = mergeOptions(env)
  const name = git(['config', 'user.name'], { allowFailure: true })
  const email = git(['config', 'user.email'], { allowFailure: true })
  const user = name && email ? { name, email } : null
  const startHead = git(revParseHead(), { allowFailure: true })
  const merged = []
  const failed = []
  let sourceHead = startHead

  for (const remote of remotes) {
    // 当前源已合并其它源更新时，本轮只推当前源；推送触发的新同步会继续分发到其它目标。
    if (result && result.sourceMergedOtherUpdates) break
    const label = remote.label || remote.name
    const ref = upstreamRef(remote.url, branch)
    try {
      git(fetchArgs(remote.url, branch))
      const remoteHead = git(revParseRef(ref), { allowFailure: true })
      if (!remoteHead) {
        log(`SKIP MERGE: ${label} has no ${branch}`)
        continue
      }
      if (remote.isSource && remoteHead === sourceHead) {
        log(`UP TO DATE: ${label} (source HEAD unchanged)`)
        continue
      }
      const base = git(['merge-base', 'HEAD', ref], { allowFailure: true })
      if (base === remoteHead) {
        log(`UP TO DATE: ${label}`)
        if (remote.isSource) sourceHead = remoteHead
        continue
      }
      git(mergeArgs(ref, options, user))
      log(`MERGED FROM: ${label}`)
      merged.push(label)
      if (remote.isSource) {
        sourceHead = remoteHead
        if (result) result.sourceMergedOtherUpdates = true
      }
    } catch (error) {
      logError(`merge from ${label} failed, skip this source`, error)
      git(['merge', '--abort'], { allowFailure: true })
      failed.push(label)
    }
  }

  const finalHead = git(revParseHead(), { allowFailure: true })
  return { startHead, finalHead, merged, failed }
}

module.exports = { syncRemotes, remoteLabel, fetchArgs, revParseHead, revParseRef, upstreamRef, mergeRemoteUpdates }
