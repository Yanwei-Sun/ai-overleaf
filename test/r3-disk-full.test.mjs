// Review 3: the disk is full when he asks.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { desk, same } from './lib/r3-desk.mjs'

const texts = l => [...l.out.matchAll(/^\| (.*)$/gm)].map(m => m[1])

// (On Windows the rights of a folder cannot stand for a full disk.)
test('the disk is full when he asks: his words come back to him, and the question does not arrive twice', { skip: process.platform === 'win32' }, async () => {
  const f = await desk('r3 full')
  const l = await f.session()
  const { id } = await f.send('the first question')
  await f.delivered(id)
  const dir = path.join(f.s.data, 'overleaf')
  fs.chmodSync(dir, 0o500)
  try { await assert.rejects(f.send('make it shorter', { key: 'k1' })) } finally { fs.chmodSync(dir, 0o700) }
  // The page has put his words back into the field; he sends them again.
  const second = await f.send('make it shorter', { key: 'k2' })
  await f.got(l, second.id)
  const third = await f.send('the last one')
  await f.got(l, third.id)
  await l.kill()
  await f.again() // the program is started again, and the listener too
  const again = await f.session()
  await f.got(again, third.id)
  same(texts(again).filter(t => t === 'make it shorter').length, 1, 'the session gets the question twice')
  same((await f.threads()).length, 3, 'a question that was refused stands in the list')
  await again.kill(); await f.stop()
})
