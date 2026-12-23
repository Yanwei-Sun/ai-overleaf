// Review 3: an answer names a file in another way than Overleaf does.
import test from 'node:test'
import assert from 'node:assert/strict'
import { P, desk, same } from './lib/r3-desk.mjs'
import { say } from './lib/bridge.mjs'

test('a file under another spelling of its name: it is refused, or it gets the name that Overleaf knows', async () => {
  const f = await desk('r3 names')
  const l = await f.session()
  const { thread, id } = await f.about('We compare two formats.\n', 'We compare two formats.')
  await f.delivered(id)
  const block = l.out
  const copy = /^the whole file, as it was then: (.+)$/m.exec(block)[1] // this is how the session knows the file
  for (const name of ['./main.tex', 'Main.tex', 'x/../main.tex', copy]) {
    const r = await say(f.s.data, [id], `=== change ${name}\n<<<<<<<\nWe compare two formats.\n=======\nWe compare two.\n>>>>>>>\n`)
    if (r.code) continue // refused: the session repairs it
    same((await f.change(thread)).file.path, 'main.tex', `"=== change ${name === copy ? '<the path in the message>' : name}" was accepted, and the page cannot open such a file`)
  }
  await l.kill(); await f.stop()
})

test('"=== selected" without a question is refused with a reason', async () => {
  const f = await desk('r3 no question')
  const l = await f.session()
  await f.send('a question')
  const r = await say(f.s.data, ['--overleaf', P.id], '=== selected\nx\n')
  same(r.code, 1)
  assert.doesNotMatch(r.err, /Cannot read properties/)
  assert.match(r.err, /=== change/)
  await l.kill(); await f.stop()
})
