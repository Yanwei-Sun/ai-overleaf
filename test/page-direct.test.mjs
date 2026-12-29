// The new words of an answer to him go into the paper in Overleaf by themselves, and have a colour there until he keeps them.
// In a real Chrome, on a page that is built like Overleaf's.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { LINE } from '../shared/tint.js'
import { wait as pause } from './page-lib.mjs'
import { FILES, LONG, MAIN, desk, until } from './lib/overleaf-desk.mjs'

const SHORT = 'Often, though not always, a price for success pays off.'
/** The paper with the definition of the colour in it. */
const DEFINED = MAIN.replace('\\begin{document}', LINE + '\n\\begin{document}')

test('the new words go in by themselves, with their colour; Undo, Keep, and Undo after it', async () => {
  await desk('direct', async h => {
    await h.drag(LONG)
    await h.press('beside')
    await h.asks('Say this in fewer words.')
    await h.say([(await h.asked(1)).id], 'Shorter, with the same claim.\n=== selected\n' + SHORT + '\n')
    await h.sees('Replaced')
    // The paper did not know the colour: its definition stands before the text now.
    const now = DEFINED.replace(LONG, '\\ai{' + SHORT + '}')
    assert.equal(await h.raw(), now)
    assert.ok(!(await h.seen()).includes('\\ai'), 'he does not see the mark in the box')
    await h.shot('30-direct')
    await h.click('Undo')
    await until(async () => await h.raw() === DEFINED, 'the old words again')
    await h.click('Replace')
    await until(async () => await h.raw() === now, 'the new words again')
    await h.click('Keep')
    await until(async () => await h.raw() === DEFINED.replace(LONG, SHORT), 'they are his now')
    await until(async () => !(await h.box(() => [...document.querySelectorAll('button')].some(b => b.textContent === 'Keep'))), 'nothing to keep')
    await h.shot('31-kept')
    await h.click('Undo')
    await until(async () => await h.raw() === DEFINED, 'the old words again')
  }, { direct: true, scale: 2 })
})

// A paper that is longer than the window.
const TALL = MAIN.replace('\\input{sections/model}', Array.from({ length: 160 }, (_, n) => `Line ${n} of a paper that goes on for a while.\n`).join('\n') + '\\input{sections/model}')
/** The line near the top of what he sees, and where on the screen it is. */
const sight = h => h.p.evaluate(() => { const v = window.view; const r = v.scrollDOM.getBoundingClientRect(); const l = v.state.doc.lineAt(v.posAtCoords({ x: r.left + 90, y: r.top + 80 })); return [l.text, Math.round(v.coordsAtPos(l.from).top)] })
const chosen = h => h.p.evaluate(() => { const { anchor, head } = window.view.state.selection.main; return [window.view.state.doc.sliceString(Math.min(anchor, head), Math.max(anchor, head)), window.view.hasFocus] })
/** He clicks behind these words. */
const goto = async (h, words) => {
  await h.p.evaluate(w => { const v = window.view; const i = v.state.doc.toString().indexOf(w) + w.length; v.dispatch({ selection: { anchor: i }, effects: v.constructor.scrollIntoView(i, { y: 'center' }) }) }, words)
  await pause(150)
  const at = await h.p.evaluate(() => { const v = window.view; const r = v.coordsAtPos(v.state.selection.main.head); return [r.left, (r.top + r.bottom) / 2] })
  await h.p.mouse.click(...at)
}

test('the box is closed and he writes in the same file: his words, his cursor, his selection and what he sees stay as they are', async () => {
  await desk('direct closed', async h => {
    await h.drag(LONG)
    await h.press('beside')
    await h.asks('Say this in fewer words.')
    const one = await h.asked(1)
    await h.p.keyboard.press('Escape')
    await until(async () => !await h.shown(), 'the box is closed')
    assert.equal((await h.button('corner')).text, 'Working')
    await goto(h, 'Line 120 of a paper')
    const was = await sight(h)
    assert.match(was[0], /^Line 1\d\d/)
    // He writes all the time while the answer comes.
    const his = ' and he goes on writing here without looking up, while something else happens far above'
    const typed = h.p.keyboard.type(his, { delay: 35 })
    await h.say([one.id], 'Shorter.\n=== selected\n' + SHORT + '\n')
    await until(async () => (await h.raw()).includes('\\ai{' + SHORT + '}'), 'the new words')
    const early = !(await h.raw()).includes(his)
    await typed
    assert.ok(early, 'it came while he was writing')
    const now = TALL.replace('\\begin{document}', LINE + '\n\\begin{document}').replace(LONG, '\\ai{' + SHORT + '}').replace('Line 120 of a paper', 'Line 120 of a paper' + his)
    assert.equal(await h.raw(), now)
    assert.deepEqual(await sight(h), was, 'he sees the same lines at the same place')
    assert.deepEqual(await chosen(h), ['', true])
    assert.equal(await h.shown(), false)
    const c = await until(async () => { const c = await h.button('corner'); return c.text === 'Revised' && c }, 'the corner says that it is done')
    assert.equal(c.new, true)
    await h.shot('32-closed')
    // His undo is for what he has written himself.
    await h.cmd('z')
    await until(async () => await h.raw() !== now, 'something is taken back')
    assert.ok((await h.raw()).includes('\\ai{' + SHORT + '}') && !(await h.raw()).includes(his), 'his own words')
    // One more answer, and he has just selected something.
    await h.press('corner')
    await h.sees('Replaced')
    await until(async () => (await h.button('corner')).text === 'Ask AI', 'he has seen it')
    await h.asks('and this one: two instead of three')
    const two = await h.asked(2)
    await h.p.keyboard.press('Escape')
    await h.drag('Line 121 of a paper')
    const then = await sight(h)
    assert.deepEqual(await chosen(h), ['Line 121 of a paper', true])
    await h.say([two.id], '=== change\n<<<<<<<\nWe compare two formats:\n=======\nWe compare a number of formats, of which there are several in use today:\n>>>>>>>\n<<<<<<<\nLine 159 of a paper that goes on for a while.\n=======\nThis is the last line.\n>>>>>>>\n')
    await until(async () => (await h.text()).includes('several in use today') && (await h.text()).includes('This is the last line.'), 'the new words')
    assert.deepEqual(await chosen(h), ['Line 121 of a paper', true])
    assert.deepEqual(await sight(h), then)
    await until(() => h.button('beside'), 'the button beside his words')
    await until(async () => (await h.button('corner')).text === 'Revised', 'the corner')
    await h.shot('33-selected')
  }, { direct: true, files: { ...FILES, 'main.tex': TALL } })
})

test('a letter that he types in the very moment in which new words come: what he sees does not jump', async () => {
  await desk('direct moment', async h => {
    await goto(h, 'Line 120 of a paper')
    const was = await sight(h)
    const at = await h.p.evaluate(() => {
      // As box.js asks for it, and a letter before the next picture.
      const v = window.view
      const ask = (what, args) => new Promise(resolve => { const id = Math.random(); const f = e => { const a = JSON.parse(e.detail); if (a.id === id) { document.removeEventListener('ask-claude:done', f); resolve(a) } }; document.addEventListener('ask-claude:done', f); document.dispatchEvent(new CustomEvent('ask-claude:do', { detail: JSON.stringify({ id, what, args }) })) })
      const letter = () => { const i = v.state.selection.main.head; v.dispatch({ changes: { from: i, insert: 'x' }, selection: { anchor: i + 1 }, scrollIntoView: true, userEvent: 'input.type' }) }
      return ask('text').then(async t => {
        letter()
        t = await ask('text')
        const i = t.result.text.indexOf('\\begin{document}')
        const done = ask('change', { v: t.result.v, changes: [{ from: i, to: i, insert: '% a line\n% and one more\n% and a third one\n' }], cursor: 0, quiet: true })
        letter()
        return done
      })
    })
    assert.ok(at.result.v > 0, JSON.stringify(at))
    await pause(200)
    assert.deepEqual(await sight(h), was)
    assert.ok((await h.raw()).includes('Line 120 of a paperxx that'))
  }, { direct: true, files: { ...FILES, 'main.tex': TALL } })
})

test('an unfinished Chinese word in the paper: the new words wait until he has it', async () => {
  await desk('direct ime', async h => {
    await h.drag(LONG)
    await h.press('beside')
    await h.asks('Say this in fewer words.')
    const one = await h.asked(1)
    await h.p.keyboard.press('Escape')
    await goto(h, 'Farmers price each task')
    const c = await h.p.createCDPSession()
    for (const text of ['n', 'ni', 'nih', 'nihao']) { await c.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length }); await pause(60) }
    await h.say([one.id], '=== selected\n' + SHORT + '\n')
    await pause(1200)
    assert.ok(!(await h.raw()).includes(SHORT), 'it waits')
    assert.equal((await h.button('corner')).text, 'Working')
    await c.send('Input.insertText', { text: '你好' })
    await until(async () => (await h.raw()).includes('\\ai{' + SHORT + '}'), 'the new words')
    assert.equal(await h.text(), MAIN.replace(LONG, SHORT).replace('Farmers price each task', 'Farmers price each task你好'))
  }, { direct: true })
})

/** The words in the source that have the colour of the AI's words now, and which one. */
const coloured = h => h.p.evaluate(() => { const x = CSS.highlights.get('ask-ai'); return [x ? [...x].map(r => r.toString()) : [], x ? getComputedStyle(window.view.contentDOM, '::highlight(ask-ai)').backgroundColor : null] })

test('the source: the words in \\ai{...} have the colour of the PDF, wherever he looks and whatever he writes', async () => {
  const marked = TALL
    .replace('\\begin{document}', '\\definecolor{aicolor}{RGB}{205,85,0}\\newcommand{\\ai}[1]{{\\color{aicolor}#1}}\n\\begin{document}')
    .replace('Farmers price each task', 'Farmers \\ai{price \\emph{each} task, 100\\% % a } in a comment\nor some of them}')
    .replace('Line 100 of a paper', 'Line \\ai{one hundred} of a paper')
    .replace('Line 159 of', '\\ai{Line 159} of')
  await desk('direct source', async h => {
    const FIRST = ['price \\emph{each} task, 100\\% % a } in a commentor some of them']
    await until(async () => (await coloured(h))[0].length === 1, 'the first words')
    // Nobody has read the paper yet: the colour that a new one gets.
    assert.deepEqual(await coloured(h), [FIRST, 'rgba(0, 0, 255, 0.14)'])
    await h.shot('34-source')
    // He scrolls down.
    await h.p.evaluate(() => { const v = window.view; const i = v.state.doc.toString().indexOf('Line 101 of'); v.dispatch({ effects: v.constructor.scrollIntoView(i, { y: 'center' }) }) })
    await until(async () => (await coloured(h))[0].join() === 'one hundred', 'those in the middle')
    // He writes in them, and beside them.
    await goto(h, 'Line \\ai{one hun')
    await h.p.keyboard.type('xyz')
    await until(async () => (await coloured(h))[0].join() === 'one hunxyzdred', 'with what he has written')
    await goto(h, 'one hunxyzdred} of')
    await h.p.keyboard.type(' our')
    await pause(250)
    assert.deepEqual((await coloured(h))[0], ['one hunxyzdred'])
    // The paper has its own colour: the program has read it with the first question.
    await h.drag('Line 101 of')
    await h.press('beside')
    await h.asks('why is this so')
    await h.asked(1)
    await until(async () => (await coloured(h))[1] === 'rgba(205, 85, 0, 0.14)', 'the colour of the paper')
    await h.shot('35-source-orange')
    // He loads Overleaf again while the Mac is away: the colour is there.
    h.s.line.cut()
    await h.p.reload()
    await until(async () => (await coloured(h))[1] === 'rgba(205, 85, 0, 0.14)', 'the same colour again', 30000)
    h.problems.splice(0, 100, ...h.problems.filter(x => !/ERR_|Failed to load/.test(x)))
  }, { direct: true, files: { ...FILES, 'main.tex': marked } })
})

test('an own name for the mark: new words get it, also in place of words that stand in \\ai{...}, and the source shows both', async () => {
  const both = ['abai', 'ai'].map(n => `\\newcommand{\\${n}}[1]{{\\color{aicolor}#1}}\n`).join('')
  const was = MAIN.replace('\\begin{document}', '\\usepackage{xcolor}\\colorlet{aicolor}{red}\n' + both + '\\begin{document}').replace(LONG, '\\ai{' + LONG + '}').replace('a mint tea', '\\abai{a mint tea}')
  await desk('direct own mark', async h => {
    await h.drag(LONG)
    await h.press('beside')
    await h.asks('Say this in fewer words.')
    const { id, block } = await h.asked(1)
    assert.ok(block.includes(LONG) && !block.includes('ai{'), block)
    // Both have the colour of the paper in the source.
    const RED = 'rgba(255, 0, 0, 0.14)'
    await until(async () => String(await coloured(h)) === String([['a mint tea', LONG], RED]), 'both names')
    await h.say([id], '=== selected\n' + SHORT + '\n')
    await h.sees('Replaced')
    const now = was.replace('\\ai{' + LONG + '}', '\\abai{' + SHORT + '}')
    assert.equal(await h.raw(), now, 'nothing else has changed, and the paper has got no other definition')
    assert.ok(!/\\(?:ab)?ai/.test(await h.seen()), 'he does not see the mark in the box')
    await until(async () => String(await coloured(h)) === String([['a mint tea', SHORT], RED]), 'the new words too')
    await h.click('Undo')
    await until(async () => await h.raw() === was, 'the old words again, in their own mark')
    await h.click('Replace')
    await until(async () => await h.raw() === now, 'the new words again')
    await h.click('Keep')
    await until(async () => await h.raw() === was.replace('\\ai{' + LONG + '}', SHORT), 'they are his now')
    // He loads Overleaf again while the Mac is away: the names are there as well.
    h.s.line.cut()
    await h.p.reload()
    await until(async () => String(await coloured(h)) === String([['a mint tea', LONG], RED]), 'both again', 30000)
    h.problems.splice(0, 100, ...h.problems.filter(x => !/ERR_|Failed to load/.test(x)))
  }, { direct: true, mark: 'abai', files: { ...FILES, 'main.tex': was } })
})

// Its files as they were; not in the project on GitHub, where nobody had it.
const OLD = { skip: !fs.existsSync(new URL('lib/ask-1.3', import.meta.url)) }
test('the extension of before (1.3): the open file changes by itself while the box is open; the rest waits for his click', OLD, async () => {
  await desk('direct 1.3', async h => {
    await h.drag(LONG)
    await h.press('beside')
    await h.asks('Say this in fewer words.')
    const LEMMA = 'appendix/proofs/lemma.tex'
    await h.say([(await h.asked(1)).id], `Shorter.\n=== selected\n${SHORT}\n=== change ${LEMMA}\n<<<<<<<\nThe menu\n=======\nThis menu\n>>>>>>>\n`)
    await h.sees('Replaced')
    const now = DEFINED.replace(LONG, '\\ai{' + SHORT + '}')
    assert.equal(await h.raw(), now)
    // The other file is not opened behind his back: there is the button.
    await until(() => h.box(() => [...document.querySelectorAll('button')].some(b => b.textContent === 'Replace' && !b.disabled)), 'the button for the other file')
    assert.deepEqual([await h.p.evaluate(() => window.now), (await h.files())[LEMMA]], ['main.tex', FILES[LEMMA]])
    await h.shot('36-older')
    await h.click('Replace')
    await until(async () => (await h.files())[LEMMA] === FILES[LEMMA].replace('The menu', 'This menu'), 'the other file')
    await until(async () => (await h.seen()).split('Replaced').length === 3, 'both')
    // He keeps the one and takes back the other.
    await h.click('Keep')
    await until(async () => { const t = await h.p.evaluate(() => window.FILES['main.tex']); return t === DEFINED.replace(LONG, SHORT) }, 'the first one is his now')
    await until(async () => (await h.box(() => [...document.querySelectorAll('button')].filter(b => b.textContent === 'Keep').length)) === 1, 'one is left')
    await h.click('Undo', 1)
    await until(async () => (await h.files())[LEMMA] === FILES[LEMMA], 'the other one is out again')
  }, { direct: true, before: '1.3' })
})

test('the extension of before (1.3): nothing changes while the box is closed; when he opens it, the words go in', OLD, async () => {
  await desk('direct 1.3 closed', async h => {
    await h.drag(LONG)
    await h.press('beside')
    await h.asks('Say this in fewer words.')
    const { id } = await h.asked(1)
    await h.p.keyboard.press('Escape')
    await until(async () => !await h.shown(), 'the box is closed')
    await h.say([id], 'Shorter.\n=== selected\n' + SHORT + '\n')
    await until(async () => (await h.button('corner')).text === 'New answer', 'the corner')
    await pause(1500)
    assert.equal(await h.raw(), MAIN)
    await h.press('corner')
    await h.sees('Replaced')
    assert.equal(await h.raw(), DEFINED.replace(LONG, '\\ai{' + SHORT + '}'))
  }, { direct: true, before: '1.3' })
})
