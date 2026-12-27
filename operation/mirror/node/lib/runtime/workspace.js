const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')

// 独立的同步工作目录，不依赖 CI 主动 clone 的当前工作区。
function mirrorWorkspace() {
  const base = process.env.MIRROR_WORKSPACE || path.join(os.tmpdir(), 'mirror-workspace')
  return path.resolve(base)
}

function ensureWorkspace(dir, fsMod = fs) {
  fsMod.mkdirSync(dir, { recursive: true })
  return dir
}

function repoDir(dir, url, fsMod = fs) {
  const digest = crypto.createHash('sha1').update(String(url || 'repo')).digest('hex').slice(0, 12)
  const safe = path.basename(String(url || 'repo').replace(/\.git$/i, '')).replace(/[^A-Za-z0-9._-]/g, '_') || 'repo'
  const target = path.join(dir, `${safe}-${digest}`)
  ensureWorkspace(target, fsMod)
  return target
}

module.exports = { mirrorWorkspace, ensureWorkspace, repoDir }
