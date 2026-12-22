'use strict'
const { grant, hash, requireThat: check } = require('./store')
const cli = require('./official')

const lifetime = 10 * 60000
const key = (p) => 'catalog:' + hash([p.s, p.cwd])
const fresh = (entry, now) => entry && entry.at <= now && now < entry.expires

// A list is a selection aid. Only prepare() can verify availability for execution.
async function listModels(db, p) {
  let models, failure
  try {
    models = await cli.catalog(() => grant(db, p))
  } catch (error) {
    failure = error
  }
  const result = db.tx(() => {
    grant(db, p)
    const now = Date.now()
    const k = key(p)
    if (!failure) {
      db.put(k, { models, gid: p.gid, at: now, expires: now + lifetime })
      return { models, source: 'live' }
    }
    const previous = db.get(k)
    if (failure.message !== 'NETWORK_ERROR' || !fresh(previous, now)) {
      db.del(k)
      return null
    }
    db.put(k, { ...previous, gid: p.gid })
    return {
      models: previous.models,
      source: 'cache',
      age_ms: now - previous.at,
      error: 'NETWORK_ERROR',
      error_stage: failure.stage,
      warning: 'Suggestions only. Dispatch must verify the model and quota live.',
    }
  })
  // Report failure after committing invalidation.
  if (!result) throw failure
  return result
}

function requireListed(db, p, model) {
  const entry = db.get(key(p))
  check(fresh(entry, Date.now()) && entry.gid === p.gid, 'MODEL_LIST_REQUIRED')
  check(entry.models.includes(model), 'MODEL_UNAVAILABLE')
}

module.exports = { listModels, requireListed }
