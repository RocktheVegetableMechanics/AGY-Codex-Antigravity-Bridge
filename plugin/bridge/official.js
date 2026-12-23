'use strict'
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path')
const { execFile, spawn } = require('node:child_process')
const { home, requireThat: check, real } = require('./store')
const { diagnostic, readMetadata } = require('./diagnostics')
const exe = path.join(os.homedir(), 'AppData', 'Local', 'agy', 'bin', 'agy.exe')
const shell = path.join(
  process.env.SystemRoot || 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
)
function supportedVersion(version) {
  const match = /^1\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version)
  if (!match) return false
  const minor = Number(match[1])
  const patch = Number(match[2])
  return minor > 6 || (minor === 6 && patch >= 1)
}
function env() {
  const safe = {}
  for (const k of [
    'SystemRoot',
    'windir',
    'ProgramFiles',
    'ProgramFiles(x86)',
    'ProgramData',
    'LOCALAPPDATA',
    'APPDATA',
    'USERPROFILE',
    'USERNAME',
    'TEMP',
    'TMP',
    'HOMEDRIVE',
    'HOMEPATH',
    'COMSPEC',
    'PATH',
    'PATHEXT',
    'USERDOMAIN',
    'PROCESSOR_ARCHITECTURE',
    'NUMBER_OF_PROCESSORS',
  ])
    if (process.env[k]) safe[k] = process.env[k]
  safe.AGY_BRIDGE_CHILD = '1'
  safe.CODEX_SUBAGENT_BRIDGE_TASK_ID = 'agy-child'
  return safe
}
function command(file, args, negative = false, timeout = 30000) {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { cwd: home, env: env(), windowsHide: true, timeout, maxBuffer: 512000 },
      (error, out, err) => {
        if (negative) return resolve(Boolean(error && /invalid value.*useG1Credits/i.test(err + out)))
        if (error) {
          if (error.code === 'ENOENT') return reject(Error('CLI_UNAVAILABLE'))
          if (error.killed) return reject(Error('CLI_TIMEOUT'))
          return reject(Error(diagnostic(err + '\n' + out) || 'CLI_FAILED'))
        }
        if (args[0] === 'login' && /\b(?:not (?:signed|logged) in|logged out|login required)\b/i.test(out))
          return reject(Error('AUTH_REQUIRED'))
        resolve(out.trim())
      },
    ).stdin.end()
  })
}
async function metadata(args, active) {
  try {
    return await readMetadata((timeout) => command(exe, args, false, timeout), active)
  } catch (error) {
    // Only the fixed operation name is safe to return to the host.
    error.stage = args[0]
    throw error
  }
}
function trust(actual, signature, version, help) {
  check(actual.toLowerCase() === exe.toLowerCase() && signature === 'Google LLC', 'UNTRUSTED_CLI')
  const options = new Set(help?.match(/--[\w-]+/g))
  check(
    supportedVersion(version) &&
      [
        '--settings',
        '--model',
        '--disable-slash-commands',
        '--conversation',
        '--input-format',
        '--output-format',
        '--print-timeout',
      ].every((flag) => options.has(flag)),
    'UNVERIFIED_CLI_VERSION',
  )
}
async function verify() {
  check(process.platform === 'win32', 'UNTRUSTED_CLI')
  let actual
  try {
    actual = real(exe)
  } catch (e) {
    if (e.code === 'ENOENT') throw Error('CLI_UNAVAILABLE')
    throw e
  }
  check(actual.toLowerCase() === exe.toLowerCase(), 'UNTRUSTED_CLI')
  const sig = await command(shell, [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    "$s=Get-AuthenticodeSignature -LiteralPath ($env:LOCALAPPDATA+'\\agy\\bin\\agy.exe'); if ($s.Status -eq 'Valid' -and $s.SignerCertificate.Subject.StartsWith('CN=Google LLC,')) {'Google LLC'}",
  ])
  check(
    sig === 'Google LLC' &&
      path.join(process.env.LOCALAPPDATA || '', 'agy', 'bin', 'agy.exe').toLowerCase() === exe.toLowerCase(),
    'UNTRUSTED_CLI',
  )
  const [version, help] = await Promise.all([
    command(exe, ['--version']),
    new Promise((resolve) =>
      execFile(
        exe,
        ['--help'],
        { windowsHide: true, cwd: home, env: env(), timeout: 6000 },
        (_, out, err) => resolve(out + err),
      ),
    ),
  ])
  trust(real(exe), sig, version, help)
  return { exe, version, signer: sig }
}
const modelPattern = /^gemini-(4-(neon|carbon|hydrogen)|helium)-(low|medium|high|xhigh)$/
async function inspectCatalog(active) {
  const cfg = userConfig()
  check(!cfg.modelProvider && !cfg.customModelsConfig, 'BILLING_UNVERIFIED')
  const verified = await verify()
  await metadata(['login', '--status'], active)
  const models = (await metadata(['models'], active))
    .split(/\r?\n/)
    .map((x) => x.split('\t')[0].trim())
    .filter((x) => modelPattern.test(x))
  check(models.length, 'MODEL_CATALOG_EMPTY')
  return { ...verified, models }
}
async function catalog(active) {
  return (await inspectCatalog(active)).models
}
function billing(config, settings, buckets, personal, validated) {
  check(
    personal &&
      validated &&
      settings.useG1Credits === false &&
      [undefined, false].includes(config.useG1Credits) &&
      !config.modelProvider &&
      !config.customModelsConfig,
    'BILLING_UNVERIFIED',
  )
  for (const id of ['gemini-weekly', 'gemini-5h']) {
    const b = buckets?.find((x) => x.id === id)
    check(b && Number.isFinite(b.remaining_fraction), 'BILLING_UNVERIFIED')
    check(b.remaining_fraction > 0, 'QUOTA_EXHAUSTED')
  }
}
function userConfig() {
  const f = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'settings.json')
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {}
}
function settings(mode, cfg) {
  const review = mode === 'review'
  const deny = ['mcp(*)', 'execute_url(*)', 'read_url(*)']
  if (review) deny.push('command(*)', 'read_file(*)', 'write_file(*)')
  return {
    useG1Credits: false,
    allowNonWorkspaceAccess: !review,
    agentMode: review ? '' : 'accept-edits',
    toolPermission: review ? 'strict' : 'always-proceed',
    permissions: { ...cfg.permissions, deny: [...new Set([...(cfg.permissions?.deny || []), ...deny])] },
  }
}
async function prepare(mode, model, active) {
  const image = fs.statSync(exe, { throwIfNoEntry: false })
  check(image?.isFile(), 'CLI_UNAVAILABLE')
  const models = await catalog(active)
  check(models.includes(model), 'MODEL_UNAVAILABLE')
  const cfg = userConfig()
  const opts = settings(mode, cfg)
  const personal = () => fs.existsSync(path.join(home, 'personal-plan.confirmed'))
  // Fail closed even if an older binary silently ignores a session option.
  // The persisted setting (or its documented default) must also be off.
  const validated = await command(
    exe,
    [
      '--settings',
      '{"useG1Credits":"invalid"}',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
    ],
    true,
  )
  const usage = JSON.parse(await metadata(['usage', '--json'], active))
  const buckets = usage.command?.data?.groups?.find((g) => g.name === 'Gemini Models')?.buckets
  billing(cfg, opts, buckets, personal(), validated)
  return {
    opts,
    remaining: buckets.map((x) => ({
      window: x.window,
      remaining: x.remaining_fraction,
      reset: x.reset_time,
    })),
    check: () => {
      const current = fs.statSync(exe, { throwIfNoEntry: false })
      check(current?.ino === image.ino && current.mtimeMs === image.mtimeMs && current.size === image.size, 'CLI_CHANGED')
      const live = userConfig()
      check(JSON.stringify(live.permissions) === JSON.stringify(cfg.permissions), 'PERMISSIONS_CHANGED')
      billing(live, opts, buckets, personal(), validated)
    },
  }
}
function launch(job, cwd, proof) {
  proof.check()
  const args = [
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--disable-slash-commands',
    '--model',
    job.model,
    '--settings',
    JSON.stringify(proof.opts),
    '--print-timeout',
    Math.ceil(job.timeout / 1000) + 's',
  ]
  if (job.conversation) args.push('--conversation', job.conversation)
  return spawn(exe, args, { env: env(), cwd, windowsHide: true, stdio: 'pipe' })
}
module.exports = {
  env,
  verify,
  trust,
  exe,
  inspectCatalog,
  catalog,
  billing,
  settings,
  prepare,
  launch,
  modelPattern,
  shell,
}
