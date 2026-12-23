// The real program on a copy of the paper, for the tests of the engine. Everything stays in
// sandbox/engine tests & more: the names with blanks and "&" are on purpose.
import fs from 'node:fs'
import path from 'node:path'
import { afterEach } from 'node:test'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const TOOL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
export const BOX = path.join(TOOL, 'sandbox', 'engine tests & more')
// LL_PAPERS=/a/folder/on/another/disk: the papers there and the data here.
const PAPERS = process.env.LL_PAPERS || BOX
const ORIGINAL = process.env.LL_PAPER || '/nowhere'
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/** Waits until f() is true (or a value); fails after `ms`. */
export async function until (f, what = 'it', ms = 8000) {
  const end = Date.now() + ms
  for (;;) {
    const x = await f()
    if (x) return x
    if (Date.now() > end) throw new Error(`waited ${ms} ms for: ${what}`)
    await sleep(20)
  }
}

/** A folder of its own for one test, empty. */
export function folder (name) {
  const dir = path.join(PAPERS, name)
  // This disk sometimes still adds a file of its own while the folder is being removed.
  for (const d of [dir, path.join(BOX, 'data of ' + name)]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  fs.mkdirSync(dir, { recursive: true })
  return fs.realpathSync.native(dir)
}

/** A copy of the submitted paper; the original is only read. */
export function paper (name) {
  const master = path.join(BOX, 'paper')
  if (!fs.existsSync(master)) { fs.cpSync(ORIGINAL, master + '.new', { recursive: true }); fs.renameSync(master + '.new', master) }
  const root = path.join(folder(name), 'A long paper')
  fs.cpSync(master, root, { recursive: true })
  return root
}

/** Small project: { 'main.tex': text, ... } */
export function project (name, files) {
  const root = path.join(folder(name), 'A paper & notes')
  for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text) }
  return root
}

// Every test file is a process of its own and has its own addresses, so that several can run at the same time.
export const PORTS = Array.from({ length: 6 }, (_, i) => 40000 + (process.pid % 1000) * 6 + i).join(',')

// A test that breaks off leaves nothing behind.
const open = new Set()
export const later = f => { open.add(f); return () => open.delete(f) }
afterEach(async () => { for (const f of open) { try { await f() } catch {} } open.clear() })

/** Starts the program as his icon does. The data folder is beside the paper. */
export async function start (root, { env = {}, args = [], data = PAPERS === BOX ? path.join(path.dirname(root), 'data') : path.join(BOX, 'data of ' + path.basename(path.dirname(root))), settings } = {}) {
  if (settings) { fs.mkdirSync(data, { recursive: true }); fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ ais: [{ id: 'opus' }], ...settings })) } // never the real `codex`
  const p = spawn(process.execPath, [path.join(TOOL, 'server', 'main.js'), root, '--no-open', ...args], { env: { ...process.env, LATEX_LIVE_DATA: data, LATEX_LIVE_PORTS: PORTS, LATEX_LIVE_OVERLEAF_GIT: '/nowhere/', ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  const kill = () => { try { p.kill('SIGKILL') } catch {} }
  const forget = later(kill)
  process.once('exit', kill)
  const s = { process: p, root, data, out: '', err: '' }
  p.stderr.on('data', d => { s.err += d })
  s.ended = new Promise(resolve => p.on('exit', (code, signal) => { process.removeListener('exit', kill); forget(); resolve(signal || code) }))
  const url = await new Promise((resolve, reject) => {
    p.stdout.on('data', d => { s.out += d; const m = /http:\/\/127\.0\.0\.1:\S+/.exec(s.out); if (m) resolve(m[0]) })
    s.ended.then(c => reject(new Error(`The program ended (${c}): ${s.out}${s.err}`)))
    setTimeout(() => reject(new Error('The program did not start: ' + s.out + s.err)), 30000).unref()
  })
  const u = new URL(url)
  Object.assign(s, { url, token: u.searchParams.get('token'), port: Number(u.port), id: u.pathname.split('/')[2], base: u.origin })
  s.cookie = `latexlive${s.port}=${s.token}`
  /** A request as an agent makes it. */
  s.api = async (method, params = {}) => {
    const r = await fetch(`${s.base}/api/${method}`, { method: 'POST', headers: { Authorization: 'Bearer ' + s.token }, body: JSON.stringify({ project: s.id, ...params }) })
    const x = await r.json()
    if (x.error) throw Object.assign(new Error(x.error), { code: x.code })
    return x.result
  }
  /** A request as his browser makes it. */
  s.get = (where, o = {}) => fetch(s.base + where, { redirect: 'manual', ...o, headers: { Cookie: s.cookie, ...(o.method === 'POST' ? { Origin: s.base } : {}), ...o.headers } })
  s.file = rel => path.join(root, rel)
  s.read = rel => fs.readFileSync(path.join(root, rel), 'utf8')
  s.stop = async (signal = 'SIGTERM') => { if (p.exitCode === null && p.signalCode === null) p.kill(signal); return s.ended }
  return s
}

export const count = (s, word) => s.split(new RegExp(`(?<![A-Za-z0-9])${word}(?![A-Za-z0-9])`)).length - 1
