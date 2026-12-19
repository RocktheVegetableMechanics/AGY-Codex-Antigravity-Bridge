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
    db.prepare("DELETE FROM items WHERE json_extract(value,'$.expires') < ?").run(Date.now())
  }
  return { get, put, del, all, tx, sweep, close: () => db.close() }
}
function intent(input) {
  // A restriction on other tools does not withdraw an explicit text review.
  const s = input.trim().replace(
    /(?:不得|无需|禁止|不要|不用)(?:使用|调用)?\s*(?:其他工具|其它工具|额外工具|shell\b|终端命令|修改文件|写文件|改文件)/gi,
    '只读',
  )
  if (
    !s ||
    /[\x60“”"‘’]|不要|禁止|不许|别让|无需|不调用|不用|不要用|讨论|示例|如何|怎么|假设|如果|能否|可否|是否|[?？]|\b(don't|not|never|how|example|if)\b/i.test(
      s,
    )
  )
    return null
  const matched = s.match(
    /^(?:请\s*)?(?:(?:让|用|调用|委派给|交给|使用|请|ask |use |delegate to )\s*(?:agy\s*的\s*)?(?:gemini|agy|antigravity)(?![a-z])|\$(?:agy-subagent-bridge:)?(?:delegate-to-agy|agy-cross-review)\b)/i,
  )
  if (
    !matched ||
    /不(?:要|用|能|可|许|得|准)|勿|仅讨论|假如|比如|例如|是否|模拟|演示|示范|举例|不要真的|only explain|hypothetical/i.test(
      s,
    )
  )
    return null
  if (/agy-cross-review|只读|评审|审查|检查|分析|排查|review|inspect|audit|read.only/i.test(s))
    return 'review'
  if (
    /修复|实现|开发|修改|改写|编写|补测试|重构|写代码|\b(fix|develop|implement|edit|refactor)\b/i.test(s)
  )
    return 'develop'
  return /验证|查找|对比|诊断|排错|investigate|debug/i.test(s) ? 'review' : null
}
const dispatch = (n) => ['agy_spawn', 'agy_resume'].includes(n)
function hook(db, e) {
  const { hook_event_name: event, session_id: s, turn_id: t } = e
  const name = e.tool_name?.split('__').at(-1)
  if (event === 'PreToolUse' && !name?.startsWith('agy_')) return {}
  if (!s || nested() || e.agent_id || e.subagent_id || e.agent_type) return {}
  return db.tx(() => {
    db.sweep()
    const key = 'session:' + s
    const old = db.get(key)
    if (event === 'UserPromptSubmit') {
      if (old?.t === t && old) {
        if (/停止|取消|撤销|不用|不要|停掉|stop|cancel/i.test(e.prompt || '')) db.del(key)
        return {}
      }
      db.del(key)
      const mode = intent(e.prompt || '')
      if (mode && t) {
        const g = {
          id: randomUUID(),
          s,
          t,
          mode,
          cwd: real(e.cwd),
          expires: Date.now() + limits.duration,
          total: 0,
          resumes: 0,
        }
        db.put(key, g)
        return {
          hookSpecificOutput: {
            hookEventName: event,
            additionalContext:
              'Explicit Gemini ' +
              mode +
              ' task. Use only the installed agy MCP tools, respecting user scope.',
          },
        }
      }
    } else if (event === 'PreToolUse') {
      const args = e.tool_input || {}
      const active = old && t && old.t === t && old.cwd === real(e.cwd) && old.expires > Date.now()
      if (dispatch(name) && (!active || (args.mode === 'develop' && old.mode !== 'develop')))
        return {
          hookSpecificOutput: {
            hookEventName: event,
            permissionDecision: 'deny',
            permissionDecisionReason: 'Explicit current-task delegation required',
          },
        }
      const proof = randomUUID()
      const { bridge_ticket, ...clean } = args
      db.put('proof:' + proof, {
        s,
        t,
        cwd: real(e.cwd),
        gid: active ? old.id : null,
        name,
        digest: hash(clean),
        expires: Date.now() + 30000,
      })
      return {
        hookSpecificOutput: {
          hookEventName: event,
          permissionDecision: 'allow',
          updatedInput: { ...clean, bridge_ticket: proof },
        },
      }
    } else if (['Stop', 'Interrupt', 'SessionEnd'].includes(event) && (!t || old?.t === t)) db.del(key)
    return {}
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
    if (dispatch(name)) grant(db, p)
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
  intent,
  overlaps,
  nested,
  real,
  limits,
}
