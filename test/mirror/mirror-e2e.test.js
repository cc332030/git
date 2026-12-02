const assert = require('node:assert/strict')
const pushOptions = require('../../operation/mirror/node/lib/runtime/push-options')

// ownerType 改造必须保留 dev 强推、主分支普通 push 的既有行为。
assert.equal(pushOptions.isForcePushBranch('dev'), true)
assert.equal(pushOptions.isForcePushBranch('dev/feature'), true)
assert.equal(pushOptions.isForcePushBranch('master'), false)
assert.deepEqual(
  pushOptions.pushRefspec('dev', { destination: 'https://x/y.git', force: true }),
  ['push', '--progress', '--porcelain', '--force', 'https://x/y.git', 'HEAD:refs/heads/dev']
)

const mirrorSource = require('node:fs').readFileSync(
  require('node:path').resolve(__dirname, '../../operation/mirror/node/mirror.js'),
  'utf8'
)
assert.match(mirrorSource, /checkRepository\(\{ owner: target\.owner, repository: target\.repository, ownerType: target\.ownerType \}\)/)
// 仓库不存在时自动创建后再同步。
assert.match(mirrorSource, /ensureRepository\(\{[\s\S]*owner: target\.owner[\s\S]*repository: target\.repository[\s\S]*\}\)/)
assert.match(mirrorSource, /pushOptions\.pushRefspec\(branch, \{ destination, force \}\)/)

console.log('mirror e2e: ok')
