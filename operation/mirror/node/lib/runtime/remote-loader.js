const fs = require('fs')
const os = require('os')
const path = require('path')

const BASE_URL = process.env.MIRROR_MODULE_BASE_URL ||
  'https://github.com/cc332030/git/raw/master/operation/mirror/node/'

let rootDir = null
const files = new Map()

function remoteModuleUrl(specifier) {
  return `${BASE_URL.replace(/\/$/, '')}/${specifier}`
}

function normalizeSpecifier(specifier) {
  let value = specifier.replace(/^\.\//, '')
  if (!value.endsWith('.js')) value += '.js'
  return path.posix.normalize(value)
}

// 收集源码里的相对 require，递归下载依赖，保持与本地一致的目录结构。
function relativeRequires(code) {
  const result = []
  const re = /require\(\s*(['"])(\.[^'"]*)\1\s*\)/g
  let match
  while ((match = re.exec(code))) result.push(match[2])
  return result
}

function downloadFile(file) {
  if (files.has(file)) return files.get(file)
  const url = remoteModuleUrl(file)
  const pending = fetch(url).then(response => {
    if (!response.ok) throw new Error(`HTTP ${response.status} loading ${url}`)
    return response.text()
  }).then(async code => {
    const target = path.join(rootDir, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, code, 'utf8')
    await Promise.all(relativeRequires(code).map(request => {
      const dep = normalizeSpecifier(path.posix.join(path.posix.dirname(file), request))
      return downloadFile(dep)
    }))
  }).catch(error => {
    files.delete(file)
    throw error
  })
  files.set(file, pending)
  return pending
}

async function loadRemote(specifier) {
  if (!BASE_URL.startsWith('https://')) {
    throw new Error('MIRROR_MODULE_BASE_URL must be an https URL')
  }
  if (!rootDir) rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-module-'))
  const file = normalizeSpecifier(specifier)
  await downloadFile(file)
  // 所有模块落在同一目录树，Node 标准 require 负责缓存与相对依赖解析，
  // 保证多处加载同一模块（如 errors.js）拿到同一个类引用。
  return require(path.join(rootDir, file))
}

module.exports = { loadRemote, remoteModuleUrl }
