const { test } = require('node:test'),
  assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os')
const { open, authorize, hook, nested, intent, limits } = require('../plugin/bridge/store')
const { run, reserve, material, validate, interpret } = require('../plugin/bridge/runner')
const cli = require('../plugin/bridge/official')
const { tools, call } = require('../plugin/bridge/server')
function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'agy 测试 '))
  const db = open(cwd)
  t.after(() => db.close())
  const event = { session_id: 's', turn_id: 't', cwd }
  const post = (hook_event_name, extra) => hook(db, { ...event, hook_event_name, ...extra })
  post('UserPromptSubmit', { prompt: '让 Gemini 修复单元测试' })
  const args = {
    cwd,
    mode: 'develop',
    model: 'gemini-4-neon-low',
    task: 'fix test',
    scope: 'fixture',
    deliverables: 'report',
    client_key: 'a',
  }
  function sign(name, a) {
    return post('PreToolUse', { tool_name: 'mcp__agy__' + name, tool_input: a }).hookSpecificOutput
      .updatedInput
  }
  const { p } = authorize(db, 'agy_spawn', sign('agy_spawn', args))
  return { db, p, args, post, sign, cwd }
}
test('A01 explicit only and no forged input', async (t) => {
  for (const x of [
    '讨论 Gemini',
    '让 Gemini 如何执行？',
    '“让 Gemini 修改”',
    '修改应用',
    '不要用 agy',
    'README: 让 Gemini 修复',
    '让 Gemini 不要修改',
  ])
    assert.equal(intent(x), null)
  assert.equal(intent('让 Gemini 只读评审'), 'review')
  const { db, args, sign, post } = fixture(t)
  await assert.rejects(call(db, 'agy_spawn', args), /NO_TRUSTED/)
  const signed = sign('agy_spawn', args)
  assert.throws(() => authorize(db, 'agy_spawn', { ...signed, task: 'changed' }))
  authorize(db, 'agy_spawn', signed)
  assert.throws(() => authorize(db, 'agy_spawn', signed))
  assert.equal(
    post('PreToolUse', { session_id: 'other', tool_name: 'mcp__agy__agy_spawn', tool_input: args })
      .hookSpecificOutput.permissionDecision,
    'deny',
  )
})
test('A02 duplicate, concurrency, reconnect, interrupt', (t) => {
  const { db, p, args, post, cwd } = fixture(t)
  const a = { ...args, mode: 'review' }
  const first = reserve(db, p, a).job
  assert.equal(reserve(db, p, a).duplicate, true)
  assert.throws(() => reserve(db, p, args), /KEY_CONFLICT/)
  for (const key of ['b', 'c']) reserve(db, p, { ...a, client_key: key })
  assert.throws(() => reserve(db, p, { ...a, client_key: 'd' }), /BUDGET/)
  const second = open(cwd)
  assert.equal(second.get('session:s').total, 3)
  second.close()
  post('Interrupt')
  assert.throws(() => reserve(db, p, a), /REVOKED/)
  assert.equal(db.get('job:' + first.id).state, 'queued')
})
test('P1 official path, signer, interface', () => {
  for (const input of [
    ['fake', 'Google LLC'],
    [cli.exe, 'invalid'],
    [cli.exe, 'Google LLC', '1.6.1', ''],
  ])
    assert.throws(() => cli.trust(...input))
})
test('A05/P5 source, credit override ignored, quota exhausted and no fallback', () => {
  const quota = ['gemini-weekly', 'gemini-5h'].map((id) => ({ id, remaining_fraction: 0.5 }))
  for (const mode of ['review', 'develop']) {
    const cfg = cli.settings(mode, {})
    cli.billing({}, cfg, quota, true, true)
    for (const bad of [{ useG1Credits: true }, { modelProvider: 'gemini' }])
      assert.throws(() => cli.billing(bad, cfg, quota, true, true))
    assert.throws(() => cli.billing({}, {}, quota, true, true))
    assert.throws(() => cli.billing({}, cfg, quota, false, true))
    assert.throws(() => cli.billing({}, cfg, quota, true, false))
    assert.throws(
      () =>
        cli.billing(
          {},
          cfg,
          quota.map((o) => ({ ...o, remaining_fraction: 0 })),
          true,
          true,
        ),
      /QUOTA/,
    )
  }
  assert.equal(limits.retry, 0)
})
test('P2/P3/A09 no credential or raw proxy', (t) => {
  const { args, cwd } = fixture(t)
  process.env.GEMINI_API_KEY = 'BRIDGE_SECRET'
  assert.equal(cli.env().GEMINI_API_KEY, undefined)
  fs.writeFileSync(path.join(cwd, 'fixture.txt'), 'BRIDGE_SECRET')
  for (const f of ['fixture.txt', '../outside', '.env']) assert.throws(() => material(cwd, [f]))
  for (const extra of [{ messages: [] }, { task: 'external agent loop' }, { task: 'BRIDGE_SECRET' }])
    assert.throws(() => validate({ ...args, ...extra }))
  const j = {}
  interpret({ event: 'result', result: { status: 'SUCCESS', response: 'BRIDGE_SECRET' } }, j)
  assert.ok(!JSON.stringify(j).includes('BRIDGE_SECRET'))
})
test('P4/A08 loop markers, writes, model and escalation', (t) => {
  const { db, p, args } = fixture(t)
  for (const k of ['DCB_TASK_ID', 'CODEX_SUBAGENT_BRIDGE_TASK_ID', 'AGY_BRIDGE_CHILD'])
    assert.ok(nested({ [k]: 'x' }))
  for (const model of ['claude', 'gemini-pro-orchestrator', 'gemini-4-carbon-xhigh-invalid'])
    assert.throws(() => reserve(db, p, { ...args, model }))
  reserve(db, p, args)
  assert.throws(() => reserve(db, p, { ...args, client_key: 'b' }), /WRITE_CONFLICT/)
})
test('A06 nine MCP tools', () => assert.equal(new Set(tools.map((t) => t.name)).size, 9))
for (const scenario of ['ok', 'soft', 'empty', 'bad', 'cancel', 'recursion', 'child'])
  test('A07 fixture ' + scenario, async (t) => {
    const { db, p, args } = fixture(t)
    const job = reserve(db, p, args).job
    if (scenario === 'child') {
      process.env.AGY_TEST_CHILD = path.join(args.cwd, 'codex.exe')
      const csharp =
        'public class Fixture { public static void Main(){System.Threading.Thread.Sleep(12000);} }'
      require('node:child_process').execFileSync(
        cli.shell,
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "Add-Type -TypeDefinition '" +
            csharp +
            "' -OutputAssembly $env:AGY_TEST_CHILD -OutputType ConsoleApplication",
        ],
        { windowsHide: true },
      )
    }
    const driver = {
      prepare: async () => ({ opts: { useG1Credits: false }, check() {} }),
      launch(j, dir) {
        return require('node:child_process').spawn(
          process.execPath,
          [path.join(__dirname, 'fake.cjs'), scenario, j.model],
          { cwd: dir, windowsHide: true },
        )
      },
    }
    if (scenario === 'cancel')
      setTimeout(
        () =>
          db.tx(() => {
            const k = 'job:' + job.id
            db.put(k, { ...db.get(k), cancel: true })
          }),
        1800,
      )
    await run(db, p, job, args, driver)
    assert.equal(
      job.state,
      { ok: 'succeeded', soft: 'partial', cancel: 'cancelled' }[scenario] || 'failed',
      job.error,
    )
    if (scenario === 'recursion') assert.equal(job.error, 'RECURSION')
    if (scenario === 'child') {
      assert.equal(job.error, 'RECURSION')
      const childPid = Number(fs.readFileSync(path.join(args.cwd, 'child.pid'), 'utf8'))
      assert.throws(() => process.kill(childPid, 0))
      delete process.env.AGY_TEST_CHILD
    }
  })
