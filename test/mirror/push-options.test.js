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
  ['push', '--progress', '--porcelain', '--force', destination, 'HEAD:refs/heads/dev']
)
assert.deepEqual(
  pushTagsArgs(destination, { force: true }),
  ['push', '--progress', '--porcelain', '--force', destination, '--tags']
)

// master：不带 --force
assert.deepEqual(
  pushRefspec('master', { destination, force: false }),
  ['push', '--progress', '--porcelain', destination, 'HEAD:refs/heads/master']
)
assert.deepEqual(
  pushTagsArgs(destination, { force: false }),
  ['push', '--progress', '--porcelain', destination, '--tags']
)

console.log('push-options: ok')
