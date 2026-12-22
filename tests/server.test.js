const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { open, hook, real } = require('../plugin/bridge/store')
const cli = require('../plugin/bridge/official')
const { call, tools } = require('../plugin/bridge/server')

function fixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-server-'))
  const cwd = path.join(real(tmp), 'workspace')
  fs.mkdirSync(cwd)
  t.mock.method(os, 'homedir', () => tmp)
  const db = open(path.join(tmp, 'state'))
  t.after(() => {
    db.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  })
  function invoke(name, args = {}, turn = 'first') {
    const output = hook(db, {
      hook_event_name: 'PreToolUse',
      session_id: 'codex-session',
      turn_id: turn,
      cwd,
      tool_name: 'mcp__agy__' + name,
      tool_input: args,
    }).hookSpecificOutput
    assert.equal(output.permissionDecision, 'allow')
    return call(db, name, output.updatedInput)
  }
  return { cwd, db, invoke }
}

const submission = { task: 'Review the fixture.', model: 'gemini-helium-low', client_key: 'review' }

test('a current list is mandatory before a new job, even for plausible IDs', async (t) => {
  const { db, invoke } = fixture(t)
  t.mock.method(cli, 'catalog', async () => [submission.model])
  t.mock.method(cli, 'prepare', async () => { throw Error('MODEL_UNAVAILABLE') })
  await assert.rejects(invoke('agy_spawn', submission), /MODEL_LIST_REQUIRED/)
  const result = await invoke('agy_list_models')
  assert.equal(result.source, 'live')
  for (const model of ['gemini-4-helium-low', 'gemini-helium-high', 'gemini-helium']) {
    await assert.rejects(invoke('agy_spawn', { ...submission, model }), /MODEL_UNAVAILABLE/)
  }
  assert.equal(db.all('job').length, 0)
  assert.equal(db.get('session:codex-session').total, 0)
  const job = await invoke('agy_spawn', { ...submission, wait: true })
  assert.equal(job.error, 'MODEL_UNAVAILABLE')
  await assert.rejects(invoke('agy_spawn', submission, 'second'), /MODEL_LIST_REQUIRED/)
})

test('cached suggestions require a list call, expire without extension, and cannot replace live preflight', async (t) => {
  const { invoke } = fixture(t)
  const start = Date.now()
  const clock = t.mock.method(Date, 'now', () => start)
  const list = t.mock.method(cli, 'catalog', async () => [submission.model])
  await invoke('agy_list_models')
  list.mock.mockImplementation(async () => { throw Error('NETWORK_ERROR') })
  clock.mock.mockImplementation(() => start + 120000)
  const hint = await invoke('agy_list_models', {}, 'next')
  assert.deepEqual(hint.models, [submission.model])
  assert.equal(hint.source, 'cache')
  assert.equal(hint.error, 'NETWORK_ERROR')
  assert.equal(hint.age_ms, 120000)
  const prepare = t.mock.method(cli, 'prepare', async () => { throw Error('NETWORK_ERROR') })
  const launch = t.mock.method(cli, 'launch', () => assert.fail('Unexpected worker launch'))
  const job = await invoke('agy_spawn', submission, 'next')
  await new Promise((resolve) => setImmediate(resolve))
  const failed = await invoke('agy_status', { id: job.task_id }, 'next')
  assert.equal(failed.error, 'NETWORK_ERROR')
  assert.match(failed.error_message, /network/i)
  assert.equal(prepare.mock.callCount(), 1)
  assert.equal(launch.mock.callCount(), 0)
  clock.mock.mockImplementation(() => start + 600001)
  await assert.rejects(invoke('agy_list_models', {}, 'next'), /NETWORK_ERROR/)
  await assert.rejects(invoke('agy_spawn', { ...submission, client_key: 'another' }, 'next'), /MODEL_LIST_REQUIRED/)
  assert.equal((await invoke('agy_spawn', submission, 'next')).duplicate, true)
})

test('failed auth invalidates cached models and revoked catalog replies cannot authorize a new turn', async (t) => {
  const { invoke } = fixture(t)
  const list = t.mock.method(cli, 'catalog', async () => [submission.model])
  await invoke('agy_list_models')
  for (const code of ['AUTH_REQUIRED', 'NETWORK_ERROR']) {
    list.mock.mockImplementation(async () => { throw Error(code) })
    await assert.rejects(invoke('agy_list_models'), new RegExp(code))
  }
  let complete
  list.mock.mockImplementation(() => new Promise((resolve) => { complete = resolve }))
  const pending = invoke('agy_list_models')
  await invoke('agy_list', {}, 'next')
  complete([submission.model])
  await assert.rejects(pending, /REVOKED/)
  await assert.rejects(invoke('agy_spawn', submission, 'next'), /MODEL_LIST_REQUIRED/)
})

test('tool schemas offer a minimal review and continuation with exact model selection', () => {
  const schemas = new Map(tools.map(({ name, inputSchema }) => [name, inputSchema]))
  assert.equal(schemas.size, 9)
  assert.deepEqual(schemas.get('agy_spawn').required, ['task', 'client_key', 'model'])
  assert.deepEqual(schemas.get('agy_resume').required, ['task', 'client_key', 'id'])
  assert.equal(schemas.get('agy_spawn').properties.mode.default, 'review')
  assert.equal(schemas.get('agy_resume').properties.model, undefined)
  assert.equal(schemas.get('agy_resume').properties.cwd, undefined)
  assert.equal(schemas.get('agy_resume').properties.mode, undefined)
})

test('spawn defaults to review in the ticket workspace and an optional wait preserves idempotency', async (t) => {
  const { cwd, db, invoke } = fixture(t)
  let failPreflight
  const prepare = t.mock.method(cli, 'prepare', () =>
    new Promise((_, reject) => {
      failPreflight = reject
    }),
  )
  const launch = t.mock.method(cli, 'launch', () => assert.fail('Unexpected worker launch'))
  await assert.rejects(invoke('agy_spawn', { ...submission, wait: 'true' }), /BAD_ARGUMENT/)
  t.mock.method(cli, 'catalog', async () => [submission.model])
  await invoke('agy_list_models')
  const initial = await invoke('agy_spawn', submission)
  let waited
  try {
    assert.equal(initial.cwd, cwd)
    assert.equal(initial.mode, 'review')
    assert.equal(initial.model, submission.model)
    assert.equal(initial.state, 'queued')
    assert.equal(initial.duplicate, false)
    const pending = await invoke('agy_spawn', { ...submission, wait: true, wait_timeout_ms: 0 })
    assert.equal(pending.task_id, initial.task_id)
    assert.equal(pending.state, 'queued')
    assert.equal(pending.duplicate, true)
    waited = invoke('agy_spawn', { ...submission, wait: true, wait_timeout_ms: 1000 })
  } finally {
    failPreflight?.(Error('AUTH_REQUIRED'))
  }
  const terminal = await waited
  assert.equal(terminal.task_id, initial.task_id)
  assert.equal(terminal.state, 'failed')
  assert.equal(terminal.error, 'AUTH_REQUIRED')
  assert.match(terminal.error_message, /Sign in/)
  assert.equal(prepare.mock.callCount(), 1)
  assert.equal(launch.mock.callCount(), 0)
  assert.equal(db.all('job').length, 1)
})

test('resume preserves the original directory, mode, model and conversation in a later turn', async (t) => {
  const { cwd, db, invoke } = fixture(t)
  const dir = path.join(cwd, 'child')
  fs.mkdirSync(dir)
  const prepare = t.mock.method(cli, 'prepare', async () => {
    throw Error('QUOTA_EXHAUSTED')
  })
  t.mock.method(cli, 'launch', () => assert.fail('Unexpected worker launch'))
  t.mock.method(cli, 'catalog', async () => [submission.model])
  await invoke('agy_list_models')
  const original = await invoke('agy_spawn', {
    ...submission,
    cwd: dir,
    mode: 'review',
    scope: 'One fixture',
    deliverables: 'Findings',
    wait: true,
  })
  const key = 'job:' + original.task_id
  const conversation = 'b37de7ac-a580-4286-b072-e8923fe3c91d'
  db.put(key, { ...db.get(key), state: 'succeeded', conversation })

  const args = { id: original.task_id, task: 'Check the findings.', client_key: 'follow-up', wait: true }
  await assert.rejects(invoke('agy_resume', { ...args, mode: 'develop' }, 'second'), /BAD_ARGUMENT/)
  const next = await invoke('agy_resume', args, 'second')
  assert.equal(next.parent, original.task_id)
  assert.equal(next.cwd, dir)
  assert.equal(next.mode, 'review')
  assert.equal(next.model, submission.model)
  assert.equal(next.error, 'QUOTA_EXHAUSTED')
  assert.equal(db.get('job:' + next.task_id).conversation, conversation)
  assert.equal(prepare.mock.callCount(), 2)
})

test('agy_check uses one verified catalog inspection and reports development opt-in', async (t) => {
  const { db, invoke } = fixture(t)
  const verified = { exe: cli.exe, signer: 'Google LLC', version: '1.6.1' }
  const inspect = t.mock.method(cli, 'inspectCatalog', async () => ({
    ...verified,
    models: [submission.model],
  }))
  t.mock.method(cli, 'verify', () => assert.fail('Unexpected duplicate verification'))
  t.mock.method(cli, 'catalog', () => assert.fail('Unexpected duplicate catalog lookup'))
  const check = await invoke('agy_check')
  assert.equal(inspect.mock.callCount(), 1)
  assert.equal(check.signer, verified.signer)
  assert.equal(check.models, 1)
  assert.equal(check.logged_in, true)
  assert.equal(check.development_enabled, false)
  fs.writeFileSync(path.join(db.dir, 'development.enabled'), '')
  assert.equal((await invoke('agy_check')).development_enabled, true)
  assert.equal(inspect.mock.callCount(), 2)
})
