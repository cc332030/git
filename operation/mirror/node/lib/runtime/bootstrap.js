// CI 入口：补齐模块树 + env 检查 + 源码克隆 + 执行 mirror.js。
// 所有流程逻辑都在 JS 中，cnb/mirror.yml 只负责 git clone 并调用本文件。
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

// 远程单文件引导的零依赖前置阶段：在顶层相对 require 之前补齐模块树。
if (require.main === module) {
  const scriptPath = path.resolve(process.argv[1] || __filename)
  const runtimeDir = path.dirname(scriptPath)
  const preloadPath = path.join(runtimeDir, 'bootstrap-preload.js')
  if (!fs.existsSync(path.join(runtimeDir, 'destinations.js')) && fs.existsSync(preloadPath)) {
    const { ensureLocalModules } = require(preloadPath)
    if (ensureLocalModules(scriptPath)) {
      delete require.cache[__filename]
      require(__filename)
      return
    }
  }
}

const { readDestinations } = require('./destinations')
const { parseDestination } = require('../url')
const { dataOperationTimeoutMs } = require('./git')

function checkEnv(envReader = process.env, log = console.log) {
  const destinations = readDestinations(envReader)
  const defaults = { owner: envReader.OWNER || '', repository: envReader.REPOSITORY || '' }
  const tokenVars = destinations
    .map(item => parseDestination(item, defaults).tokenVar)
    .filter(name => typeof name === 'string' && name)
  const missing = [...new Set(tokenVars.filter(name => !envReader[name]))]
  if (missing.length) {
    throw new Error(`missing token env vars: ${missing.join(', ')}`)
  }
  log(`token env vars are injected: ${destinations.length}`)
}

function cloneSource({ repo, dir, exec = execFileSync, log = console.log, timeoutMs }) {
  fs.mkdirSync(dir, { recursive: true })
  // 不指定 --branch，始终检出远端默认分支，避免 CNB_BRANCH 与源码仓分支不一致导致 clone 失败。
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' }
  if (fs.existsSync(path.join(dir, '.git'))) {
    log(`fetch mirror source: ${repo}`)
    exec('git', ['-C', dir, 'fetch', '--quiet', '--depth', '1', 'origin', 'HEAD'], { stdio: 'inherit', timeout: timeoutMs, env })
    exec('git', ['-C', dir, 'checkout', '--quiet', '--force', 'FETCH_HEAD'], { stdio: 'inherit', timeout: timeoutMs, env })
  } else {
    log(`clone mirror source: ${repo}`)
    exec('git', ['clone', '--quiet', '--depth', '1', repo, dir], { stdio: 'inherit', timeout: timeoutMs, env })
  }
  const entry = path.join(dir, 'operation', 'mirror', 'node', 'mirror.js')
  if (!fs.existsSync(entry)) {
    throw new Error(`mirror.js not found in cloned source: ${repo}`)
  }
  return entry
}

function bootstrap(envReader = process.env, { exec = execFileSync, log = console.log } = {}) {
  checkEnv(envReader, log)
  const repo = envReader.MIRROR_SOURCE_REPO || 'https://cnb.cool/cc332030/git.git'
  const workspace = path.resolve(envReader.MIRROR_WORKSPACE || '/tmp/mirror-workspace')
  const srcDir = path.join(workspace, 'mirror-src')
  const timeoutMs = dataOperationTimeoutMs(name => envReader[name] || '')
  const entry = cloneSource({ repo, dir: srcDir, exec, log, timeoutMs })
  exec(process.execPath, [entry], { stdio: 'inherit' })
}

if (require.main === module) {
  try {
    bootstrap()
  } catch (error) {
    console.error(`ERROR: ${error.message}`)
    process.exitCode = 1
  }
}

module.exports = { checkEnv, cloneSource, bootstrap }
