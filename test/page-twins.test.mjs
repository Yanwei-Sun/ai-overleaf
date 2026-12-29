// Two versions of one paper in two folders of a project: what he wants changed in one of them is changed in the other one as
// well, without a click. In a real Chrome, on pages that are built like Overleaf's.
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { TOOL, wait as pause } from './page-lib.mjs'
import { ID } from './lib/overleaf-page.mjs'
import { desk, until } from './lib/overleaf-desk.mjs'

const MAIN = '\\documentclass{article}\n\\usepackage{xcolor}\n\\colorlet{aicolor}{blue}\n\\newcommand{\\ai}[1]{{\\color{aicolor}#1}}\n\\begin{document}\n\\input{sections/intro}\n\\end{document}\n'
const LONG = 'It is worth noting that the second one is better in many cases, but not in all of the cases.'
const SHORT = 'Often, though not always, a price for success pays off.'
const intro = first => `\\section{Introduction}\n${first} The guest pays a mint tea and a roasted apple. The apple is paid only if the task succeeds.\n\nWe compare two formats: the summer-time price and the cold-winter-day price. ${LONG}\n`
const [ONE, TWO] = ['SIG/sections/intro.tex', 'MS/sections/intro.tex']
const FILES = { 'SIG/main.tex': MAIN, [ONE]: intro('Farmers price each task that an uncle completes.'), 'MS/main.tex': MAIN, [TWO]: intro('In many markets, a farmer prices each task that an uncle completes.') }

const twins = (name, f, more = {}) => desk('twins ' + name, async h => {
  await until(() => { try { return execFileSync(process.execPath, [path.join(TOOL, 'bridge', 'projects.mjs'), '--twins', ID, 'SIG', 'MS', h.data], { stdio: 'pipe' }) } catch { return false } }, 'the project is known')
  await f(h)
}, { direct: true, git: true, files: FILES, at: { open: ONE }, ...more })
const ask = async (h, words, text = 'Say this in fewer words.') => { await h.drag(words); await h.press('beside'); await h.asks(text); return (await h.asked(1)).id }
const both = h => [h.o.files()[ONE], h.o.files()[TWO]]
const is = (h, a, b = a) => () => { const [x, y] = both(h); return x === FILES[ONE].replace(LONG, a) && y === FILES[TWO].replace(LONG, b) }
const comes = (h, f, what, ms) => until(f, what, ms).catch(async e => { throw new Error(`${e.message}\n${JSON.stringify(both(h), null, 1)}\n${await h.seen().catch(e => e.message)}`) })
const buttons = h => h.box(() => [...document.querySelectorAll('.answer button')].filter(b => !b.disabled).map(b => b.textContent))
const open = h => h.p.evaluate(() => [window.now, window.epoch])

test('the same words stand in both: one card, and its buttons are for both', () => twins('same', async h => {
  const id = await ask(h, LONG)
  await h.say([id], `=== selected\n${SHORT}\n`)
  await comes(h, () => both(h)[0].includes(SHORT), 'his file')
  await h.sees('MS/sections/intro.tex')
  await h.shot('50-twins-under-way')
  await comes(h, is(h, `\\ai{${SHORT}}`), 'both files')
  await until(async () => (await buttons(h)).join() === 'Show,Show,Undo,Keep', 'one card')
  assert.deepEqual(await open(h), [ONE, 0], 'his file has stayed open')
  await until(() => h.box(() => !document.querySelector('.answer .spin')), 'nothing is under way')
  await h.shot('51-twins')
  await h.click('Undo')
  await comes(h, is(h, LONG), 'the old words in both')
  await until(async () => (await buttons(h)).join() === 'Show,Show,Replace,Copy', 'one card')
  await h.click('Replace')
  await comes(h, is(h, `\\ai{${SHORT}}`), 'the new ones in both')
  await until(async () => (await buttons(h)).join() === 'Show,Show,Undo,Keep', 'one card')
  // For the start of the box it is one change.
  await h.click('New question')
  await h.sees('1 AI change to check')
  await h.click('1 AI change to check')
  await until(() => h.box(() => { const x = document.querySelectorAll('.item .open'); if (x.length === 1) x[0].click(); return x.length === 1 }), 'the conversation in the list')
  await h.click('Keep')
  await comes(h, is(h, SHORT), 'both are his')
  await until(async () => (await buttons(h)).join() === 'Show,Show,Undo', 'one card')
  assert.deepEqual(await open(h), [ONE, 0])
}))

// Both versions know his own mark and \ai, as after a change of the name. In one of them the words have no mark yet.
const OWN = Object.fromEntries(Object.entries(FILES).map(([n, x]) => [n, x.replace('\\newcommand{\\ai}', '\\newcommand{\\abai}[1]{{\\color{aicolor}#1}}\n\\newcommand{\\ai}')]))
OWN[ONE] = OWN[ONE].replace(LONG, `\\ai{${LONG}}`)
test('an own name for the mark: the new words get it in both, and one step back brings back what was there', () => twins('own mark', async h => {
  const id = await ask(h, LONG)
  await h.say([id], `=== selected\n${SHORT}\n`)
  const now = both(h).map((x, i) => i ? x.replace(LONG, `\\abai{${SHORT}}`) : x.replace(`\\ai{${LONG}}`, `\\abai{${SHORT}}`))
  await comes(h, () => both(h).join() === now.join(), 'both files')
  await until(async () => (await buttons(h)).join() === 'Show,Show,Undo,Keep', 'one card')
  await h.click('Undo')
  await comes(h, () => both(h).join() === [OWN[ONE], OWN[TWO]].join(), 'the old words in both, with the mark that they had')
  await until(async () => (await buttons(h)).join() === 'Show,Show,Replace,Copy', 'one card')
  await h.click('Replace')
  await comes(h, () => both(h).join() === now.join(), 'the new ones in both')
  await until(async () => (await buttons(h)).join() === 'Show,Show,Undo,Keep', 'one card')
  await h.click('Keep')
  await comes(h, is(h, SHORT), 'both are his')
  assert.deepEqual(['SIG/main.tex', 'MS/main.tex'].map(n => h.o.files()[n]), [OWN['SIG/main.tex'], OWN['MS/main.tex']], 'no other definition has come into them')
}, { files: OWN, mark: 'abai' }))

test('other words there: the session does it, and he sees what comes of it', () => twins('other words', async h => {
  const [old, now] = ['Farmers price each task that an uncle completes.', 'Farmers set a price for each task of an agent.']
  const id = await ask(h, old)
  await h.say([id], `=== selected\n${now}\n`)
  await comes(h, () => both(h)[0].includes('Farmers \\ai{set'), 'his file')
  const next = await h.asked(2)
  assert.match(next.block, /^LaTeX Live overleaf message \w+ from LaTeX Live itself, not from Morgan\n/)
  assert.ok(next.block.includes('MS/sections/intro.tex') && next.block.includes('> ' + old) && next.block.includes('> ' + now), next.block)
  await until(async () => (await buttons(h)).join() === 'Show,Undo,Keep', 'one card')
  assert.ok((await h.seen()).includes('MS/sections/intro.tex') && !(await h.seen()).includes('LaTeX Live'), await h.seen())
  await h.shot('52-twins-session')
  await h.p.keyboard.press('Escape')
  await until(async () => !await h.shown(), 'the box is closed')
  assert.equal((await h.button('corner')).text, 'Ask AI')
  const [theirs, new_] = ['a farmer prices each task that an uncle completes.', 'a farmer sets a price for each task of an agent.']
  await h.say([next.id], `=== change ${TWO}\n<<<<<<<\n${theirs}\n=======\n${new_}\n>>>>>>>\n`)
  await comes(h, () => both(h)[1].includes('\\ai{') && both(h)[1].replace(/\\ai\{([^{}]*)\}/g, '$1') === FILES[TWO].replace(theirs, new_), 'the other file')
  await until(async () => (await h.button('corner')).text === 'Revised', 'the corner')
  await h.press('corner')
  await until(async () => (await buttons(h)).join() === 'Undo,Keep,Show,Undo,Keep', 'two cards')
  await h.shot('53-twins-session-done')
  assert.deepEqual(await open(h), [ONE, 0])
}))

test('a co-author has just written there: the session does it; without one he sees what stands there, and decides', async () => {
  for (const listen of [true, false]) {
    await twins(listen ? 'co-author' : 'co-author, no session', async h => {
      h.command.answer(`=== selected\n${SHORT}\n`)
      await h.drag(LONG)
      await h.press('beside')
      await h.asks('Say this in fewer words.')
      if (listen) {
        const { id } = await h.asked(1)
        h.o.write(TWO, 'better in many cases', 'better in a few cases')
        await h.say([id], `=== selected\n${SHORT}\n`)
      } else h.o.write(TWO, 'better in many cases', 'better in a few cases')
      const other = LONG.replace('many', 'a few')
      await comes(h, is(h, `\\ai{${SHORT}}`, other), 'his file')
      if (listen) {
        const next = await h.asked(2)
        assert.ok(next.block.includes('from LaTeX Live itself') && next.block.includes(TWO), next.block)
        await until(async () => (await buttons(h)).join() === 'Show,Undo,Keep', 'one card')
        return
      }
      await until(async () => (await buttons(h)).join() === 'Undo,Keep,Show,Replace,Copy', 'two cards')
      await h.click('Replace')
      await h.sees('These words have changed since you asked.')
      assert.deepEqual(both(h)[1], FILES[TWO].replace(LONG, other))
      await h.shot('54-twins-clash')
      await h.click('Replace anyway')
      await comes(h, is(h, `\\ai{${SHORT}}`), 'both files')
      await until(async () => (await buttons(h)).join() === 'Show,Show,Undo,Keep', 'one card again')
      await h.click('Undo')
      await comes(h, is(h, LONG, other), 'the old words of each')
    }, { listen })
  }
})
