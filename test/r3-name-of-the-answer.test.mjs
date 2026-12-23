// Review 3: an answer of a session that has lost the project in between.
import test from 'node:test'
import assert from 'node:assert/strict'
import { P, desk, same } from './lib/r3-desk.mjs'
import { say, wait } from './lib/bridge.mjs'

test('the answer of a session that has lost the project: its own name, and the new owner does not count as there', async () => {
  const f = await desk('r3 name of the answer', { times: '700,1500,60000' })
  const l = await f.session('Claude (music)')
  const { id } = await f.send('a question')
  await f.delivered(id)
  const other = f.listen('Codex', ['--overleaf', P.id, '--take'])
  await wait(() => /comes here now/.test(other.out), 'taken')
  await other.kill()
  await wait(async () => !(await f.now()).agent.on, 'Codex is away')
  await say(f.s.data, [id], 'An answer of the first session.', { LATEX_LIVE_WHO: 'Claude (music)' })
  const { agent, threads } = await f.now()
  same([threads[0].messages[1].name, agent.on], ['Claude (music)', false])
  await l.kill(); await f.stop()
})
