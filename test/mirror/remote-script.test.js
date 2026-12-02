const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '../..')
const mirrorYml = fs.readFileSync(path.join(root, 'cnb/mirror.yml'), 'utf8')

// 跨仓库无本地脚本时，下载完整源码包再执行，避免 stdin 远程 require 失败。
assert.match(mirrorYml, /MIRROR_SOURCE_ARCHIVE_URL/)
assert.match(mirrorYml, /tar -xzf/)
assert.match(mirrorYml, /find "\$tmp_dir".*operation\/mirror\/node\/mirror\.js/)
assert.match(mirrorYml, /node "\$mirror_entry"/)
// 只有两级加载：源码包失败直接报错退出，不再回退单文件 stdin。
assert.doesNotMatch(mirrorYml, /MIRROR_MODULE_BASE_URL/)
assert.doesNotMatch(mirrorYml, /\| node/)
assert.match(mirrorYml, /mirror\.js not found in archive/)

// 入口必须是普通本地脚本：本地执行用 require.main 守卫，require 测试不自动运行。
const mirrorSource = fs.readFileSync(path.join(root, 'operation/mirror/node/mirror.js'), 'utf8')
assert.match(mirrorSource, /require\.main === module/)
assert.doesNotMatch(mirrorSource, /\[stdin\]/)
assert.doesNotMatch(mirrorSource, /loadRemoteFromUrl/)

// remote-loader.js 已删除，no compat layer。
assert.equal(fs.existsSync(path.join(root, 'operation/mirror/node/lib/runtime/remote-loader.js')), false)

// 模拟归档解压后的目录树：所有相对 require 都是本地文件，不出现 MODULE_NOT_FOUND。
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-archive-test-'))
const scriptDir = path.join(tmpDir, 'git-master', 'operation', 'mirror', 'node')
fs.cpSync(path.join(root, 'operation/mirror/node'), scriptDir, { recursive: true })

let result
try {
  result = spawnSync(process.execPath, [path.join(scriptDir, 'mirror.js')], {
    env: {
      ...process.env,
      SOURCE: 'https://github.com/cc332030/git',
      OWNER: 'cc332030',
      REPOSITORY: 'git',
      BRANCH: 'master',
      DESTINATIONS: '[{"host":"https://github.com","tokenEnv":"MIRROR_TEST_MISSING_TOKEN"}]',
      HOSTS_MODE: 'never'
    },
    encoding: 'utf8'
  })
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true })
}

assert.doesNotMatch(result.stderr, /MODULE_NOT_FOUND/, `unexpected require error: ${result.stderr}`)
assert.match(result.stderr, /MIRROR_TEST_MISSING_TOKEN is required for https target github.com/, result.stderr)
assert.notEqual(result.status, 0)

console.log('remote script: ok')
