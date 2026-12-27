#!/usr/bin/env node

// 纯本地模块化入口：所有依赖通过相对 require 从同目录树加载。
// 跨仓库 include 时由 cnb/mirror.yml 浅克隆完整源码执行本文件，
// 因此相对 require 始终落在真实本地文件上，无需 stdin/远程模块加载兼容层。
function loadDeps() {
  const errors = require('./lib/errors')
  const urls = require('./lib/url')
  const http = require('./lib/http')
  const registry = require('./lib/registry')
  const gitMod = require('./lib/runtime/git')
  const credentials = require('./lib/runtime/credentials')
  const hosts = require('./lib/runtime/hosts')
  const destinationsMod = require('./lib/runtime/destinations')
  const pushOptions = require('./lib/runtime/push-options')
  const logger = require('./lib/runtime/logger')
  const source = require('./lib/runtime/source')
  const branch = require('./lib/runtime/branch')
  const owner = require('./lib/runtime/owner')
  const targets = require('./lib/runtime/targets')
  const sync = require('./lib/runtime/sync')
  const { env, truthy } = require('./lib/runtime/context')
  return {
    MirrorError: errors.MirrorError,
    urls,
    request: http.request,
    registry,
    git: gitMod.git,
    credentials,
    hosts,
    readDestinations: destinationsMod.readDestinations,
    pushOptions,
    logError: logger.logError,
    source,
    branch,
    owner,
    targets,
    sync,
    env,
    truthy
  }
}

function run(deps) {
// 测试注入可只覆盖被 mock 的依赖；未覆盖的辅助模块回退到真实实现，
// 既保持既有用例的注入形状不变，也让生产路径无需重复声明每个模块。
const defaults = loadDeps()
deps = { ...defaults, ...deps }
const { env, truthy } = deps
const { destinationUrl } = deps.urls
const { request } = deps
const { detectProvider } = deps.registry
const { git } = deps
const { writeCredentials } = deps.credentials
const { writeHosts } = deps.hosts
const { logError, pushOptions } = deps
const { resolveSource } = deps.source
const { resolveBranch } = deps.branch
const { currentOwnerRepository } = deps.owner
const { resolveTargets, resolveManageTokenEnv } = deps.targets
const { syncRemotes, mergeRemoteUpdates } = deps.sync

const log = (...args) => console.log(...args)

async function syncTarget(target, branch) {
  log('')
  log(`DESTINATION: ${target.raw} (${target.scheme})`)

  const label = `${target.host}/${target.owner}/${target.repository}`
  try {
    if (target.scheme === 'https') {
      const manageTokenEnv = resolveManageTokenEnv(target)
      const provider = await detectProvider(target.host, { env, request, tokenEnv: manageTokenEnv })
      if (truthy(env('ENSURE_REPOSITORY'), true)) {
        await provider.ensureRepository({
          owner: target.owner,
          repository: target.repository,
          ownerType: target.ownerType,
          visibility: env('REPO_VISIBILITY') || 'private'
        })
      } else {
        await provider.checkRepository({ owner: target.owner, repository: target.repository, ownerType: target.ownerType })
      }
    }

    const destination = destinationUrl(target)
    writeHosts(target.host, env)
    const force = pushOptions.isForcePushBranch(branch) && truthy(env('FORCE_PUSH_DEV'), true)
    log(`PUSH FORCE: ${force}`)
    git(pushOptions.pushRefspec(branch, { destination, force }))
    if (truthy(env('PUSH_TAGS'), true)) {
      git(pushOptions.pushTagsArgs(destination, { force }))
    }
  } catch (error) {
    logError(`sync to ${label} failed, skip this target`, error)
    return false
  }
  return true
}

async function main() {
  const source = resolveSource({ parseGitUrl: deps.urls.parseGitUrl, git, log })
  const defaults = currentOwnerRepository(source)
  const currentBranch = resolveBranch({ git, log })
  const targets = resolveTargets({
    readDestinations: deps.readDestinations,
    parseDestination: deps.urls.parseDestination,
    defaults
  })

  writeCredentials(targets, env)

  let failed = 0
  const result = { merged: [], failed: [], sourceMergedOtherUpdates: false }
  if (truthy(env('MERGE_BEFORE_PUSH'), true)) {
    const remotes = syncRemotes({ source, targets, destinationUrl })
    result.sourceOnlyRemotes = remotes.length > 1
    log('')
    log(`SYNC SOURCES (${remotes.length}):`)
    for (const remote of remotes) {
      log(`  - ${remote.label || remote.name}`)
    }
    Object.assign(result, mergeRemoteUpdates({ remotes, branch: currentBranch, git, env, log, logError, result }))
    const headChange = result.startHead === result.finalHead
      ? 'no new commits'
      : `HEAD ${result.startHead} -> ${result.finalHead}`
    log(`MERGE RESULT: ${result.merged.length} merged, ${result.failed.length} failed, ${headChange}`)
    failed += result.failed.length
  }

  // 当前源合并了其它源的更新并产生新提交时，本轮只推当前源；其推送触发的新同步会分发到其它目标。
  const sourceUrl = destinationUrl(source)
  const sourceOnly = result.sourceMergedOtherUpdates && result.startHead !== result.finalHead && result.sourceOnlyRemotes
  const pushTargets = sourceOnly
    ? [targets.find(target => destinationUrl(target) === sourceUrl)].filter(Boolean)
    : targets
  if (sourceOnly) {
    log('PUSH SOURCE ONLY: current source merged other updates; push triggers next sync')
  }

  // 单个目标失败不影响其它目标：每个目标独立处理，错误记日志后继续下一个。
  for (const target of pushTargets) {
    if (!await syncTarget(target, currentBranch)) failed += 1
  }

  log('')
  if (failed) {
    log(`mirror finished with ${failed} failure(s); other sources and targets were still synced`)
    process.exitCode = 1
  } else {
    log('mirror successfully')
  }
}

return main()
}

if (require.main === module) {
  run(loadDeps()).catch(error => {
    console.error(`ERROR: ${error.message}`)
    process.exitCode = 1
  })
}

module.exports = { run }
