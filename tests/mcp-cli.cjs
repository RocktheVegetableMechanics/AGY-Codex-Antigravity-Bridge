'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')

const model = 'gemini-helium-low'
const conversation = '6ed02c43-a96f-4a46-af55-aef5ed94989e'
const echo = (value) => console.log(JSON.stringify(value))

async function cli(args) {
  switch (args[0]) {
    case '--fixture-signature': return console.log('Google LLC')
    case '--version': return console.log('1.6.1')
    case '--help':
      return console.log('--settings --model --disable-slash-commands --conversation --input-format --output-format --print-timeout')
    case 'login':
      assert.deepEqual(args, ['login', '--status'])
      return console.log('Fixture signed in')
    case 'models': return console.log(`${model}\tHelium Low`)
    case 'usage':
      assert.deepEqual(args, ['usage', '--json'])
      return echo({ command: { data: { groups: [{
        name: 'Gemini Models',
        buckets: ['gemini-weekly', 'gemini-5h'].map((id) => ({ id, remaining_fraction: 0.5 })),
      }] } } })
    case '--settings':
      assert.deepEqual(JSON.parse(args[1]), { useG1Credits: 'invalid' })
      console.error('invalid value for useG1Credits')
      process.exitCode = 1
      return
  }

  const value = (flag) => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined
  const settings = JSON.parse(value('--settings'))
  assert.equal(value('--model'), model)
  assert.equal(value('--input-format'), 'stream-json')
  assert.equal(value('--output-format'), 'stream-json')
  assert.equal(settings.toolPermission, 'strict')
  assert.equal(settings.allowNonWorkspaceAccess, false)
  assert.equal(settings.useG1Credits, false)
  assert.ok(settings.permissions.deny.includes('command(*)'))
  assert.deepEqual(fs.readdirSync(process.cwd()), [])

  const resumed = value('--conversation')
  if (resumed !== undefined) assert.equal(resumed, conversation)
  echo({ event: 'init', conversation_id: conversation, init: {
    model, cwd: process.cwd(), permission_mode: settings.toolPermission,
  } })
  let input = ''
  for await (const part of process.stdin) input += part
  const { event, message } = JSON.parse(input)
  assert.equal(event, 'user')

  let response
  if (resumed) {
    assert.match(message.content, /Which prerequisite should come first\?/)
    response = 'Continue by listing PowerShell 7 before the install command.'
  } else {
    assert.match(message.content, /评审 README 安装步骤是否清楚/)
    const evidence = message.content.match(/\nFILE README\.md\n# Setup\n\n(.+)\n/)
    assert.ok(evidence, 'README evidence must come through the worker stream')
    response = `The README says “${evidence[1]}” but omits how to open PowerShell.`
  }
  echo({ event: 'result', result: { status: 'SUCCESS', conversation_id: conversation, response } })
}

if (require.main === module) {
  cli(process.argv.slice(2)).catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
} else {
  // Exercise the real CLI checks and worker protocol against a disposable CLI fixture.
  const exe = path.join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe')
  const guard = path.join(process.env.ProgramFiles, 'PowerShell', '7', 'pwsh.exe')
  const { execFile, spawn } = cp
  cp.execFile = (file, args, options, callback) => {
    const fault = path.join(process.env.LOCALAPPDATA, 'fault.json')
    if (file === exe && fs.existsSync(fault)) {
      const data = JSON.parse(fs.readFileSync(fault))
      if (args[0] === data.command) {
        data.calls++
        fs.writeFileSync(fault, JSON.stringify(data))
        if (!data.once || data.calls === 1) {
          const error = data.success ? null : Object.assign(Error('BRIDGE_SECRET'), data.error)
          queueMicrotask(() => callback(error, data.out || '', data.stderr || ''))
          return { stdin: { end() {} } }
        }
      }
    }
    if (file === exe) return execFile(process.execPath, [__filename, ...args], options, callback)
    assert.match(args.at(-1), /Get-AuthenticodeSignature/)
    return execFile(process.execPath, [__filename, '--fixture-signature'], options, callback)
  }
  cp.spawn = (file, args, options) => {
    if (file === exe) return spawn(process.execPath, [__filename, ...args], options)
    assert.equal(file, guard)
    assert.equal(path.basename(args[args.indexOf('-File') + 1]), 'guard.ps1')
    return spawn(file, args, options)
  }
}
