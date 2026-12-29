// The page as it is seen from another computer: https, a line that can be slow, dead or cut, and the rights of a link.

import fs from 'node:fs'
import os from 'node:os'
import net from 'node:net'
import tls from 'node:tls'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { start, chrome, page, hands, picture, TOOL } from './page-lib.mjs'

/** A certificate of its own; Chrome is told to accept it. */
let made = null
export function certificate () {
  if (made) return made
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'll-cert-'))
  // On Windows it comes with Git.
  const openssl = process.platform !== 'win32' ? '/usr/bin/openssl' : ['C:/Program Files/Git/usr/bin/openssl.exe', 'C:/Program Files/Git/mingw64/bin/openssl.exe'].find(f => fs.existsSync(f)) || 'openssl'
  execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=papers.test', '-keyout', path.join(d, 'k'), '-out', path.join(d, 'c')], { stdio: 'ignore' })
  made = { key: fs.readFileSync(path.join(d, 'k')), cert: fs.readFileSync(path.join(d, 'c')) }
  fs.rmSync(d, { recursive: true })
  return made
}

/** Chrome finds papers.test on this Mac. */
export const FAR = ['--host-resolver-rules=MAP papers.test 127.0.0.1', '--ignore-certificate-errors']

/**
 * The line between the other computer and the program: bytes, late by `ms` in each direction.
 * cut(): the connections end and no new ones come; freeze(): nothing arrives any more, and nobody is told; back()
 * strand(): the other computer has another network now. Its old connections are dead without a word, at both ends; new ones work.
 */
export async function line (port, { ms = 0, rate = 0, at = '127.0.0.1' } = {}) {
  const socks = new Set()
  const pairs = new Set()
  const l = { ms, rate, off: false, frozen: false }
  const server = net.createServer(a => {
    if (l.off) { a.destroy(); return }
    const b = net.connect(port, '127.0.0.1')
    const pair = { dead: false }
    pairs.add(pair)
    for (const [x, y] of [[a, b], [b, a]]) {
      socks.add(x)
      let free = 0 // when the line has room again
      const queue = []
      let timer = null
      const next = () => {
        timer = null
        if (pair.dead) return
        if (l.frozen) { timer = setTimeout(next, 50); return }
        while (queue.length && queue[0].t <= Date.now()) { const q = queue.shift(); if (q.end) y.end(); else if (y.writable) y.write(q.d) }
        if (queue.length) timer = setTimeout(next, Math.max(1, queue[0].t - Date.now()))
      }
      const put = q => { const now = Date.now(); free = Math.max(free, now) + (l.rate && q.d ? q.d.length / l.rate * 1000 : 0); q.t = free + l.ms; queue.push(q); if (!timer) timer = setTimeout(next, Math.max(0, q.t - now)) }
      x.on('data', d => put({ d }))
      x.on('end', () => put({ end: true }))
      x.on('error', () => {})
      x.on('close', () => { socks.delete(x); if (!l.frozen && !pair.dead) setTimeout(() => y.destroy(), l.ms + 20) })
    }
  })
  await new Promise(resolve => server.listen(0, at, resolve))
  l.port = server.address().port
  l.cut = () => { l.off = true; for (const s of socks) s.destroy() }
  l.freeze = () => { l.frozen = true }
  l.strand = () => { for (const p of pairs) p.dead = true; pairs.clear() }
  l.back = () => { l.off = false; if (l.frozen) { l.frozen = false; for (const s of [...socks]) s.destroy() } }
  l.close = async () => { l.cut(); await new Promise(resolve => server.close(resolve)) }
  return l
}

/** A port that nobody uses. */
export const free = () => new Promise(resolve => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)) }) })

/** The program with its outside door open, and https in front of it, as with the tunnel. host, at: its name, and where that leads to. */
export async function online (folder, { ms = 0, rate = 0, host = 'papers.test', at, ...o } = {}) {
  const port = await free()
  const s = await start(folder, { ...o, env: { LATEX_LIVE_OUTSIDE: String(port), ...o.env } })
  const front = tls.createServer(certificate(), a => {
    const b = net.connect(port, '127.0.0.1')
    for (const [x, y] of [[a, b], [b, a]]) { x.pipe(y); x.on('error', () => y.destroy()); x.on('close', () => y.destroy()) }
  })
  await new Promise(resolve => front.listen(0, '127.0.0.1', resolve))
  const l = await line(front.address().port, { ms, rate, at })
  const address = `https://${host}:${l.port}`
  await s.call('online.set', { on: true, address })
  return Object.assign(s, {
    line: l,
    address,
    /** The address of a link; it is switched on. */
    link: async (kind, x = { on: true }) => (await s.call('share.set', { kind, ...x }))[kind].url,
    end: async () => { await l.close(); await new Promise(resolve => front.close(resolve)); await s.stop() }
  })
}

/** A small paper of its own: it compiles in a moment, and its text is long enough to scroll. */
export function smallPaper (name) {
  const root = path.join(TOOL, 'sandbox', 'test tmp & more', name, 'Small paper')
  fs.rmSync(path.dirname(root), { recursive: true, force: true })
  fs.mkdirSync(path.join(root, 'sections'), { recursive: true })
  const lines = Array.from({ length: 90 }, (_, i) => `Sentence number ${i + 1} of the introduction says something about prices and queues.\n`)
  fs.writeFileSync(path.join(root, 'main.tex'), `\\documentclass{article}\n\\begin{document}\n\\section{Introduction}\n${lines.join('\n')}\n\\input{sections/model}\n\\bibliographystyle{plain}\n\\bibliography{ref}\n\\end{document}\n`)
  fs.writeFileSync(path.join(root, 'sections', 'model.tex'), '\\section{Model}\\label{sec:model}\nA farmer offers a menu \\cite{naor}. The guest has a type $\\theta$.\n\nThe queue is long.\n')
  fs.writeFileSync(path.join(root, 'ref.bib'), '@article{naor, author={Naor, P.}, title={The regulation of queue size by levying tolls}, journal={Econometrica}, year={1969}}\n')
  return root
}

/**
 * Morgan at his Mac and other people on other computers, each in a browser profile of its own.
 * f gets { root, s, b, me, guest }; guest(kind, name) follows a link and gives the name. Everybody has the hands of page-lib.
 */
export async function withGuests (name, f, { ms = 15, rate = 0, width, height, paper = smallPaper, allow = /^$/, ...o } = {}) {
  const root = paper(name)
  const s = await online(root, { ms, rate, ...o })
  const all = []
  let b
  try {
    b = await chrome({ width, height, args: FAR })
    const person = (p, label) => {
      const x = { p, label, ...hands(p), allow: /^$/ }
      /** What the page asked the program and was not allowed. */
      x.refused = () => p.evaluate(() => window.refused || [])
      all.push(x)
      return x
    }
    const me = person(await page(b, s.url), 'me')
    await me.ready()
    // prepare(p): something to do with the empty page before it goes to the link.
    const guest = async (kind, called, { url, context, prepare } = {}) => {
      const c = context || await b.createBrowserContext()
      url ||= await s.link(kind)
      const q = await page(c, prepare ? 'about:blank' : url)
      if (prepare) { await prepare(q); await q.goto(url, { waitUntil: 'domcontentloaded' }) }
      const g = person(q, called || kind)
      g.context = c
      if (called) { await g.until(() => document.querySelector('.dialog input')); await g.type(called, 5); await g.key('Enter') }
      if (kind === 'me') { await g.until(() => document.querySelector('.home-open')); await g.p.evaluate(() => document.querySelector('.home-open').click()); await g.until(() => window.latexLive) }
      await g.ready()
      await g.p.evaluate(() => { window.refused = []; const { net } = latexLive; const raw = net.raw.bind(net); net.raw = (m, p) => raw(m, p).catch(e => { if (e.code === 'RIGHT') window.refused.push(m); throw e }) })
      return g
    }
    await f({ root, s, b, me, guest })
    for (const x of all) { const bad = x.p.problems.filter(t => !allow.test(t) && !x.allow.test(t)); if (bad.length) throw new Error(`The page of ${x.label} reported: ${bad.join('\n')}`) }
    if (s.err.trim()) throw new Error('The program reported: ' + s.err.slice(0, 2000))
  } catch (e) {
    for (const x of all) { const f = picture(`failed-${name}-${x.label}`); await x.p.screenshot({ path: f }).catch(() => {}); e.message += `\n${x.label}: ${f}\n${x.p.problems.join('\n')}` }
    throw e
  } finally {
    await b?.end()
    await s.end()
    fs.rmSync(path.dirname(root), { recursive: true, force: true })
  }
}

/** Waits for something outside of the browser. */
export async function until (f, what = 'it', ms = 30000) {
  const end = Date.now() + ms
  for (;;) { const x = await f(); if (x) return x; if (Date.now() > end) throw new Error('never: ' + what); await new Promise(resolve => setTimeout(resolve, 50)) }
}
