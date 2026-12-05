const assert = require('node:assert/strict')
const { formatError, redact } = require('../../operation/mirror/node/lib/runtime/logger')

const ENV = { GH_TOKEN: 'supersecrettoken123' }

function testFormatError() {
  const error = Object.assign(new Error('Command failed: git push origin'), {
    name: 'Error',
    status: 1,
    signal: null,
    stdout: 'To https://github.com/x/y.git\n ! [rejected] main -> main (non-fast-forward)\n',
    stderr: 'error: failed to push some refs\n',
    stack: 'Error: Command failed: git push origin\n    at Object.<anonymous> (/app/mirror.js:1:1)'
  })
  const output = formatError(error, ENV)

  assert.match(output, /Command failed: git push origin/)
  assert.match(output, /status: 1/)
  assert.match(output, /stdout:[\s\S]*\[rejected\] main -> main/)
  assert.match(output, /stderr:[\s\S]*failed to push some refs/)
  assert.match(output, /at Object\.<anonymous> \(\/app\/mirror\.js:1:1\)/)
}

function testNamedError() {
  const output = formatError(Object.assign(new Error('bad status'), { name: 'HttpError', status: 404 }), ENV)
  assert.match(output, /bad status \(HttpError\)/)
  assert.match(output, /status: 404/)
}

function testRedact() {
  const raw = 'push https://user:supersecrettoken123@host/x.git failed, password=supersecrettoken123'
  const output = redact(raw, ENV)
  assert.ok(!output.includes('supersecrettoken123'), 'token must not leak')
  assert.match(output, /https:\/\/<redacted>@host/)
  assert.match(output, /password=<redacted>/)
}

function testCause() {
  const error = Object.assign(new Error('outer'), { cause: Object.assign(new Error('inner'), { status: 7 }) })
  const output = formatError(error, ENV)
  assert.match(output, /outer/)
  assert.match(output, /cause:[\s\S]*inner/)
  assert.match(output, /status: 7/)
}

function testCyclicCause() {
  const a = new Error('A')
  const b = new Error('B')
  a.cause = b
  b.cause = a
  const output = formatError(a, ENV)
  assert.match(output, /A/)
  assert.match(output, /B/)
  assert.match(output, /cause:[\s\S]*\[Circular\]/)
}

function testPrimitive() {
  assert.equal(formatError('plain string', ENV), 'ERROR: plain string')
  assert.equal(formatError(null, ENV), 'ERROR: null')
}

testFormatError()
testNamedError()
testRedact()
testCause()
testCyclicCause()
testPrimitive()
console.log('logger: ok')
