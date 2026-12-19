const { spawn } = require('node:child_process')
const server = spawn('codex.exe', ['app-server'], { windowsHide: true })
const send = (method, id, params) => server.stdin.write(JSON.stringify({ method, id, params }) + '\n')
server.stderr.on('data', (d) => {
  if (/agy-local|agy-subagent-bridge/.test(d))
    console.error(
      d
        .toString()
        .split('\n')
        .filter((l) => l.includes('agy-'))
        .map((l) => l.slice(-300)),
    )
})
const timer = setTimeout(() => {
  server.kill()
  process.exitCode = 1
}, 40000)
let done = 0
require('node:readline')
  .createInterface({ input: server.stdout })
  .on('line', (line) => {
    const r = JSON.parse(line)
    if (!r.id) return
    if (r.error) console.error(r.error)
    if (r.id === 1) {
      send('initialized')
      send('hooks/list', 2, { cwds: [process.cwd()] })
      send('mcpServerStatus/list', 3, { limit: 150 })
      send('skills/list', 4, { cwds: [process.cwd()] })
    } else {
      if (r.id === 2)
        console.log(
          'hooks',
          r.result?.data
            ?.flatMap((x) => x.hooks || [])
            .filter((i) => JSON.stringify(i).includes('agy-subagent'))
            .map((i) => [i.eventName || i.event, i.enabled, i.trustStatus, i.command]),
        )
      if (r.id === 3)
        console.log(
          'mcp',
          r.result?.data
            ?.filter((s) => s.name.includes('agy'))
            .map((s) => [s.name, Object.keys(s.tools || {})]),
        )
      if (r.id === 4)
        console.log(
          'skills',
          r.result?.data
            ?.flatMap((x) => x.skills)
            .filter((s) => s.name.includes('agy'))
            .map((s) => s.name),
        )
      if (++done === 3) {
        clearTimeout(timer)
        server.stdin.end()
        server.kill()
      }
    }
  })
send('initialize', 1, {
  clientInfo: { name: 'agy_audit', title: 'AGY local audit', version: '0.1' },
  capabilities: { experimentalApi: true },
})
