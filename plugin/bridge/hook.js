'use strict'
const fs = require('node:fs')
const { open, hook } = require('./store')

let db, event
try {
  event = JSON.parse(fs.readFileSync(0, 'utf8'))
  db = open()
  process.stdout.write(JSON.stringify(hook(db, event)))
} catch {
  process.stderr.write('AGY Bridge could not process the hook event.\n')
  process.exitCode = event?.hook_event_name === 'PreToolUse' ? 2 : 1
} finally {
  db?.close()
}
