'use strict'
const { hash } = require('../plugin/bridge/store')

// Seed only low-level reservation fixtures. MCP tests exercise the real list call.
module.exports = function listed(db, p, model) {
  const at = Date.now()
  db.put('catalog:' + hash([p.s, p.cwd]), { models: [model], gid: p.gid, at, expires: at + 600000 })
}
