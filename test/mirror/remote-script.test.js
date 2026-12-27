const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '../..')
const mirrorYml = fs.readFileSync(path.join(root, 'cnb/mirror.yml'), 'utf8')

// CI 不再主动 clone 当前仓库代码，也不在 yml 里写流程逻辑；统一由 JS 引导脚本 clone 到独立目录。
assert.match(mirrorYml, /git:\s*\n\s*enable:\s*false/)
assert.match(mirrorYml, /MIRROR_WORKSPACE/)
assert.match(mirrorYml, /MIRROR_BOOTSTRAP/)
assert.match(mirrorYml, /SOURCE:\s*\$\{CNB_REPO_URL_HTTPS\}/)
assert.match(mirrorYml, /MIRROR_BOOTSTRAP:\s*https:\/\/cnb\.cool\/cc332030\/git\/-\/git\/raw\/master\/operation\/mirror\/node\/lib\/runtime\/bootstrap\.js/)
assert.doesNotMatch(mirrorYml, /curl/)
assert.match(mirrorYml, /git clone --quiet --depth 1 "\$repo" "\$tmp_dir"/)
assert.match(mirrorYml, /if \[ "\$repo" = "\$\{bootstrap\}\.git" \]/)
assert.match(mirrorYml, /node "\$bootstrap"/)
assert.equal(fs.existsSync(path.join(root, 'operation/mirror/node/lib/runtime/bootstrap-preload.js')), true)
const preloadSource = fs.readFileSync(path.join(root, 'operation/mirror/node/lib/runtime/bootstrap-preload.js'), 'utf8')
assert.match(preloadSource, /spawnSync\('git'/)
assert.doesNotMatch(preloadSource, /curl/)
assert.doesNotMatch(preloadSource, /^\s*require\('\.\//m)
assert.match(fs.readFileSync(path.join(root, 'operation/mirror/node/lib/runtime/bootstrap.js'), 'utf8'), /bootstrap-preload\.js/)
assert.doesNotMatch(mirrorYml, /if \[ -f "operation\/mirror\/node\/mirror\.js" \]/)
assert.doesNotMatch(mirrorYml, /MIRROR_MODULE_BASE_URL/)
assert.doesNotMatch(mirrorYml, /MIRROR_SOURCE_ARCHIVE_URL/)

// 非 CNB raw URL 时 repo 解析失败必须报错退出，不能用原 URL + ".git" 去 clone。
const cloneCase = (bootstrap) => spawnSync('sh', ['-c', mirrorYml.match(/script: \|\n((?:          .*\n)+)/)[1].replace(/^          /gm, '')], {
  env: {
    ...process.env,
    MIRROR_BOOTSTRAP: bootstrap,
    DESTINATIONS: '[{"host":"https://github.com","tokenEnv":"MIRROR_REMOTE_MISSING_TOKEN"}]'
  },
  encoding: 'utf8'
})
const badBootstrap = cloneCase('https://example.com/other/bootstrap.js')
assert.notEqual(badBootstrap.status, 0)
assert.match(badBootstrap.stderr, /MIRROR_BOOTSTRAP is not a CNB raw URL/)
const goodBootstrap = cloneCase('https://cnb.cool/cc332030/git/-/git/raw/master/operation/mirror/node/lib/runtime/bootstrap.js')
assert.doesNotMatch(goodBootstrap.stderr, /MIRROR_BOOTSTRAP is not a CNB raw URL|git clone failed/)
assert.match(goodBootstrap.stderr, /missing token env vars/)

// 入口必须是普通本地脚本：本地执行用 require.main 守卫，require 测试不自动运行。
const mirrorSource = fs.readFileSync(path.join(root, 'operation/mirror/node/mirror.js'), 'utf8')
assert.match(mirrorSource, /require\.main === module/)
assert.doesNotMatch(mirrorSource, /\[stdin\]/)
assert.doesNotMatch(mirrorSource, /loadRemoteFromUrl/)

// remote-loader.js 已删除，no compat layer。
assert.equal(fs.existsSync(path.join(root, 'operation/mirror/node/lib/runtime/remote-loader.js')), false)

// 模拟克隆得到的目录树：所有相对 require 都是本地文件，不出现 MODULE_NOT_FOUND。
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
