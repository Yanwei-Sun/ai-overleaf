// Starts the program on a copy of a paper and drives its page in headless Chrome.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

// A browser of its own for the tests. His Chrome is never started: macOS would take the hidden one for his, and a page that he opens would vanish in it.
const CHROME = process.env.LL_CHROME || path.join(os.homedir(), 'Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')

export const TOOL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const PAPER = path.join(TOOL, 'sandbox', 'My papers & drafts', 'A long paper')
/** The path of a picture of the page; they stay for looking at. */
export function picture (name) { const d = path.join(TOOL, 'sandbox', 'test tmp & more', 'pictures'); fs.mkdirSync(d, { recursive: true }); return path.join(d, name + '.png') }
export const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

/** A fresh copy of the paper in a folder whose name has blanks and "&". */
export function copyPaper (name, from = PAPER) {
  const root = path.join(TOOL, 'sandbox', 'test tmp & more', name, 'A long paper')
  fs.rmSync(path.dirname(root), { recursive: true, force: true })
  fs.cpSync(from, root, { recursive: true })
  return root
}

// Never 47180, also not when all others are taken: that is the port of the program that he works with.
export const PORTS = '47181,47182,47183,47184,47185,47186,47187,47188,47189'

export async function start (folder, { env = {}, data = null, args = [] } = {}) {
  const own = !data
  data ??= path.join(TOOL, 'sandbox', 'test tmp & more', 'data-' + process.pid + '-' + Math.random().toString(36).slice(2, 7))
  // Not the first port of the list: another test that runs at the same time takes that one while ours is restarted.
  if (own) { fs.mkdirSync(data, { recursive: true }); fs.writeFileSync(path.join(data, 'port'), String(47189 - process.pid % 6)) }
  const p = spawn(process.execPath, [path.join(TOOL, 'server', 'main.js'), ...(folder ? [folder] : []), '--no-open', ...args], { env: { ...process.env, LATEX_LIVE_DATA: data, LATEX_LIVE_PORTS: PORTS, LATEX_LIVE_OVERLEAF_GIT: '/nowhere/', ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  // A test that breaks off must not leave a server behind.
  const last = () => { try { p.kill('SIGTERM') } catch {} }
  process.once('exit', last)
  p.once('exit', () => process.removeListener('exit', last))
  let out = ''
  let err = ''
  p.stderr.on('data', d => { err += d })
  const url = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('The program did not start: ' + out + err)), 20000)
    p.stdout.on('data', d => { out += d; const m = /http:\/\/127\.0\.0\.1:\S+/.exec(out); if (m) { clearTimeout(t); resolve(m[0]) } })
    p.on('exit', c => { clearTimeout(t); reject(new Error(`ended (${c}): ${out}${err}`)) })
  })
  const token = new URL(url).searchParams.get('token')
  const port = Number(new URL(url).port)
  const id = new URL(url).pathname.split('/')[2]
  const s = {
    p, url, token, port, id, data,
    get err () { return err },
    call: async (method, params = {}) => {
      const r = await fetch(`http://127.0.0.1:${port}/api/${method}`, { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify({ project: id, ...params }) })
      const x = await r.json()
      if (x.error) throw Object.assign(new Error(x.error), { code: x.code })
      return x.result
    },
    stop: async (signal = 'SIGTERM', keep = false) => { if (p.exitCode === null && p.signalCode === null) { const gone = new Promise(resolve => p.on('exit', resolve)); p.kill(signal); await gone } if (own && !keep) fs.rmSync(data, { recursive: true, force: true }) }
  }
  return s
}

/** extension: the folder of an extension of ours that this Chrome has. bars: with scroll bars, which Puppeteer hides. screen: a window on the screen. */
// The window is really as big as the page in it: in a smaller one, frames near the edge get no clicks after a change of tabs.
const PROFILES = process.platform === 'win32' ? path.join(os.tmpdir(), 'll-chrome') : '/tmp/ask-ai'
export async function chrome ({ width = 1440, height = 900, args = [], extension, scale = 1, bars = false, screen = false } = {}) {
  fs.mkdirSync(PROFILES, { recursive: true })
  const profile = fs.mkdtempSync(path.join(PROFILES, 'll-chrome-'))
  const b = await puppeteer.launch({ executablePath: CHROME, headless: !screen, ignoreDefaultArgs: bars ? ['--hide-scrollbars'] : false, userDataDir: profile, defaultViewport: { width, height, deviceScaleFactor: scale }, ...(extension ? { enableExtensions: [extension] } : {}), args: ['--no-first-run', `--window-size=${width + 40},${height + 200}`, ...(extension ? [] : ['--disable-extensions']), '--disable-background-networking', '--disable-sync', '--disable-component-update', '--mute-audio', '--force-color-profile=srgb', ...args] })
  const close = b.close.bind(b)
  b.end = async () => { try { await close() } catch {} fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }
  return b
}

export async function page (browser, url, { log = [] } = {}) {
  const p = await browser.newPage()
  p.setDefaultNavigationTimeout(120000) // the Mac is busy at times
  p.problems = log
  p.on('console', m => { if (['error', 'warn', 'warning'].includes(m.type())) log.push(m.type() + ': ' + m.text() + (m.location()?.url ? ' @' + m.location().url.split('/').pop() : '')) })
  p.on('pageerror', e => log.push('page error: ' + (e.stack || e.message || e)))
  p.on('requestfailed', r => { if (!/ERR_ABORTED/.test(r.failure()?.errorText || '')) log.push('failed: ' + r.url() + ' ' + r.failure()?.errorText) })
  p.on('response', r => { if (r.status() >= 400) log.push(r.status() + ' ' + r.url()) })
  await p.goto(url, { waitUntil: 'domcontentloaded' })
  return p
}

/** Hands for a page: real keys and clicks, and waiting for a state instead of a time. */
export function hands (p) {
  const h = {
    // A condition that cannot be asked yet (no editor, for a moment) is not fulfilled yet; Puppeteer would stop asking.
    // A compile of the whole paper takes up to 160 s when the Mac is busy.
    until: (f, ...a) => p.waitForFunction(`(() => { try { return (${f})(...${JSON.stringify(a)}) } catch { return false } })()`, { timeout: /\bcompile\./.test(f) ? 180000 : 60000, polling: 100 }),
    key: async (k, ...mods) => { for (const m of mods) await p.keyboard.down(m); await p.keyboard.press(k); for (const m of [...mods].reverse()) await p.keyboard.up(m) },
    type: (text, delay = 15) => p.keyboard.type(text, { delay }),
    text: () => p.evaluate(() => latexLive.editor.view.state.doc.toString()),
    open: async file => { await p.evaluate(f => latexLive.open(f), file); await h.until(f => latexLive.active === f && latexLive.editor?.doc.file === f, file); await wait(250) },
    /** Puts the cursor after the text (or selects it). */
    put: (text, { select = false, before = false } = {}) => p.evaluate((text, select, before) => {
      const v = latexLive.editor.view
      const i = v.state.doc.toString().indexOf(text)
      if (i < 0) throw new Error('not in the text: ' + text)
      v.dispatch({ selection: select ? { anchor: i, head: i + text.length } : { anchor: before ? i : i + text.length }, scrollIntoView: true })
      v.focus()
    }, text, select, before),
    /** The place on the screen of the last occurrence of a text. */
    place: (text, last = true) => p.evaluate((text, last) => {
      const v = latexLive.editor.view
      const d = v.state.doc.toString()
      const i = last ? d.lastIndexOf(text) : d.indexOf(text)
      if (i < 0) throw new Error('not in the text: ' + text)
      v.dispatch({ effects: v.constructor.scrollIntoView(i, { y: 'center' }) })
      return new Promise(resolve => setTimeout(() => { const c = v.coordsAtPos(i + 3); resolve({ x: c.left + 1, y: (c.top + c.bottom) / 2 }) }, 200))
    }, text, last),
    /** Clicks the last button (or other element) whose text starts like this. */
    click: (text, sel = 'button') => p.evaluate((text, sel) => {
      const x = [...document.querySelectorAll(sel)].filter(x => x.textContent.trim().startsWith(text) && x.offsetParent).pop()
      if (!x) throw new Error('nothing to click: ' + text)
      x.click()
    }, text, sel),
    saved: async () => {
      try { await h.until(() => latexLive.hub.state === 'saved') } catch (e) {
        throw new Error('not saved: ' + JSON.stringify(await p.evaluate(() => ({ state: latexLive.hub.state, connected: latexLive.net.connected, sent: latexLive.net.sent, acked: latexLive.net.acked, docs: [...latexLive.hub.docs.values()].map(d => ({ file: d.file, state: d.state, mark: d.mark, behind: d.behind, problem: d.problem, missing: d.missing, ch: d.ch })) }))))
      }
    },
    ready: () => h.until(() => window.latexLive?.editor && latexLive.hub.state === 'saved'),
    pdf: () => h.until(() => window.latexLive?.editor && latexLive.project.compile.pdf && !latexLive.project.compile.running && latexLive.right.pdf.count)
  }
  return h
}

export const times = (text, part) => text.split(part).length - 1

/** Starts the program and the browser for a test, runs it, and closes everything whatever happens. allow: what the page may report. */
export async function withPage (name, f, { width, height, prepare, allow = /ERR_CONNECTION_REFUSED/, ...o } = {}) {
  let root = copyPaper(name)
  if (prepare) root = await prepare(root) || root
  const s = await start(root, o)
  let b
  try {
    b = await chrome({ width, height })
    const p = await page(b, s.url)
    const h = hands(p)
    await h.ready()
    await f({ root, s, b, p, ...h })
    const bad = p.problems.filter(x => !allow.test(x))
    if (bad.length) throw new Error('The page reported: ' + bad.join('\n'))
    if (s.err.trim()) throw new Error('The program reported: ' + s.err.slice(0, 2000))
  } catch (e) {
    // What the page looked like when it went wrong.
    const p = (await b?.pages().catch(() => []))?.pop()
    const f = path.join(TOOL, 'sandbox', 'test tmp & more', `failed-${name}.png`)
    if (p) { await p.screenshot({ path: f }).catch(() => {}); e.message += `\nPicture: ${f}\n${(p.problems || []).join('\n')}` }
    throw e
  } finally {
    await b?.end()
    await s.stop()
    fs.rmSync(path.join(TOOL, 'sandbox', 'test tmp & more', name), { recursive: true, force: true })
  }
}
