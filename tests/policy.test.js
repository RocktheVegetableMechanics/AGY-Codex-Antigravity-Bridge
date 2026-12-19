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
test('A01 distinguish tool restrictions from negative delegation', () => {
  const { intent } = require('../plugin/bridge/store')
  assert.equal(intent('让 Gemini 只读评审，不得使用 shell。'), 'review')
  assert.equal(intent('让 Gemini 只读评审，无需其他工具。'), 'review')
  assert.equal(intent('让 Gemini 开发，不得调用 Gemini。'), null)
  assert.equal(intent('让 Gemini 不要改文件，只读评审。'), 'review')
})
function ctx(t) {
  const cwd = real(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-unit-')))
  const db = open(cwd)
  t.after(() => db.close())
  const event = { session_id: 'actor', turn_id: 'root', cwd }
  const invoke = (ev) => hook(db, { ...event, ...ev })
  invoke({ hook_event_name: 'UserPromptSubmit', prompt: '让 Gemini 只读评审' })
  const args = {
    cwd,
    mode: 'review',
    task: '评审加法函数',
    scope: 'fixture',
    deliverables: 'report',
    model: 'gemini-4-neon-low',
    client_key: 'first',
  }
  const sign = (name, a) =>
    invoke({ hook_event_name: 'PreToolUse', tool_name: 'mcp__agy__' + name, tool_input: a })
      .hookSpecificOutput
  const { p } = authorize(db, 'agy_spawn', sign('agy_spawn', args).updatedInput)
  return { cwd, db, p, args, invoke, sign }
}
test('A02/A06 parallel workers and one exact follow-up under a single grant', async (t) => {
  const { db, p, args, invoke } = ctx(t)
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
  const start = async (a) => {
    const { job } = reserve(db, p, a)
    job.snapshot = path.join(args.cwd, job.id)
    await run(db, p, job, a, driver)
    assert.equal(job.state, 'succeeded', job.error)
    return job
  }
  const [a, b] = await Promise.all([start(args), start({ ...args, client_key: 'other' })])
  assert.notEqual(a.conversation, b.conversation)
  const follow = await start({ ...args, id: a.id, client_key: 'again' })
  assert.equal(follow.conversation, a.conversation)
  invoke({ hook_event_name: 'Stop' })
  assert.throws(() => reserve(db, p, args), /REVOKED/)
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
test('A01/A02 grant expiration, revocation, privilege, cross-thread and replay', (t) => {
  const { db, p, args, invoke, sign } = ctx(t)
  assert.equal(sign('agy_spawn', { ...args, mode: 'develop' }).permissionDecision, 'deny')
  assert.throws(() => reserve(db, p, { ...args, mode: 'develop' }), /DENIED/)
  assert.throws(() => reserve(db, p, { ...args, cwd: os.homedir() }), /SCOPE/)
  const signed = sign('agy_spawn', args).updatedInput
  const k = 'proof:' + signed.bridge_ticket
  db.put(k, { ...db.get(k), expires: 1 })
  assert.throws(() => authorize(db, 'agy_spawn', signed), /NO_TRUSTED/)
  invoke({ hook_event_name: 'Stop' })
  assert.throws(() => reserve(db, p, args), /REVOKED/)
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
  assert.match(r.verification, /independently/)
  assert.notEqual(
    require('node:child_process').spawnSync(process.execPath, ['-e', 'process.exit(1)']).status,
    0,
  )
})
