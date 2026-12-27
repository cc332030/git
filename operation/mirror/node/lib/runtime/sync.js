const { mergeOptions, mergeArgs } = require('./merge')
const { env: readEnv } = require('./context')
const { sanitizeRemoteName } = require('./remote-name')

// 上游源：除了 SOURCE（当前仓库），还可从 DESTINATIONS 中读取更新。
// https 目标使用 credential helper 提供的 token；ssh 目标依赖调用方私钥。
function syncRemotes({ source, targets, destinationUrl }) {
  const remotes = new Map()
  const add = (name, url) => {
    if (url && !remotes.has(url)) remotes.set(url, name)
  }
  targets.forEach((target, index) => {
    add(`target-${index}`, destinationUrl(target))
  })
  add('source', destinationUrl(source))
  return [...remotes].map(([url, name]) => ({ name, url }))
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

// 对每个源先 fetch 再合并：只有远端有本地缺失的提交才产生合并提交。
// 任一源 fetch/merge 失败都记 error 并计入 failed；合并冲突时中止当前 merge 以保持工作区干净。
function mergeRemoteUpdates({ remotes, branch, git, env = readEnv, log = () => {}, logError = () => {} }) {
  const options = mergeOptions(env)
  const name = git(['config', 'user.name'], { allowFailure: true })
  const email = git(['config', 'user.email'], { allowFailure: true })
  const user = name && email ? { name, email } : null
  const startHead = git(revParseHead(), { allowFailure: true })
  const merged = []
  const failed = []

  for (const remote of remotes) {
    const ref = upstreamRef(remote.url, branch)
    try {
      git(fetchArgs(remote.url, branch))
      const remoteHead = git(revParseRef(ref), { allowFailure: true })
      if (!remoteHead) {
        log(`SKIP MERGE: ${remote.name} has no ${branch}`)
        continue
      }
      const base = git(['merge-base', 'HEAD', ref], { allowFailure: true })
      if (base === remoteHead) {
        log(`UP TO DATE: ${remote.name}`)
        continue
      }
      git(mergeArgs(ref, options, user))
      merged.push(remote.name)
    } catch (error) {
      logError(`merge from ${remote.name} failed, skip this source`, error)
      git(['merge', '--abort'], { allowFailure: true })
      failed.push(remote.name)
    }
  }

  const finalHead = git(revParseHead(), { allowFailure: true })
  return { startHead, finalHead, merged, failed }
}

module.exports = { syncRemotes, fetchArgs, revParseHead, revParseRef, upstreamRef, mergeRemoteUpdates }
