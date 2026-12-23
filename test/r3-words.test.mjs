// Review 3: new words that get a wrong place, or run into the words beside them. Each test says what should happen.
import test from 'node:test'
import assert from 'node:assert/strict'
import { FILE, desk, same } from './lib/r3-desk.mjs'
import { clean } from '../server/ai.js'

test('only a blank, or only the empty line between two paragraphs, is selected', async () => {
  const f = await desk('r3 blank')
  const l = await f.session()
  const ask = async (text, words, answer) => {
    const { thread, id } = await f.about(text, words)
    await f.delivered(id)
    await f.answer(id, '=== selected\n' + answer + '\n')
    return f.press(text, await f.change(thread))
  }
  same(await ask('The guest pays a tea.\n', ' ', 'often'), 'The often guest pays a tea.\n', 'one blank')
  same(await ask('The first paragraph.\n\nThe second one.\n', '\n\n', 'A paragraph between them.'), 'The first paragraph.\n\nA paragraph between them.\n\nThe second one.\n', 'an empty line')
  same([clean('', ' '), clean('\n', '\n\n'), clean('', 'words')], [' ', '\n\n', ''], 'no new words')
  await l.kill(); await f.stop()
})

const S = 'The guest pays a tea, and the farmer cannot see the type of the guest.'
const LONG = Array.from({ length: 12 }, (_, i) => `Paragraph ${i} says something of its own about the ${['price', 'menu', 'tea', 'apple', 'task', 'type'][i % 6]} number ${i * 7}, and nothing else.`).join('\n\n')
const THEN = `Intro.\n\n${S}\n\n${LONG}\n\nThe end.\n`
const MOVED = `Intro.\n\n\n\n${LONG}\n\n${S}\n\nThe end.\n` // cut out above, put in below; the empty line stayed
const NEW = 'The guest pays a tea; types are private.'
const RIGHT = MOVED.replace(S, NEW)

test('he moves the passage to another place and asks further: the new words belong to it there', async () => {
  const f = await desk('r3 moved')
  const l = await f.session()
  const { thread, id } = await f.about(THEN, S)
  await f.delivered(id)
  await f.answer(id, 'It says that types are private.')
  const { id: next } = await f.ask('send', { thread, text: 'Make it shorter.', file: FILE, whole: MOVED })
  await f.got(l, next)
  await f.answer(next, '=== selected\n' + NEW + '\n')
  same(await f.press(MOVED, await f.change(thread)), RIGHT, 'the passage must not stand there twice')
  assert.match(l.out.slice(l.out.indexOf(`message ${next}`)), /selected:\n> The guest pays a tea, and/, 'the session must hear which words he means')
  await l.kill(); await f.stop()
})

test('he moves the passage while the answer is on its way', async () => {
  const f = await desk('r3 moved 2')
  const l = await f.session()
  const { thread, id } = await f.about(THEN, S)
  await f.delivered(id)
  await f.answer(id, '=== selected\n' + NEW + '\n')
  same(await f.press(MOVED, await f.change(thread), { anyway: true }), RIGHT, 'the passage must not stand there twice')
  await l.kill(); await f.stop()
})

test('he takes the words of the first answer after he has asked further, and types a sentence beside them: it stays', async () => {
  const f = await desk('r3 beside')
  const l = await f.session()
  const text = 'The guest pays a tea. We compare two formats. The end is near.\n'
  const { thread, id } = await f.about(text, 'We compare two formats.')
  await f.delivered(id)
  await f.answer(id, '=== selected\nTwo formats are studied.\n')
  const first = await f.change(thread)
  const { id: two } = await f.ask('send', { thread, text: 'Is this good English?', file: FILE, whole: text })
  await f.delivered(two)
  let now = await f.press(text, first)
  await f.ask('used', { change: first.id })
  now = now.replace('Two formats are studied.', 'Two formats are studied. This matters for every farmer.')
  const { id: three } = await f.ask('send', { thread, text: 'Make it active.', file: FILE, whole: now })
  await f.delivered(three)
  await f.answer(three, '=== selected\nWe study two formats.\n')
  same(await f.press(now, await f.change(thread)), 'The guest pays a tea. We study two formats. This matters for every farmer. The end is near.\n', 'the sentence that he has typed is gone')
  await l.kill(); await f.stop()
})
