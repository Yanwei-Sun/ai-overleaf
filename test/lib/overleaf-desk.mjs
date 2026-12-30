// His Overleaf with the button in it, for the tests in a browser: LaTeX Live online, the page that is built like Overleaf's, a
// real Chrome with the extension, and a session that listens.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { TOOL, chrome, picture, wait as pause } from '../page-lib.mjs'
import { online } from '../online-lib.mjs'
import { codexIn, listener, say, standIn } from './bridge.mjs'
import { overleaf } from './overleaf-page.mjs'
import { LINE, plain } from '../../shared/tint.js'

export const MAIN = `\\documentclass{article}
\\begin{document}
\\section{Introduction}
Farmers price each task that an uncle completes. The guest pays a mint tea and a roasted apple. The apple is paid only if the task succeeds.

The guest pays a mint tea and a roasted apple. We compare two formats: the summer-time price and the cold-winter-day price. It is worth noting that the second one is better in many cases, but not in all of the cases.

The guest pays a mint tea and a roasted apple.
\\input{sections/model}
\\end{document}
`
export const FILES = { 'appendix/proofs/lemma.tex': '\\begin{lemma}\nThe menu is optimal.\n\\end{lemma}\n', 'sections/model.tex': '\\section{Model}\nA farmer offers a menu to a guest. The farmer cannot see the type.\n', 'main.tex': MAIN }
export const LONG = 'It is worth noting that the second one is better in many cases, but not in all of the cases.'
/** A text without the colour of the AI's words, and without its definition: the words alone. */
export const words = s => plain(s).replace(LINE + '\n', '')
export const until = async (f, what, ms = 20000) => { const t0 = Date.now(); for (;;) { let r; try { r = await f() } catch {} if (r) return r; if (Date.now() - t0 > ms) throw new Error('waited for: ' + what); await pause(40) } }

const CMD = process.platform === 'darwin' ? 'Meta' : 'Control'

/** What he does and what he sees in one window with the paper. */
export function hands (p, name) {
  const h = {
    p,
    frame: () => p.frames().find(f => f.url().endsWith('/ask')),
    /** Something inside of the box. */
    box: (f, ...a) => h.frame().evaluate(f, ...a),
    seen: () => h.box(() => document.body.innerText),
    shown: () => p.evaluate(() => !document.querySelector('#ask-claude').shadowRoot.querySelector('iframe').classList.contains('away')),
    button: which => p.evaluate(w => { const x = document.querySelector('#ask-claude')?.shadowRoot.querySelector('.' + w); if (!x || x.hidden) return null; const r = x.getBoundingClientRect(); return { text: x.textContent, x: r.left, y: r.top, w: r.width, h: r.height, new: x.classList.contains('new') } }, which),
    // After it a moment passes, as with any hand: Chrome itself needs some 50 ms until a frame that has just come up gets clicks.
    press: async which => { const r = await until(() => h.button(which), which); await p.mouse.click(r.x + r.w / 2, r.y + r.h / 2); await until(h.shown, 'the box'); await pause(150) },
    raw: () => p.evaluate(() => window.view.state.doc.toString()),
    /** What stands in the editor, and in all files: the words, without the colour that those of the AI have. */
    text: async () => words(await h.raw()),
    files: async () => Object.fromEntries(Object.entries(await p.evaluate(() => window.FILES)).map(([n, s]) => [n, words(s)])),
    /** He drags the mouse over the words. nth: which of the places with these words. */
    drag: async (words, nth = 0) => {
      const [a, z] = await p.evaluate((words, nth) => {
        const v = window.view
        let i = -1
        for (let n = 0; n <= nth; n++) i = v.state.doc.toString().indexOf(words, i + 1)
        const [a, z] = [v.coordsAtPos(i, 1), v.coordsAtPos(i + words.length, -1)]
        return [{ x: a.left, y: (a.top + a.bottom) / 2 }, { x: z.right, y: (z.top + z.bottom) / 2 }]
      }, words, nth)
      await p.mouse.move(a.x + 0.5, a.y)
      await p.mouse.down()
      await p.mouse.move((a.x + z.x) / 2, z.y, { steps: 4 })
      await p.mouse.move(z.x, z.y, { steps: 3 })
      await p.mouse.up()
    },
    /** Presses a button in the box, with the mouse. */
    // The box takes its size a moment after it has drawn something; a hand comes later than that.
    click: async (text, nth = 0) => { const el = await until(async () => { const all = await h.frame().$$('button'); const hit = []; for (const x of all) if (await x.evaluate((x, t) => (x.textContent.trim() || x.dataset.tip || x.getAttribute('aria-label')) === t && !!x.offsetParent, text)) hit.push(x); return hit[nth] }, `the button "${text}"`); try { let r = null; await until(async () => { const was = r; r = JSON.stringify(await el.boundingBox()); await pause(40); return r === was }, `"${text}" stands still`, 3000); await el.click() } catch (e) { if (/not clickable|detached/i.test(e.message) && nth < 9) { await pause(80); return h.click(text, nth) } throw e } },
    sees: (text, ms) => until(async () => (await h.seen()).includes(text), `"${text}" in the box`, ms).catch(async e => { throw new Error(`${e.message}\nThere is:\n${await h.seen()}`) }),
    /** He types it into the box: so it goes to the session. (The quick buttons ask a new AI.) */
    asks: async text => { await p.keyboard.type(text); await p.keyboard.press('Enter') },
    cmd: async k => { await p.keyboard.down(CMD); await p.keyboard.press(k); await p.keyboard.up(CMD) },
    shot: name => p.screenshot({ path: picture('ask-' + name) }),
    /** The number that the box shows as long as this computer is not connected, or null. */
    number: () => h.box(() => /^\d{4}$/.exec(document.querySelector('.number')?.textContent || '')?.[0] ?? null)
  }
  return h
}

// ---- the extension itself: h has { b, p }, the browser and a page in it

const mine = t => t.type() === 'service_worker' && t.url().endsWith('/bg.js')
/** The half in the background. Chrome puts it to sleep when it has had nothing to do for half a minute; then it is woken up. */
export const worker = async h => {
  if (!h.b.targets().some(mine)) {
    const c = await h.p.createCDPSession()
    await c.send('ServiceWorker.enable')
    await c.send('ServiceWorker.startWorker', { scopeURL: `chrome-extension://${[...(await h.b.extensions()).keys()][0]}/` }).catch(() => {}) // it is only just coming
    await c.detach()
  }
  await h.b.waitForTarget(mine)
  return h.b.targets().filter(mine).at(-1).worker() // the last one: the one before does not run any more
}
/**
 * As on his computers, "Developer mode" is switched on: without it Chrome switches off an extension from a folder as soon as
 * that is loaded anew.
 */
export async function developer (h) {
  const p = await h.b.newPage()
  await p.goto('chrome://extensions')
  await p.evaluate(() => new Promise(resolve => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }, resolve)))
  await p.close()
  await h.p.bringToFront()
}
/** The five minutes are over, and it looks. */
export const look = async h => { await (await worker(h)).evaluate(() => chrome.alarms.create('look', { when: Date.now() })) }
export const installed = async h => (await worker(h)).evaluate(() => chrome.runtime.getManifest().version)

/**
 * LaTeX Live online, Overleaf's page, his Chrome with the extension, and a session that listens. key: false: the extension for
 * GitHub, which has no key in it. first: done with every new window before it goes to Overleaf. direct: the new words of an answer
 * go into the paper by themselves, as he has it; without it they wait for a click. gpt: he can choose between Opus (the
 * session that listens) and GPT. log: the one line that the program reports in this test. before: the extension that he got
 * earlier, of this version (its files are in this folder), with the program of today. stay: how long the second page is kept (ms). come: how long it may take to come (ms).
 * mark: the name of the mark that his new words get. git: the program gets the paper from Overleaf over Git, as it does for his projects; h.commit() is what Overleaf does there after a
 * while: all that stands in the paper now is in it. near: the program is on this computer and Overleaf in the internet, as Chrome
 * sees it: it asks whether the page may reach the program. screen: his Chrome has a window on the screen.
 */
export async function desk (name, f, { at = {}, files = FILES, listen = true, scale = 1, times = '90000,180000', width = 1380, height = 860, cut = false, version, manifest = version && { version }, key = true, env = {}, first, direct = false, gpt = false, fresh = true, log = '', before, stay, come, git = false, mark = 'ai', near = false, screen = false } = {}) {
  const dir = path.join(TOOL, 'sandbox', 'test tmp & more', 'ask ' + name)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  const command = standIn(path.join(dir, 'programs'))
  const codex = gpt && codexIn(path.join(dir, 'programs of Codex'))
  const data = path.join(dir, 'data')
  fs.mkdirSync(data)
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Morgan', aiCommand: command.command, aiNew: fresh, aiDirect: direct, aiMark: mark, ais: [{ id: 'opus' }], ...(gpt ? { aiModel: 'claude-opus-5-6', aiEffort: 'max', ais: [{ id: 'opus' }, { ...codex.ai, quick: 'max' }] } : {}) }))
  fs.writeFileSync(path.join(data, 'port'), String(47189 - process.pid % 6))
  const depot = path.join(dir, 'git', '0123456789abcdef01234533')
  const commit = files => {
    for (const [n, s] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(depot, n)), { recursive: true }); fs.writeFileSync(path.join(depot, n), s) }
    for (const a of [['init', '-q', '-b', 'master'], ['add', '-A'], ['-c', 'user.name=x', '-c', 'user.email=x@x', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'Update']]) execFileSync('git', a, { cwd: depot })
  }
  if (git) commit(files)
  const s = await online(null, { data, ...(near ? { host: '127.0.0.1' } : {}), env: { ...(git ? { LATEX_LIVE_OVERLEAF_GIT: path.dirname(depot) + '/' } : {}), LATEX_LIVE_AGENT: times, ...(gpt ? { CODEX_HOME: codex.home } : {}), ...env } })
  const o = await overleaf(files, { at })
  const browsers = []
  let l
  try {
    const problems = []
    /** The extension as the program packs it now: its folder. manifest: what is different in that of an older one. */
    const pack = (name, args = [], manifest) => {
      execFileSync(process.execPath, [path.join(TOOL, 'scripts', 'extension.mjs'), '--data', data, '--out', path.join(dir, name + '.zip'), ...args])
      if (stay) fs.appendFileSync(path.join(dir, name, 'config.js'), `ASK.stay = ${stay}\n`)
      if (come) fs.appendFileSync(path.join(dir, name, 'config.js'), `ASK.come = ${come}\n`)
      if (before) {
        fs.rmSync(path.join(dir, name, 'aside.js'), { force: true })
        fs.cpSync(new URL('ask-' + before, import.meta.url), path.join(dir, name), { recursive: true })
      }
      if (manifest) { const f = path.join(dir, name, 'manifest.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f)), ...manifest })) }
      return path.join(dir, name)
    }
    /** A computer of his: a browser of its own, with the extension of this folder. */
    const computer = async folder => {
      const b = await chrome({ width, height, scale, screen, extension: folder, args: [...near ? [`--ip-address-space-overrides=127.0.0.1:${o.port}=public`] : [], '--host-resolver-rules=MAP papers.test 127.0.0.1, MAP www.overleaf.com:443 127.0.0.1:' + o.port, '--ignore-certificate-errors', ...at.args || []] })
      browsers.push(b)
      return b
    }
    const page = async (b, type = 'tab') => {
      const p = await b.newPage({ type })
      p.on('pageerror', e => problems.push(String(e.stack || e)))
      p.on('console', m => { if (['error', 'warn'].includes(m.type())) problems.push(m.text()) })
      await first?.(p)
      return p
    }
    const ready = async h => {
      await until(() => h.button('corner'), 'the button in the corner', 45000) // without Overleaf's editor it waits 20 s itself
      if (!cut && !near) await until(() => h.box(() => document.querySelector('textarea')), 'the box')
      return h
    }
    const b = await computer(pack('Ask', key ? [] : ['--no-key'], manifest))
    const p = await page(b)
    // As this session connects itself: the editor and this project.
    if (listen) l = listener(data, ['--chat', '--overleaf', '0123456789abcdef01234533', ...(gpt ? ['--model', 'Opus 5.6 max'] : [])])
    if (cut) s.line.cut()
    await p.goto(o.url)
    const h = {
      ...hands(p, name),
      s, o, b, data, dir, command, codex, problems, pack, computer, commit: () => commit(o.files()),
      get l () { return l },
      set l (x) { l = x },
      say: (...a) => say(data, ...a),
      /** The n-th question as the session gets it: { id, block }. */
      asked: async n => { const r = await until(() => { const x = l.out.split(/^(?=LaTeX Live )/m).filter(b => / overleaf message /.test(b)); return x.length >= n && x[n - 1] }, `question ${n}`).catch(async e => { await h.shot('failed ' + name); throw new Error(`${e.message}\n${l.out}\nIn the box:\n${await h.seen()}`) }); return { id: /message (\w+)/.exec(r)[1], block: r } },
      /** The paper once more: in another tab ('tab') or window ('window') of this browser, or on another computer (on). link: what stands behind its address, '#file=…'. */
      again: async (type, on = b, link = '') => { const p = await page(on, type); await p.goto(o.url + link); return ready(hands(p, name)) }
    }
    await ready(h)
    await f(h)
    assert.deepEqual(problems, [])
    if (s.err.trim() !== log) throw new Error('The program reported: ' + s.err)
  } finally { await l?.kill(); for (const b of browsers) await b.end(); await o.close(); await s.end() }
}
