const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { test } = require('node:test')
const { authorize, hook, open, real } = require('../plugin/bridge/store')
const { developmentEnabled, reserve, run } = require('../plugin/bridge/runner')

function fixture(t) {
  const tmp = real(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-runner-')))
  const project = path.join(tmp, 'project')
  const outside = path.join(tmp, 'project-other')
  const nested = path.join(project, '中文 folder')
  fs.mkdirSync(nested, { recursive: true })
  fs.mkdirSync(outside)
  const db = open(path.join(tmp, 'state'))
  t.after(() => {
    db.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  })
  const actor = { session_id: 'main', turn_id: 'first', cwd: project }
  const args = { model: 'gemini-helium-low', task: 'Review the project.', client_key: 'initial' }
  const marker = path.join(db.dir, 'development.enabled')
  function submit(input, context) {
    const name = input.id ? 'agy_resume' : 'agy_spawn'
    const signed = hook(db, {
      ...actor,
      ...context,
      hook_event_name: 'PreToolUse',
      tool_name: 'mcp__agy__' + name,
      tool_input: input,
    }).hookSpecificOutput.updatedInput
    const { p, input: authorized } = authorize(db, name, signed)
    if (!input.id) require('./listed.cjs')(db, p, args.model)
    return { ...reserve(db, p, authorized), p }
  }
  function finish(job) {
    const completed = { ...job, state: 'succeeded', conversation: randomUUID() }
    db.put('job:' + job.id, completed)
    return completed
  }
  return { args, db, marker, nested, outside, project, submit, finish }
}

test('minimal review defaults to host cwd and accepts real project subdirectories', (t) => {
  const { args, nested, project, submit } = fixture(t)
  const root = submit(args).job
  assert.equal(root.mode, 'review')
  assert.equal(root.cwd, project)
  assert.equal(submit(args).duplicate, true)
  const child = submit({ ...args, cwd: nested, client_key: 'child' }).job
  assert.equal(child.cwd, nested)
  assert.equal(child.root, project)
})

test('review uses the physical path when Windows virtualizes the reviews directory', (t) => {
  const { args, db, outside, submit, finish } = fixture(t)
  const logical = path.join(db.dir, 'reviews')
  const physical = path.join(outside, 'LocalCache', 'reviews')
  fs.mkdirSync(physical, { recursive: true })
  const native = fs.realpathSync.native
  t.mock.method(fs.realpathSync, 'native', (dir) => (dir === logical ? physical : native(dir)))
  const first = finish(submit(args).job)
  assert.equal(first.snapshot, path.join(physical, first.id))
  const follow = submit({ id: first.id, task: 'Continue.', client_key: 'follow' }).job
  assert.equal(follow.snapshot, first.snapshot)
})

test('review rejects a junction in place of the reviews directory', (t) => {
  const { args, db, outside, submit } = fixture(t)
  const reviews = path.join(db.dir, 'reviews')
  fs.symlinkSync(outside, reviews, 'junction')
  try {
    assert.throws(() => submit(args), /PATH_CHANGED/)
  } finally {
    fs.rmdirSync(reviews)
  }
  assert.deepEqual(fs.readdirSync(outside), [])
})

test('cwd rejects traversal, sibling trees, junctions and private metadata', (t) => {
  const { args, nested, outside, project, submit } = fixture(t)
  const junction = path.join(project, 'external')
  const internalAlias = path.join(project, 'alias')
  const metadata = path.join(project, '.git')
  fs.symlinkSync(outside, junction, 'junction')
  fs.symlinkSync(nested, internalAlias, 'junction')
  fs.mkdirSync(metadata)
  for (const cwd of [outside, nested + path.sep + '..', 'relative', junction, internalAlias, metadata])
    assert.throws(() => submit({ ...args, cwd }), /SCOPE_MISMATCH|LINK_DENIED|PATH_DENIED/, cwd)
})

test('recursion guard checks the task brief without interpreting path names', (t) => {
  const { args, project, submit } = fixture(t)
  const cwd = path.join(project, 'system prompt')
  fs.mkdirSync(cwd)
  assert.equal(submit({ ...args, cwd }).job.cwd, cwd)
  assert.throws(
    () => submit({ ...args, task: 'Start codex exec here.', client_key: 'recursive' }),
    /PROXY_OR_RECURSION/,
  )
})

test('explicit resume keeps the original cwd, model and access in the same session and project', (t) => {
  const { args, marker, nested, outside, submit, finish } = fixture(t)
  fs.writeFileSync(marker, '')
  const first = finish(submit({ ...args, cwd: nested }).job)
  const followup = { id: first.id, task: 'Check the second issue.', client_key: 'next' }
  const nextTurn = { turn_id: 'second' }
  assert.throws(() => submit(followup, { session_id: 'other' }), /BAD_RESUME/)
  assert.throws(() => submit(followup, { turn_id: 'unrelated-project', cwd: outside }), /BAD_RESUME/)
  for (const extra of [{ mode: 'develop' }, { model: 'gemini-4-neon-low' }, { cwd: outside }])
    assert.throws(() => submit({ ...followup, ...extra }, nextTurn), /BAD_RESUME/)
  const next = submit(followup, nextTurn).job
  assert.notEqual(next.gid, first.gid)
  assert.equal(next.parent, first.id)
  for (const key of ['cwd', 'root', 'mode', 'model', 'conversation', 'snapshot'])
    assert.equal(next[key], first[key])
  assert.throws(() => submit({ ...followup, client_key: 'branch' }, nextTurn), /BAD_RESUME/)
})

test('development requires its own regular-file opt-in and rechecks it before launch', async (t) => {
  const { args, db, marker, outside, submit, finish } = fixture(t)
  const develop = { ...args, mode: 'develop' }
  assert.equal(developmentEnabled(db), false)
  assert.throws(() => submit(develop), /DEVELOP_NOT_ENABLED/)
  fs.symlinkSync(outside, marker, 'junction')
  assert.equal(developmentEnabled(db), false)
  assert.throws(() => submit(develop), /DEVELOP_NOT_ENABLED/)
  fs.rmdirSync(marker)
  fs.writeFileSync(marker, '')
  assert.equal(developmentEnabled(db), true)
  const first = finish(submit(develop).job)
  fs.unlinkSync(marker)
  const followup = { id: first.id, task: 'Continue the implementation.', client_key: 'resume' }
  assert.throws(() => submit(followup, { turn_id: 'second' }), /DEVELOP_NOT_ENABLED/)
  fs.writeFileSync(marker, '')
  const { job, p } = submit(followup, { turn_id: 'second' })
  assert.equal(job.mode, 'develop')
  let launched = false
  await run(db, p, job, followup, {
    prepare: async () => {
      fs.unlinkSync(marker)
      return { opts: { useG1Credits: false } }
    },
    launch() {
      launched = true
    },
  })
  assert.equal(launched, false)
  assert.equal(job.state, 'failed')
  assert.equal(job.error, 'DEVELOP_NOT_ENABLED')
})
