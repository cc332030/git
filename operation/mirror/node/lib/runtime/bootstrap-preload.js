// 远程单文件引导的零依赖前置阶段：补齐 bootstrap.js 同目录的相对 require 模块树。
// 必须在 bootstrap.js 顶层 require('./destinations') 之前执行。
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const DEFAULT_SOURCE_REPO = 'https://cnb.cool/cc332030/git.git'
const DEFAULT_DATA_OPERATION_TIMEOUT_MS = 300_000

function ensureLocalModules(scriptPath, envReader = process.env, log = console.log) {
  const runtimeDir = path.dirname(scriptPath)
  if (fs.existsSync(path.join(runtimeDir, 'destinations.js'))) return false
  const repo = envReader.MIRROR_SOURCE_REPO || DEFAULT_SOURCE_REPO
  const ref = envReader.MIRROR_SOURCE_REF || envReader.CNB_BRANCH || 'master'
  const rawTimeout = Number(envReader.MIRROR_GIT_TIMEOUT_MS)
  const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : DEFAULT_DATA_OPERATION_TIMEOUT_MS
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

module.exports = { ensureLocalModules }
