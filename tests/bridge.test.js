const { test } = require('node:test'),
  assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os')
const { open, authorize, hook, nested, limits, real } = require('../plugin/bridge/store')
const { run, reserve, material, validate, interpret } = require('../plugin/bridge/runner')
const cli = require('../plugin/bridge/official')
const { tools, call } = require('../plugin/bridge/server')
function fixture(t) {
  const cwd = real(fs.mkdtempSync(path.join(os.tmpdir(), 'agy 测试 ')))
  const db = open(cwd)
  fs.writeFileSync(path.join(db.dir, 'development.enabled'), '')
  t.after(() => {
    db.close()
    fs.rmSync(cwd, { recursive: true, force: true })
  })
  const event = { session_id: 's', turn_id: 't', cwd }
  const post = (hook_event_name, extra) => hook(db, { ...event, hook_event_name, ...extra })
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
  require('./listed.cjs')(db, p, args.model)
  return { db, p, args, post, sign, cwd }
}
test('A01 signed tool input is bound to the tool and cannot be forged or replayed', async (t) => {
  const { db, p, args, sign, post } = fixture(t)
  await assert.rejects(call(db, 'agy_spawn', args), /NO_TRUSTED/)
  const signed = sign('agy_spawn', { ...args, bridge_ticket: 'forged' })
  assert.notEqual(signed.bridge_ticket, 'forged')
  assert.throws(() => authorize(db, 'agy_resume', signed), /NO_TRUSTED/)
  assert.throws(() => authorize(db, 'agy_spawn', { ...signed, task: 'changed' }), /NO_TRUSTED/)
  assert.throws(() => authorize(db, 'agy_spawn', { ...signed, mode: 'review' }), /NO_TRUSTED/)
  authorize(db, 'agy_spawn', signed)
  assert.throws(() => authorize(db, 'agy_spawn', signed), /NO_TRUSTED/)
  reserve(db, p, args)
  const other = post('PreToolUse', { session_id: 'other', tool_name: 'mcp__agy__agy_list' }).hookSpecificOutput
  assert.deepEqual(await call(db, 'agy_list', other.updatedInput), [])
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
test('P1 stable CLI 1.x from 1.6.1 requires the official signature and every bridge option', () => {
  const flags = [
    '--settings',
    '--model',
    '--disable-slash-commands',
    '--conversation',
    '--input-format',
    '--output-format',
    '--print-timeout',
  ]
  const help = flags.join(' ')
  for (const version of ['1.6.1', '1.6.2', '1.6.3', '1.6.10', '1.7.0', '1.10.0']) {
    cli.trust(cli.exe, 'Google LLC', version, help)
    assert.throws(() => cli.trust(cli.exe, 'invalid', version, help), /UNTRUSTED_CLI/)
    assert.throws(() => cli.trust('fake', 'Google LLC', version, help), /UNTRUSTED_CLI/)
    for (const flag of flags)
      assert.throws(
        () => cli.trust(cli.exe, 'Google LLC', version, help.replace(flag, flag + '-other')),
        /UNVERIFIED_CLI_VERSION/,
      )
  }
  for (const version of ['1.5.99', '1.6.0', '1.6.2-beta', '1.7.0-rc.1', '1.07.0', '1.7', '2.0.0', ''])
    assert.throws(() => cli.trust(cli.exe, 'Google LLC', version, help), /UNVERIFIED_CLI_VERSION/)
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
