const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { rawUrl, ensureLocalModules } = require('../../operation/mirror/node/lib/runtime/bootstrap-preload')

const root = path.resolve(__dirname, '../..')
const nodeDir = path.join(root, 'operation/mirror/node')
const manifest = JSON.parse(fs.readFileSync(path.join(nodeDir, 'lib/runtime/bootstrap-modules.json'), 'utf8'))
assert.ok(manifest.includes('lib/runtime/destinations.js'))
assert.ok(manifest.includes('mirror.js'))
assert.equal(manifest.includes('lib/runtime/bootstrap.js'), false)
assert.equal(manifest.includes('lib/runtime/bootstrap-preload.js'), false)
for (const rel of manifest) {
  assert.equal(fs.existsSync(path.join(nodeDir, rel)), true, `missing ${rel}`)
}

assert.equal(rawUrl('https://cnb.cool/cc332030/git.git', 'master', 'operation/mirror/node'),
  'https://cnb.cool/cc332030/git/-/git/raw/master/operation/mirror/node')
assert.equal(rawUrl('https://example.com/cc332030/git.git', 'master', 'operation/mirror/node'), null)

// 本地仓库路径走原有 git clone 兜底。
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-preload-test-'))
try {
  const scriptPath = path.join(tmp, 'operation/mirror/node/lib/runtime/bootstrap.js')
  assert.equal(ensureLocalModules(scriptPath, {
    MIRROR_SOURCE_REPO: root,
    MIRROR_SOURCE_REF: 'master',
    MIRROR_WORKSPACE: tmp
  }), true)
  const runtimeDir = path.dirname(scriptPath)
  for (const rel of ['destinations.js', 'git.js', '../url.js', '../../mirror.js']) {
    assert.equal(fs.existsSync(path.resolve(runtimeDir, rel)), true, `missing ${rel}`)
  }
  assert.equal(ensureLocalModules(scriptPath, { MIRROR_WORKSPACE: tmp }), false)
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log('bootstrap preload: ok')
