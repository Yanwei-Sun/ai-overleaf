// Review 3: the file with the conversations of a paper is damaged.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { P, desk } from './lib/r3-desk.mjs'
import { sleep } from './lib/harness.mjs'

test('a file of ours that is damaged is put aside and reported: conversations and texts are not thrown away', async () => {
  const f = await desk('r3 damaged')
  const l = await f.session()
  const { id } = await f.send('a question')
  await f.delivered(id)
  await f.answer(id, 'An answer.')
  await l.kill()
  await f.s.stop('SIGKILL')
  const file = path.join(f.s.data, 'overleaf', P.id + '.json')
  const whole = fs.readFileSync(file)
  fs.writeFileSync(file, whole.subarray(0, whole.length >> 1)) // as after a power cut
  await f.again()
  await f.send('the next question') // this writes the file anew
  await sleep(300)
  const left = fs.readdirSync(path.dirname(file)).filter(n => n.startsWith(P.id) && !n.endsWith('.tmp'))
  assert.ok(left.some(n => /damaged/.test(n)), 'the damaged file has been written over, with all conversations in it; what is left: ' + left.join(', '))
  assert.match(f.s.err, /overleaf/, 'the log says nothing')
  await f.stop()
})
