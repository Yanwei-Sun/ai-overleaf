// Keeps the server running: starts the program, and opens the line to its address. Whatever ends is started again.
//   node online/keep.mjs                         for the browser on this computer: http://127.0.0.1:47190
//   node online/keep.mjs https://<address>       for all your computers: worker.js stands there (wrangler.toml)
//
// Nothing secret passes through here: no key of a link, no name of a paper is written to the log.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { line } from './line.mjs'

const ONLINE = path.dirname(fileURLToPath(import.meta.url))
const TOOL = path.dirname(ONLINE)
const DATA = process.env.LATEX_LIVE_DATA || path.join(TOOL, 'data')
const ADDRESS = process.argv[2] || process.env.LATEX_LIVE_ADDRESS || 'http://127.0.0.1:47190'
const DOOR = Number(process.env.LATEX_LIVE_OUTSIDE) || 47190
const WRANGLER = process.env.LATEX_LIVE_WRANGLER || path.join(TOOL, 'node_modules', '.bin', 'wrangler')

const log = s => console.log(new Date().toISOString().slice(0, 19) + 'Z  ' + s)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const children = new Set()
let ending = false

function child (cmd, args, options = {}) {
  const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options })
  children.add(p)
  p.ended = new Promise(resolve => { p.on('error', e => resolve(e.message)); p.on('close', (code, signal) => resolve(signal || code)) })
  p.ended.then(() => children.delete(p))
  return p
}

async function end () {
  if (ending) return
  ending = true
  now?.stop()
  for (const p of children) p.kill('SIGTERM')
  await Promise.race([Promise.all([...children].map(p => p.ended)), sleep(15000)])
  process.exit(0)
}
process.on('SIGTERM', end)
process.on('SIGINT', end)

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

async function program () {
  const wait = patience()
  while (!ending) {
    // He may have started it himself, with its icon: then that one is used until it ends.
    while (!ending && running()) await sleep(3000)
    if (ending) return
    log('starting LaTeX Live')
    const t = Date.now()
    const p = child(process.execPath, [path.join(TOOL, 'server', 'main.js'), '--no-open'], { env: { ...process.env, LATEX_LIVE_DATA: DATA } })
    p.stdout.on('data', () => {}) // the address with the key
    p.stderr.setEncoding('utf8').on('data', d => { for (const l of d.trim().split('\n')) log('  ' + l.slice(0, 300)) })
    const code = await p.ended
    log(`LaTeX Live ended (${code})`)
    // It was told to end, for an update: at once again. Everything else is a failure.
    if (!ending) await (code === 0 && Date.now() - t > 20000 ? sleep(300) : wait())
  }
}

// ---- the way out ---------------------------------------------------------------------------------------------------

// Until 22 Dec 2026 this was a "quick tunnel" of Cloudflare. That evening new ones got no name for hours, and every new start
// needed a new one. Now the Mac opens one line to the program at latex.yanweisun.com itself (line.mjs, worker.js).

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

/** The door in the program is open, with the right address. */
async function door () {
  while (!ending) {
    try {
      const o = await call('online.get', {})
      if (!o.on || o.address !== ADDRESS || !o.open) { await call('online.set', { on: true, address: ADDRESS, also: [] }); log('the door is open') }
    } catch (e) { if (running()) log('door: ' + e.message) }
    await sleep(15000)
  }
}

program()
door()
if (!ADDRESS.startsWith('http://127.0.0.1:')) way() // for this computer alone it needs no way out
