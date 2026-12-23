// Review 3: more conversations in one paper than are kept.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { P, desk, same } from './lib/r3-desk.mjs'

const many = n => data => {
  const dir = path.join(data, 'overleaf')
  fs.mkdirSync(dir, { recursive: true })
  const t0 = Date.now() - 20 * 864e5
  const threads = Array.from({ length: n }, (_, i) => ({ id: 'told' + i, v: 1, t: t0 + i * 6e4, read: Date.now(), messages: [
    { role: 'user', id: 'mold' + i, text: 'question ' + i, t: t0 + i * 6e4, state: 'done', where: 'page', file: null, line: null, selection: '', at: null, base: null, before: '', after: '' },
    { role: 'ai', id: 'aold' + i, of: 'mold' + i, session: true, name: 'Claude', text: 'answer ' + i, changes: [], t: t0 + i * 6e4 + 1000 }] }))
  fs.writeFileSync(path.join(dir, P.id + '.json'), JSON.stringify({ name: P.name, v: 1, threads, removed: [], notes: [], gone: [] }))
}

test('more than 300 conversations: the one that he is using stays, and an open page hears which one goes', async () => {
  const f = await desk('r3 many', { before: many(300) })
  const l = await f.session()
  const { id } = await f.ask('send', { thread: 'told0', text: 'one thing more', whole: 'x\n' }) // the oldest one, which he always comes back to
  await f.delivered(id)
  await f.answer(id, 'Of course.')
  const { v } = await f.now()
  await f.send('something else')
  const { threads } = await f.now()
  const news = await f.now({ v })
  same(threads.length, 300, 'so many are kept')
  assert.ok(threads.some(t => t.id === 'told0'), 'the conversation that he used a moment ago is gone')
  same(news.removed, ['told1'], 'an open page hears which one is gone')
  await l.kill(); await f.stop()
})
