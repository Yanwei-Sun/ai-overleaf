// Review 3: two listeners of one session.
import test from 'node:test'
import assert from 'node:assert/strict'
import { desk, same } from './lib/r3-desk.mjs'
import { wait } from './lib/bridge.mjs'
import { sleep } from './lib/harness.mjs'

const HAS = /comes here now|belongs to another session/
const texts = l => [...l.out.matchAll(/^\| (.*)$/gm)].map(m => m[1])

test('two listeners of one session: also after a new start of the program the later one counts', async () => {
  const f = await desk('r3 later one', { more: {} })
  const quiet = { LATEX_LIVE_QUIET: '4000' }
  const first = f.listen('one', undefined, quiet)
  await wait(() => HAS.test(first.out), 'connected')
  await sleep(300)
  const later = f.listen('one', undefined, quiet)
  await sleep(700)
  await f.again()
  await sleep(5000) // the first one looks again whether it is needed
  await f.send('which one gets this?')
  await wait(() => texts(first).length + texts(later).length, 'printed')
  same([texts(first).length, texts(later).length], [0, 1], 'the first one has it again')
  await first.kill(); await later.kill(); await f.stop()
})
