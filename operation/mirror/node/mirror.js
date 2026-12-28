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
  const workspaceMod = require('./lib/runtime/workspace')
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
    mirrorWorkspace: workspaceMod.mirrorWorkspace,
    ensureWorkspace: workspaceMod.ensureWorkspace,
    repoDir: workspaceMod.repoDir,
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
const { destinationUrl: sourceUrl } = deps.urls
const { resolveBranch } = deps.branch
const { currentOwnerRepository } = deps.owner
const { resolveTargets, resolveManageTokenEnv } = deps.targets
const { syncRemotes, updateRemotes, cloneArgs, headArgs } = deps.sync
const { mirrorWorkspace, ensureWorkspace, repoDir } = deps

const log = (...args) => console.log(...args)

async function syncTarget(target, branch, dir) {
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
    git(['-C', dir, ...pushOptions.pushRefspec(branch, { destination, force })])
    if (truthy(env('PUSH_TAGS'), true)) {
      git(['-C', dir, ...pushOptions.pushTagsArgs(destination, { force })])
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
  log(`SOURCE: ${sourceUrl(source)}`)
  const workspace = mirrorWorkspace()
  ensureWorkspace(workspace)

  // 按 DESTINATIONS 顺序（先 SOURCE 去重）确定每个源的同步地址。
  const remotes = syncRemotes({ source, targets, destinationUrl })
  log('')
  log(`SYNC SOURCES (${remotes.length}):`)
  for (const remote of remotes) {
    log(`  - ${remote.label || remote.name} [${currentBranch}]`)
  }

  // 只初始化一个本地仓库：每个源依次换源 fetch + 合并事件分支，形成一致的合并结果。
  let update = { updated: [], failed: [], dir: '', head: '' }
  let updateFailed = false
  if (truthy(env('MERGE_BEFORE_PUSH'), true)) {
    update = updateRemotes({
      remotes,
      branch: currentBranch,
      git,
      env,
      log,
      logError,
      workspace,
      repoDir,
      ensureWorkspace
    })
    log(`UPDATE RESULT: ${update.updated.length} updated, ${update.failed.length} failed`)
    failed += update.failed.length
    updateFailed = update.failed.length > 0
  } else {
    update.dir = repoDir(workspace)
    git(cloneArgs(sourceUrl(source), update.dir, currentBranch))
    update.head = git(headArgs(['-C', update.dir]), { allowFailure: true })
  }

  // 全部源更新、合并完成后，再每个源依次换源推送同一个合并结果。
  log('')
  log(`PUSH TARGETS (${targets.length}):`)
  if (truthy(env('MERGE_BEFORE_PUSH'), true)) {
    for (const target of targets) {
      if (updateFailed) {
        log(`SKIP PUSH: ${target.raw} (update failed)`)
        continue
      }
      if (!await syncTarget(target, currentBranch, update.dir)) failed += 1
    }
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
