const [, , scenario, model] = process.argv
const conversation_id = process.argv[4] || require('node:crypto').randomUUID()
const send = (v) => console.log(JSON.stringify(v))
send({
  event: 'init',
  conversation_id,
  init: {
    model,
    permission_mode: scenario === 'review' ? 'strict' : 'always-proceed',
    cwd: process.cwd(),
  },
})
process.stdin.once('data', () => {
  if (scenario === 'child') {
    const fork = require('node:child_process').spawn(process.env.AGY_TEST_CHILD, [], {
      windowsHide: true,
    })
    require('node:fs').writeFileSync('child.pid', String(fork.pid))
    return
  }
  if (scenario === 'cancel') return setTimeout(() => {}, 30000)
  if (scenario === 'soft') console.error('permission denied')
  if (scenario === 'empty') return
  if (scenario === 'bad') return console.log('{')
  if (scenario === 'recursion')
    return send({ event: 'step_update', step_update: { tool_name: 'invoke_subagent' } })
  send({ event: 'result', result: { conversation_id, status: 'SUCCESS', response: 'Synthetic report' } })
})
