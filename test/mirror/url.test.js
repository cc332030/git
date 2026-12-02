const assert = require('node:assert/strict')
const { parseDestination } = require('../../operation/mirror/node/lib/url')

const defaults = { owner: 'cc332030', repository: 'git' }

// host 中显式带 owner 时，应使用该 owner，而不是全局默认值
const httpsTarget = parseDestination(
  { host: 'https://github.com/myorg', tokenEnv: 'GH_TOKEN' },
  defaults
)
assert.equal(httpsTarget.host, 'github.com')
assert.equal(httpsTarget.owner, 'myorg')
assert.equal(httpsTarget.repository, 'git')
assert.equal(httpsTarget.scheme, 'https')

const sshTarget = parseDestination(
  { host: 'git@gitee.com:myorg' },
  defaults
)
assert.equal(sshTarget.host, 'gitee.com')
assert.equal(sshTarget.owner, 'myorg')
assert.equal(sshTarget.repository, 'git')
assert.equal(sshTarget.scheme, 'ssh')

// 仅 host 无 owner 时，仍回退到全局默认值
const defaultTarget = parseDestination(
  { host: 'https://github.com', tokenEnv: 'GH_TOKEN' },
  defaults
)
assert.equal(defaultTarget.owner, 'cc332030')
assert.equal(defaultTarget.repository, 'git')

// 完整仓库 URL 仍拒绝
assert.throws(
  () => parseDestination({ host: 'https://github.com/myorg/repo.git', tokenEnv: 'GH_TOKEN' }, defaults),
  /full repository URL is not supported/
)

console.log('parseDestination: ok')
