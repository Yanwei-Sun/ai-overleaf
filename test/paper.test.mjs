// The half of the extension that touches the paper (extension/paper.js): new words go only into the file that they are for,
// and never into a text that Overleaf has given up already, whenever he clicks on another file. In a model of Overleaf.
import test from 'node:test'
import assert from 'node:assert/strict'
import { model } from './lib/paper-model.mjs'

const random = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
const TEXT = 'The same words stand in all versions of this paper.\n' // so that a wrong file would take them
const FILES = { 'main.tex': TEXT, 'main_v2.tex': TEXT, 'main_v3.tex': TEXT, 'empty.tex': '', 'none.tex': '' }

/**
 * What the box does with "Replace" for this file (into() in client/overleaf.js). gap: until a request arrives. quiet: without
 * moving his cursor.
 */
async function replace (o, name, gap = 12, quiet = false) {
  const file = { id: o.id(name), path: name }
  let t = await o.ask('open', { file })
  for (let n = 0; n < 60; n++) {
    await o.pass(gap)
    if (!(await o.ask('change', { v: t.v, changes: [{ from: 0, to: 0, insert: 'NEW ' }], cursor: 4, quiet })).stale) return
    t = await o.ask('text')
    if (t.file.id !== file.id) t = await o.ask('open', { file })
  }
  throw new Error('It never got in.')
}
/** They are in this file, once, and nowhere else, and they are still there when everything has come to rest. */
async function there (o, name, what) {
  await o.pass(4000)
  const is = Object.entries(o.server).filter(([, s]) => s.includes('NEW ')).map(([n]) => n)
  assert.deepEqual([is, o.lost], [[name], []], what)
  assert.equal(o.server[name].split('NEW ').length, 2, what)
}

test('he clicks from file to file: the new words wait for the right text', async () => {
  // The third click comes just after the text of the second one.
  for (const late of [0, 5, 20, 45, 70, 200]) {
    const o = model(FILES, { join: n => n === 'main_v3.tex' ? 900 : 200 })
    await o.pass(1000)
    o.click('main_v2.tex')
    while (o.shown() !== 'main_v2.tex') await o.pass(1)
    await o.pass(late)
    o.click('main_v3.tex')
    await o.pass(200)
    await replace(o, 'main_v3.tex')
    await there(o, 'main_v3.tex', `a third click after ${late} ms`)
  }
  // To another file and at once back: Overleaf fetches the first one anew, and its old text does not count any more.
  for (const [back, press] of [[60, 5], [150, 100], [400, 50]]) {
    const o = model(FILES, { join: () => 500 })
    await o.pass(1000)
    o.click('main_v2.tex')
    await o.pass(back)
    o.click('main.tex')
    await o.pass(press)
    await replace(o, 'main.tex')
    await there(o, 'main.tex', `there and back after ${back} ms`)
  }
})

test('a co-author writes just when he clicks; empty files; files that take long', async () => {
  for (const early of [1, 10, 25, 40, 80]) {
    const o = model(FILES, { join: () => 900 })
    await o.pass(1003)
    o.foreign('main.tex', 'x')
    await o.pass(early)
    o.click('main_v2.tex')
    await o.pass(200)
    await replace(o, 'main_v2.tex')
    await there(o, 'main_v2.tex', `a letter ${early} ms before the click`)
  }
  for (const [from, to, ms] of [['main.tex', 'empty.tex', 5000], ['empty.tex', 'main.tex', 5000], ['empty.tex', 'none.tex', 5000], ['main.tex', 'main_v2.tex', 11000]]) {
    const o = model({ [from]: FILES[from], ...FILES }, { join: () => ms })
    await o.pass(1000)
    o.click(to)
    await o.pass(100)
    await replace(o, to)
    await there(o, to, `from ${from} to ${to} in ${ms} ms`)
  }
})

test('he clicks on another file while a change is on its way', async () => {
  // In the moment between his click and the new name the old document is left already.
  for (const late of [0, 2, 8, 11, 13, 30, 90]) {
    const o = model(FILES, { join: () => 200 })
    await o.pass(1000)
    const file = { id: o.id('main.tex'), path: 'main.tex' }
    const t = await o.ask('open', { file })
    o.click('main_v2.tex')
    await o.pass(late)
    const r = await o.ask('change', { v: t.v, changes: [{ from: 0, to: 0, insert: 'NEW ' }], cursor: 4 })
    assert.deepEqual([r.stale, o.lost], [true, []], `${late} ms after the click`)
  }
  // The file is still being fetched, by his click or by the box, and he goes on to another one.
  for (const first of [true, false]) for (const later of [30, 150, 500, 760]) {
    const o = model(FILES, { join: () => 700 })
    await o.pass(1000)
    if (first) { o.click('main_v2.tex'); await o.pass(50) }
    o.at(later, () => o.click('main_v3.tex'))
    await replace(o, 'main_v2.tex')
    await there(o, 'main_v2.tex', `a click after ${later} ms`)
  }
})

test('clicks, letters and settings at any moment', async () => {
  const names = Object.keys(FILES).slice(0, 3)
  for (let seed = 1; seed <= (Number(process.env.RUNS) || 300); seed++) {
    const r = random(seed)
    const pick = list => list[Math.floor(r() * list.length)]
    const base = pick([80, 300, 900])
    const o = model(FILES, { r, join: () => base * (0.5 + r()), leave: 10 + r() * 90, react: 1 + r() * 25 })
    await o.pass(500 + r() * 500)
    const theirs = pick(names)
    const write = () => { o.foreign(theirs, 'z'); o.at(60 + r() * 400, write) }
    if (r() < 0.7) o.at(r() * 200, write)
    let name = names[0]
    for (let k = 1 + Math.floor(r() * 4); k > 0; k--) { name = pick(names.filter(x => x !== name)); o.click(name); await o.pass(k > 1 ? 30 + r() * 700 : r() * 500) }
    // Once he has pressed "Replace" he goes on to another file.
    if (r() < 0.5) { const next = pick(names); o.at(r() * 1500, () => o.click(next)) }
    await replace(o, name, 2 + r() * 25, seed % 2 > 0)
    await there(o, name, `seed ${seed}`)
  }
})
