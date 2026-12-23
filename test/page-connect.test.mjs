// A new computer is connected, in a real Chrome. The button for GitHub has no key in it: it shows a number, he types this
// number into the chat with his AI, and from then on the browser has the key. His Chrome account carries it to the others.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { LINE } from '../shared/tint.js'
import { TOOL, wait as pause } from './page-lib.mjs'
import { FILES, LONG, MAIN, desk as bench, until } from './lib/overleaf-desk.mjs'

const PAPER = '0123456789abcdef01234533'
const AWAY = 'The AI cannot be reached at the moment.'
/** The paper as soon as the first new words are in it: before its text stands what gives them their colour. */
const DEFINED = MAIN.replace('\\begin{document}', LINE + '\n\\begin{document}')
/** As he has it: the new words of an answer go into the paper by themselves. */
const desk = (name, f, o) => bench(name, f, { direct: true, ...o })
/** He has typed the number into the chat with his AI, and this is what that one does. */
const allow = (h, code) => execFileSync(process.execPath, [path.join(TOOL, 'bridge', 'allow.mjs'), code, h.data], { encoding: 'utf8', stdio: 'pipe' })
/** The key that the program takes. */
const key = h => JSON.parse(fs.readFileSync(path.join(h.data, 'links.json'))).links.find(l => l.kind === 'ask').key
/** All that the extension has kept in this browser: 'local' or 'sync'. x: this stands there now, as if it had come from another computer. */
const stored = (h, area, x) => h.p.extensionRealms()[0].evaluate(async (area, x) => { if (x) await chrome.storage[area].set(x); return chrome.storage[area].get() }, area, x)
/** The same without the colour of the AI's words, which has nothing to do with the key. */
const kept = async (...a) => { const { colors, ...rest } = await stored(...a); return rest }
/** Counts in every window how often the box has asked him to connect, however short that was. */
const first = p => p.evaluateOnNewDocument(() => { window.cards = 0; let was = false; new MutationObserver(() => { const is = !!document.querySelector('.connect'); if (is && !was) window.cards++; was = is }).observe(document, { childList: true, subtree: true }) })
const cards = h => h.box(() => window.cards)
const field = h => h.box(() => document.querySelector('textarea')?.value ?? null)
const closed = h => until(async () => !await h.shown(), 'the box is closed')
/** The box shows a number; not one of these. */
const number = (h, ms, ...not) => until(async () => { const n = await h.number(); return n && !not.includes(n) && n }, 'a number', ms)
/** He asks about the words that he has selected; the session hears it as its n-th question. */
async function ask (h, there, n, text) {
  await there.drag('We compare two formats')
  await there.press('beside')
  await there.p.keyboard.type(text)
  await there.p.keyboard.press('Enter')
  assert.ok((await h.asked(n)).block.includes(`selected:\n> We compare two formats\nmessage:\n| ${text}\n`))
}
/** In a test in which the line is cut or a key is refused, the browser says so in its console. */
const expected = h => h.problems.splice(0, 100, ...h.problems.filter(x => !/ERR_|Failed to load/.test(x)))

test('a new computer: he says the number, and the box goes on with the words that he has selected; after that there is no number any more', async () => {
  await desk('connect', async h => {
    assert.ok(!fs.readdirSync(path.join(h.dir, 'Ask')).some(f => fs.readFileSync(path.join(h.dir, 'Ask', f)).includes(key(h))), 'no key in the button')
    await h.drag(LONG)
    await h.press('beside')
    const code = await number(h)
    await h.sees('Type this number in your Claude chat.')
    assert.match(allow(h, code), /^Connected: .* on a Mac\.\n$/)
    await h.sees(LONG)
    // He writes at once, and nothing of it goes into the paper.
    await h.p.keyboard.type('say it in fewer words')
    assert.equal(await field(h), 'say it in fewer words')
    await h.p.keyboard.press('Enter')
    const { id, block } = await h.asked(1)
    assert.ok(block.includes(`selected:\n> ${LONG}\nmessage:\n| say it in fewer words\n`), block)
    await h.say([id], 'Shorter, and the same in the appendix.\n=== selected\nThe second is better in many cases.\n=== change appendix/proofs/lemma.tex\n<<<<<<<\nThe menu\n=======\nThis menu\n>>>>>>>\n')
    // Those for the open file go in by themselves, those for another one wait for him.
    await until(async () => await h.raw() === DEFINED.replace(LONG, '\\ai{The} second is better in many cases.'), 'the new words')
    await h.click('Replace')
    await until(async () => (await h.seen()).split('Replaced').length === 3, 'both')
    const files = await h.p.evaluate(() => window.FILES)
    assert.equal(files['main.tex'], DEFINED.replace(LONG, '\\ai{The} second is better in many cases.'))
    assert.equal(files['appendix/proofs/lemma.tex'], FILES['appendix/proofs/lemma.tex'].replace('The menu', '\\ai{This} menu'))
    assert.deepEqual((await stored(h, 'local')).colors, { [PAPER]: [0, 0, 255] })
    assert.deepEqual([await kept(h, 'local'), await kept(h, 'sync')], [{ access: { key: key(h), given: null } }, { key: key(h) }])

    // He loads the page again, and he opens another window.
    await h.p.reload()
    await until(() => h.button('corner'), 'the button in the corner')
    await ask(h, h, 2, 'after it was loaded again')
    const other = await h.again('window')
    await ask(h, other, 3, 'in another window')
    assert.deepEqual([await cards(h), await cards(other)], [0, 0])
  }, { key: false, first })
})

test('two more windows are open when he connects the first one: they work too, also the one that shows a number itself', async () => {
  await desk('connect windows', async h => {
    const quiet = await h.again('tab')
    const asks = await h.again('window')
    await asks.press('corner')
    const theirs = await number(asks)
    await h.p.bringToFront()
    await h.press('corner')
    const code = await number(h, 20000, theirs)
    allow(h, code)
    await until(async () => await field(h) !== null, 'the field')
    await until(async () => await field(asks) !== null, 'the field in the window that has shown a number')
    // He goes there, as he comes back from his chat, and writes at once.
    await asks.p.bringToFront()
    await asks.p.keyboard.type('at once')
    assert.equal(await field(asks), 'at once')
    await quiet.p.bringToFront()
    await ask(h, quiet, 1, 'in the quiet one')
    assert.equal(await cards(quiet), 0)
  }, { key: false, first })
})

test('he closes the box and says the number only then: at the next opening it is connected', async () => {
  await desk('connect later', async h => {
    await h.press('corner')
    const code = await number(h)
    await h.p.keyboard.press('Escape')
    await closed(h)
    // He has to look once more: it is still the same number.
    await h.press('corner')
    assert.equal(await h.number(), code)
    await h.click('Close')
    await closed(h)
    allow(h, code)
    await pause(500)
    await h.box(() => { window.cards = 0 })
    await ask(h, h, 1, 'and now?')
    assert.equal(await cards(h), 0)
  }, { key: false, first })
})

test('he loads Overleaf again after he has read the number, and says it then: it counts', async () => {
  await desk('connect reload', async h => {
    await h.press('corner')
    const code = await number(h)
    await h.p.reload()
    await until(() => h.button('corner'), 'the button in the corner')
    allow(h, code)
    await until(async () => (await kept(h, 'local')).access, 'the browser has the key')
    await h.box(() => { window.cards = 0 })
    await ask(h, h, 1, 'and now?')
    assert.equal(await cards(h), 0)

    // The same once more, in a browser that still has a key which does not count any more. What he has asked with a quick
    // button waits meanwhile, and then a new AI answers it, as always.
    await h.p.keyboard.press('Escape')
    await closed(h)
    h.command.answer('It compares two prices.')
    await h.drag('We compare two formats')
    await h.press('beside')
    await h.sees('Explain')
    h.pack('Ask fresh', ['--fresh'])
    await h.click('Explain')
    const next = await number(h)
    await h.p.reload()
    await until(() => h.button('corner'), 'the button in the corner')
    allow(h, next)
    await until(async () => (await kept(h, 'local')).access.key === key(h), 'the browser has the new key')
    await until(() => h.command.calls().length === 1, 'a new AI gets the question')
    await until(async () => (await h.button('corner')).text === 'New answer', 'the corner says that there is an answer')
    await h.box(() => { window.cards = 0 })
    await h.press('corner')
    await h.sees('It compares two prices.')
    await h.p.keyboard.press('Escape')
    await closed(h)
    await ask(h, h, 2, 'and then?')
    assert.equal(await cards(h), 0)
    expected(h)
  }, { key: false, first })
})

test('while the number stands there a click into the paper leaves the box open; he writes on in the paper, and no letter goes into the box when it is connected', async () => {
  await desk('connect beside', async h => {
    await h.drag(LONG)
    await h.press('beside')
    const code = await number(h)
    await h.p.evaluate(() => { const v = window.view; v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf('\\section') } }) })
    const at = await h.p.evaluate(() => { const v = window.view; const r = v.coordsAtPos(v.state.doc.toString().indexOf('succeeds.') + 9, -1); return [r.right + 30, (r.top + r.bottom) / 2] })
    await h.p.mouse.click(...at)
    await pause(300)
    assert.ok(await h.shown(), 'the box is still there')
    assert.equal(await h.number(), code)
    await h.p.keyboard.type(' He writes')
    allow(h, code)
    await until(async () => await field(h) !== null, 'the field')
    await pause(200)
    await h.p.keyboard.type(' on.')
    assert.equal(await h.text(), MAIN.replace('if the task succeeds.', 'if the task succeeds. He writes on.'))
    assert.equal(await field(h), '')
    await h.sees(LONG)
  }, { key: false, first })
})

test('another computer: his Chrome account has brought the key, and there is no number; nor any more when it comes while one stands there, or when the account loses it', async () => {
  await desk('connect account', async h => {
    await h.drag(LONG)
    await h.press('beside')
    await number(h)
    await kept(h, 'sync', { key: key(h) })
    await h.sees(LONG)
    await h.p.keyboard.type('it goes on')
    assert.equal(await field(h), 'it goes on')
    await until(async () => (await kept(h, 'local')).access?.key === key(h), 'this browser keeps it as well')

    const b = await h.computer(path.join(h.dir, 'Ask'))
    const p = await b.newPage()
    await p.goto(`chrome-extension://${[...(await b.extensions()).keys()][0]}/manifest.json`)
    await p.evaluate(key => chrome.storage.sync.set({ key }), key(h))
    await p.close()
    const there = await h.again('tab', b)
    await ask(h, there, 1, 'on the other computer')
    assert.equal(await cards(there), 0)
    // He takes the button off the first one, and Chrome takes the key out of his account as well: this one has its own.
    await there.p.extensionRealms()[0].evaluate(() => chrome.storage.sync.clear())
    await there.p.reload()
    await until(() => there.button('corner'), 'the button in the corner')
    await ask(h, there, 2, 'and it goes on')
    assert.equal(await cards(there), 0)
    await until(async () => (await kept(there, 'sync')).key === key(h), 'his account has the key again')
  }, { key: false, first })
})

test('the key is replaced while the Mac is away: a number again, the question that waits goes out after it, and the other computer needs none', async () => {
  await desk('connect anew', async h => {
    await h.press('corner')
    allow(h, await number(h))
    await until(async () => await field(h) !== null, 'the field')
    await h.p.keyboard.press('Escape')
    await ask(h, h, 1, 'a better word?')
    await h.say([(await h.asked(1)).id], '=== selected\nWe study two formats\n')
    const used = () => JSON.parse(fs.readFileSync(path.join(h.data, 'overleaf', PAPER + '.json'))).threads[0].messages[1].changes[0].used
    await until(used, 'the program knows that the new words are in the paper')
    await h.click('Undo')
    await until(() => !used(), 'and that he has taken them out again')
    assert.equal(await h.raw(), DEFINED)

    const b = await h.computer(path.join(h.dir, 'Ask'))
    const there = await h.again('tab', b)
    await kept(there, 'sync', { key: key(h) })
    await until(async () => (await kept(there, 'local')).access, 'the other computer is connected')
    const refused = new Promise(resolve => there.p.on('response', r => { if (r.status() === 403) resolve(true) }))

    // A minute later the Mac is away, and he wants the new words all the same: they go in, with their colour.
    h.s.line.cut()
    await h.box(() => { const now = Date.now; Date.now = () => now() + 60000 })
    await h.click('Replace')
    await until(async () => await h.raw() === DEFINED.replace('We compare two', 'We \\ai{study} two'), 'the new words')
    await h.click('Undo')
    await until(async () => await h.raw() === DEFINED, 'the old words')
    await h.click('Replace')
    await h.sees('Replaced')
    await h.click('Close')
    await closed(h)
    await h.drag('Farmers price each task')
    await h.press('beside')
    await h.p.keyboard.type('is it clear?')
    await h.p.keyboard.press('Enter')
    await h.sees('Not sent yet')
    const old = key(h)
    h.pack('Ask fresh', ['--fresh'])
    assert.notEqual(key(h), old)
    await h.box(() => { window.cards = 0 })
    h.s.line.back()
    const code = await number(h, 30000)
    await pause(300)
    assert.ok(!h.l.out.includes('is it clear?'))
    // From here on he sees no word of trouble any more.
    await h.box(() => { window.words = new Set(); new MutationObserver(() => window.words.add(document.body.innerText)).observe(document.body, { childList: true, subtree: true, characterData: true }) })
    allow(h, code)
    assert.ok((await h.asked(2)).block.includes('| is it clear?'))
    await h.sees('is it clear?')
    assert.equal(h.l.out.split('| is it clear?').length, 2, 'once')
    assert.equal(await cards(h), 1)
    assert.deepEqual((await h.box(() => [...window.words])).filter(x => /Not sent yet|cannot be reached|no access/.test(x)), [])
    await until(used, 'the program knows that the new words are in the paper', 15000)
    assert.deepEqual([await kept(h, 'local'), await kept(h, 'sync')], [{ access: { key: key(h), given: null } }, { key: key(h) }])

    // The other computer has noticed that its key does not count any more; now his account brings the new one.
    await refused
    await kept(there, 'sync', { key: key(h) })
    await ask(h, there, 3, 'on the other computer')
    assert.equal(await cards(there), 0)
    expected(h)
  }, { key: false, first })
})

test('the key is replaced while he is there: what he asks then waits for the number, and nothing wrong is kept meanwhile', async () => {
  await desk('connect replaced', async h => {
    await h.press('corner')
    allow(h, await number(h))
    await until(async () => await field(h) !== null, 'the field')
    await h.say(['--overleaf', PAPER, 'Page 3 is ready.'])
    const other = await h.again('window')
    await other.press('corner')
    await other.click('Earlier questions')
    const old = key(h)
    h.pack('Ask fresh', ['--fresh'])
    await other.click('Delete')
    await number(other)
    await h.p.bringToFront()
    await h.p.keyboard.type('is it clear?')
    await h.p.keyboard.press('Enter')
    const code = await number(h)
    // The line on which the box hears of news was opened with the old key, and brings something now.
    await h.say(['--overleaf', PAPER, 'A remark.'])
    await pause(1500)
    assert.equal(await h.number(), code, 'the same number')
    assert.deepEqual([await kept(h, 'local'), await kept(h, 'sync')], [{ access: { key: old, given: null } }, { key: old }])
    allow(h, code)
    assert.ok((await h.asked(1)).block.includes('| is it clear?'))
    await h.sees('is it clear?')
    await until(async () => !await other.number(), 'the other window goes on as well')
    await other.sees('Page 3 is ready.')
    assert.doesNotMatch(await other.seen(), /no access/)
    expected(h)
  }, { key: false, first })
})

test('his account brings the new key before this computer has noticed that the old one is gone: not even for a moment a number', async () => {
  await desk('connect ahead', async h => {
    await h.press('corner')
    allow(h, await number(h))
    await until(async () => await field(h) !== null, 'the field')
    await h.p.keyboard.press('Escape')
    await closed(h)
    const old = key(h)
    h.pack('Ask fresh', ['--fresh'])
    await kept(h, 'sync', { key: key(h) })
    await h.box(() => { window.cards = 0 })
    await ask(h, h, 1, 'the page was there already')
    assert.equal(await cards(h), 0)
    // It was switched off meanwhile: the browser still has the old key when he opens Overleaf, and he presses at once.
    await kept(h, 'local', { access: { key: old, given: null } })
    await h.p.reload()
    await h.press('corner')
    await until(async () => (await kept(h, 'local')).access.key === key(h), 'the new key')
    await h.p.keyboard.type('and at once')
    await h.p.keyboard.press('Enter')
    assert.ok((await h.asked(2)).block.includes('| and at once'))
    assert.equal(await cards(h), 0)
    expected(h)
  }, { key: false, first })
})

test('the button that has a key in it: a newer one over an older one never asks for a number, and the key of the newer one counts', async () => {
  await desk('connect newer', async h => {
    const install = async folder => { await h.b.installExtension(folder); await h.p.reload(); await until(() => h.button('corner'), 'the button in the corner') }
    await ask(h, h, 1, 'with the old button')
    await install(h.pack('Ask newer'))
    await ask(h, h, 2, 'with the new one')
    assert.equal(await cards(h), 0)
    const was = key(h)
    await until(async () => (await kept(h, 'sync')).key === was, 'it is kept')
    // He installs one with a fresh key; the browser still has the old one.
    const fresh = h.pack('Ask fresh', ['--fresh'])
    assert.notEqual(key(h), was)
    assert.deepEqual([await kept(h, 'local'), await kept(h, 'sync')], [{ access: { key: was, given: was } }, { key: was }])
    await install(fresh)
    await ask(h, h, 3, 'with the fresh key')
    assert.equal(await cards(h), 0)
    await until(async () => (await kept(h, 'sync')).key === key(h), 'the fresh one is kept')
    // And the one from GitHub over it.
    await install(h.pack('Ask', ['--no-key']))
    await ask(h, h, 4, 'with the one from GitHub')
    assert.equal(await cards(h), 0)
    expected(h)
  }, { manifest: { version: '1.2', permissions: undefined, background: undefined }, first })
})

test('the Mac cannot be reached when he opens the box for the first time: the number comes by itself as soon as it is there', async () => {
  await desk('connect away', async h => {
    const note = () => h.p.evaluate(() => { const x = document.querySelector('#ask-claude').shadowRoot.querySelector('.note'); return x.hidden ? null : x.textContent })
    await h.drag(LONG)
    const r = await until(() => h.button('beside'), 'the button')
    await h.p.mouse.click(r.x + 20, r.y + 10)
    await until(async () => await note() === AWAY, 'a word about it', 15000)
    h.s.line.back()
    await until(h.shown, 'the box', 30000)
    await number(h)
    // Another day: it has the page now, and no number, and the Mac goes away before he opens the box.
    await h.box(() => sessionStorage.clear())
    await h.p.reload()
    await until(() => h.button('corner'), 'the button in the corner')
    await until(async () => await field(h) !== null, 'the page in the box')
    h.s.line.cut()
    await h.drag(LONG)
    await h.press('beside')
    await h.sees(AWAY)
    assert.equal(await h.number(), null)
    h.s.line.back()
    const code = await number(h)
    assert.ok(!(await h.seen()).includes(AWAY))
    // It goes away once more while the number stands there: that one still counts.
    h.s.line.cut()
    await h.sees(AWAY)
    assert.equal(await h.number(), code)
    h.s.line.back()
    allow(h, code)
    await h.sees(LONG)
    expected(h)
  }, { key: false, cut: true, first })
})

test('the number is too old while the box is open: the next one stands there by itself', async () => {
  await desk('connect expires', async h => {
    await h.press('corner')
    const code = await number(h)
    h.s.p.kill('SIGUSR2')
    const next = await number(h, 40000, code)
    assert.throws(() => allow(h, code), /No computer shows this number now/)
    allow(h, next)
    await until(async () => await field(h) !== null, 'the field')
  }, { key: false, first, env: { NODE_OPTIONS: `--import "${pathToFileURL(path.join(TOOL, 'test', 'lib', 'clock.mjs')).href}"` } })
})
