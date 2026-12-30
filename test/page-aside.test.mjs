// New words for a file that he does not have open: they go in on a second page of the project, out of sight, and his own page
// stays as it is. In a real Chrome, on pages that are built like Overleaf's and work on the same texts.
import test from 'node:test'
import assert from 'node:assert/strict'
import { LINE, definition } from '../shared/tint.js'
import { wait as pause } from './page-lib.mjs'
import { FILES, LONG, MAIN, desk, until } from './lib/overleaf-desk.mjs'

const SHORT = 'Often, though not always, a price for success pays off.'
const LEMMA = 'appendix/proofs/lemma.tex'
const MODEL = 'sections/model.tex'
/** An answer with new words for what he has selected, and for the lemma. */
const BOTH = `Both.\n=== selected\n${SHORT}\n=== change ${LEMMA}\n<<<<<<<\nThe menu\n=======\nThis menu\n>>>>>>>\n`
const TALL = MAIN.replace('\\input{sections/model}', Array.from({ length: 160 }, (_, n) => `Line ${n} of a paper that goes on for a while.\n`).join('\n') + '\\input{sections/model}')
const defined = s => s.replace('\\begin{document}', LINE + '\n\\begin{document}')
const new1 = s => defined(s).replace(LONG, '\\ai{' + SHORT + '}')
const new2 = FILES[LEMMA].replace('The menu', '\\ai{This} menu')

/** His own page: the file, where the keyboard is, what Overleaf remembers for the next time, and whom he sees in the paper. */
const his = h => h.p.evaluate(() => ({ file: window.now, epoch: window.epoch, focus: window.view.hasFocus, storage: JSON.stringify(Object.entries(localStorage).sort()), others: Object.keys(window.others).length }))
const second = h => h.p.evaluate(() => { const all = [...document.querySelector('#ask-claude').shadowRoot.querySelectorAll('iframe.second')]; return { n: all.length, buttons: all.filter(f => f.contentDocument?.querySelector('#ask-claude')).length, focus: all.some(f => f.contentDocument?.hasFocus()) } })
const sight = h => h.p.evaluate(() => { const v = window.view; const r = v.scrollDOM.getBoundingClientRect(); const l = v.state.doc.lineAt(v.posAtCoords({ x: r.left + 90, y: r.top + 80 })); return [l.text, Math.round(v.coordsAtPos(l.from).top)] })
const goto = async (h, words) => {
  await h.p.evaluate(w => { const v = window.view; const i = v.state.doc.toString().indexOf(w) + w.length; v.dispatch({ selection: { anchor: i }, effects: v.constructor.scrollIntoView(i, { y: 'center' }) }) }, words)
  await pause(150)
  const at = await h.p.evaluate(() => { const v = window.view; const r = v.coordsAtPos(v.state.selection.main.head); return [r.left, (r.top + r.bottom) / 2] })
  await h.p.mouse.click(...at)
}
const ask = async (h, words = LONG) => { await h.drag(words); await h.press('beside'); await h.asks('Say this in fewer words.'); return (await h.asked(1)).id }
/** What there is when something does not come. */
const all = async h => `\n${JSON.stringify(h.o.files(), null, 1)}\n${JSON.stringify(h.o.said)}\n${await h.seen().catch(e => e.message)}`
const comes = (h, f, what, ms) => until(f, what, ms).catch(async e => { throw new Error(e.message + await all(h)) })
const buttons = (h, name) => h.box(name => [...document.querySelectorAll('button')].filter(b => b.textContent === name && !b.disabled).length, name)

test('another file than the open one: he goes on writing, and nothing of his page moves; Undo and Keep as well; then the second page is gone', async () => {
  await desk('aside', async h => {
    const id = await ask(h)
    await h.p.keyboard.press('Escape')
    await until(async () => !await h.shown(), 'the box is closed')
    await goto(h, 'Line 120 of a paper')
    const [was, place] = [await his(h), await sight(h)]
    assert.deepEqual([was.file, was.epoch, was.focus, was.others], ['main.tex', 0, true, 0])
    const text = ' and he goes on writing here without looking up, while something else happens in two files, and far away from what he sees'
    const typed = h.p.keyboard.type(text, { delay: 50 })
    await h.say([id], BOTH)
    await comes(h, () => h.o.files()[LEMMA] === new2, 'the other file, as Overleaf has it')
    const early = !(await h.raw()).includes(text)
    assert.deepEqual(await second(h), { n: 1, buttons: 0, focus: false })
    await typed
    assert.ok(early, 'it came while he was writing')
    const now = new1(TALL).replace('Line 120 of a paper', 'Line 120 of a paper' + text)
    assert.equal(await h.raw(), now)
    await comes(h, () => h.o.files()['main.tex'] === now, 'his own file, as Overleaf has it')
    assert.deepEqual([await his(h), await sight(h)], [was, place])
    assert.deepEqual([h.o.said.frames, h.o.said.pages, h.o.said.compiled], [1, 1, 1], 'one second page, which does not compile')
    await until(async () => (await h.button('corner')).text === 'Revised', 'the corner')

    // Back in the box: what he does with the other file happens there as well.
    await h.press('corner')
    await until(async () => await buttons(h, 'Keep') === 2, 'both are to be checked')
    await h.click('Undo', 1)
    await comes(h, () => h.o.files()[LEMMA] === FILES[LEMMA], 'the old words again')
    await until(async () => await buttons(h, 'Replace') === 1, 'the button')
    await h.click('Replace')
    await comes(h, () => h.o.files()[LEMMA] === new2, 'the new ones')
    await until(async () => await buttons(h, 'Keep') === 2, 'both again')
    await h.click('Keep all 2')
    await comes(h, () => h.o.files()[LEMMA] === FILES[LEMMA].replace('The menu', 'This menu') && h.o.files()['main.tex'] === now.replace('\\ai{' + SHORT + '}', SHORT), 'both are his now')
    assert.equal((await his(h)).epoch, 0, 'his own page has opened nothing')
    await h.shot('40-aside')
    await until(async () => (await second(h)).n === 0, 'the second page is gone', 15000)
    assert.equal((await h.button('corner')).text, 'Ask AI')
  }, { direct: true, stay: 6000, files: { ...FILES, 'main.tex': TALL } })
})

for (const mark of ['ai', 'abai']) test(`the definition of \\${mark} belongs into another file: it goes there first`, async () => {
  await desk('aside line ' + mark, async h => {
    await h.p.evaluate(() => document.querySelector('[data-folder=sections]').click())
    await h.p.evaluate(p => document.querySelector(`[data-path="${p}"]`).click(), MODEL)
    await until(() => h.p.evaluate(p => window.joined === p, MODEL), 'the file that he has open')
    const id = await ask(h, 'The farmer cannot see the type.')
    const order = []
    const look = () => { const f = h.o.files(); const s = `${f['main.tex'].includes(definition(mark))} ${f[MODEL].includes('\\' + mark)}`; if (order.at(-1) !== s) order.push(s); return f[MODEL] }
    await h.say([id], '=== selected\nThe farmer does not know the type.\n')
    await comes(h, () => look().includes('does not'), 'the new words')
    assert.ok(look().includes(`\\${mark}{`))
    assert.deepEqual(order, ['false false', 'true false', 'true true'])
    assert.equal(h.o.files()['main.tex'], defined(MAIN).replace(LINE, definition(mark)))
    assert.deepEqual([(await his(h)).file, (await his(h)).epoch], [MODEL, 1])
  }, { direct: true, git: true, mark })
})

test('a paper that does not come over Git: its main file is looked for in Overleaf, whatever its name is', async () => {
  for (const main of ['main.tex', 'paper.tex']) {
    await desk('aside main ' + main, async h => {
      const id = await ask(h, 'The farmer cannot see the type.')
      await h.say([id], '=== selected\nThe farmer does not know the type.\n')
      await comes(h, () => /\\ai\{/.test(h.o.files()[MODEL]), 'the new words')
      assert.equal(h.o.files()[main], defined(MAIN))
      assert.equal(h.o.files()['notes.tex'], 'Not a paper.\n')
      assert.deepEqual([(await his(h)).file, (await his(h)).epoch], [MODEL, 0])
    }, { direct: true, at: { open: MODEL }, files: { 'notes.tex': 'Not a paper.\n', [LEMMA]: FILES[LEMMA], [MODEL]: FILES[MODEL], [main]: MAIN } })
  }
})

test('the paper is open twice: the words go in once', async () => {
  await desk('aside twice', async h => {
    const id = await ask(h)
    const two = await h.again('window')
    await h.say([id], BOTH)
    await comes(h, () => h.o.files()[LEMMA].includes('This') && h.o.files()['main.tex'].includes(SHORT), 'both files')
    await pause(2500)
    assert.deepEqual([h.o.files()['main.tex'], h.o.files()[LEMMA]], [new1(MAIN), new2])
    assert.equal(h.o.said.frames, 1)
    await two.press('corner')
    await two.sees('2 AI changes to check')
  }, { direct: true })
})

test('he loads the page again in the middle: the words are there once, and nothing is left out', async () => {
  for (const [name, when] of [['the second page is just coming', h => h.o.said.frames === 1], ['the words are just in', h => h.o.files()[LEMMA].includes('This')]]) {
    await desk('aside reload', async h => {
      const id = await ask(h)
      await h.say([id], BOTH)
      await until(() => when(h), name)
      await h.p.reload()
      await comes(h, () => h.o.files()[LEMMA].includes('This') && h.o.files()['main.tex'].includes(SHORT), 'both files', 40000)
      await h.press('corner')
      await comes(h, async () => { const s = await h.seen(); return s.split('Replaced').length === 3 || s.includes('2 AI changes to check') }, `both are known to be in, when ${name}`, 40000)
      assert.deepEqual([h.o.files()['main.tex'], h.o.files()[LEMMA]], [new1(MAIN), new2], name)
      h.problems.splice(0, 100, ...h.problems.filter(x => !/ERR_|Failed to load|WebSocket/.test(x)))
    }, { direct: true })
  }
})

test('he is in another tab: the words go in all the same; two people in the same file at once', async () => {
  await desk('aside hidden', async h => {
    const id = await ask(h)
    const blank = await h.b.newPage()
    await until(() => h.p.evaluate(() => document.hidden), 'his page is out of sight')
    // In another window somebody writes in the lemma all the time.
    const other = await h.again('window')
    await other.p.evaluate(() => { for (const f of ['appendix', 'appendix/proofs']) document.querySelector(`[data-folder="${f}"]`).click(); document.querySelector('[data-path="appendix/proofs/lemma.tex"]').click() })
    await until(() => other.p.evaluate(() => window.joined === 'appendix/proofs/lemma.tex'), 'the lemma')
    await other.p.evaluate(() => { const v = window.view; let n = 0; const at = () => v.state.doc.toString().indexOf('\\end{lemma}'); window.pen = setInterval(() => { const i = at(); v.dispatch({ changes: { from: i, insert: 'x' }, selection: { anchor: i + 1 } }); if (++n === 60) clearInterval(window.pen) }, 90) })
    assert.equal(await h.p.evaluate(() => document.hidden), true)
    await h.say([id], BOTH)
    await comes(h, () => h.o.files()[LEMMA].includes('This') && h.o.files()['main.tex'].includes(SHORT), 'both files', 40000)
    await until(() => (h.o.files()[LEMMA].match(/x/g) || []).length === 60, 'all that the other one wrote', 30000)
    assert.deepEqual([h.o.files()['main.tex'], h.o.files()[LEMMA]], [new1(MAIN), new2.replace('\\end{lemma}', 'x'.repeat(60) + '\\end{lemma}')])
    await blank.close()
  }, { direct: true })
})

const WAITS = 'Not in the paper yet'

test('the second page does not come: his click opens the file before his eyes, as before', async () => {
  await desk('aside away', async h => {
    h.o.set({ away: 'frame' })
    const id = await ask(h)
    await h.say([id], BOTH)
    await comes(h, () => h.o.files()['main.tex'] === new1(MAIN), 'the open file')
    assert.equal(await buttons(h, 'Replace'), 0)
    await until(async () => await buttons(h, 'Replace') === 1, 'the button', 40000)
    assert.ok((await h.seen()).includes(WAITS))
    assert.deepEqual([h.o.files()[LEMMA], (await his(h)).epoch], [FILES[LEMMA], 0])
    // It is just looking for the second page once more: his click does not wait for that.
    await until(() => h.o.said.frames > 1, 'once more', 20000)
    const t = Date.now()
    await h.click('Replace')
    await comes(h, () => h.o.files()[LEMMA] === new2, 'the other file')
    assert.ok(Date.now() - t < 6000, `at once, not after ${Date.now() - t} ms`)
    assert.equal((await his(h)).file, LEMMA)
    assert.ok(!(await h.seen()).includes(WAITS))
  }, { direct: true, come: 6000 })
})

test('the second page did not come at first: the words go in by themselves as soon as it does, and nothing else waits for it', async () => {
  await desk('aside late', async h => {
    h.o.set({ away: 'frame' })
    const id = await ask(h)
    await h.say([id], BOTH)
    await until(async () => (await h.seen()).includes(WAITS), 'it says so', 40000)
    await h.shot('41-not-in-yet')
    // While it is looking for that page again, an answer for the file that he has open goes in at once.
    await until(() => h.o.said.frames > 1, 'once more', 20000)
    await h.asks('And the end?')
    const { id: two } = await h.asked(2)
    const was = h.o.files()['main.tex']
    const t = Date.now()
    await h.say([two], `=== change main.tex\n<<<<<<<\n${SHORT}\n=======\nOften a price for success pays off.\n>>>>>>>\n`)
    await comes(h, () => h.o.files()['main.tex'] !== was, 'the open file')
    assert.ok(Date.now() - t < 5000, `at once, not after ${Date.now() - t} ms`)
    assert.equal(h.o.files()[LEMMA], FILES[LEMMA])
    h.o.set({ away: false })
    await comes(h, () => h.o.files()[LEMMA] === new2, 'the other file, without a click', 60000)
    assert.deepEqual([(await his(h)).file, (await his(h)).epoch], ['main.tex', 0], 'his own page has stayed where it was')
    await until(async () => !(await h.seen()).includes(WAITS), 'and it does not say so any more')
  }, { direct: true, come: 6000 })
})
