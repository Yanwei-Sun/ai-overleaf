// The button renews itself, in a real Chrome: a newer version stands in its folder (that is what "git pull" does there), and
// a moment later the papers that are open have it, without Overleaf being loaded again. A box that is open is left alone.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { TOOL, wait as pause } from './page-lib.mjs'
import { LINE } from '../shared/tint.js'
import { FILES, LONG, MAIN, desk, until } from './lib/overleaf-desk.mjs'

const SHORT = 'The second is better in many cases.'
const allow = (h, code) => execFileSync(process.execPath, [path.join(TOOL, 'bridge', 'allow.mjs'), code, h.data], { encoding: 'utf8', stdio: 'pipe' })
const folder = h => path.join(h.dir, 'Ask')
/** Writes another version into the folder of the extension; its button says in the page which one it is. */
function put (h, version, { dir = folder(h), manifest = {}, box = s => s } = {}) {
  for (const f of fs.readdirSync(path.join(TOOL, 'extension'))) if (f !== 'config.js') fs.copyFileSync(path.join(TOOL, 'extension', f), path.join(dir, f))
  const change = (f, g) => fs.writeFileSync(path.join(dir, f), g(fs.readFileSync(path.join(dir, f), 'utf8')))
  change('box.js', s => { const x = "host.id = 'ask-claude'\n"; assert.ok(s.includes(x)); return box(s.replace(x, x + `  host.dataset.v = '${version}'\n`)) })
  change('manifest.json', s => JSON.stringify({ ...JSON.parse(s), version, ...manifest }))
}
const mine = t => t.type() === 'service_worker' && t.url().endsWith('/bg.js')
const worker = async h => { await h.b.waitForTarget(mine); return h.b.targets().filter(mine).at(-1).worker() } // the last one: the one before does not run any more
/**
 * As on his computers, "Developer mode" is switched on: without it Chrome switches off an extension from a folder as soon as
 * that is loaded anew.
 */
async function developer (h) {
  const p = await h.b.newPage()
  await p.goto('chrome://extensions')
  await p.evaluate(() => new Promise(resolve => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }, resolve)))
  await p.close()
  await h.p.bringToFront()
}
/** The five minutes are over, and it looks. */
const look = async h => { await (await worker(h)).evaluate(() => chrome.alarms.create('look', { when: Date.now() })) }
const installed = async h => (await worker(h)).evaluate(() => chrome.runtime.getManifest().version)
const version = w => w.p.evaluate(() => [...document.querySelectorAll('#ask-claude')].map(x => x.dataset.v || '').join())
const has = (w, v) => until(async () => await version(w) === v && await w.button('corner'), 'version ' + v)
const field = w => w.box(() => document.querySelector('textarea')?.value ?? null)
const closed = w => until(async () => !await w.shown(), 'the box is closed')
/** It has had its time to do something. */
const looked = async h => { await look(h); await pause(4500) }
/** Marks the page itself, and counts what the halves of the button in it say to each other. */
const mark = w => w.p.evaluate(() => { window.same = true; window.said = []; document.addEventListener('ask-claude:done', e => { const { id } = JSON.parse(e.detail); if (id !== 'leaves') window.said.push(id) }) })
const same = w => w.p.evaluate(() => window.same === true)
const twice = w => w.p.evaluate(() => window.said.filter((x, i, all) => all.indexOf(x) !== i))

test('a newer version: every open paper has it a moment later, and goes on where he was', async () => {
  await desk('update', async h => {
    await developer(h)
    await h.press('corner')
    allow(h, await until(() => h.number(), 'a number'))
    await until(async () => await field(h) !== null, 'the field')
    // He has written something, and closed the box.
    await h.p.keyboard.type('not sent yet')
    await h.p.keyboard.press('Escape')
    await closed(h)
    const other = await h.again('tab')
    for (const w of [h, other]) await mark(w)
    await h.p.bringToFront()
    await h.drag(LONG)
    await until(() => h.button('beside'), 'the button beside the words')

    put(h, '7.1')
    await look(h)
    for (const w of [h, other]) await has(w, '7.1')
    assert.equal(await installed(h), '7.1')
    await until(() => h.button('beside'), 'the button beside the words, again')
    await pause(1500) // what the old one had started would be over by now
    for (const w of [h, other]) { assert.equal(await version(w), '7.1', 'one button'); assert.ok(await same(w), 'Overleaf was not loaded again') }

    // His words are still there, and there is no number again.
    await h.press('beside')
    await until(async () => await field(h) === 'not sent yet', 'what he has written')
    await h.p.keyboard.press('Enter')
    const { id, block } = await h.asked(1)
    assert.ok(block.includes(`selected:\n> ${LONG}\nmessage:\n| not sent yet\n`), block)
    await h.say([id], `=== selected\n${SHORT}\n`)
    await h.click('Replace')
    await h.sees('Replaced')
    assert.equal(await h.text(), MAIN.replace(LONG, SHORT))
    await h.p.keyboard.press('Escape')
    await closed(h)
    // The keys open one box, and a second press does not close it again.
    await h.drag('We compare two formats')
    await h.cmd('k')
    await until(h.shown, 'the box')
    await h.p.keyboard.type('x')
    assert.equal(await field(h), 'x')
    assert.deepEqual(await twice(h), [], 'only one of them answers')

    // And once more, now from this one to the next.
    await h.p.keyboard.press('Backspace')
    await h.p.keyboard.press('Escape')
    await closed(h)
    put(h, '7.2')
    await look(h)
    for (const w of [h, other]) { await has(w, '7.2'); assert.ok(await same(w)) }
    await other.p.bringToFront()
    await other.drag('The guest pays a mint tea', 1)
    await other.press('beside')
    await other.p.keyboard.type('and here?')
    await other.p.keyboard.press('Enter')
    assert.ok((await h.asked(2)).block.includes('| and here?'))
    assert.deepEqual([await twice(h), await twice(other)], [[], []])
  }, { key: false })
})

// A paper with some lines more.
const LINES = MAIN.replace('\\input{sections/model}', Array.from({ length: 12 }, (_, n) => `Line ${n} of a paper that goes on for a while.\n`).join('\n') + '\\input{sections/model}')

test('new words that go in by themselves while the button is being renewed: each of them once, and the program hears of it', async () => {
  await desk('update direct', async h => {
    await developer(h)
    const kept = path.join(h.data, 'overleaf')
    const used = () => JSON.parse(fs.readFileSync(path.join(kept, fs.readdirSync(kept).find(f => f.endsWith('.json'))))).threads.flatMap(t => t.messages.flatMap(m => m.changes || [])).map(c => !!c.used)
    /** He asks about a line, and closes the box. */
    const asks = async n => {
      await h.drag(`Line ${n} of`)
      await h.press('beside')
      await h.asks('Say this in fewer words.')
      const { id } = await h.asked(n)
      await h.p.keyboard.press('Escape')
      await closed(h)
      return id
    }
    let now = LINES
    const stands = what => until(async () => await h.text() === now, what, 40000).catch(async () => assert.equal(await h.text(), now, what))
    const comes = async (id, n) => { now = now.replace(`Line ${n} of`, `Sentence ${n} of`); await h.say([id], `=== selected\nSentence ${n} of\n`) }

    // The worst moment: the words are in the paper, and the button that has put them there is gone before it hears so.
    await h.p.evaluate(() => {
      let id
      addEventListener('ask-claude:do', e => { const q = JSON.parse(e.detail); if (q.what === 'change') id ??= q.id }, true)
      addEventListener('ask-claude:done', e => { if (!window.lost && id !== undefined && JSON.parse(e.detail).id === id) { window.lost = true; e.stopImmediatePropagation() } }, true)
    })
    await comes(await asks(1), 1)
    await stands('the new words')
    assert.ok(await h.p.evaluate(() => window.lost))
    put(h, '7.1')
    await look(h)
    await has(h, '7.1')
    assert.deepEqual(used(), [false], 'nobody knows it yet')
    await until(() => used()[0], 'the program hears of it', 40000)
    assert.equal(await h.text(), now)

    // The answer comes some time before, while, or after the newer version takes the place of the older one.
    for (const [n, ms] of [[2, 1300], [3, 1600], [4, 1900], [5, 2200], [6, 2500]]) {
      const id = await asks(n)
      put(h, '7.' + n)
      await look(h)
      await pause(ms)
      await comes(id, n)
      await has(h, '7.' + n)
      await stands('the new words of line ' + n)
      await until(() => used().every(Boolean), 'the program hears of line ' + n, 40000)
    }
    await pause(1500)
    assert.equal(await h.text(), now, 'each of them once')
    const raw = await h.raw()
    assert.deepEqual([LINE, '\\ai{Sentence'].map(x => raw.split(x).length - 1), [1, 6])
  }, { direct: true, files: { ...FILES, 'main.tex': LINES } })
})

test('new words for another file: the newer version waits until the second page is gone, and then brings its own one', async () => {
  const OTHER = 'appendix/proofs/lemma.tex'
  await desk('update aside', async h => {
    await developer(h)
    await mark(h)
    const second = () => h.p.evaluate(() => document.querySelector('#ask-claude').shadowRoot.querySelectorAll('iframe.second').length)
    const changes = async (n, old, now, all) => {
      await h.drag(LONG)
      await h.press('beside')
      await h.asks('Please change the lemma.')
      const { id } = await h.asked(n)
      await h.p.keyboard.press('Escape')
      await closed(h)
      await h.say([id], `=== change ${OTHER}\n<<<<<<<\n${old}\n=======\n${now}\n>>>>>>>\n`)
      await until(() => h.o.files()[OTHER] === `\\begin{lemma}\n${all}\n\\end{lemma}\n`, 'the new words in the other file', 40000).catch(e => { throw new Error(`${e.message}\n${h.o.files()[OTHER]}`) })
    }
    await changes(1, 'The menu', 'This menu', '\\ai{This} menu is optimal.')
    put(h, '7.1')
    await looked(h)
    assert.deepEqual([await version(h), await second()], ['', 1])
    await until(async () => await second() === 0, 'the second page is gone', 30000)
    await look(h)
    await has(h, '7.1')
    await changes(2, 'optimal', 'the best one', '\\ai{This} menu is \\ai{the best one}.')
    assert.deepEqual([await version(h), await second(), await same(h), await twice(h)], ['7.1', 1, true, []])
    assert.deepEqual(await h.p.evaluate(() => [window.now, window.epoch]), ['main.tex', 0], 'his own file has stayed open')
  }, { direct: true, stay: 12000 })
})

test('while the box is open nothing happens, in none of the papers; after it was closed the newer version comes', async () => {
  await desk('update open', async h => {
    await developer(h)
    const other = await h.again('tab')
    for (const w of [h, other]) await mark(w)
    await other.drag(LONG)
    await other.press('beside')
    await other.p.keyboard.type('I am just writing this')
    await h.p.bringToFront()
    put(h, '7.1')
    await looked(h)
    assert.notEqual(await installed(h), '7.1')
    assert.deepEqual([await version(h), await version(other)], ['', ''])
    await other.p.bringToFront()
    await other.p.keyboard.type(', and go on')
    assert.equal(await field(other), 'I am just writing this, and go on')
    await other.p.keyboard.press('Enter')
    assert.ok((await h.asked(1)).block.includes('| I am just writing this, and go on\n'))
    await other.p.keyboard.press('Escape')
    await closed(other)
    await look(h)
    for (const w of [h, other]) { await has(w, '7.1'); assert.ok(await same(w)) }

    // He has forgotten an open box in a window: after half a day the newer one comes all the same, and that box stays as it is.
    await other.press('corner')
    await other.p.keyboard.type('forgotten')
    put(h, '7.2')
    await looked(h)
    assert.equal(await installed(h), '7.1')
    await (await worker(h)).evaluate(async () => { const { update } = await chrome.storage.local.get('update'); await chrome.storage.local.set({ update: { ...update, seen: update.seen - 13 * 36e5 } }) })
    await look(h)
    await has(h, '7.2')
    assert.equal(await version(other), '7.1')
    await other.p.bringToFront()
    await other.p.keyboard.type(', not quite')
    await other.p.keyboard.press('Enter')
    assert.ok((await h.asked(2)).block.includes('| forgotten, not quite\n'))
    await other.sees('Sent')
    await looked(h)
    assert.equal(await version(other), '7.1')
    await other.p.keyboard.press('Escape')
    await closed(other)
    await look(h)
    await has(other, '7.2')
    assert.ok(await same(other))
  })
})

test('a paper that Chrome has put to sleep: it does not hold up the others, and has the newer version when it is awake again', async () => {
  await desk('update asleep', async h => {
    await developer(h)
    const other = await h.again('tab')
    for (const w of [h, other]) await mark(w)
    await h.p.bringToFront()
    const c = await other.p.createCDPSession()
    await c.send('Page.setWebLifecycleState', { state: 'frozen' })
    put(h, '7.1')
    await look(h)
    await has(h, '7.1')
    await pause(4000)
    await c.send('Page.setWebLifecycleState', { state: 'active' })
    await other.p.bringToFront()
    // Until it looks the next time the older one goes on working there.
    if (await version(other) === '') await other.press('corner')
    if (await version(other) === '') { await other.p.keyboard.press('Escape'); await closed(other) }
    await look(h)
    await has(other, '7.1')
    assert.ok(await same(other))
    await other.press('corner')
    await other.p.keyboard.type('awake')
    await other.p.keyboard.press('Enter')
    assert.ok((await h.asked(1)).block.includes('| awake\n'))
    assert.deepEqual(await twice(other), [])
    h.problems.splice(0, 100, ...h.problems.filter(x => !/entered Back-Forward Cache/.test(x))) // the line of the stand-in for Overleaf, while it slept
  })
})

test('what cannot be loaded is not loaded: half of the files, a broken file, another extension, an older version', async () => {
  await desk('update broken', async h => {
    await developer(h)
    await mark(h)
    const was = await installed(h)
    const nothing = async what => { await looked(h); assert.deepEqual([await installed(h), await version(h), await same(h)], [was, '', true], what) }
    put(h, '7.1')
    fs.renameSync(path.join(folder(h), 'life.js'), path.join(folder(h), 'life'))
    await nothing('a file is missing')
    fs.renameSync(path.join(folder(h), 'life'), path.join(folder(h), 'life.js'))
    const whole = fs.readFileSync(path.join(folder(h), 'manifest.json'), 'utf8')
    fs.writeFileSync(path.join(folder(h), 'manifest.json'), whole.slice(0, 400))
    await nothing('half of a file')
    put(h, '0.1')
    await nothing('an older one')
    put(h, '7.1', { manifest: { key: undefined } })
    await nothing('another extension')
    // Its files come one after the other.
    put(h, '7.1', { box: s => s.slice(0, 900) })
    await look(h)
    await pause(700)
    put(h, '7.1')
    await pause(3500)
    assert.equal(await installed(h), was, 'a file has changed while it looked')
    await look(h)
    await has(h, '7.1')
    // It has tried a version, and still is the old one: not again and again.
    put(h, '7.2')
    await (await worker(h)).evaluate(() => chrome.storage.local.set({ update: { from: '7.1', seen: Date.now(), tried: { version: '7.2', t: Date.now() - 6e5 } } }))
    await looked(h)
    assert.equal(await installed(h), '7.1')
    put(h, '7.3')
    await look(h)
    await has(h, '7.3')
  })
})

// From the button that was installed by hand (version 1.3) to the folder that is kept up to date: another folder with the same
// extension in it. OLD=<folder>: the files of 1.3 as they were; otherwise something that behaves like them is made here.
function old (dir) {
  const from = process.env.OLD || path.join(TOOL, 'extension')
  for (const f of fs.readdirSync(from)) if (f !== 'config.js') fs.copyFileSync(path.join(from, f), path.join(dir, f))
  if (process.env.OLD) return
  for (const f of ['bg.js', 'life.js']) fs.rmSync(path.join(dir, f))
  const paper = fs.readFileSync(path.join(dir, 'paper.js'), 'utf8')
  const without = paper.replace(/^.*(ask-claude:new|leaves:).*\n/gm, '')
  assert.equal(paper.split('\n').length - without.split('\n').length, 3)
  fs.writeFileSync(path.join(dir, 'paper.js'), without)
  const { background, host_permissions, ...m } = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ ...m, version: '1.3', permissions: ['storage'], content_scripts: m.content_scripts.map(c => ({ ...c, js: c.js.filter(f => f !== 'life.js') })) }))
}
for (const key of [false, true]) {
  test(`from version 1.3 ${key ? 'with a key in it' : 'that was connected by a number'} to the folder that is kept up to date: no new number, nothing twice`, async () => {
    await desk('update move ' + key, async h => {
      const all = async () => {
        const p = await h.b.newPage()
        await p.goto('chrome://extensions')
        const list = await p.evaluate(() => new Promise(resolve => chrome.developerPrivate.getExtensionsInfo({ includeDisabled: true, includeTerminated: true }, all => resolve(all.map(x => ({ version: x.version, state: x.state, path: x.path }))))))
        await p.close()
        await h.p.bringToFront()
        return list
      }
      await developer(h)
      old(folder(h))
      await h.b.installExtension(folder(h))
      await h.p.reload()
      await until(() => h.button('corner'), 'the button in the corner')
      if (!key) { await h.press('corner'); allow(h, await until(() => h.number(), 'a number')); await until(async () => await field(h) !== null, 'the field'); await h.p.keyboard.press('Escape'); await closed(h) }
      await h.drag(LONG)
      await h.press('beside')
      await h.p.keyboard.type('with the old one')
      await h.p.keyboard.press('Enter')
      const { id } = await h.asked(1)
      assert.deepEqual(await all(), [{ version: '1.3', state: 'ENABLED', path: folder(h) }])
      await mark(h)

      // The new folder, as install.sh makes it: without a key.
      const dir = path.join(h.dir, 'ai-overleaf', 'extension')
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, 'config.js'), `globalThis.ASK = ${JSON.stringify({ server: h.s.address, updates: true })}\n`)
      put(h, '7.0', { dir })
      await h.b.installExtension(dir)
      assert.deepEqual(await all(), [{ version: '7.0', state: 'ENABLED', path: dir }], 'one, from the new folder')
      await pause(4000)
      // The old button does not know how to go. It stays, and works, until he loads Overleaf again.
      assert.equal(await version(h), '')
      await h.say([id], `=== selected\n${SHORT}\n`)
      await h.click('Replace')
      await h.sees('Replaced')
      assert.equal(await h.text(), MAIN.replace(LONG, SHORT))
      assert.deepEqual(await twice(h), [])
      assert.ok(await same(h))

      await h.p.reload()
      await has(h, '7.0')
      await h.press('corner')
      await until(async () => await field(h) !== null, 'the field')
      assert.equal(await h.number(), null)
      await h.p.keyboard.type('with the new one')
      await h.p.keyboard.press('Enter')
      assert.ok((await h.asked(2)).block.includes('| with the new one\n'))
      // From here on it renews itself.
      await h.p.keyboard.press('Escape')
      await closed(h)
      await mark(h)
      put(h, '7.1', { dir })
      await look(h)
      await has(h, '7.1')
      assert.ok(await same(h))
      assert.deepEqual(await all(), [{ version: '7.1', state: 'ENABLED', path: dir }])
    }, { key })
  })
}

test('the note about a newer version: not for a button that renews itself, unless it has not done so for a day', async () => {
  await desk('update note', async h => {
    const config = path.join(folder(h), 'config.js')
    fs.writeFileSync(config, fs.readFileSync(config, 'utf8').replace(/\}\s*$/, ',"updates":true}\n'))
    await h.b.installExtension(folder(h))
    await h.p.reload()
    await until(() => h.button('corner'), 'the button in the corner')
    await until(() => h.box(() => !!document.querySelector('textarea')), 'the box')
    await h.press('corner')
    await pause(1500)
    assert.ok(!/newer|Updates/.test(await h.seen()), await h.seen())
    await h.p.keyboard.press('Escape')
    await closed(h)
    await h.box(() => { const x = JSON.parse(localStorage.getItem('behind')); x.t -= 25 * 36e5; localStorage.setItem('behind', JSON.stringify(x)) })
    await h.press('corner')
    await h.sees('Updates do not reach this button. Run install.sh on this computer again.')
    await h.shot('update-behind')
  }, { manifest: { version: '1.3.9' } })
})
