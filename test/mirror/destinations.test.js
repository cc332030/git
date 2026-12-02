const assert = require('node:assert/strict')
const { readDestinations } = require('../../operation/mirror/node/lib/runtime/destinations')

const flattened = {
  DESTINATIONS: '[object Object],[object Object]',
  DESTINATIONS_0: '[object Object]',
  DESTINATIONS_0_host: 'https://github.com',
  DESTINATIONS_0_tokenEnv: 'GITHUB_TOKEN',
  DESTINATIONS_1: '[object Object]',
  DESTINATIONS_1_host: 'https://gitee.com',
  DESTINATIONS_1_tokenEnv: 'GITEE_TOKEN'
}

assert.deepEqual(readDestinations(flattened), [
  { host: 'https://github.com', tokenEnv: 'GITHUB_TOKEN' },
  { host: 'https://gitee.com', tokenEnv: 'GITEE_TOKEN' }
])

assert.deepEqual(
  readDestinations({ DESTINATIONS: '[{"host":"https://cnb.build","tokenEnv":"CNB_BUILD_TOKEN"}]' }),
  [{ host: 'https://cnb.build', tokenEnv: 'CNB_BUILD_TOKEN' }]
)

assert.throws(() => readDestinations({ DESTINATIONS: '[object Object]' }), /DESTINATIONS must be/)
assert.throws(() => readDestinations({}), /DESTINATIONS must be/)

console.log('readDestinations: ok')
