const assert = require('node:assert/strict')
const { isForcePushBranch, pushRefspec, pushTagsArgs } = require('../../operation/mirror/node/lib/runtime/push-options')

// dev 及其子分支强推，主分支和其它分支保持普通 push
assert.equal(isForcePushBranch('dev'), true)
assert.equal(isForcePushBranch('dev/feature'), true)
assert.equal(isForcePushBranch('master'), false)
assert.equal(isForcePushBranch('main'), false)
assert.equal(isForcePushBranch('release/1.0'), false)
assert.equal(isForcePushBranch('feature/dev-x'), false)

const destination = 'https://github.com/c332030/git.git'

// dev：带 --force
assert.deepEqual(
  pushRefspec('dev', { destination, force: true }),
  ['push', '--quiet', '--porcelain', '--force', destination, 'HEAD:refs/heads/dev']
)
assert.deepEqual(
  pushTagsArgs(destination, { force: true }),
  ['push', '--quiet', '--porcelain', '--force', destination, '--tags']
)

// master：不带 --force
assert.deepEqual(
  pushRefspec('master', { destination, force: false }),
  ['push', '--quiet', '--porcelain', destination, 'HEAD:refs/heads/master']
)
assert.deepEqual(
  pushTagsArgs(destination, { force: false }),
  ['push', '--quiet', '--porcelain', destination, '--tags']
)

// 回归：CI 日志里 git push 的逐行进度（--progress）会淹没结果输出，
// 必须保持关闭；--quiet 抑制进度，porcelain 仍提供结果摘要。
for (const args of [
  pushRefspec('main', { destination, force: false }),
  pushRefspec('dev', { destination, force: true }),
  pushTagsArgs(destination, { force: false })
]) {
  assert.equal(args.includes('--progress'), false, `unexpected --progress in: ${args.join(' ')}`)
  assert.equal(args.includes('--quiet'), true, `missing --quiet in: ${args.join(' ')}`)
}

console.log('push-options: ok')
