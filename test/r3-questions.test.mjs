// Review 3: questions and conversations that get lost, come twice, or are not accepted. Each test says what should happen.
import test from 'node:test'
import assert from 'node:assert/strict'
import { Q, desk } from './lib/r3-desk.mjs'
import { wait } from './lib/bridge.mjs'

test('questions that nobody answers in one paper do not close the button in the others', async () => {
  const f = await desk('r3 forty')
  await f.now({ project: Q })
  const music = f.listen('music', ['--overleaf', Q.id])
  await wait(async () => (await f.now({ project: Q })).agent.on, 'connected')
  await music.kill() // this session never comes back
  for (let i = 0; i < 40; i++) await f.send('question ' + i, { project: Q })
  const l = await f.session()
  const { id } = await f.send('a question in another paper').catch(e => assert.fail('the button says: ' + e.message))
  await f.got(l, id)
  await l.kill(); await f.stop()
})
