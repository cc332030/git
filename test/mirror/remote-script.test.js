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
assert.match(mirrorYml, /curl -fsSL "\$\{module_base%\/}\/mirror\.js"/)

// 远程加载入口应把非 2xx 响应转成明确错误，而不是把 404 页面当 JS 编译。
const mirrorSource = fs.readFileSync(path.join(root, 'operation/mirror/node/mirror.js'), 'utf8')
assert.match(mirrorSource, /if \(!response\.ok\) throw new Error\(`HTTP \$\{response\.status\} loading \$\{url\}`\)/)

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

// stdin 兜底必须真正执行：入口守卫要识别 __filename=[stdin]。
// 这里用源码断言 + vm 验证守卫逻辑本身；真实网络链路在手工验证中覆盖。
assert.match(mirrorSource, /const stdinEntry = typeof __filename !== 'string' \|\| __filename\.includes\('\[stdin\]'\)/)
assert.match(mirrorSource, /if \(require\.main === module \|\| stdinEntry\)/)

const vm = require('node:vm')
const guardCode = `
const stdinEntry = typeof __filename !== 'string' || __filename.includes('[stdin]')
if (require.main === module || stdinEntry) {
  console.log('STDIN_ENTRY_HIT')
}
`
const hitOutput = []
vm.runInNewContext(guardCode, {
  require: { main: { id: 'real-main' } },
  module: { id: 'stdin-module' },
  __filename: '[stdin]',
  console: { log: value => hitOutput.push(value) }
})
assert.deepEqual(hitOutput, ['STDIN_ENTRY_HIT'])

console.log('remote script: ok')
