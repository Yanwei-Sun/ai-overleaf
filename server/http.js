// The web server. It has two doors, both only on 127.0.0.1:
//   inside   for this Mac: pages and programs that know the token. Everything is allowed.
//   outside  for the tunnel, if he has gone online: it knows no token, only links (access.js), and lets through
//            only what is listed there.
// Both give out only files inside an open project.

import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { WebSocketServer } from 'ws'
import * as Y from 'yjs'
import { TOOL, VERSION } from './app.js'
import { api, share } from './api.js'
import { acting, may, needs, onlyWords, FILES, HEARS } from './access.js'
import { ASK } from './overleaf.js'
import { browser } from './pairing.js'
import { Line } from './ai.js'
import { zip } from './zip.js'
import { readJson, writeOwn } from './fsutil.js'
import { newId } from '../shared/review.js'

export const PORTS = [47180, 47181, 47182, 47183, 47184, 47185, 47186, 47187, 47188, 47189]
const OUTSIDE = Number(process.env.LATEX_LIVE_OUTSIDE) || 47190
const OVERLEAF = 'https://www.overleaf.com'
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon', pdf: 'application/pdf', woff2: 'font/woff2', ttf: 'font/ttf', wasm: 'application/wasm', txt: 'text/plain; charset=utf-8', dic: 'text/plain; charset=utf-8', aff: 'text/plain; charset=utf-8', bcmap: 'application/octet-stream', icc: 'application/octet-stream', pfb: 'application/octet-stream' }
const typeOf = f => TYPES[path.extname(f).slice(1).toLowerCase()] || 'application/octet-stream'

const WORDS = { ENOENT: 'This file does not exist.', EEXIST: 'There is already a file or folder with this name.', ENOTEMPTY: 'This folder is not empty.', ENOTDIR: 'This is not a folder.', EISDIR: 'This is a folder.', ENOSPC: 'The disk is full.', EDQUOT: 'The disk is full.', EACCES: 'There is no permission to change this file.', EPERM: 'There is no permission to change this file.', EROFS: 'This disk can only be read.' }

const same = (a, b) => { const x = crypto.createHash('sha256').update(String(a)).digest(); const y = crypto.createHash('sha256').update(String(b)).digest(); return crypto.timingSafeEqual(x, y) }

export class Server {
  constructor (app, { ports = PORTS } = {}) {
    this.app = app
    this.ports = ports
    this.conns = new Set()
    this.shown = 0 // how often a browser has asked for the page
    const failed = (req, res, e) => {
      if (res.headersSent || req.socket.destroyed) { res.destroy(); return } // too late for an answer, or he left
      const known = e.code === 'BADPATH' || e.code === 'ENOENT' || e.code === 'EXISTS' || e instanceof URIError || e.code === 'ERR_INVALID_URL'
      if (!known) console.error(e)
      this.send(res, e.code === 'ENOENT' ? 404 : known ? 400 : 500, 'text/plain; charset=utf-8', e.code === 'ENOENT' ? 'Not found.' : known || !res.outside ? this.words(e) : 'Something went wrong.')
    }
    this.http = http.createServer((req, res) => { this.handle(req, res).catch(e => failed(req, res, e)) })
    this.out = http.createServer((req, res) => { res.outside = true; this.outside(req, res).catch(e => failed(req, res, e)) })
    this.out.headersTimeout = 20e3
    this.outWss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 })
    this.out.on('upgrade', (req, socket, head) => {
      socket.on('error', () => {})
      const keys = this.app.links.keys(req.headers.cookie)
      const why = req.url !== '/ws' ? 404 : !this.from(req, true) || !keys.length ? 403 : 0
      if (why) { socket.end(`HTTP/1.1 ${why} Refused\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); return }
      // A page cannot see why it is refused, so one whose link was switched off is let in and hears it.
      this.outWss.handleUpgrade(req, socket, head, ws => { if (this.app.links.best(keys)) new Conn(this, ws, keys); else { ws.on('error', () => {}); ws.close(4403, 'The link was switched off.') } }) // eslint-disable-line no-new
    })
    this.packed = new Map() // files of the page, compressed
    this.waiting = new Map() // project -> timer: who is where
    this.http.requestTimeout = 0
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 * 1024 })
    this.http.on('upgrade', (req, socket, head) => {
      // Only his page gets a live connection, and with it the right to send to Overleaf. Programs use /api/.
      const why = req.headers.authorization ? 'Programs use /api/.' : this.refuse(req, true)
      if (why || req.url !== '/ws') { socket.end(`HTTP/1.1 ${why ? 403 : 404} Refused\r\nConnection: close\r\n\r\n${why || ''}`); return }
      this.wss.handleUpgrade(req, socket, head, ws => new Conn(this, ws))
    })
    app.on('project', p => this._listen(p))
    for (const p of app.projects.values()) this._listen(p)
  }

  _listen (project) {
    project.on('event', (name, data) => this.tell(project, name, data))
    project.on('typed', doc => { project.lastChange = Date.now(); project.compiler.changed(doc) })
  }

  /** Sends an event to every page that shows this project; to a guest only what concerns the paper. */
  tell (project, name, data) {
    let text = null
    for (const c of this.conns) {
      if (c.project !== project || (c.guest && !HEARS.has(name))) continue
      if (name === 'settings') c.say(name, this.app.publicSettings(c.right))
      else if (name === 'share') c.say(name, share(this.app, project))
      else c.text(text ??= JSON.stringify({ ev: name, d: data }))
    }
  }

  // ---- who is here ---------------------------------------------------------------------------------------------

  people (project) {
    const { colours } = project.conf
    return [...this.conns].filter(c => c.project === project && c.author).map(c => ({ conn: c.id, name: c.author.name, right: c.guest ? c.right : 'me', colour: colours[c.author.name] ?? null, file: c.here?.file ?? null, from: c.here?.from ?? null, to: c.here?.to ?? null, at: c.here?.at ?? null }))
  }

  peopleSoon (project) {
    if (this.waiting.has(project)) return
    this.waiting.set(project, setTimeout(() => { this.waiting.delete(project); this.tell(project, 'people', this.people(project)) }, 100))
  }

  /** Links were switched off or changed: whoever came with one of them leaves now. */
  recheck () {
    for (const c of this.conns) if (c.outside && (c.project ? c.rightFor(c.project.id) !== c.right : !c.best())) c.leave()
  }

  async listen () {
    // The same address as last time, if it is free: a window that is still open finds the program again, and what
    // the browser keeps belongs to the address.
    const file = path.join(this.app.data, 'port')
    const before = Number(readJson(file, 0))
    let last
    for (const port of [...this.ports].sort((a, b) => (b === before) - (a === before))) {
      try {
        await new Promise((resolve, reject) => { this.http.once('error', reject); this.http.listen({ port, host: '127.0.0.1', exclusive: true }, () => { this.http.off('error', reject); resolve() }) })
        this.port = this.http.address().port
        this.cookie = `latexlive${this.port}`
        writeOwn(file, String(this.port))
        writeOwn(path.join(this.app.data, 'running.json'), JSON.stringify({ port: this.port, pid: process.pid, version: VERSION, started: Date.now() }))
        this.ping = setInterval(() => { for (const c of this.conns) c.beat() }, 15000)
        return this.port
      } catch (e) { last = e; if (!/^E(?:ADDRINUSE|ACCES)$/.test(e.code)) throw e } // EACCES: Windows keeps it for something else
    }
    throw last
  }

  url (p = '/') { return `http://127.0.0.1:${this.port}${p}` }

  /** Opens or closes the outside door, as he has decided. */
  async door () {
    if (this.app.online.on && !this.outPort) {
      try {
        await new Promise((resolve, reject) => { this.out.once('error', reject); this.out.listen({ port: OUTSIDE, host: '127.0.0.1', exclusive: true }, () => { this.out.off('error', reject); resolve() }) })
        this.outPort = this.out.address().port
      } catch (e) { console.error(`LaTeX Live is not online (${e.message}).`) }
    } else if (!this.app.online.on && this.outPort) {
      this.outPort = null
      for (const c of this.conns) if (c.outside) c.leave()
      this.out.closeAllConnections?.()
      await new Promise(resolve => this.out.close(resolve))
    }
  }

  // ---- who may talk to us --------------------------------------------------------------------------------

  /** Returns the reason why a request is refused, or null. */
  refuse (req, needOrigin) {
    const host = String(req.headers.host || '')
    if (host !== `127.0.0.1:${this.port}` && host !== `localhost:${this.port}`) return 'Wrong host.'
    const origin = req.headers.origin
    if (origin !== undefined && origin !== `http://${host}`) return 'Wrong origin.'
    const auth = /^Bearer (.+)$/.exec(req.headers.authorization || '')
    if (auth) return same(auth[1], this.app.token) ? null : 'Wrong token.'
    if (needOrigin && origin === undefined) return 'Wrong origin.'
    const m = new RegExp(`(?:^|;\\s*)${this.cookie}=([^;]+)`).exec(req.headers.cookie || '')
    if (!m || !same(m[1], this.app.token)) return 'No access. Please open LaTeX Live with its icon.'
    return null
  }

  headers (res, extra = {}) {
    const live = res.outside ? [this.app.online.address, ...this.app.online.also].filter(Boolean).map(a => a.replace(/^http/, 'ws')).join(' ') : `ws://127.0.0.1:${this.port} ws://localhost:${this.port}`
    const h = {
      ...(res.outside ? { 'X-Robots-Tag': 'noindex, nofollow' } : {}),
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'X-Frame-Options': 'DENY',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; connect-src 'self' ${live} blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
      ...extra
    }
    for (const k in h) if (h[k] !== null) res.setHeader(k, h[k])
  }

  send (res, status, type, body, extra) {
    this.headers(res, { 'Content-Type': type, ...extra })
    res.statusCode = status
    res.end(body)
  }

  // What went wrong, for him.
  words (e) { return e.code && !fs.existsSync(this.app.data) ? 'The folder with the data of LaTeX Live is gone. Is its disk connected?' : WORDS[e.code] || e.message }

  // ---- requests ---------------------------------------------------------------------------------------------

  async handle (req, res) {
    const url = new URL(req.url, `http://127.0.0.1:${this.port}`)
    const p = decodeURIComponent(url.pathname)
    const get = req.method === 'GET' || req.method === 'HEAD'

    // The opening address carries the token once; it is moved into a cookie and out of the address.
    const token = url.searchParams.get('token')
    if (token !== null && get) {
      const host = String(req.headers.host || '')
      if ((host !== `127.0.0.1:${this.port}` && host !== `localhost:${this.port}`) || !same(token, this.app.token)) return this.send(res, 403, 'text/plain; charset=utf-8', 'No access. Please open LaTeX Live with its icon.')
      url.searchParams.delete('token')
      return this.send(res, 303, 'text/plain', '', { Location: url.pathname + url.search, 'Set-Cookie': `${this.cookie}=${this.app.token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000` })
    }
    const why = this.refuse(req, !get)
    if (why) return this.send(res, 403, 'text/plain; charset=utf-8', why)

    if (p.startsWith('/api/') && req.method === 'POST') return this.call(req, res, p.slice(5))
    if (get && (p === '/' || /^\/p\/[0-9a-f]{12}(\/pdf)?$/.test(p))) { this.shown++; return this.file(res, path.join(TOOL, 'dist', 'index.html')) }
    if (get && p.startsWith('/assets/')) {
      const f = path.normalize(path.join(TOOL, 'dist', p.slice(8)))
      if (!f.startsWith(path.join(TOOL, 'dist') + path.sep)) return this.send(res, 404, 'text/plain', 'Not found.')
      return this.file(res, f)
    }
    if (get && p === '/favicon.ico') return this.file(res, path.join(TOOL, 'dist', 'icon.svg'))
    const m = /^\/p\/([0-9a-f]{12})\/(file|output\.pdf|source\.zip|upload|version)$/.exec(p)
    if (m) return this.projectFile(req, res, this.app.project(m[1]), m[2], url.searchParams)
    this.send(res, 404, 'text/plain; charset=utf-8', 'Not found.')
  }

  // ---- requests from outside ----------------------------------------------------------------------------------

  /** Does the request come from our own page? Every request that changes something says where it comes from. */
  from (req, needed) {
    const o = req.headers.origin
    if (o === undefined) return !needed
    return o === this.app.online.address || this.app.online.also.includes(o)
  }

  async outside (req, res) {
    const url = new URL(req.url, 'http://outside')
    const p = decodeURIComponent(url.pathname)
    const get = req.method === 'GET' || req.method === 'HEAD'
    const { links } = this.app
    if (!this.app.online.on) return this.note(res, 503, 'LaTeX Live is not online.')
    if (!this.from(req, !get)) return this.note(res, 403, 'This request came from another page.')
    // The program of the page itself is no secret.
    if (get && p.startsWith('/assets/')) return this.asset(req, res, p.slice(8))
    if (get && p === '/favicon.ico') return this.asset(req, res, 'icon.svg')
    if (get && p === '/robots.txt') return this.send(res, 200, 'text/plain; charset=utf-8', 'User-agent: *\nDisallow: /\n')

    if (p === '/ask' || p.startsWith('/ask/')) return this.ask(req, res, p, get)

    const keys = links.keys(req.headers.cookie)
    const m = /^\/s\/([\w-]+)\/?$/.exec(p)
    if (m && get) {
      const link = links.find(m[1])
      if (!link) return this.note(res, 403, 'This link does not work any more. Please ask for a new one.')
      return this.send(res, 303, 'text/plain; charset=utf-8', '', { Location: link.kind === 'me' ? '/' : '/p/' + link.project, 'Set-Cookie': links.cookie(keys, m[1]) })
    }
    if (!links.best(keys)) return this.note(res, 403, 'Please open the link that you were sent.')
    if (get && p === '/') return this.page(res)
    const q = /^\/p\/([0-9a-f]{12})(?:\/(pdf|file|output\.pdf|source\.zip|upload|version))?$/.exec(p)
    const right = q && links.right(keys, q[1])
    if (q && !right) return this.note(res, 403, 'Your link does not open this paper.')
    if (q && get && (!q[2] || q[2] === 'pdf')) return this.page(res)
    if (q && FILES[q[2]]) {
      if (!may(right, FILES[q[2]])) return this.note(res, 403, 'Your link does not allow this.')
      // Who uploads? The page says from which window.
      const w = [...this.conns].find(c => c.id === url.searchParams.get('conn') && c.guest && c.project?.id === q[1] && c.keys.some(k => keys.includes(k)))
      return acting.run(may(right, 'me') ? undefined : w?.author || { name: 'Guest', kind: 'user', guest: true }, () => this.projectFile(req, res, this.app.project(q[1]), q[2], url.searchParams))
    }
    this.note(res, 404, 'There is nothing here.')
  }

  /**
   * The page that the extension shows inside Overleaf, and what it asks for. Only Overleaf may show it in a frame. The
   * page itself is no secret; everything else needs the key that the extension gives it.
   */
  async ask (req, res, p, get) {
    const say = (status, x) => this.send(res, status, 'application/json', JSON.stringify(x))
    const page = path.join(TOOL, 'dist', 'overleaf.html')
    if (get && p === '/ask') return this.file(res, page, { 'X-Frame-Options': null, 'Content-Security-Policy': `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors ${OVERLEAF}` })
    const method = p.slice(5)
    // A browser that has no key yet shows a number, and waits until he has said it to his AI (pairing.js).
    const early = method === 'connect' || method === 'connected'
    if (req.method !== 'POST' || !(early || ASK.includes(method))) return this.note(res, 404, 'There is nothing here.')
    const key = /^Bearer ([\w-]+)$/.exec(req.headers.authorization || '')?.[1]
    if (!early && (!key || !this.app.links.asks(key))) return say(403, { error: 'This extension has no access any more. Please install it anew.', code: 'KEY' })
    let o
    try { o = JSON.parse((await body(req, early ? 4000 : 12e6)).toString('utf8') || '{}') } catch { return say(400, { error: 'Not valid.' }) }
    if (early) {
      const { pairing } = this.app
      try {
        return say(200, { result: method === 'connect' ? { ...pairing.begin(browser(req.headers['user-agent'])), ai: Line.of(this.app).name } : await pairing.wait(typeof o?.id === 'string' ? o.id : '', 25000, f => res.once('close', f)) })
      } catch (e) { return say(429, { error: e.message }) }
    }
    // By this a page that stays open for days sees that there is a newer one.
    try { this.askPage ??= /name="build" content="(\w+)"/.exec(fs.readFileSync(page, 'utf8'))?.[1] || '' } catch {}
    try { say(200, { result: (await this.app.overleaf[method](o || {}, f => res.once('close', f))) ?? null, build: this.askPage }) } catch (e) {
      if (!e.code && e.constructor !== Error) console.error('ask', method, e)
      say(400, { error: e.syscall && !WORDS[e.code] ? 'Something went wrong.' : this.words(e), code: e.code })
    }
  }

  page (res) { this.shown++; return this.file(res, path.join(TOOL, 'dist', 'index.html')) }

  /** A short message instead of the page. */
  note (res, status, text) {
    this.send(res, status, 'text/html; charset=utf-8', `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>LaTeX Live</title><style>body{font:16px/1.5 -apple-system,system-ui,sans-serif;color:#1f2328;background:#fff;display:grid;place-items:center;min-height:90vh;margin:0;padding:0 24px;text-align:center}@media(prefers-color-scheme:dark){body{color:#e6e6e6;background:#1b1d21}}</style><p>${text}</p></html>`)
  }

  /** The files of the page, for a slow line: compressed, and kept by the browser. */
  async asset (req, res, rel) {
    const dist = path.join(TOOL, 'dist')
    const f = path.normalize(path.join(dist, rel))
    let st = null
    try { if (f.startsWith(dist + path.sep)) st = fs.statSync(f) } catch {}
    if (!st || !st.isFile()) return this.note(res, 404, 'There is nothing here.')
    const tag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`
    const extra = { 'Content-Type': typeOf(f), ETag: tag, Vary: 'Accept-Encoding', 'Cache-Control': /-[A-Z0-9]{8}\.\w+$/.test(rel) ? 'public, max-age=31536000, immutable' : 'no-cache' }
    if (req.headers['if-none-match']?.replace(/^W\//, '') === tag) { this.headers(res, extra); res.statusCode = 304; return res.end() }
    const wants = String(req.headers['accept-encoding'] || '')
    const how = !/^(text\/|application\/json|image\/svg)/.test(extra['Content-Type']) || st.size < 1000 ? null : /\bbr\b/.test(wants) ? 'br' : /\bgzip\b/.test(wants) ? 'gzip' : null
    if (!how) return this.file(res, f, extra)
    const id = `${how} ${f} ${tag}`
    if (!this.packed.has(id)) {
      const data = fs.readFileSync(f)
      this.packed.set(id, new Promise((resolve, reject) => { const done = (e, b) => e ? reject(e) : resolve(b); if (how === 'br') zlib.brotliCompress(data, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6 } }, done); else zlib.gzip(data, done) }))
    }
    const b = await this.packed.get(id)
    this.headers(res, { ...extra, 'Content-Encoding': how, 'Content-Length': b.length })
    res.end(req.method === 'HEAD' ? undefined : b)
  }

  file (res, f, extra = {}) {
    let st
    try { st = fs.statSync(f) } catch { return this.send(res, 404, 'text/plain; charset=utf-8', f.endsWith('index.html') ? 'The page is not built yet. Run: npm run build' : 'Not found.') }
    if (!st.isFile()) return this.send(res, 404, 'text/plain', 'Not found.')
    this.headers(res, { 'Content-Type': typeOf(f), 'Content-Length': st.size, ...extra })
    fs.createReadStream(f).on('error', () => res.destroy()).pipe(res)
  }

  async projectFile (req, res, project, what, q) {
    const attach = name => ({ 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}` })
    if (what === 'output.pdf') {
      const f = project.compiler.pdf()
      if (!f) return this.send(res, 404, 'text/plain; charset=utf-8', 'Not compiled yet.')
      return this.file(res, f, q.has('download') ? attach(path.basename(project.conf.main || 'output', '.tex') + '.pdf') : {})
    }
    if (what === 'source.zip') {
      project.flushAll()
      const list = [...project.files].filter(([, f]) => f.type === 'file').map(([p]) => ({ name: p, file: project.abs(p) }))
      return this.send(res, 200, 'application/zip', zip(list), attach(project.name + '.zip'))
    }
    if (what === 'version') return this.send(res, 200, 'text/plain; charset=utf-8', project.history.get(q.get('hash')))
    if (what === 'file') {
      const rel = q.get('path') || ''
      if (!project.exists(rel)) return this.send(res, 404, 'text/plain; charset=utf-8', 'Not found.')
      const d = project.docs.get(rel)
      if (d) d.flush()
      const abs = project.abs(rel)
      // Files of the project never run as a page of this address.
      const type = /^(image\/|application\/pdf)/.test(typeOf(abs)) ? typeOf(abs) : 'text/plain; charset=utf-8'
      return this.file(res, abs, { 'Content-Type': type, 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox", ...(q.has('download') ? attach(path.basename(rel)) : {}) })
    }
    if (what === 'upload' && req.method === 'POST') {
      const data = await body(req, res.outside ? 100e6 : 300e6)
      if (project.me.guest) {
        const b = this.app.links.budget(this.app.links.keys(req.headers.cookie))
        b.spend(0, data.length)
        if (b.full) return this.send(res, 429, 'text/plain; charset=utf-8', 'Too much for one day.')
      }
      return this.send(res, 200, 'application/json', JSON.stringify({ file: project.upload(q.get('path') || '', data, q.get('overwrite') === '1') }))
    }
    this.send(res, 405, 'text/plain', 'Not possible.')
  }

  async call (req, res, method) {
    let p
    try { p = JSON.parse((await body(req, 64e6)).toString('utf8') || '{}') } catch { return this.send(res, 400, 'application/json', '{"error":"Not valid."}') }
    const agent = !!req.headers.authorization
    const author = agent ? { name: String(p.agent || 'Agent').slice(0, 40), kind: 'agent' } : null
    const r = await this.run(method, p, { app: this.app, server: this, conn: null, author, project: p.project ? this.app.projects.get(p.project) : this.app.find(p.where), http: true, closed: f => res.once('close', f) })
    this.send(res, r.error ? 400 : 200, 'application/json', JSON.stringify(r))
  }

  async run (method, p, ctx) {
    const f = Object.hasOwn(api, method) ? api[method] : null
    if (!f) return { error: 'Unknown request: ' + method }
    try {
      if (f.project && !ctx.project) return { error: 'No project is open in LaTeX Live.' }
      if (ctx.project) ctx.project.used = Date.now()
      return { result: (await acting.run(ctx.author?.guest ? ctx.author : undefined, () => f(ctx, p || {}))) ?? null }
    } catch (e) {
      if (!e.code && !(e instanceof SyntaxError) && e.constructor !== Error) console.error(method, e)
      // A message of the system names folders of this Mac: that is not for guests.
      return { error: ctx.conn?.guest && e.syscall && !WORDS[e.code] ? 'Something went wrong.' : this.words(e), code: e.code }
    }
  }

  async close () {
    clearInterval(this.ping)
    for (const c of this.conns) c.ws.terminate()
    const f = path.join(this.app.data, 'running.json')
    if (readJson(f, {}).pid === process.pid) fs.rmSync(f, { force: true })
    for (const t of this.waiting.values()) clearTimeout(t)
    for (const s of [this.http, this.out]) { s.closeAllConnections?.(); if (s.listening) await new Promise(resolve => s.close(resolve)) }
  }
}

function body (req, max) {
  return new Promise((resolve, reject) => {
    const parts = []
    let n = 0
    req.on('data', d => { n += d.length; if (n > max) { reject(new Error('Too large.')); req.destroy() } else parts.push(d) })
    req.on('end', () => resolve(Buffer.concat(parts)))
    req.on('error', reject)
  })
}

// ---- one page ----------------------------------------------------------------------------------------------------
//
// Text messages are JSON: a request { id, m, p }, its answer { id, r } or { id, e }, an event { ev, d }.
// Binary messages are changes of a document: kind (1 byte), channel (2 bytes), a Yjs update.
//   kind 0: a change; 1: a change that review marks must not track (accept, reject)

class Conn {
  /** keys: the links of a browser outside; without them it is a page on this Mac. */
  constructor (server, ws, keys = null) {
    this.server = server
    this.ws = ws
    this.id = newId('w')
    this.keys = keys
    this.outside = keys !== null
    this.project = null
    this.right = null
    this.author = null
    this.here = null // the file and the selection in this window
    this.channels = new Map() // number -> { doc, off }
    this.byDoc = new Map()
    this.next = 1
    this.numbers = 0 // that this window has claimed
    this.got = 0
    this.alive = true
    server.conns.add(this)
    ws.on('message', (data, binary) => {
      const t = performance.now()
      if (binary) this.binary(data); else this.request(data.toString('utf8'))
      if (this.guest) this.spend(performance.now() - t, data.length)
    })
    ws.on('pong', () => { this.alive = true })
    ws.on('error', () => {})
    ws.on('close', () => {
      clearTimeout(this.ackTimer)
      server.conns.delete(this)
      for (const n of [...this.channels.keys()]) this.closeChannel(n)
      if (this.project) server.peopleSoon(this.project)
      if (this.project && ![...server.conns].some(c => c.project === this.project)) this.project.flushAll()
    })
  }

  get guest () { return this.outside && !may(this.right, 'me') }
  rightFor (id) { return this.outside ? this.server.app.links.right(this.keys, id) : 'local' }
  best () { return this.outside ? this.server.app.links.best(this.keys) : 'local' }

  /** This window shows a paper from now on. guest: { name, kind, guest }, or null for him. */
  enter (project, right, guest) {
    const before = this.project
    if (before !== project || this.right !== right) for (const n of [...this.channels.keys()]) this.closeChannel(n)
    this.project = project
    this.right = right
    this.author = guest || project.owner
    this.here = null
    if (guest) { project.colour(guest); project.colour({ ...project.owner, shown: true }) }
    if (this.outside && before !== project) this.server.app.visit(`${right} | ${this.author.name} | ${project.name}`)
    if (before && before !== project) this.server.peopleSoon(before)
    this.server.peopleSoon(project)
  }

  leave () { this.ws.close(4403, 'The link was switched off.') }

  // Work of a guest that takes long: his next messages wait, and everybody else goes on.
  spend (ms, bytes) {
    const b = this.server.app.links.budget(this.keys)
    b.spend(ms, bytes)
    if (b.full) { this.server.app.visit(`too much | ${this.author?.name}`); this.ws.close(1008, 'too much'); return }
    if (b.wait && !this.paused) { this.paused = true; this.ws.pause(); setTimeout(() => { this.paused = false; this.alive = true; this.ws.resume() }, b.wait).unref() }
  }

  beat () { if (this.paused) return; if (!this.alive) { this.ws.terminate(); return } this.alive = false; this.ws.ping() }
  text (s) { if (this.ws.readyState === 1) this.ws.send(s) }
  say (ev, d) { this.text(JSON.stringify({ ev, d })) }

  async request (text) {
    let q
    try { q = JSON.parse(text) } catch { return }
    if (!q || typeof q.m !== 'string') return
    const app = this.server.app
    const right = !this.project || q.m === 'project.join' || q.m === 'home' ? this.best() : this.right
    const r = this.outside && !may(right, needs(q.m))
      ? { error: 'Your link does not allow this.', code: 'RIGHT' }
      : await this.server.run(q.m, q.p, { app, server: this.server, conn: this, project: this.project, author: this.author })
    if (q.id !== undefined) this.text(JSON.stringify(r.error !== undefined ? { id: q.id, e: r.error, code: r.code } : { id: q.id, r: r.result }))
  }

  binary (data) {
    if (data.length < 4) return
    const ch = this.channels.get(data.readUInt16LE(1))
    this.got++
    // Whoever may only read changes nothing, whatever his browser sends. And whether a guest's words are marked is his decision.
    if (ch && !ch.doc.closed && may(this.right, 'edit')) {
      const origin = { author: this.author, conn: this, ...(data[0] === 1 && !this.guest ? { track: false } : {}) }
      const update = new Uint8Array(data.subarray(3))
      if (this.guest) {
        const { store } = ch.doc.live.ydoc
        try { onlyWords(update, client => ch.doc.hands.get(client)?.conn === this, client => Y.getState(store, client)) } catch (e) {
          this.server.app.visit(`refused | ${this.author.name} | ${ch.doc.rel}: ${e.message}`)
          this.ws.close(1008, 'refused')
          return
        }
      }
      try { acting.run(this.guest ? this.author : undefined, () => ch.doc.apply(update, origin)) } catch (e) { console.error('update', e); this.say('reload', { file: ch.doc.rel }) }
    }
    if (!this.ackTimer) this.ackTimer = setTimeout(() => this.ack(), 30)
  }

  // Confirms what is in the diary. While that cannot be written (a full disk), the page keeps its own copy.
  ack () {
    this.ackTimer = null
    if ([...this.channels.values()].some(c => c.doc.log.behind)) this.ackTimer = setTimeout(() => this.ack(), 500)
    else this.text(`{"ack":${this.got}}`)
  }

  /** Follows a document. The page gets every change that did not come from itself. numbers: under which it writes (Yjs). */
  openChannel (doc, numbers) {
    // A number belongs to one window, and the window that had it first always gets it back. A guest can take it over from another
    // guest whose window is gone (his words may still lie in this browser); he himself always gets his.
    for (const n of Array.isArray(numbers) ? numbers.slice(0, 100) : []) {
      if (!Number.isInteger(n) || n < 0 || n >= 0xff000000 || (this.guest && this.numbers > 2000)) continue
      const h = doc.hands.get(n)
      const first = this.window && h?.window === this.window
      if (!h || !this.guest || first || (h.conn.guest && h.conn.ws.readyState !== 1)) { doc.hands.set(n, { conn: this, window: h ? h.window : this.window }); this.numbers++ }
    }
    if (doc.hands.size > 5000) for (const [n, h] of doc.hands) { if (doc.hands.size <= 4000) break; if (h.conn.ws.readyState !== 1) doc.hands.delete(n) }
    if (this.byDoc.has(doc)) return this.byDoc.get(doc)
    const n = this.next++
    const f = (update, origin) => {
      if (origin && origin.conn === this) return
      const b = Buffer.allocUnsafe(update.length + 3)
      b[0] = 0
      b.writeUInt16LE(n, 1)
      b.set(update, 3)
      if (this.ws.readyState === 1) this.ws.send(b)
    }
    doc.on('update', f)
    this.channels.set(n, { doc, off: () => doc.off('update', f) })
    this.byDoc.set(doc, n)
    return n
  }

  closeChannel (n) {
    const c = this.channels.get(n)
    if (!c) return
    c.off()
    this.channels.delete(n)
    this.byDoc.delete(c.doc)
  }
}

/** The state that a page lacks, and what we lack from the page. */
export function syncAnswer (doc, theirs) {
  const y = doc.live.ydoc
  return {
    update: Buffer.from(theirs ? Y.encodeStateAsUpdate(y, theirs) : Y.encodeStateAsUpdate(y)).toString('base64'),
    vector: Buffer.from(Y.encodeStateVector(y)).toString('base64')
  }
}
