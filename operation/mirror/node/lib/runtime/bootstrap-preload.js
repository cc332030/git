// 远程单文件引导的零依赖前置阶段：通过 git clone 取同版本完整模块树，补齐相对 require。
// 必须在 bootstrap.js 顶层 require('./destinations') 之前执行；mirror 链路只用 git。
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const DEFAULT_SOURCE_REPO = 'https://cnb.cool/cc332030/git.git'
const DEFAULT_DATA_OPERATION_TIMEOUT_MS = 300_000

function cloneSourceTree({ repo, workspace, timeoutMs, log }) {
  fs.mkdirSync(workspace, { recursive: true })
  const tmpDir = fs.mkdtempSync(path.join(workspace, 'bootstrap-'))
  try {
    log(`clone bootstrap modules: ${repo}`)
    // 不指定 --branch，直接检出远端默认分支，不受 CNB_BRANCH 影响。
    const result = spawnSync('git', ['clone', '--quiet', '--depth', '1', repo, tmpDir], {
      stdio: 'inherit',
      timeout: timeoutMs,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
    })
    if (result.error) throw result.error
    if (result.status !== 0) throw new Error(`git clone failed with code ${result.status}`)
    return tmpDir
  } catch (error) {
    fs.rmSync(tmpDir, { recursive: true, force: true })
    throw error
  }
}

function copyModules(tmpDir, runtimeDir) {
  const sourceNode = path.join(tmpDir, 'operation', 'mirror', 'node')
  const targetNode = path.resolve(runtimeDir, '..', '..')
  for (const dir of ['', 'lib', 'lib/providers', 'lib/runtime']) {
    const from = path.join(sourceNode, dir)
    const to = path.join(targetNode, dir)
    if (!fs.existsSync(from)) {
      throw new Error(`bootstrap modules not found in cloned source: ${path.relative(tmpDir, from)}`)
    }
    fs.mkdirSync(to, { recursive: true })
    for (const file of fs.readdirSync(from)) {
      if (file === 'bootstrap.js' || file === 'bootstrap-preload.js') continue
      if (fs.statSync(path.join(from, file)).isFile()) {
        fs.copyFileSync(path.join(from, file), path.join(to, file))
      }
    }
  }
}

function ensureLocalModules(scriptPath, envReader = process.env, log = console.log) {
  const runtimeDir = path.dirname(scriptPath)
  if (fs.existsSync(path.join(runtimeDir, 'destinations.js'))) return false
  const repo = envReader.MIRROR_SOURCE_REPO || DEFAULT_SOURCE_REPO
  const timeoutRaw = Number(envReader.MIRROR_GIT_TIMEOUT_MS)
  const timeoutMs = Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? timeoutRaw : DEFAULT_DATA_OPERATION_TIMEOUT_MS
  const workspace = path.resolve(envReader.MIRROR_WORKSPACE || '/tmp/mirror-workspace')
  const tmpDir = cloneSourceTree({ repo, workspace, timeoutMs, log })
  try {
    copyModules(tmpDir, runtimeDir)
    return true
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

module.exports = { ensureLocalModules, cloneSourceTree, copyModules }
