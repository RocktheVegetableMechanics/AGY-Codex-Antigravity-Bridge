'use strict'
const { createInterface } = require('node:readline')
const { open, authorize, requireThat: check, limits } = require('./store')
const cli = require('./official')
const { reserve, run, running, err } = require('./runner')
const string = { type: 'string' },
  id = { id: string }
const brief = {
  task: string,
  scope: string,
  deliverables: string,
  client_key: string,
  files: { type: 'array', items: string },
  timeout_ms: { type: 'integer' },
}
function tool(name, description, properties = {}, required = []) {
  return {
    name: 'agy_' + name,
    description,
    inputSchema: {
      type: 'object',
      properties: {
        ...properties,
        bridge_ticket: { type: 'string', description: 'Reserved for trusted hook. Omit.' },
      },
      required,
      additionalProperties: false,
    },
  }
}
const required = ['task', 'scope', 'deliverables', 'client_key']
const tools = [
  tool('check', 'On explicit request only. Verify local Antigravity login, CLI and capacity.'),
  tool('list_models', 'List verified Gemini models for this explicitly delegated task.'),
  tool(
    'spawn',
    'Only on direct user delegation to Gemini. Starts independent engineering work via Google. Develop allows unrestricted local commands and writes. No chat forwarding.',
    { ...brief, cwd: string, model: string, mode: { enum: ['review', 'develop'], type: 'string' } },
    [...required, 'cwd', 'model', 'mode'],
  ),
  tool('resume', 'Continue this authorized task in the same Gemini session.', { ...brief, ...id }, [
    ...required,
    'id',
  ]),
  tool('list', 'List bridge tasks for this conversation and project.'),
  ...['status', 'result', 'cancel'].map((n) =>
    tool(n, n + ' for one Gemini task by task_id.', id, ['id']),
  ),
  tool(
    'wait',
    'Wait up to 45 seconds for this Gemini task.',
    { ...id, timeout_ms: { type: 'integer' } },
    ['id'],
  ),
]
function view(j, result = false) {
  const { id, state, mode, model, start, elapsed, steps, error, tokens, report, before, after, parent } =
    j
  return {
    task_id: id,
    state,
    mode,
    model,
    elapsed_ms: elapsed ?? Date.now() - start,
    steps,
    error,
    tokens,
    parent,
    ...(result
      ? { report, before, after, verification: 'GPT must independently inspect changes and tests.' }
      : {}),
  }
}
async function call(db, name, args) {
  const tool = tools.find((t) => t.name === name)
  check(
    tool &&
      tool.inputSchema.required.every((k) => Object.hasOwn(args, k)) &&
      Object.keys(args).every((k) => Object.hasOwn(tool.inputSchema.properties, k)),
    'BAD_ARGUMENT',
  )
  const { p, input: a } = authorize(db, name, args)
  const visible = (j) => j?.s === p.s && (j.root || j.cwd) === p.cwd
  const jobs = () => db.all('job')
  if (name === 'agy_check')
    return {
      ...(await cli.verify()),
      models: (await cli.catalog()).length,
      logged_in: true,
      limits,
      active: jobs().filter(running).length,
      billing: 'checked separately at dispatch',
      development: 'full current user privileges',
    }
  if (name === 'agy_list_models') return { models: await cli.catalog() }
  if (name === 'agy_list')
    return jobs()
      .filter(visible)
      .map((j) => view(j))
  if (['agy_spawn', 'agy_resume'].includes(name)) {
    const { job, duplicate } = reserve(db, p, a)
    if (!duplicate) void run(db, p, job, a)
    return { ...view(job), duplicate }
  }
  const key = 'job:' + a.id
  function read() {
    const j = db.get(key)
    check(visible(j), 'NOT_FOUND')
    return j
  }
  let j = read()
  if (name === 'agy_cancel')
    db.tx(() => {
      j = read()
      if (running(j)) {
        j.cancel = true
        db.put(key, j)
      }
    })
  if (name === 'agy_wait') {
    const end = Date.now() + Math.max(0, Math.min(a.timeout_ms ?? 20000, 45000))
    while (running(j) && Date.now() < end) {
      await new Promise((r) => setTimeout(r, 250))
      j = read()
    }
  }
  return { ...view(j, name === 'agy_result'), cancellation_requested: !!j.cancel }
}
function reconcile(db) {
  db.tx(() => {
    db.sweep()
    for (const j of db.all('job'))
      if (running(j) && Date.now() - j.heartbeat > 15000) {
        j.state = 'interrupted'
        db.put('job:' + j.id, j)
      }
  })
}
function serve() {
  const db = open()
  reconcile(db)
  const lines = createInterface({ input: process.stdin })
  const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\n')
  lines.on('line', async (line) => {
    let req
    try {
      req = JSON.parse(line)
      if (req.id == null) return
      let result
      switch (req.method) {
        case 'initialize':
          result = {
            protocolVersion: req.params.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: 'agy', version: '0.1.0' },
          }
          break
        case 'ping':
          result = {}
          break
        case 'tools/list':
          result = { tools }
          break
        case 'tools/call': {
          const out = await call(db, req.params.name, req.params.arguments || {})
          result = { content: [{ type: 'text', text: JSON.stringify(out) }] }
          break
        }
        default:
          return send({
            jsonrpc: '2.0',
            id: req.id,
            error: { code: -32601, message: 'Method not found' },
          })
      }
      send({ jsonrpc: '2.0', id: req.id, result })
    } catch (e) {
      send({
        jsonrpc: '2.0',
        id: req?.id ?? null,
        result: { isError: true, content: [{ type: 'text', text: err(e) }] },
      })
    }
  })
}
if (require.main === module) serve()
module.exports = { tools, call, reconcile }
