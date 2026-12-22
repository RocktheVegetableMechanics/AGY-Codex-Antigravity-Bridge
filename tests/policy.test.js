const { test } = require('node:test'),
  assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os')
const { open, authorize, hook, limits, real } = require('../plugin/bridge/store')
const { reserve, run, interpret } = require('../plugin/bridge/runner')
const { call } = require('../plugin/bridge/server')
const { settings } = require('../plugin/bridge/official')
test('A07 stale PID is never used for cancellation on reconnect', (t) => {
  const { db, p, args } = ctx(t)
  const j = reserve(db, p, args).job
  db.put('job:' + j.id, { ...j, heartbeat: Date.now() - 30000, pid: process.pid })
  require('../plugin/bridge/server').reconcile(db)
  assert.equal(db.get('job:' + j.id).state, 'interrupted')
  assert.equal(process.kill(process.pid, 0), true)
  assert.equal(reserve(db, p, args).duplicate, true)
})
test('A05 authentication failure must not start a worker', async (t) => {
  const { db, p, args } = ctx(t)
  const j = reserve(db, p, args).job
  await run(db, p, j, args, {
    prepare: async () => {
      throw Error('AUTH_REQUIRED')
    },
    launch() {
      assert.fail()
    },
  })
  assert.equal(j.error, 'AUTH_REQUIRED')
})
test('A01 a structured tool call creates a turn grant without reading prompt text', (t) => {
  const { db, args, invoke, sign } = ctx(t, false)
  assert.deepEqual(invoke({ hook_event_name: 'UserPromptSubmit', prompt: 'Use AGY' }), {})
  assert.equal(db.get('session:actor'), null)
  const { permissionDecision, updatedInput } = sign('agy_spawn', args)
  assert.equal(permissionDecision, 'allow')
  assert.deepEqual(authorize(db, 'agy_spawn', updatedInput).input, args)
  assert.equal(db.get('session:actor').cwd, args.cwd)
})
test('A01 unrelated, nested, historical and malformed calls cannot obtain a ticket', (t) => {
  const { db, invoke, sign, args } = ctx(t, false)
  assert.deepEqual(invoke({ hook_event_name: 'PreToolUse', tool_name: 'mcp__otheragy__agy_spawn' }), {})
  for (const fields of [{ agent_id: 'child' }, { agent_type: 'worker' }, { subagent_id: 'child' }, { turn_id: null }, { session_id: null }, { cwd: '.' }]) {
    assert.equal(sign('agy_spawn', args, fields).permissionDecision, 'deny')
  }
  assert.equal(sign('agy_spawn', [], {}).permissionDecision, 'deny')
  assert.equal(sign('agy_spawn', args, { review_only: true }), undefined)
  assert.equal(db.get('session:actor'), null)
})
test('A01 ended turns revoke all tickets and cannot displace a later turn', (t) => {
  const { db, invoke, sign, args } = ctx(t)
  const staleDispatch = sign('agy_spawn', args).updatedInput
  const staleStatus = sign('agy_list', {}).updatedInput
  invoke({ hook_event_name: 'Stop' })
  assert.throws(() => authorize(db, 'agy_spawn', staleDispatch), /REVOKED/)
  assert.throws(() => authorize(db, 'agy_list', staleStatus), /REVOKED/)
  assert.equal(sign('agy_spawn', args).permissionDecision, 'deny')

  const turn_id = 'next'
  const next = sign('agy_list', {}, { turn_id }).updatedInput
  invoke({ hook_event_name: 'Interrupt' })
  assert.equal(sign('agy_spawn', args).permissionDecision, 'deny')
  authorize(db, 'agy_list', next)
  const ending = sign('agy_list', {}, { turn_id }).updatedInput
  invoke({ hook_event_name: 'SessionEnd', turn_id: undefined })
  assert.throws(() => authorize(db, 'agy_list', ending), /REVOKED/)
  assert.equal(sign('agy_list', {}, { turn_id }).permissionDecision, 'deny')
})
test('A01 an interrupt before the first pre-tool hook closes that turn', (t) => {
  const { invoke, sign } = ctx(t, false)
  invoke({ hook_event_name: 'Interrupt' })
  assert.equal(sign('agy_list', {}).permissionDecision, 'deny')
  assert.equal(sign('agy_list', {}, { turn_id: 'next' }).permissionDecision, 'allow')
})
test('A01 a new turn without a stop event supersedes the prior turn and its tickets', (t) => {
  const { db, sign, args } = ctx(t)
  const stale = sign('agy_spawn', args).updatedInput
  const next = sign('agy_spawn', args, { turn_id: 'next' }).updatedInput
  assert.equal(sign('agy_spawn', args).permissionDecision, 'deny')
  assert.throws(() => authorize(db, 'agy_spawn', stale), /REVOKED/)
  assert.equal(authorize(db, 'agy_spawn', next).p.t, 'next')
})
test('A01 tickets allow time for host approval and still expire within the turn', (t) => {
  const { db, sign } = ctx(t)
  const start = Date.now()
  const first = sign('agy_list', {}).updatedInput
  const second = sign('agy_list', {}).updatedInput
  const now = t.mock.method(Date, 'now', () => start + 60000)
  authorize(db, 'agy_list', first)
  now.mock.mockImplementation(() => start + 6 * 60000)
  assert.throws(() => authorize(db, 'agy_list', second), /NO_TRUSTED/)
})
function ctx(t, first = true) {
  const cwd = real(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-unit-')))
  const db = open(cwd)
  t.after(() => {
    db.close()
    fs.rmSync(cwd, { recursive: true, force: true })
  })
  const event = { session_id: 'actor', turn_id: 'root', cwd }
  const invoke = (ev) => hook(db, { ...event, ...ev })
  const args = {
    cwd,
    mode: 'review',
    task: '评审加法函数',
    scope: 'fixture',
    deliverables: 'report',
    model: 'gemini-4-neon-low',
    client_key: 'first',
  }
  const sign = (name, a, fields) =>
    invoke({ hook_event_name: 'PreToolUse', tool_name: 'mcp__agy__' + name, tool_input: a, ...fields })
      .hookSpecificOutput
  const proof = (name, a, fields) => authorize(db, name, sign(name, a, fields).updatedInput).p
  const p = first ? proof('agy_spawn', args) : null
  if (p) require('./listed.cjs')(db, p, args.model)
  return { cwd, db, p, args, invoke, sign, proof }
}
test('A02/A06 parallel workers and one exact follow-up in a later turn', async (t) => {
  const { db, p, args, invoke, proof } = ctx(t)
  const driver = {
    prepare: async () => ({ opts: { useG1Credits: false }, check() {} }),
    launch(job, dir) {
      return require('node:child_process').spawn(
        process.execPath,
        [path.join(__dirname, 'fake.cjs'), 'review', job.model, job.conversation || ''],
        { cwd: dir, windowsHide: true },
      )
    },
  }
  const start = async (a, current = p) => {
    const { job } = reserve(db, current, a)
    job.snapshot = path.join(args.cwd, job.id)
    await run(db, current, job, a, driver)
    assert.equal(job.state, 'succeeded', job.error)
    return job
  }
  const [a, b] = await Promise.all([start(args), start({ ...args, client_key: 'other' })])
  assert.notEqual(a.conversation, b.conversation)
  invoke({ hook_event_name: 'Stop' })
  assert.throws(() => reserve(db, p, args), /REVOKED/)
  const { cwd, mode, model, ...brief } = args
  const resume = { ...brief, id: a.id, client_key: 'again' }
  const follow = await start(resume, proof('agy_resume', resume, { turn_id: 'follow-up' }))
  assert.equal(follow.conversation, a.conversation)
  assert.equal(follow.cwd, cwd)
  assert.equal(follow.mode, mode)
  assert.equal(follow.model, model)
})
test('A05/P5 no launch if credit policy lost on first or continued request', async (t) => {
  const { db, p, args } = ctx(t)
  const previous = reserve(db, p, args).job
  db.put('job:' + previous.id, { ...previous, conversation: 'known', state: 'succeeded' })
  for (const a of [
    { ...args, client_key: 'new' },
    { ...args, id: previous.id, client_key: 'continuation' },
  ]) {
    const job = reserve(db, p, a).job
    await run(db, p, job, a, {
      prepare: async () => ({ opts: { useG1Credits: true } }),
      launch() {
        assert.fail()
      },
    })
    assert.equal(job.error, 'BILLING_UNVERIFIED')
  }
})
test('A09 synthetic secret stays outside persisted data and the worker', async (t) => {
  const { db, p, args, cwd } = ctx(t)
  const text = 'BRIDGE_SECRET_' + require('node:crypto').randomUUID()
  fs.writeFileSync(path.join(cwd, 'unsafe.txt'), text)
  const a = { ...args, files: ['unsafe.txt'] }
  const job = reserve(db, p, a).job
  await run(db, p, job, a, {
    prepare() {
      assert.fail()
    },
  })
  assert.equal(job.error, 'SECRET_DETECTED')
  assert.equal(fs.readFileSync(path.join(cwd, 'state.sqlite')).includes(text), false)
})
test('A01/A02 workspace binding, development opt-in and turn expiration', (t) => {
  const { db, p, args, invoke, sign } = ctx(t)
  const dev = { ...args, mode: 'develop' }
  const { updatedInput } = sign('agy_spawn', dev)
  const authorized = authorize(db, 'agy_spawn', updatedInput)
  assert.throws(() => reserve(db, authorized.p, authorized.input), /DEVELOP_NOT_ENABLED/)
  assert.throws(() => reserve(db, p, { ...args, cwd: os.homedir() }), /SCOPE/)
  assert.equal(sign('agy_spawn', args, { cwd: os.homedir() }).permissionDecision, 'deny')
  const k = 'session:actor'
  db.put(k, { ...db.get(k), expires: Date.now() - 1 })
  assert.equal(sign('agy_spawn', args).permissionDecision, 'deny')
  assert.throws(() => reserve(db, p, args), /REVOKED/)
  invoke({ hook_event_name: 'Stop' })
  assert.equal(sign('agy_spawn', args).permissionDecision, 'deny')
})
test('P4 total cap, exact-session follow-up, no branching replay', (t) => {
  const { db, p, args } = ctx(t)
  let j = reserve(db, p, args).job
  const finish = () => db.put('job:' + j.id, { ...j, conversation: 'same-session', state: 'succeeded' })
  finish()
  for (let i = 0; i < limits.resume; i++) {
    const prev = j.id
    j = reserve(db, p, { ...args, id: prev, client_key: 'next' + i }).job
    assert.equal(j.conversation, 'same-session')
    assert.throws(() => reserve(db, p, { ...args, id: prev, client_key: 'dup' }), /BAD_RESUME/)
    finish()
  }
  assert.throws(() => reserve(db, p, { ...args, id: j.id, client_key: 'over' }), /BUDGET/)
  for (let i = limits.resume + 1; i < limits.total; i++) {
    j = reserve(db, p, { ...args, client_key: 'new' + i }).job
    finish()
  }
  assert.throws(() => reserve(db, p, { ...args, client_key: 'excess' }), /BUDGET/)
})
test('A03 strict review denies tools without removing user restrictions', () => {
  const policy = settings('review', {
    permissions: { deny: ['command(custom)'], allow: ['read_file(*)'] },
  })
  for (const rule of [
    'command(custom)',
    'command(*)',
    'read_file(*)',
    'write_file(*)',
    'mcp(*)',
    'read_url(*)',
    'execute_url(*)',
  ])
    assert.ok(policy.permissions.deny.includes(rule))
  assert.equal(policy.toolPermission, 'strict')
  for (const tool_name of [
    'run_command',
    'write_to_file',
    'view_file',
    'call_mcp_tool',
    'invoke_subagent',
  ])
    assert.throws(() =>
      interpret(
        { event: 'step_update', step_update: { step_type: 'tool', tool_name } },
        { mode: 'review' },
      ),
    )
})
test('A05 quota failure never launches or retries', async (t) => {
  const { db, p, args } = ctx(t)
  let attempts = 0
  const job = reserve(db, p, args).job
  await run(db, p, job, args, {
    prepare: async () => {
      attempts++
      throw Error('QUOTA_EXHAUSTED')
    },
    launch() {
      assert.fail()
    },
  })
  assert.equal(job.error, 'QUOTA_EXHAUSTED')
  assert.equal(attempts, 1)
  assert.equal(reserve(db, p, args).duplicate, true)
})
test('A06/A07 independent long Chinese jobs, one cancelled, bad session rejected', async (t) => {
  const { db, p, args, sign } = ctx(t)
  const j = reserve(db, p, { ...args, task: '评审'.repeat(5000) }).job
  const k = reserve(db, p, { ...args, client_key: 'second' }).job
  const get = (name, a) => call(db, name, sign(name, a).updatedInput)
  await get('agy_cancel', { id: j.id })
  assert.equal((await get('agy_status', { id: j.id })).cancellation_requested, true)
  assert.equal((await get('agy_wait', { id: k.id, timeout_ms: 1 })).cancellation_requested, false)
  assert.equal((await get('agy_list', {})).length, 2)
  assert.throws(
    () =>
      interpret(
        { event: 'result', result: { status: 'SUCCESS', conversation_id: 'other', response: 'ok' } },
        { conversation: 'expected' },
      ),
    /WRONG_SESSION/,
  )
})
test('A07 deadline expires without execution', async (t) => {
  const { db, p, args } = ctx(t)
  const j = reserve(db, p, args).job
  j.start = 0
  await run(db, p, j, args, {
    prepare() {
      assert.fail()
    },
  })
  assert.equal(j.state, 'timed_out')
})
test('A09 success report is not verification', async (t) => {
  const { db, p, args, sign } = ctx(t)
  const j = reserve(db, p, args).job
  db.put('job:' + j.id, { ...j, state: 'succeeded', report: 'All tests passed' })
  const r = await call(db, 'agy_result', sign('agy_result', { id: j.id }).updatedInput)
  assert.match(r.verification, /independently/i)
  assert.notEqual(
    require('node:child_process').spawnSync(process.execPath, ['-e', 'process.exit(1)']).status,
    0,
  )
})
