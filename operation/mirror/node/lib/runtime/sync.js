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

function cloneArgs(url, dir, branch = '') {
  // 不指定 --branch：CNB 等平台的部分仓库没有名为 HEAD 的远端分支，检出远端默认分支即可。
  const args = ['clone', '--quiet', '--no-single-branch']
  if (branch) args.push('--branch', branch)
  return [...args, url, dir]
}

function headArgs(args = []) {
  return [...args, 'rev-parse', 'HEAD']
}

function mergeIdentity(env, git) {
  const name = git(['config', 'user.name'], { allowFailure: true }) || env('MIRROR_MERGE_USER_NAME') || env('GIT_COMMITTER_NAME') || 'mirror'
  const email = git(['config', 'user.email'], { allowFailure: true }) || env('MIRROR_MERGE_USER_EMAIL') || env('GIT_COMMITTER_EMAIL') || 'mirror@git.com'
  return { name, email }
}

// 只初始化一个本地仓库：依次换源 fetch + 合并事件分支，形成一致的合并结果；
// 每个源只做一次 fetch，因此不会重复输出 N×(N-1) 条 MERGED INTO / UP TO DATE。
// 单个源失败记 ERROR 并计入 failed，不中断其它源；后续推送阶段统一跳过。
function updateRemotes({ remotes, branch, git, env = readEnv, log = () => {}, logError = () => {}, workspace = '', repoDir, ensureWorkspace }) {
  const options = mergeOptions(env)
  const user = mergeIdentity(env, git)
  const failed = []
  ensureWorkspace(workspace)
  const dir = repoDir(workspace)

  const initialized = (() => {
    try {
      git(['init', '--quiet', dir])
      return true
    } catch (error) {
      logError(`update ${remotes[0]?.label || remotes[0]?.name} failed, skip this source`, error)
      failed.push(remotes[0]?.label || remotes[0]?.name)
      return false
    }
  })()

  if (initialized) {
    let mergeFailed = false
    for (const remote of remotes) {
      const label = remote.label || remote.name
      // 前一个源失败时，其余源只 fetch 一次以保证本地掌握全部远端，不再继续合并。
      // 这些 fetch 同属本轮更新，失败也计入 failed，避免汇总结果误导。
      if (mergeFailed) {
        try {
          git(['-C', dir, ...fetchRemoteArgs(remote.url, branch, { readEnv: env })])
        } catch (error) {
          logError(`update ${label} failed, skip this source`, error)
          failed.push(label)
        }
        continue
      }
      try {
        const ref = upstreamRef(remote.url, branch)
        git(['-C', dir, ...fetchRemoteArgs(remote.url, branch, { readEnv: env })])
        const remoteHead = git(['-C', dir, ...revParseRef(ref)], { allowFailure: true })
        if (!remoteHead) {
          log(`SKIP MERGE: ${label} has no ${branch}`)
          continue
        }
        const currentHead = git(['-C', dir, ...revParseHead()], { allowFailure: true })
        if (currentHead) {
          const base = env('MIRROR_FETCH_DEPTH') ? remoteHead : git(['-C', dir, 'merge-base', 'HEAD', ref], { allowFailure: true })
          if (base === remoteHead) {
            log(`UP TO DATE: ${label} (already merged)`)
            continue
          }
          git(['-C', dir, ...mergeArgs(ref, options, user)])
          log(`MERGED INTO: ${label}`)
        } else {
          git(['-C', dir, 'checkout', '--quiet', '--force', '-b', branch, remoteHead])
          log(`CHECKED OUT: ${label}`)
        }
      } catch (error) {
        logError(`update ${label} failed, skip this source`, error)
        git(['-C', dir, 'merge', '--abort'], { allowFailure: true })
        failed.push(label)
        mergeFailed = true
      }
    }
  }

  const head = git(headArgs(['-C', dir]), { allowFailure: true })
  return {
    updated: initialized && failed.length === 0 ? remotes.map(r => r.label || r.name) : [],
    failed,
    snapshots: [],
    dir,
    head
  }
}

module.exports = { syncRemotes, remoteLabel, fetchArgs, fetchRemoteArgs, revParseHead, revParseRef, upstreamRef, cloneArgs, headArgs, updateRemotes }
