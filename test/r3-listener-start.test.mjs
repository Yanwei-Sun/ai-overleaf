// Review 3: the start of a listener.
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { P } from './lib/r3-desk.mjs'
import { listener } from './lib/bridge.mjs'
import { folder, sleep } from './lib/harness.mjs'

test('a listener that begins while the program does not run says so after a while', async () => {
  const data = folder('r3 not there')
  const env = { LATEX_LIVE_PATIENCE: '500', LATEX_LIVE_WHO: 'one' }
  const [chat, overleaf] = [listener(data, [], env), listener(data, ['--overleaf', P.id], env)]
  await sleep(3500)
  await chat.kill(); await overleaf.kill()
  assert.match(chat.out, /cannot be reached/)
  assert.match(overleaf.out, /cannot be reached/, 'with --overleaf it waits without a word')
})
