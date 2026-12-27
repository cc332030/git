// 远程单文件引导的零依赖前置阶段：获取同版本引导模块树，避免顶层相对 require 失败。
// 必须在 bootstrap.js 顶层 require('./destinations') 之前执行。
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const DEFAULT_SOURCE_REPO = 'https://cnb.cool/cc332030/git.git'
const DEFAULT_DATA_OPERATION_TIMEOUT_MS = 300_000

// 引导所需的相对 require 模块树；清单本身随源码一起发布，缺失时按此基础清单拉取。
const BOOTSTRAP_MODULES = [
  'lib/base-provider.js',
  'lib/errors.js',
  'lib/http.js',
  'lib/owner-type.js',
  'lib/providers/atomgit.js',
  'lib/providers/cnb.js',
  'lib/providers/gitee.js',
  'lib/providers/github.js',
  'lib/providers/gitlab.js',
  'lib/providers/gogit.js',
  'lib/registry.js',
  'lib/runtime/branch.js',
  'lib/runtime/context.js',
  'lib/runtime/credentials.js',
  'lib/runtime/destinations.js',
  'lib/runtime/git.js',
  'lib/runtime/hosts.js',
  'lib/runtime/logger.js',
  'lib/runtime/merge.js',
  'lib/runtime/owner.js',
  'lib/runtime/push-options.js',
  'lib/runtime/remote-name.js',
  'lib/runtime/source.js',
  'lib/runtime/sync.js',
  'lib/runtime/targets.js',
  'lib/runtime/workspace.js',
  'lib/url.js',
  'mirror.js'
]

function manifestFiles(manifestUrl, timeoutMs, log) {
  try {
    const result = downloadRaw(manifestUrl, timeoutMs, log)
    const files = JSON.parse(result)
    if (Array.isArray(files) && files.length > 0 && files.includes('lib/runtime/destinations.js')) return files
  } catch (error) {
    log(`bootstrap modules manifest unavailable: ${error.message}`)
  }
  return BOOTSTRAP_MODULES
}

function rawUrl(repo, ref, filePath) {
  const match = /^https:\/\/cnb\.cool\/([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(repo)
  if (!match) return null
  return `https://cnb.cool/${match[1]}/-/git/raw/${encodeURIComponent(ref)}/${filePath}`
}

function downloadRaw(url, timeoutMs, log) {
  log(`fetch ${url}`)
  const result = spawnSync('curl', ['-fsSL', '--max-time', String(Math.ceil(timeoutMs / 1000)), url], {
    encoding: 'utf8',
    timeout: timeoutMs
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`curl failed with code ${result.status}: ${url}`)
  return result.stdout
}

function ensureLocalModules(scriptPath, envReader = process.env, log = console.log) {
  const runtimeDir = path.dirname(scriptPath)
  if (fs.existsSync(path.join(runtimeDir, 'destinations.js'))) return false
  const repo = envReader.MIRROR_SOURCE_REPO || DEFAULT_SOURCE_REPO
  const ref = envReader.MIRROR_SOURCE_REF || envReader.CNB_BRANCH || 'master'
  const rawTimeout = Number(envReader.MIRROR_GIT_TIMEOUT_MS)
  const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : DEFAULT_DATA_OPERATION_TIMEOUT_MS
  const base = rawUrl(repo, ref, 'operation/mirror/node')
  if (base) {
    const files = manifestFiles(`${base}/lib/runtime/bootstrap-modules.json`, timeoutMs, log)
    const targetNode = path.resolve(runtimeDir, '..', '..')
    for (const rel of files) {
      let content
      try {
        content = downloadRaw(`${base}/${rel}`, timeoutMs, log)
      } catch (error) {
        if (rel === 'lib/runtime/destinations.js') throw error
        log(`skip missing bootstrap module: ${rel}`)
        continue
      }
      const dest = path.join(targetNode, rel)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.writeFileSync(dest, content)
    }
    return true
  }

  const workspace = path.resolve(envReader.MIRROR_WORKSPACE || '/tmp/mirror-workspace')
  fs.mkdirSync(workspace, { recursive: true })
  const tmpDir = fs.mkdtempSync(path.join(workspace, 'bootstrap-'))
  try {
    log(`fetch bootstrap modules: ${repo}@${ref}`)
    const result = spawnSync('git', ['clone', '--quiet', '--depth', '1', '--branch', ref, repo, tmpDir], {
      stdio: 'inherit',
      timeout: timeoutMs
    })
    if (result.error) throw result.error
    if (result.status !== 0) throw new Error(`git clone failed with code ${result.status}`)
    const sourceNode = path.join(tmpDir, 'operation', 'mirror', 'node')
    const targetNode = path.resolve(runtimeDir, '..', '..')
    for (const dir of ['', 'lib', 'lib/providers', 'lib/runtime']) {
      const from = path.join(sourceNode, dir)
      const to = path.join(targetNode, dir)
      fs.mkdirSync(to, { recursive: true })
      for (const file of fs.readdirSync(from)) {
        if (file === 'bootstrap.js' || file === 'bootstrap-preload.js') continue
        if (fs.statSync(path.join(from, file)).isFile()) {
          fs.copyFileSync(path.join(from, file), path.join(to, file))
        }
      }
    }
    return true
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

module.exports = { ensureLocalModules, rawUrl }
