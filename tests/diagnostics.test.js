'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { diagnostic, readMetadata } = require('../plugin/bridge/diagnostics')
const { interpret } = require('../plugin/bridge/runner')

test('transport failures are distinct from rejected access, quota, and other CLI errors', () => {
  for (const text of ['failed to fetch quota: EOF', 'TLS handshake timeout', 'HTTP 503', 'ECONNRESET'])
    assert.equal(diagnostic(text), 'NETWORK_ERROR')
  for (const text of ['invalid_grant', 'Not logged in', '401 Unauthorized: EOF'])
    assert.equal(diagnostic(text), 'AUTH_REQUIRED')
  for (const text of ['RESOURCE_EXHAUSTED', 'Quota exceeded: EOF', '429 Too Many Requests'])
    assert.equal(diagnostic(text), 'QUOTA_EXHAUSTED')
  for (const text of ['403 Forbidden', 'x509: certificate error, EOF'])
    assert.equal(diagnostic(text), 'CLI_FAILED')
  assert.equal(diagnostic('unknown failure'), undefined)
  assert.throws(() => interpret({
    event: 'result', result: { status: 'ERROR', error: 'unexpected EOF' },
  }, {}), /^Error: NETWORK_ERROR$/)
})

test('a revoked turn cannot retry a failed metadata query', async () => {
  let attempts = 0
  const read = async () => { attempts++; throw Error('NETWORK_ERROR') }
  await assert.rejects(readMetadata(read, () => { throw Error('REVOKED') }), /REVOKED/)
  assert.equal(attempts, 1)
})

test('read retries share the original deadline', async (t) => {
  const start = Date.now()
  const clock = t.mock.method(Date, 'now', () => start)
  const budgets = []
  await assert.rejects(readMetadata(async (ms) => {
    budgets.push(ms)
    clock.mock.mockImplementation(() => start + 29500)
    throw Error('NETWORK_ERROR')
  }), /NETWORK_ERROR/)
  assert.deepEqual(budgets, [30000])
})
