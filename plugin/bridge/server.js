'use strict'
const { createInterface } = require('node:readline')
const { version } = require('../.codex-plugin/plugin.json')
const { open, authorize, grant, requireThat: check, limits } = require('./store')
const cli = require('./official')
const { listModels } = require('./catalog')
const { reserve, run, running, err, developmentEnabled } = require('./runner')
const string = (description) => ({ type: 'string', description })
const id = { id: string('Task ID returned as task_id by this bridge.') }
const waitTimeout = {
  type: 'integer',
  description: 'Wait duration in milliseconds. Defaults to 20000 and is bounded to 0–45000.',
}
const brief = {
  task: string('Self-contained engineering task or follow-up, including the relevant context.'),
  scope: string('Optional boundaries and constraints for the work.'),
  deliverables: string('Optional expected outputs or acceptance criteria.'),
  client_key: string('Generate a key for this submission and reuse it when retrying identical work.'),
  files: {
    type: 'array',
    items: { type: 'string' },
    description:
      'Up to 20 relative paths to text files to share with Google. Review uses the brief and supplied text.',
  },
  timeout_ms: {
    type: 'integer',
    description: 'Worker time limit in milliseconds. Defaults to 45 minutes, subject to the session limit.',
  },
  wait: {
    type: 'boolean',
    default: false,
    description:
      'Wait briefly for status before returning the task ID. A task keeps running after the wait ends.',
  },
  wait_timeout_ms: waitTimeout,
}
function tool(name, description, properties = {}, required = []) {
  return {
    name: 'agy_' + name,
    description,
    inputSchema: {
      type: 'object',
      properties: {
        ...properties,
        bridge_ticket: string('Reserved for the trusted Codex hook. Omit.'),
      },
      required,
      additionalProperties: false,
    },
  }
}
const required = ['task', 'client_key']
const tools = [
  tool(
    'check',
    'Check the official Antigravity CLI, local login, bridge capacity, and development opt-in. Billing and quotas are verified at dispatch.',
  ),
  tool(
    'list_models',
    'Required before new tasks each turn. Copy exact IDs. Cached suggestions during network failures are not proof of availability.',
  ),
  tool(
    'spawn',
    'Submit an independent engineering task to Gemini via Google. Returns a task ID. The default is text-only review. Development requires user authorization and local opt-in, and may run commands with the current user’s privileges.',
    {
      ...brief,
      cwd: string('Absolute working directory. Defaults to the current Codex workspace.'),
      model: string('First call agy_list_models this turn. Copy one exact ID from its latest list. Never construct an ID.'),
      mode: {
        enum: ['review', 'develop'],
        type: 'string',
        default: 'review',
        description: 'Use review for read-only work and develop for authorized local edits or commands.',
      },
    },
    [...required, 'model'],
  ),
  tool(
    'resume',
    'Continue a completed Gemini task in the same Codex conversation and workspace. Preserves the original Gemini session, model, directory and mode, and returns a new task ID.',
    { ...brief, ...id },
    [...required, 'id'],
  ),
  tool(
    'list',
    'List bridge tasks for this Codex conversation and workspace, including previous turns.',
  ),
  tool('status', 'Get current state, elapsed time, and errors for one Gemini task.', id, ['id']),
  tool('result', 'Get the Gemini report and any recorded working-tree changes for one task.', id, ['id']),
  tool(
    'cancel',
    'Request cancellation of a queued or running Gemini task. Check status for the final outcome.',
    id,
    ['id'],
  ),
  tool(
    'wait',
    'Wait up to 45 seconds for a Gemini task to finish and return its status. The task keeps running if the wait ends first.',
    { ...id, timeout_ms: waitTimeout },
    ['id'],
  ),
]
const advice = {
  AUTH_REQUIRED: 'Sign in to the official Antigravity CLI and check its login status.',
  BAD_ARGUMENT: 'Check the tool schema for required fields, types, and supported options.',
  BAD_RESUME: 'Use a succeeded or partial task in this conversation and workspace that has no follow-up.',
  BILLING_UNVERIFIED: 'Check the personal-plan confirmation, disable credit usage and custom providers, and verify quota metadata.',
  BUDGET_LIMIT: 'Wait for an active task to finish or check the task and resume limits for this session.',
  CLI_UNAVAILABLE: 'Check the installation of the supported Antigravity CLI and run agy_check.',
  CLI_FAILED: 'A local CLI check failed. Inspect agy login --status and agy models locally.',
  CLI_TIMEOUT: 'A CLI check timed out. Check local responsiveness and connectivity.',
  NETWORK_ERROR: 'Check network connectivity to Google. Do not assume the CLI is missing or the login has expired.',
  MODEL_CATALOG_EMPTY: 'No supported Gemini IDs found. Inspect agy models and check bridge compatibility.',
  MODEL_LIST_REQUIRED: 'Call agy_list_models in this turn before submitting a new task. Copy an exact ID.',
  DEVELOP_NOT_ENABLED: 'Enable the local development opt-in only if the user authorizes local commands and writes.',
  INVALID_KEY: 'Use a client_key of 1–96 letters, digits, underscores, hyphens or periods.',
  KEY_CONFLICT: 'Retry with the original inputs or use a new client_key for different work.',
  MODEL_UNAVAILABLE: 'Run agy_list_models and use an available exact model identifier.',
  NO_TRUSTED_HOOK: 'Check that the AGY PreToolUse hook is installed and trusted in Codex. Omit bridge_ticket from tool arguments.',
  NOT_FOUND: 'Use agy_list to recover the task ID in this Codex conversation and workspace.',
  QUOTA_EXHAUSTED: 'Wait for the Antigravity quota to reset.',
  REVOKED: 'Use a current Codex turn and confirm the operation is still wanted.',
  REVIEW_HOOKS_UNVERIFIED: 'Check the local Antigravity hooks before starting a text-only review.',
  SCOPE_MISMATCH: 'Use the current Codex workspace, a directory inside it, or a registered worktree.',
  SECRET_DETECTED: 'Remove sensitive values and pass only the files needed for the task.',
  TASK_REQUIRED: 'Supply a nonempty task and omit any unused optional text fields.',
  TIMED_OUT: 'Check the worker deadline and session budget before submitting further work.',
  UNTRUSTED_CLI: 'Install the supported Antigravity CLI from Google in its standard location.',
  UNVERIFIED_CLI_VERSION: 'Check that the installed Antigravity CLI version is supported by this bridge.',
  WRITE_CONFLICT: 'Wait for the overlapping development task or use a separate registered worktree.',
  WRONG_SESSION: 'Check the original task and report the session mismatch before continuing.',
}
function view(j, result = false) {
  const { id, state, mode, model, cwd, start, elapsed, steps, error, tokens, report, before, after, parent } = j
  return {
    task_id: id,
    state,
    mode,
    model,
    cwd,
    elapsed_ms: elapsed ?? Date.now() - start,
    steps,
    error,
    error_stage: j.errorStage,
    error_message: error && advice[error],
    tokens,
    parent,
    cancellation_requested: !!j.cancel,
    ...(result
      ? { report, before, after, verification: 'Independently verify the findings, changes, and any reported tests.' }
      : {}),
  }
}
async function waitFor(read, timeout = 20000) {
  const end = Date.now() + Math.max(0, Math.min(timeout, 45000))
  let job = read()
  while (running(job)) {
    const delay = Math.min(250, end - Date.now())
    if (delay <= 0) break
    await new Promise((resolve) => setTimeout(resolve, delay))
    job = read()
  }
  return job
}
async function call(db, name, args) {
  const tool = tools.find((t) => t.name === name)
  check(
    tool &&
      args &&
      typeof args === 'object' &&
      !Array.isArray(args) &&
      tool.inputSchema.required.every((k) => Object.hasOwn(args, k)) &&
      Object.keys(args).every((k) => Object.hasOwn(tool.inputSchema.properties, k)),
    'BAD_ARGUMENT',
  )
  const { p, input: a } = authorize(db, name, args)
  const visible = (j) => j?.s === p.s && (j.root || j.cwd) === p.cwd
  const jobs = () => db.all('job')
  function read(id) {
    const j = db.get('job:' + id)
    check(visible(j), 'NOT_FOUND')
    return j
  }
  if (name === 'agy_check') {
    const { models, ...verified } = await cli.inspectCatalog(() => grant(db, p))
    return {
      ...verified,
      models: models.length,
      logged_in: true,
      limits,
      active: jobs().filter(running).length,
      billing: 'checked separately at dispatch',
      development: 'full current user privileges',
      development_enabled: developmentEnabled(db),
    }
  }
  if (name === 'agy_list_models') return listModels(db, p)
  if (name === 'agy_list')
    return jobs()
      .filter(visible)
      .map((j) => view(j))
  if (['agy_spawn', 'agy_resume'].includes(name)) {
    const { wait, wait_timeout_ms, ...work } = a
    check(wait === undefined || typeof wait === 'boolean', 'BAD_ARGUMENT')
    check(wait_timeout_ms === undefined || Number.isInteger(wait_timeout_ms), 'BAD_ARGUMENT')
    const { job, duplicate } = reserve(db, p, work)
    if (!duplicate) void run(db, p, job, work)
    const current = wait ? await waitFor(() => read(job.id), wait_timeout_ms) : job
    return { ...view(current), duplicate }
  }
  check(typeof a.id === 'string' && a.id.length > 0, 'BAD_ARGUMENT')
  if (name === 'agy_wait') {
    check(a.timeout_ms === undefined || Number.isInteger(a.timeout_ms), 'BAD_ARGUMENT')
    return view(await waitFor(() => read(a.id), a.timeout_ms))
  }
  if (name === 'agy_cancel')
    return db.tx(() => {
      const j = read(a.id)
      if (running(j)) {
        j.cancel = true
        db.put('job:' + a.id, j)
      }
      return view(j)
    })
  return view(read(a.id), name === 'agy_result')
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
            serverInfo: { name: 'agy', version },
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
      const code = err(e)
      const content = [{ type: 'text', text: code }]
      if (e.stage) content.push({ type: 'text', text: 'CLI stage: ' + e.stage })
      if (advice[code]) content.push({ type: 'text', text: advice[code] })
      send({
        jsonrpc: '2.0',
        id: req?.id ?? null,
        result: { isError: true, content },
      })
    }
  })
}
if (require.main === module) serve()
module.exports = { tools, call, reconcile }
