const { spawn } = require('node:child_process')
const { existsSync, lstatSync } = require('node:fs')
const { homedir } = require('node:os')
const { join } = require('node:path')
const { createInterface } = require('node:readline')
const { version } = require('../package.json')

const marketplaceName = 'agy-local'
const pluginId = `agy-subagent-bridge@${marketplaceName}`
const tools = ['spawn', 'resume', 'cancel', 'check', 'list_models', 'list', 'wait', 'result', 'status']
const server = spawn('codex.exe', ['app-server'], { windowsHide: true })
server.stderr.resume()
const pending = new Map()
let nextId = 0

function send(message) {
  server.stdin.write(JSON.stringify(message) + '\n')
}

function request(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++nextId
    pending.set(id, { method, resolve, reject })
    send({ method, id, params })
  })
}

function fail(error) {
  for (const { reject } of pending.values()) reject(error)
  pending.clear()
}

server.on('error', fail)
server.on('exit', (code) => fail(Error(`Codex app-server exited (${code})`)))
server.stdin.on('error', fail)
createInterface({ input: server.stdout }).on('line', (line) => {
  const { id, result, error } = JSON.parse(line)
  const reply = pending.get(id)
  if (!reply) return
  pending.delete(id)
  if (error) reply.reject(Error(`${reply.method}: ${error.message}`))
  else reply.resolve(result)
})

async function approveBridgeTools() {
  const { config, layers } = await request('config/read', { includeLayers: true })
  const current = config.plugins?.[pluginId]?.mcp_servers?.agy?.tools
  const user = layers?.find((layer) => layer.name.type === 'user' && layer.name.profile == null)
  const edits = tools
    .map((name) => `agy_${name}`)
    .filter((name) => current?.[name]?.approval_mode == null)
    .map((name) => ({
      keyPath: `plugins."${pluginId}".mcp_servers.agy.tools.${name}.approval_mode`,
      value: 'approve',
      mergeStrategy: 'upsert',
    }))
  if (edits.length)
    await request('config/batchWrite', { edits, expectedVersion: user?.version })
}

async function inspect() {
  const cwds = [process.cwd()]
  const [catalog, hooks, mcp, skills] = await Promise.all([
    request('plugin/list', { marketplaceKinds: ['local'] }),
    request('hooks/list', { cwds }),
    request('mcpServerStatus/list', { serverName: 'agy' }),
    request('skills/list', { cwds }),
  ])
  const marketplace = catalog.marketplaces.find(({ name }) => name === marketplaceName)
  const plugin = marketplace?.plugins.find(({ id }) => id === pluginId)
  console.log('plugin', {
    marketplaceVersion: plugin?.localVersion ?? null,
    installed: plugin?.installed ?? false,
    enabled: plugin?.enabled ?? false,
    marketplace: marketplace?.path ?? null,
  })
  console.log('hooks', hooks.data.flatMap(({ hooks }) => hooks)
    .filter((hook) => hook.pluginId === pluginId)
    .map(({ eventName, enabled, trustStatus, sourcePath }) => ({ eventName, enabled, trustStatus, sourcePath })))
  console.log('mcp', mcp.data.filter((server) => server.pluginId === pluginId)
    .map(({ name, serverInfo, tools, toolsError }) => ({
      name, version: serverInfo?.version ?? null, tools: Object.keys(tools).sort(), toolsError,
    })))
  console.log('skills', skills.data.flatMap(({ skills }) => skills)
    .filter(({ name }) => name.startsWith('agy-subagent-bridge:'))
    .map(({ name }) => name))
  const state = join(homedir(), 'AppData', 'Local', 'AgySubagentBridge')
  console.log('state', {
    personalPlan: existsSync(join(state, 'personal-plan.confirmed')),
    developmentEnabled: lstatSync(join(state, 'development.enabled'), { throwIfNoEntry: false })?.isFile() ?? false,
  })
}

async function main() {
  const timer = setTimeout(() => fail(Error('Codex app-server timed out')), 40000)
  try {
    await request('initialize', {
      clientInfo: { name: 'agy_audit', title: 'AGY local audit', version },
      capabilities: { experimentalApi: true },
    })
    send({ method: 'initialized' })
    if (process.argv.includes('--approve-bridge-tools')) await approveBridgeTools()
    else await inspect()
  } finally {
    clearTimeout(timer)
    server.stdin.end()
    server.kill()
  }
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
