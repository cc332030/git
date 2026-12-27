const { mergeOptions, mergeArgs } = require('./merge')
const { env: readEnv } = require('./context')
const { sanitizeRemoteName } = require('./remote-name')
const { parseGitUrl } = require('../url')

// 同步源顺序：先当前仓库，再按 DESTINATIONS 配置顺序去重。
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

function fetchRemoteArgs(url, branch, options = {}) {
  const depth = (options.readEnv || readEnv)('MIRROR_FETCH_DEPTH')
  const args = ['fetch', '--no-tags', '--quiet']
  if (depth) args.push('--depth', depth)
  args.push(url, `+refs/heads/${branch}:${upstreamRef(url, branch)}`)
  return args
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

function cloneArgs(url, dir) {
  // 不指定 --branch：CNB 等平台的部分仓库没有名为 HEAD 的远端分支，检出远端默认分支即可。
  return ['clone', '--quiet', '--no-single-branch', url, dir]
}

function headArgs(args = []) {
  return [...args, 'rev-parse', 'HEAD']
}

// 按配置顺序，在独立工作区里逐个源 clone、fetch 各源并合并到该源，
// 全部更新完成后再统一推送。单个源失败记 ERROR 并计入 failed，不中断其它源。
function mergeIdentity(env, git) {
  const name = git(['config', 'user.name'], { allowFailure: true }) || env('MIRROR_MERGE_USER_NAME') || env('GIT_COMMITTER_NAME') || 'mirror'
  const email = git(['config', 'user.email'], { allowFailure: true }) || env('MIRROR_MERGE_USER_EMAIL') || env('GIT_COMMITTER_EMAIL') || 'mirror@git.com'
  return { name, email }
}

function updateRemotes({ remotes, branch, git, env = readEnv, log = () => {}, logError = () => {}, workspace = '', repoDir, ensureWorkspace }) {
  const options = mergeOptions(env)
  const user = mergeIdentity(env, git)
  const failed = []
  const updated = []
  const dirs = new Map()

  ensureWorkspace(workspace)
  const snapshots = remotes.map(remote => {
    const dir = repoDir(workspace, remote.url)
    dirs.set(remote.url, dir)
    return { dir, url: remote.url, label: remote.label || remote.name, head: git(headArgs(['-C', dir]), { allowFailure: true }) }
  })

  let updateFailed = false
  for (const remote of remotes) {
    const label = remote.label || remote.name
    const dir = dirs.get(remote.url)
    // 前一个源更新失败时，其余源只更新本地副本；仍在失败的源上执行 merge 会
    // 触发歧义参数错误，且可能产生不同的合并结果，无法收敛到一致状态。
    if (updateFailed) {
      git(cloneArgs(remote.url, dir))
      continue
    }
    try {
      git(cloneArgs(remote.url, dir))
      for (const other of remotes) {
        if (other.url === remote.url) continue
        const ref = upstreamRef(other.url, branch)
        git(['-C', dir, ...fetchRemoteArgs(other.url, branch, { readEnv: env })])
        const otherHead = git(['-C', dir, ...revParseRef(ref)], { allowFailure: true })
        if (!otherHead) {
          log(`SKIP MERGE: ${label} <- ${other.label || other.name} has no ${branch}`)
          continue
        }
        if (!env('MIRROR_FETCH_DEPTH')) {
          const base = git(['-C', dir, 'merge-base', 'HEAD', ref], { allowFailure: true })
          if (base === otherHead) {
            log(`UP TO DATE: ${label} <- ${other.label || other.name}`)
            continue
          }
        }
        git(['-C', dir, ...mergeArgs(ref, options, user)])
        log(`MERGED INTO: ${label} <- ${other.label || other.name}`)
      }
      updated.push(label)
    } catch (error) {
      logError(`update ${label} failed, skip this source`, error)
      git(['-C', dir, 'merge', '--abort'], { allowFailure: true })
      failed.push(label)
      updateFailed = true
    }
  }

  return { updated, failed, snapshots, dirs, initialHeads: new Map(snapshots.map(item => [item.url, item.head])) }
}

module.exports = { syncRemotes, remoteLabel, fetchArgs, fetchRemoteArgs, revParseHead, revParseRef, upstreamRef, cloneArgs, headArgs, updateRemotes }
