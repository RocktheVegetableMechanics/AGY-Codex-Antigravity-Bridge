'use strict'
const assert = require('node:assert/strict')
const { spawn, spawnSync } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { once } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createInterface } = require('node:readline')
const { test } = require('node:test')

const bridge = path.join(__dirname, '..', 'plugin', 'bridge')
const model = 'gemini-helium-low'

test('offline MCP README review and cross-turn follow-up', { timeout: 30000 }, async (t) => {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy MCP fixture ')))
  const profile = path.join(base, 'profile')
  const local = path.join(profile, 'AppData', 'Local')
  const project = path.join(base, 'project')
  const otherProject = path.join(base, 'other-project')
  const docs = path.join(project, 'docs')
  const readme = path.join(docs, 'README.md')
  const evidence = `Run the installation script for sample ${randomUUID()}.`
  const source = `# Setup\n\n${evidence}\n`
  const exe = path.join(local, 'agy', 'bin', 'agy.exe')
  const registry = path.join(local, 'AgySubagentBridge')
  let server
  let closed
  t.after(async () => {
    if (server && server.exitCode === null) server.kill()
    await closed
    fs.rmSync(base, { recursive: true, force: true })
  })
  for (const dir of [docs, otherProject, path.dirname(exe), registry])
    fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(exe, 'Offline fixture placeholder')
  fs.writeFileSync(path.join(registry, 'personal-plan.confirmed'), '')
  fs.writeFileSync(readme, source)

  const env = {
    ...process.env,
    NODE_OPTIONS: '',
    USERPROFILE: profile,
    LOCALAPPDATA: local,
    APPDATA: path.join(profile, 'AppData', 'Roaming'),
    CODEX_HOME: path.join(profile, '.codex'),
  }
  for (const key of ['AGY_BRIDGE_CHILD', 'CODEX_SUBAGENT_BRIDGE_TASK_ID', 'DCB_TASK_ID', 'CODEX_SUBAGENT_BRIDGE_DEPTH'])
    delete env[key]
  const options = { cwd: project, env, windowsHide: true }
  server = spawn(process.execPath, [
    '--require', path.join(__dirname, 'mcp-cli.cjs'), path.join(bridge, 'server.js'),
  ], options)
  closed = once(server, 'close')
  let stderr = ''
  server.stderr.on('data', (data) => { stderr += data })
  const output = createInterface({ input: server.stdout })[Symbol.asyncIterator]()
  let rpcId = 0
  async function rpc(method, params) {
    const id = ++rpcId
    server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    const { value } = await output.next()
    assert.ok(value, stderr || 'MCP server closed before responding')
    const reply = JSON.parse(value)
    assert.equal(reply.jsonrpc, '2.0')
    assert.equal(reply.id, id)
    assert.ok(reply.result, JSON.stringify(reply))
    return reply.result
  }
  const context = { session_id: 'fixture-session', turn_id: 'first-turn', cwd: project }
  function hook(hook_event_name, payload = {}) {
    const response = spawnSync(process.execPath, [path.join(bridge, 'hook.js')], {
      ...options, encoding: 'utf8', timeout: 5000,
      input: JSON.stringify({ ...context, ...payload, hook_event_name }),
    })
    assert.equal(response.status, 0, response.stderr || String(response.error || ''))
    return JSON.parse(response.stdout)
  }
  function sign(name, args, contextOverride) {
    const { hookSpecificOutput } = hook('PreToolUse', {
      ...contextOverride,
      tool_name: 'mcp__agy__' + name, tool_input: args,
    })
    assert.equal(hookSpecificOutput.permissionDecision, 'allow')
    assert.ok(hookSpecificOutput.updatedInput.bridge_ticket)
    return hookSpecificOutput.updatedInput
  }
  async function call(name, args) {
    const result = await rpc('tools/call', { name, arguments: sign(name, args) })
    assert.equal(result.isError ?? false, false, `${name}: ${result.content[0].text}`)
    return JSON.parse(result.content[0].text)
  }

  const init = await rpc('initialize', {
    protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'offline-fixture', version: '1' },
  })
  assert.equal(init.serverInfo.version, '0.2.3')
  server.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
  const { tools } = await rpc('tools/list')
  assert.equal(tools.length, 9)
  const spawnTool = tools.find(({ name }) => name === 'agy_spawn')
  assert.deepEqual([...spawnTool.inputSchema.required].sort(), ['client_key', 'model', 'task'])

  // The host supplies structured arguments without forwarding a UserPromptSubmit event.
  const request = {
    task: '评审 README 安装步骤是否清楚。',
    client_key: 'readme',
    model,
    cwd: docs,
    files: ['README.md'],
  }
  const unsigned = await rpc('tools/call', { name: 'agy_spawn', arguments: request })
  assert.equal(unsigned.isError, true)
  assert.equal(unsigned.content[0].text, 'NO_TRUSTED_HOOK')
  async function blocked(args, code) {
    const result = await rpc('tools/call', { name: 'agy_spawn', arguments: sign('agy_spawn', args) })
    assert.equal(result.isError, true)
    assert.equal(result.content[0].text, code)
  }
  await blocked(request, 'MODEL_LIST_REQUIRED')
  const fault = path.join(local, 'fault.json')
  const inject = (command, fields) => fs.writeFileSync(fault, JSON.stringify({ command, calls: 0, ...fields }))
  const calls = () => JSON.parse(fs.readFileSync(fault)).calls
  for (const [command, fields, code, count] of [
    ['login', { stderr: 'Post "https://example.invalid": EOF BRIDGE_SECRET' }, 'NETWORK_ERROR', 2],
    ['login', { success: true, out: 'Not signed in' }, 'AUTH_REQUIRED', 1],
    ['login', { stderr: 'invalid_grant: token revoked' }, 'AUTH_REQUIRED', 1],
    ['models', { error: { code: 'ENOENT' } }, 'CLI_UNAVAILABLE', 1],
    ['models', { error: { killed: true } }, 'CLI_TIMEOUT', 1],
    ['models', { stderr: 'BRIDGE_SECRET' }, 'CLI_FAILED', 1],
    ['models', { success: true, out: 'unsupported-model' }, 'MODEL_CATALOG_EMPTY', 1],
  ]) {
    inject(command, fields)
    const name = 'agy_list_models'
    const result = await rpc('tools/call', { name, arguments: sign(name, {}) })
    assert.equal(result.isError, true)
    assert.equal(result.content[0].text, code)
    if (code !== 'MODEL_CATALOG_EMPTY') assert.equal(result.content[1].text, 'CLI stage: ' + command)
    assert.doesNotMatch(JSON.stringify(result), /BRIDGE_SECRET|example\.invalid/)
    assert.equal(calls(), count)
  }
  inject('models', { stderr: 'connection reset by peer', once: true })
  assert.deepEqual(await call('agy_list_models', {}), { models: [model], source: 'live' })
  assert.equal(calls(), 2)
  await blocked({ ...request, model: 'gemini-4-helium-low' }, 'MODEL_UNAVAILABLE')
  assert.deepEqual(await call('agy_list', {}), [])
  inject('models', { stderr: 'unexpected EOF' })
  assert.equal((await call('agy_list_models', {})).source, 'cache')
  assert.equal(calls(), 2)
  const failed = await call('agy_spawn', { ...request, client_key: 'offline', wait: true })
  assert.equal(failed.error, 'NETWORK_ERROR')
  assert.equal(failed.error_stage, 'models')
  assert.equal(calls(), 4)
  inject('usage', { stderr: 'quota exhausted: EOF' })
  const limited = await call('agy_spawn', { ...request, client_key: 'limit', wait: true })
  assert.equal(limited.error, 'QUOTA_EXHAUSTED')
  assert.equal(limited.error_stage, 'usage')
  assert.equal(calls(), 1)
  inject('usage', { stderr: 'TLS handshake timeout', once: true })
  const queued = await call('agy_spawn', request)
  assert.equal(queued.mode, 'review')
  assert.equal(queued.model, model)
  assert.equal(queued.cwd, docs)
  const id = queued.task_id
  const waited = await call('agy_wait', { id, timeout_ms: 8000 })
  assert.equal(waited.state, 'succeeded', waited.error)
  assert.equal(calls(), 2)
  fs.unlinkSync(fault)
  const result = await call('agy_result', { id })
  assert.equal(result.report, `The README says “${evidence}” but omits how to open PowerShell.`)
  const retried = await call('agy_spawn', { ...request, wait: true })
  assert.equal(retried.duplicate, true)
  assert.equal(retried.task_id, id)

  hook('Stop')
  const followUp = { id, task: 'Which prerequisite should come first?', client_key: 'follow' }
  const otherContext = { cwd: otherProject, turn_id: 'other-project-turn' }
  const crossProject = await rpc('tools/call', {
    name: 'agy_resume', arguments: sign('agy_resume', followUp, otherContext),
  })
  assert.equal(crossProject.isError, true)
  assert.equal(crossProject.content[0].text, 'BAD_RESUME')
  hook('Stop', otherContext)

  context.turn_id = 'second-turn'
  const follow = await call('agy_resume', {
    ...followUp, wait: true, wait_timeout_ms: 8000,
  })
  assert.equal(follow.state, 'succeeded', follow.error)
  assert.equal(follow.mode, 'review')
  assert.equal(follow.model, model)
  assert.equal(follow.cwd, docs)
  assert.equal(follow.parent, id)
  assert.notEqual(follow.task_id, id)
  const continued = await call('agy_result', { id: follow.task_id })
  assert.equal(continued.report, 'Continue by listing PowerShell 7 before the install command.')
  assert.equal(fs.readFileSync(readme, 'utf8'), source)
  assert.deepEqual(fs.readdirSync(docs), ['README.md'])

  hook('SessionEnd')
  server.stdin.end()
  assert.deepEqual(await closed, [0, null], stderr)
})
