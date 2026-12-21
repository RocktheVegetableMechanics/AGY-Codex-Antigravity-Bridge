'use strict'
const { DatabaseSync } = require('node:sqlite')
const { randomUUID, createHash } = require('node:crypto')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os')
const home = path.join(os.homedir(), 'AppData', 'Local', 'AgySubagentBridge')
function requireThat(ok, code) {
  if (!ok) throw Object.assign(new Error(code), { code })
}
const canonical = (v) =>
  Array.isArray(v)
    ? v.map(canonical)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, canonical(v[k])]),
        )
      : v
const hash = (v) =>
  createHash('sha256')
    .update(JSON.stringify(canonical(v)))
    .digest('hex')
const real = (p) => fs.realpathSync.native(p)
const overlaps = (a, b) =>
  [a, b].some((x, i) => {
    const r = path.relative(x, i ? a : b)
    return !r || (!path.isAbsolute(r) && !r.startsWith('..' + path.sep) && r !== '..')
  })
const limits = { parallel: 3, total: 8, resume: 4, retry: 0, duration: 14400000 }
function nested(env = process.env) {
  return !!(
    env.CODEX_SUBAGENT_BRIDGE_TASK_ID ||
    env.DCB_TASK_ID ||
    env.AGY_BRIDGE_CHILD ||
    env.CODEX_SUBAGENT_BRIDGE_DEPTH
  )
}
function open(dir = home) {
  fs.mkdirSync(dir, { recursive: true })
  dir = real(dir)
  const db = new DatabaseSync(path.join(dir, 'state.sqlite'))
  db.exec(
    'PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS items(k TEXT PRIMARY KEY, value TEXT NOT NULL)',
  )
  const get = (k) => JSON.parse(db.prepare('SELECT value FROM items WHERE k=?').get(k)?.value || 'null')
  const put = (k, v) => db.prepare('INSERT OR REPLACE INTO items VALUES(?,?)').run(k, JSON.stringify(v))
  const del = (k) => db.prepare('DELETE FROM items WHERE k=?').run(k)
  const all = (prefix) =>
    db
      .prepare('SELECT value FROM items WHERE k LIKE ?')
      .all(prefix + ':%')
      .map((x) => JSON.parse(x.value))
  function tx(f) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const v = f()
      db.exec('COMMIT')
      return v
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  function sweep() {
    db
      .prepare(
        "DELETE FROM items WHERE coalesce(json_extract(value,'$.retainUntil'), json_extract(value,'$.expires')) < ?",
      )
      .run(Date.now())
  }
  return { dir, get, put, del, all, tx, sweep, close: () => db.close() }
}
const lifecycle = ['Stop', 'Interrupt', 'SessionEnd']
const validId = (id) => typeof id === 'string' && id.length > 0
const toolPattern = /^mcp__agy__(agy_[a-z_]+)$/
const ticketDuration = 5 * 60000
const closedTurn = (session, turn) => 'closed:' + JSON.stringify([session, turn])
function deny(reason) {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  }
}
function hook(db, e) {
  const { hook_event_name: event, session_id: s, turn_id: t } = e
  const preTool = event === 'PreToolUse'
  const name = preTool && typeof e.tool_name === 'string' && toolPattern.exec(e.tool_name)?.[1]
  if (preTool ? !name || e.review_only : !lifecycle.includes(event)) return {}
  if (!validId(s) || nested() || e.agent_id || e.subagent_id || e.agent_type)
    return preTool ? deny('Bridge tools require a primary Codex session') : {}
  if (preTool && (!validId(t) || typeof e.cwd !== 'string' || !path.isAbsolute(e.cwd)))
    return deny('Bridge tools require an active Codex turn and workspace')

  return db.tx(() => {
    db.sweep()
    const key = 'session:' + s
    const old = db.get(key)
    const now = Date.now()
    const closeTurn = (turn) => db.put(closedTurn(s, turn), { expires: now + limits.duration })

    if (!preTool) {
      const end = event === 'SessionEnd' || !validId(t)
      const turn = end ? old?.t : t
      if (turn) closeTurn(turn)
      if (old && (end || old.t === t)) db.del(key)
      return {}
    }

    if (db.get(closedTurn(s, t))) return deny('This Codex turn has ended')
    const cwd = real(e.cwd)
    if (!fs.statSync(cwd).isDirectory()) return deny('Bridge tools require a workspace directory')
    const args = e.tool_input ?? {}
    if (typeof args !== 'object' || Array.isArray(args)) return deny('Bridge arguments must be an object')

    let current = old
    if (old?.t === t) {
      if (old.cwd !== cwd) return deny('The Codex workspace changed during this turn')
      if (old.expires <= now) return deny('Authorization for this Codex turn has expired')
    } else {
      if (old) closeTurn(old.t)
      current = {
        id: randomUUID(),
        s,
        t,
        cwd,
        expires: now + limits.duration,
        // Remember an expired turn long enough to reject late hook invocations.
        retainUntil: now + 2 * limits.duration,
        total: 0,
        resumes: 0,
      }
      db.put(key, current)
    }
    const proof = randomUUID()
    const { bridge_ticket, ...clean } = args
    db.put('proof:' + proof, {
      s,
      t,
      cwd,
      gid: current.id,
      name,
      digest: hash(clean),
      expires: Math.min(now + ticketDuration, current.expires),
    })
    return {
      hookSpecificOutput: {
        hookEventName: event,
        // Codex requires allow for an input rewrite and handles host approval separately.
        permissionDecision: 'allow',
        updatedInput: { ...clean, bridge_ticket: proof },
      },
    }
  })
}
function authorize(db, name, args) {
  requireThat(!nested(), 'RECURSION')
  return db.tx(() => {
    const { bridge_ticket, ...input } = args
    const k = 'proof:' + bridge_ticket
    const p = db.get(k)
    requireThat(
      p && p.expires > Date.now() && p.name === name && p.digest === hash(input),
      'NO_TRUSTED_HOOK',
    )
    db.del(k)
    grant(db, p)
    return { p, input }
  })
}
function grant(db, p) {
  const g = db.get('session:' + p.s)
  requireThat(g && g.id === p.gid && g.t === p.t && g.expires > Date.now() && g.cwd === p.cwd, 'REVOKED')
  return g
}
module.exports = {
  home,
  open,
  hook,
  authorize,
  grant,
  hash,
  requireThat,
  overlaps,
  nested,
  real,
  limits,
}
