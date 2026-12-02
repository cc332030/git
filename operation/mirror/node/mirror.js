#!/usr/bin/env node

// 既支持本仓库 node operation/mirror/node/mirror.js，也支持 curl ... | node。
// stdin 执行时 __filename 可能是 [stdin]，此时从模块根地址加载模块。
const MODULE_BASE_URL = process.env.MIRROR_MODULE_BASE_URL ||
  'https://github.com/cc332030/git/raw/master/operation/mirror/node/'
const localEntry = typeof __filename === 'string' && __filename.endsWith('mirror.js') && !__filename.includes('[stdin]')
let loadRemote

async function loadRemoteFromUrl(url) {
  const Module = require('node:module')
  const response = await fetch(url)
  if (!response.ok) throw new Error(`HTTP ${response.status} loading ${url}`)
  const code = await response.text()
  const m = new Module(url)
  m.filename = url
  m.paths = Module._nodeModulePaths('/')
  m._compile(code, url)
  return m.exports
}

async function initLoader() {
  if (localEntry) {
    loadRemote = require('./lib/runtime/remote-loader').loadRemote
    return
  }
  const { loadRemote: remote } = await loadRemoteFromUrl(
    `${MODULE_BASE_URL.replace(/\/$/, '')}/lib/runtime/remote-loader.js`
  )
  loadRemote = remote
}

async function loadDeps() {
  await initLoader()

  if (localEntry) {
    const errors = require('./lib/errors')
    return {
      MirrorError: errors.MirrorError,
      RepositoryNotFoundError: errors.RepositoryNotFoundError,
      urls: require('./lib/url'),
      request: require('./lib/http').request,
      registry: require('./lib/registry'),
      git: require('./lib/runtime/git').git,
      credentials: require('./lib/runtime/credentials'),
      hosts: require('./lib/runtime/hosts'),
      readDestinations: require('./lib/runtime/destinations').readDestinations,
      pushOptions: require('./lib/runtime/push-options'),
      logError: require('./lib/runtime/logger').logError
    }
  }

  const [errors, urls, http, registry, gitMod, credentials, hosts, destinationsMod, pushOptions, logger] = await Promise.all([
    loadRemote('lib/errors.js'),
    loadRemote('lib/url.js'),
    loadRemote('lib/http.js'),
    loadRemote('lib/registry.js'),
    loadRemote('lib/runtime/git.js'),
    loadRemote('lib/runtime/credentials.js'),
    loadRemote('lib/runtime/hosts.js'),
    loadRemote('lib/runtime/destinations.js'),
    loadRemote('lib/runtime/push-options.js'),
    loadRemote('lib/runtime/logger.js')
  ])
  return {
    MirrorError: errors.MirrorError,
    RepositoryNotFoundError: errors.RepositoryNotFoundError,
    urls,
    request: http.request,
    registry,
    git: gitMod.git,
    credentials,
    hosts,
    readDestinations: destinationsMod.readDestinations,
    pushOptions,
    logError: logger.logError
  }
}

// 入口守卫：本地 `node mirror.js` 与 stdin `curl ... | node` 都要真正执行；
// stdin 下 require.main 不是本模块，需用 __filename 识别。
// 测试 require 本文件拿 run 注入依赖时两者都不满足，不会自动执行。
const stdinEntry = typeof __filename !== 'string' || __filename.includes('[stdin]')
if (require.main === module || stdinEntry) {
  loadDeps().then(deps => run(deps)).catch(error => {
    console.error(`ERROR: ${error.message}`)
    process.exit(1)
  })
}

function run(deps) {
const { MirrorError, RepositoryNotFoundError } = deps
const { parseGitUrl, destinationUrl, parseDestination } = deps.urls
const { request } = deps
const { detectProvider } = deps.registry
const { git } = deps
const { writeCredentials } = deps.credentials
const { writeHosts } = deps.hosts
const { logError, pushOptions } = deps

const log = (...args) => console.log(...args)
const env = (name) => process.env[name] || ''
const truthy = (value, defaultValue = false) => {
  if (!value) return defaultValue
  return !['0', 'false', 'no', 'off'].includes(value.toLowerCase())
}

function resolveSource() {
  const source = env('SOURCE') || git(['remote', 'get-url', 'origin'], { allowFailure: true })
  if (!source) throw new MirrorError('SOURCE is empty, please set SOURCE or origin remote')
  log(`SOURCE: ${source}`)

  const parsed = parseGitUrl(source)
  if (!parsed) throw new MirrorError(`unsupported SOURCE format: ${source}`)
  return parsed
}

// Common owner environment variables used by CI runners.
const OWNER_ENV_CANDIDATES = [
  'GITHUB_REPOSITORY_OWNER',
  'GITHUB_REPOSITORY',
  'CI_PROJECT_NAMESPACE',
  'GITLAB_USER_LOGIN',
  'CIRCLE_PROJECT_USERNAME',
  'BITBUCKET_WORKSPACE',
  'TRAVIS_REPO_SLUG',
  'CI_REPO_OWNER'
]

const REPOSITORY_ENV_CANDIDATES = [
  'GITHUB_REPOSITORY',
  'CI_PROJECT_NAME',
  'CIRCLE_PROJECT_REPONAME',
  'BITBUCKET_REPO_SLUG',
  'TRAVIS_REPO_SLUG',
  'CI_REPO_NAME'
]

function firstEnv(names) {
  for (const name of names) {
    const value = env(name)
    if (value) return value
  }
  return ''
}

function currentOwnerRepository(source) {
  let owner = env('OWNER')
  let repository = env('REPOSITORY')

  if (!owner || !repository) {
    const explicitOwnerEnv = env('OWNER_ENV')
    const explicitRepoEnv = env('REPOSITORY_ENV')
    const slug = env('CNB_REPO_SLUG')
    const groupSlug = env('CNB_GROUP_SLUG')
    const repoName = env('CNB_REPO_NAME')
    const slugParts = slug && slug.includes('/') ? slug.split('/') : []

    const runnerOwnerRaw = firstEnv(OWNER_ENV_CANDIDATES)
    const runnerRepoRaw = firstEnv(REPOSITORY_ENV_CANDIDATES)
    const runnerOwner = runnerOwnerRaw.split('/')[0]
    const runnerRepo = runnerRepoRaw.includes('/') ? runnerRepoRaw.split('/').slice(1).join('/') : runnerRepoRaw
    const ownerCandidates = [
      explicitOwnerEnv ? env(explicitOwnerEnv) : '',
      groupSlug,
      slugParts[0],
      runnerOwner,
      source.owner
    ]
    const repoCandidates = [
      explicitRepoEnv ? env(explicitRepoEnv) : '',
      repoName,
      slugParts[1],
      runnerRepo,
      source.repository
    ]

    if (!owner) owner = ownerCandidates.find(Boolean) || ''
    if (!repository) repository = repoCandidates.find(Boolean) || ''
  }

  owner = owner.split('/')[0]
  repository = repository.split('/').slice(-1)[0].replace(/\.git$/, '')
  if (!owner || !repository) throw new MirrorError('unable to determine OWNER/REPOSITORY')

  for (const pair of env('OWNER_MAP').split(',').filter(Boolean)) {
    const index = pair.indexOf('=')
    if (index === -1) continue
    if (pair.slice(0, index) === owner) owner = pair.slice(index + 1)
  }

  return { owner, repository }
}

function resolveBranch() {
  const branch = env('BRANCH') || env('CNB_BRANCH') || githubRefBranch() || git(['branch', '--show-current'], { allowFailure: true })
  if (!branch) throw new MirrorError('unable to determine current branch, please set BRANCH/CNB_BRANCH')
  log(`BRANCH: ${branch}`)
  return branch
}

function githubRefBranch() {
  const ref = env('GITHUB_REF')
  return ref && ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ''
}

function readDestinations() {
  return deps.readDestinations(process.env)
}

function throwEnvMissing(name) {
  throw new MirrorError(`environment variable ${name} is required by DESTINATIONS`)
}

async function main() {
  const source = resolveSource()
  const defaults = currentOwnerRepository(source)
  const branch = resolveBranch()
  const targets = readDestinations().map(item => {
    const target = parseDestination(item, defaults)
    const owner = target.ownerEnv
      ? env(target.ownerEnv) || throwEnvMissing(target.ownerEnv)
      : (target.owner || defaults.owner)
    const repository = target.repositoryEnv
      ? env(target.repositoryEnv) || throwEnvMissing(target.repositoryEnv)
      : (target.repository || defaults.repository)
    if (!owner || !repository) throw new MirrorError('unable to determine OWNER/REPOSITORY')
    return { ...target, owner, repository }
  })

  log(`OWNER: ${targets.map(target => target.owner).join(', ')}`)
  log(`REPOSITORY: ${targets.map(target => target.repository).join(', ')}`)

  writeCredentials(targets, env)

  let failed = 0

  // 单个目标失败不影响其它目标：每个目标独立处理，错误记日志后继续下一个。
  for (const target of targets) {
    log('')
    log(`DESTINATION: ${target.raw} (${target.scheme})`)

    const label = `${target.host} ${target.owner}/${target.repository}`
    try {
      if (target.scheme === 'https') {
        const manageToken = resolveManageToken(target, env)
        const provider = await detectProvider(target.host, { env, request, token: manageToken })
        await provider.checkRepository({ owner: target.owner, repository: target.repository, ownerType: target.ownerType })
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
      failed += 1
      if (error instanceof RepositoryNotFoundError) {
        // 目标仓库不存在：只同步已存在的仓库，跳过该目标但不中断后续同步。
        logError(`target repository not found, skip sync to ${label}`, error)
      } else {
        logError(`sync to ${label} failed, skip this target`, error)
      }
    }
  }

  log('')
  if (failed) {
    log(`mirror finished with ${failed} failed target(s)`)
    process.exitCode = 1
  } else {
    log('mirror successfully')
  }
}

function resolveManageToken(target, env) {
  const manageTokenEnv = target.manageTokenEnv || target.tokenVar
  if (!manageTokenEnv) return ''
  return env(manageTokenEnv) || throwEnvMissing(manageTokenEnv)
}

const finished = main().catch(error => {
  console.error(`ERROR: ${error.message}`)
  process.exitCode = 1
})
return finished
}

module.exports = { run }
