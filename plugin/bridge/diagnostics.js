'use strict'
const { setTimeout: delay } = require('node:timers/promises')

// Keep raw CLI errors local. Explicit denials take precedence over incidental EOF.
function diagnostic(text) {
  if (/\b(?:quota (?:exhausted|exceeded|depleted|limit|reached)|out of quota|insufficient quota|resource_exhausted|rate limit|too many requests|429)\b/i.test(text))
    return 'QUOTA_EXHAUSTED'
  if (/\b(?:invalid_grant|unauthenticated|unauthorized|not (?:signed|logged) in|logged out|login required|authentication required|please (?:sign|log) in|401)\b/i.test(text))
    return 'AUTH_REQUIRED'
  if (/\b(?:forbidden|permission denied|403|certificate|x509)\b/i.test(text)) return 'CLI_FAILED'
  if (/\b(?:EOF|ECONNRESET|ETIMEDOUT|EAI_AGAIN|connection reset|connection timed out|i\/o timeout|TLS handshake timeout|no such host|network is unreachable|context deadline exceeded|bad gateway|service unavailable|gateway timeout|502|503|504)\b/i.test(text))
    return 'NETWORK_ERROR'
}

// Only for read-only probes. Both attempts share the original command budget.
async function readMetadata(read, active) {
  const deadline = Date.now() + 30000
  try {
    return await read(30000)
  } catch (error) {
    if (error.message !== 'NETWORK_ERROR') throw error
    await delay(500)
    active?.()
    const remaining = deadline - Date.now()
    if (remaining < 1000) throw error
    return read(remaining)
  }
}

module.exports = { diagnostic, readMetadata }
