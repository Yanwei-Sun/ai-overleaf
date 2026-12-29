// Starts the program:   latex-live [folder or .tex file] [--no-open]
// If it runs already, the folder is opened there. It stops with Ctrl+C or when its Terminal window is closed;
// everything is saved before.

import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { App, VERSION } from './app.js'
import { Server } from './http.js'
import { readJson } from './fsutil.js'

const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h')) {
  console.log('latex-live [folder of the paper] [--no-open]')
  process.exit(0)
}
const show = !args.includes('--no-open')
const last = args.includes('--last')
const folder = args.filter(a => !a.startsWith('--'))[0]
const data = process.env.LATEX_LIVE_DATA || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data')

// The address contains the key to this program; `open` hands it to his standard browser. A browser that hangs shows nothing
// and nobody tells us: when it has not asked for the page after ten seconds, he can read the address here.
async function browser (url, shown) {
  if (!show) { console.log(url); return }
  let wait = Number(process.env.LATEX_LIVE_WAIT) || 10000
  const before = await shown()
  spawn(process.env.LATEX_LIVE_OPEN || '/usr/bin/open', [url], { stdio: 'ignore', detached: true }).on('error', () => { wait = 0 }).unref()
  for (const start = Date.now(); Date.now() - start < wait;) {
    await new Promise(resolve => setTimeout(resolve, 200))
    if (await shown() > before) return
  }
  console.log('\nYour browser has not opened the page yet. If it does not come, paste this address into the browser:\n' + url)
}

async function call (port, token, method, params) {
  const r = await fetch(`http://127.0.0.1:${port}/api/${method}`, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(params), signal: AbortSignal.timeout(20000) })
  const x = await r.json()
  if (x.error) throw Object.assign(new Error(x.error), { told: true })
  return x.result
}

const fail = e => { console.error('\n  ' + e.message + '\n'); process.exit(1) }

// Is it running already? Then that one shows the folder.
async function handOver () {
  const run = readJson(path.join(data, 'running.json'), null)
  if (!run) return false
  try { process.kill(run.pid, 0) } catch (e) { if (e.code !== 'EPERM') return false }
  try {
    const token = fs.readFileSync(path.join(data, 'token'), 'utf8').trim()
    if ((await call(run.port, token, 'ping', {})).pid !== run.pid) return false
    let page = '/'
    if (folder) page = '/p/' + (await call(run.port, token, 'project.open', { path: path.resolve(folder) })).id
    else if (last) { const h = await call(run.port, token, 'home', {}); const r = h.recent.find(x => x.exists); if (r) page = '/p/' + r.id }
    console.log('LaTeX Live was running already.')
    await browser(`http://127.0.0.1:${run.port}${page}?token=${token}`, async () => (await call(run.port, token, 'ping', {})).shown)
    return true
  } catch (e) { if (e.told) fail(e); return false }
}

// Only one program at a time may write in the data folder, also when he clicks twice, or starts it again while it is
// still ending. The system keeps the lock until the program is gone, however it ends.
fs.mkdirSync(data, { recursive: true, mode: 0o700 })
function lock () {
  if (!/^(?:win32|linux)$/.test(process.platform)) {
    const { O_RDWR, O_CREAT, O_NONBLOCK } = fs.constants
    const O_EXLOCK = 0x20 // macOS
    try { fs.openSync(path.join(data, 'lock'), O_RDWR | O_CREAT | O_NONBLOCK | O_EXLOCK, 0o600) } catch (e) { return e.code !== 'EAGAIN' }
    return true
  }
  // Windows and Linux do not have that. There it is a name on which only one program can listen: it is made from the folder.
  const name = 'latex-live-' + crypto.createHash('sha256').update(fs.realpathSync.native(data)).digest('hex').slice(0, 32)
  return new Promise(resolve => {
    const s = net.createServer(c => c.destroy()).on('error', e => resolve(e.code !== 'EADDRINUSE'))
    s.listen(process.platform === 'win32' ? '\\\\.\\pipe\\' + name : '\0' + name, () => { s.unref(); resolve(true) })
  })
}
const patience = Date.now() + 20000
while (true) {
  if (await handOver()) process.exit(0)
  if (await lock()) break
  if (Date.now() > patience) fail(new Error('LaTeX Live is running already, but it does not answer. Close its Terminal window and start it again.'))
  await new Promise(resolve => setTimeout(resolve, 100))
}

const app = new App({ data })
const server = new Server(app, { ports: process.env.LATEX_LIVE_PORTS?.split(',').map(Number) }) // other ports: for tests
try { await server.listen() } catch (e) { fail(new Error(`LaTeX Live could not start (${e.message}).`)) }
await server.door()

let ending = false
async function end (why) {
  if (ending) return
  ending = true
  const hard = setTimeout(() => process.exit(1), 8000)
  hard.unref()
  try { fs.rmSync(path.join(data, 'running.json'), { force: true }) } catch {} // the next start waits for our end
  try { await app.close(); await server.close() } catch (e) { console.error(e) }
  if (why !== 'SIGHUP') { try { console.log('LaTeX Live has stopped. Everything is saved.') } catch {} }
  process.exit(0)
}
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => end(s))
// On Windows a program cannot send such a signal: keep.mjs says it over a line of its own, and when that one is gone, it is over too.
if (process.send) { process.on('message', m => { if (m === 'end') end(m) }); process.on('disconnect', () => end('disconnect')) }
// The Terminal window may be gone: writing to it must not stop us.
process.stdout.on('error', () => {})
process.stderr.on('error', () => {})
process.on('unhandledRejection', e => { console.error(e) })
process.on('uncaughtException', e => { console.error(e); for (const p of app.projects.values()) { try { p.flushAll() } catch {} } })

let page = '/'
try {
  if (folder) page = '/p/' + app.open(folder).id
  else if (last) { const r = app.recents().find(x => x.exists); if (r) page = '/p/' + app.open(r.path).id }
} catch (e) { await server.close(); fail(e) }
console.log(`LaTeX Live ${VERSION} is running. Keep this window open while you write.`)
console.log('To stop it, press Ctrl+C or close this window. Everything is saved automatically.')
browser(server.url(page) + '?token=' + app.token, () => server.shown)
