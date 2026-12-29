// Keeps the server running: starts the program, and opens the line to its address. Whatever ends is started again.
//   node online/keep.mjs                         for the browser on this computer: http://127.0.0.1:47190 (here.mjs)
//   node online/keep.mjs https://<address>       for all your computers: worker.js stands there (wrangler.toml)
// --background: what it has to say goes into data/server.log.
//
// Nothing secret passes through here: no key of a link, no name of a paper is written to the log.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { BUTTON, hello, put } from './here.mjs'
import { line } from './line.mjs'

const ONLINE = path.dirname(fileURLToPath(import.meta.url))
const TOOL = path.dirname(ONLINE)
const DATA = process.env.LATEX_LIVE_DATA || path.join(TOOL, 'data')
const ADDRESS = process.argv.slice(2).find(a => !a.startsWith('--')) || process.env.LATEX_LIVE_ADDRESS || before() || 'http://127.0.0.1:47190'
if (!/^(?:http:\/\/127\.0\.0\.1:\d+|https:\/\/[\w.-]+(?::\d+)?)$/.test(ADDRESS)) { console.error(`This is no address for the server: ${ADDRESS}\nOne looks like http://127.0.0.1:47190 or https://ask.example.com`); process.exit(2) }
const HERE = ADDRESS.startsWith('http:') // for the browser on this computer alone: see here.mjs
const BACKGROUND = process.argv.includes('--background') // nobody reads what is written here: it goes into a file
const DOOR = HERE ? Number(new URL(ADDRESS).port) : Number(process.env.LATEX_LIVE_OUTSIDE) || 47190
const WRANGLER = process.env.LATEX_LIVE_WRANGLER || path.join(TOOL, 'node_modules', '.bin', 'wrangler')

/** On this computer alone: the address that it had the last time. */
function before () { try { const { address } = JSON.parse(fs.readFileSync(path.join(DATA, 'online.json'), 'utf8')); return address?.startsWith('http://127.') ? address : '' } catch { return '' } }

const LOG = path.join(DATA, 'server.log')
const timed = s => new Date().toISOString().slice(0, 19) + 'Z  ' + s
/** trouble: also for somebody who has started it in a window, and wants to hear of nothing else. */
const log = (s, trouble = false) => { if (BACKGROUND) { try { fs.appendFileSync(LOG, timed(s) + '\n', { mode: 0o600 }) } catch {} } else if (!HERE) console.log(timed(s)); else if (trouble) console.error(s) }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const WINDOWS = process.platform === 'win32'
const children = new Set()
let ending = false

function child (cmd, args, options = {}) {
  const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options })
  children.add(p)
  p.ended = new Promise(resolve => { p.on('error', e => resolve(e.message)); p.on('close', (code, signal) => resolve(signal || code)) })
  p.ended.then(() => children.delete(p))
  return p
}

async function end (code = 0) {
  if (ending) return
  ending = true
  now?.stop()
  for (const p of children) if (p.connected) p.send('end'); else p.kill('SIGTERM') // Windows has no such signal
  await Promise.race([Promise.all([...children].map(p => p.ended)), sleep(15000)])
  if (HERE && !BACKGROUND && !code) console.log('Ask AI in Overleaf has stopped.')
  process.exit(code)
}
for (const s of ['SIGTERM', 'SIGINT', ...(WINDOWS ? ['SIGHUP'] : [])]) process.on(s, () => end()) // SIGHUP: its window is closed

/** Waits a little longer after every failure; from the start again after a quiet hour. */
function patience () {
  let n = 0
  let last = 0
  return () => { if (Date.now() - last > 3600e3) n = 0; last = Date.now(); return sleep(Math.min(2000 * 2 ** n++, 300e3)) }
}

// ---- the program ---------------------------------------------------------------------------------------------------

const running = () => {
  try {
    const x = JSON.parse(fs.readFileSync(path.join(DATA, 'running.json'), 'utf8'))
    process.kill(x.pid, 0)
    return x
  } catch { return null }
}

async function call (method, params) {
  const run = running()
  if (!run) throw new Error('LaTeX Live is not running')
  const token = fs.readFileSync(path.join(DATA, 'token'), 'utf8').trim()
  const r = await fetch(`http://127.0.0.1:${run.port}/api/${method}`, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(params), signal: AbortSignal.timeout(20000) })
  const x = await r.json()
  if (x.error) throw new Error(x.error)
  return x.result
}

/** Does it answer? After a crash its number can belong to another program. */
const alive = async () => { const pid = running()?.pid; try { return !!pid && (await call('ping', {})).pid === pid } catch { return false } }

async function program () {
  const wait = patience()
  while (!ending) {
    // He may have started it himself, with its icon: then that one is used until it ends.
    while (!ending && await alive()) await sleep(3000)
    if (ending) return
    log('starting LaTeX Live')
    const t = Date.now()
    const p = child(process.execPath, [path.join(TOOL, 'server', 'main.js'), '--no-open'], { env: { ...process.env, LATEX_LIVE_DATA: DATA, ...(HERE ? { LATEX_LIVE_OUTSIDE: String(DOOR) } : {}) }, ...(WINDOWS ? { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true } : {}) })
    p.stdout.on('data', () => {}) // the address with the key
    p.stderr.setEncoding('utf8').on('data', d => { for (const l of d.trim().split('\n')) log('  ' + l.slice(0, 300), !/ is not online /.test(l)) }) // taken() says that
    const code = await p.ended
    log(`LaTeX Live ended (${code})`, !ending && code !== 0)
    // It was told to end, for an update: at once again. Everything else is a failure.
    if (!ending) await (code === 0 && Date.now() - t > 20000 ? sleep(300) : wait())
  }
}

// ---- the way out ---------------------------------------------------------------------------------------------------

// Until 22 Dec 2026 this was a "quick tunnel" of Cloudflare. That evening new ones got no name for hours, and every new start
// needed a new one. Now this computer opens one line to the program at the address itself (line.mjs, worker.js).

/** The key of the line. The program at the address knows only its fingerprint. */
function key () {
  const f = path.join(DATA, 'line-key')
  try { const k = fs.readFileSync(f, 'utf8').trim(); if (/^[\w-]{40,}$/.test(k)) return k } catch {}
  const k = crypto.randomBytes(32).toString('base64url')
  fs.writeFileSync(f, k + '\n', { mode: 0o600 })
  return k
}
const sha = s => crypto.createHash('sha256').update(s).digest('hex')

/** Brings worker.js to the address, if another version is there. */
async function deploy (print, again) {
  const mark = path.join(DATA, 'online-worker')
  const now = sha(['worker.js', 'frames.mjs', 'wrangler.toml'].map(f => fs.readFileSync(path.join(ONLINE, f), 'utf8')).join('\0') + print + ADDRESS)
  let was = ''
  try { was = fs.readFileSync(mark, 'utf8') } catch {}
  if (was === now && !again) return true
  const p = child(WRANGLER, ['deploy', '--var', 'LINE_PRINT:' + print], { cwd: ONLINE, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1', PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin` } })
  let text = ''
  for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', d => { text += d })
  const timer = setTimeout(() => p.kill('SIGKILL'), 180000)
  const code = await p.ended
  clearTimeout(timer)
  if (code !== 0) { log(`the program at the address could not be changed (${code}): ${text.replace(/\s+/g, ' ').slice(-300)}`); return false }
  fs.writeFileSync(mark, now)
  log('the program at the address is changed')
  return true
}

let now = null
async function way () {
  let n = 0
  let refused = 0
  while (!ending) {
    const k = key()
    // Refused several times: perhaps another version stands there after all.
    if (await deploy(sha(k), refused === 3)) {
      now = line({ address: ADDRESS, key: k, door: DOOR })
      if (await now.up) {
        const t = Date.now()
        refused = 0
        log(`the line to ${ADDRESS} is open`)
        log(`the line ended (${await now.ended})`)
        if (Date.now() - t > 60000) n = 0
      } else { const why = await now.ended; if (/40[34]|426/.test(why)) refused++; log(`no line: ${why}`) }
    }
    if (!ending) await sleep(Math.min(500 * 2 ** n++, 15000))
  }
}

/** The door in the program is open, with the right address. Until the program has answered once, it is asked every half second. */
async function door () {
  let first = true
  let said = ''
  while (!ending) {
    try {
      const o = await call('online.get', {})
      if (!o.on || o.address !== ADDRESS || !o.open) { if ((await call('online.set', { on: true, address: ADDRESS, also: [] })).port) log('the door is open'); else if (HERE) await taken() }
      if (first && HERE) { const news = put(await call('ask.key', {})); if (!BACKGROUND) console.log(hello(news, 'Leave this window open while you use it. Ctrl+C stops it.')) }
      first = false
      said = ''
    } catch (e) { if (running() && e.message !== said) log('door: ' + (said = e.message), true) }
    await sleep(first ? 500 : 15000)
  }
}

/** Something else has the port of this address. In a window it says so and ends; in the background it may become free. */
let told = false
async function taken () {
  const text = `Another program uses ${ADDRESS}. Start with another number: npm ${BACKGROUND ? 'run autostart' : 'start'} -- http://127.0.0.1:${DOOR + 100}`
  if (!BACKGROUND) { console.error(text); await end(1) } else if (!told) log(text)
  told = true
}

if (BACKGROUND) try { if (fs.statSync(LOG).size > 1e6) fs.rmSync(LOG) } catch {}
// Windows ends only the first program of a task: the terminal without a window in which this one runs (autostart.mjs).
if (BACKGROUND && WINDOWS) setInterval(() => { try { process.kill(process.ppid, 0) } catch (e) { if (e.code === 'ESRCH') end() } }, 1000)
if (HERE) {
  if (!BACKGROUND && await alive()) {
    const { address, key } = await call('ask.key', {})
    if (address) put({ address, key })
    console.log(`Ask AI in Overleaf is running already. The button for Chrome is in ${BUTTON}`)
    process.exit(0)
  }
  // Without scripts of npm the page is not built yet.
  if (!fs.existsSync(path.join(TOOL, 'dist', 'overleaf.html'))) spawnSync(process.execPath, [path.join(TOOL, 'scripts', 'build.mjs')], { stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true })
}
program()
door()
if (!HERE) way()
