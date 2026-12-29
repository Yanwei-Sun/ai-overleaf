// The line between the address and the computer with the server: the real program of the address (in wrangler's own runtime,
// nothing goes to Cloudflare), the real end on this computer, and a small server in place of the outside door.
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import WebSocket, { WebSocketServer } from 'ws'
import { line } from '../online/line.mjs'

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const WRANGLER = process.env.LATEX_LIVE_WRANGLER || path.join(TOOL, 'node_modules', '.bin', 'wrangler')
const KEY = crypto.randomBytes(32).toString('base64url')
const sha = b => crypto.createHash('sha256').update(b).digest('hex')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const free = () => new Promise(resolve => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)) }) })
const until = async (f, what, ms = 10000) => { for (const end = Date.now() + ms; ; await sleep(20)) { const x = await f(); if (x) return x; if (Date.now() > end) throw new Error('not in time: ' + what) } }

const BIG = crypto.randomBytes(30e6)
const seen = { gone: 0, open: 0 }
function door (port) {
  const s = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://door')
    if (u.pathname === '/robots.txt') return res.end('User-agent: *\n')
    if (u.pathname === '/what') { const b = []; for await (const d of req) b.push(d); res.setHeader('Set-Cookie', ['a=1; Path=/; HttpOnly', 'b=2; Path=/']); return res.end(JSON.stringify({ method: req.method, url: req.url, headers: req.headers, length: Buffer.concat(b).length, sha: sha(Buffer.concat(b)) })) }
    if (u.pathname === '/big') { res.setHeader('Content-Length', BIG.length); return res.end(BIG) }
    if (u.pathname === '/pieces') { for (let i = 0; i < 5; i++) { res.write('piece ' + i + '\n'); await sleep(30) } return res.end() }
    if (u.pathname === '/packed') { res.setHeader('Content-Encoding', 'gzip'); res.setHeader('Content-Type', 'text/plain'); return res.end(zlib.gzipSync('compressed on the Mac '.repeat(500))) }
    if (u.pathname === '/to') { res.statusCode = 303; res.setHeader('Location', '/what'); return res.end() }
    if (u.pathname === '/same') { res.statusCode = 304; res.setHeader('ETag', '"x"'); return res.end() }
    if (u.pathname === '/no') { res.statusCode = 403; return res.end('No.') } // without reading the body
    if (u.pathname === '/wait') { seen.open++; const t = setTimeout(() => res.end('nothing new'), 1500); res.on('close', () => { clearTimeout(t); seen.open--; if (!res.writableEnded) seen.gone++ }); return }
    if (u.pathname === '/breaks') { res.setHeader('Content-Length', 100000); res.write('x'.repeat(5000)); return setTimeout(() => res.destroy(), 100) }
    res.statusCode = 404; res.end('Not here.')
  })
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256e6 })
  s.on('upgrade', (req, socket, head) => {
    if (req.url !== '/ws' || !/ok=1/.test(req.headers.cookie || '')) return socket.end('HTTP/1.1 403 Refused\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
    wss.handleUpgrade(req, socket, head, ws => {
      ws.send('hello from the door to ' + req.headers.origin)
      ws.on('message', (d, binary) => { const t = String(d); if (!binary && t.startsWith('close ')) ws.close(Number(t.slice(6)), 'as you wish'); else ws.send(d, { binary }) })
      ws.on('close', (c, r) => { seen.closed = [c, String(r)] })
    })
  })
  return new Promise(resolve => s.listen(port, '127.0.0.1', () => resolve({ stop: () => new Promise(resolve => { for (const c of wss.clients) c.terminate(); s.closeAllConnections(); s.close(resolve) }) })))
}

test('the line to the Mac', { skip: !fs.existsSync(WRANGLER) && 'wrangler is not here', timeout: 150000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'latex live line '))
  const [out, port] = [await free(), await free()]
  const at = `http://127.0.0.1:${out}`
  const w = spawn(WRANGLER, ['dev', '--local', '--ip', '127.0.0.1', '--port', String(out), '--var', 'LOCAL:1', '--var', 'LINE_PRINT:' + sha(KEY), '--persist-to', dir, '--log-level', 'error', '--show-interactive-dev-session=false'], { cwd: path.join(TOOL, 'online'), env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1', PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin` }, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  let text = ''
  for (const s of [w.stdout, w.stderr]) s.setEncoding('utf8').on('data', d => { text += d })
  const done = [() => { try { process.kill(-w.pid, 'SIGKILL') } catch {} }, () => fs.rmSync(dir, { recursive: true, force: true })]
  t.after(async () => { for (const f of done) await f() })
  const get = (p, o = {}) => fetch(at + p, { redirect: 'manual', ...o })
  await until(() => get('/.mac').then(r => r.status === 403, () => false), 'wrangler ' + text, 60000)
  const mac = (o = {}) => line({ address: at, key: KEY, door: port, ...o })

  await t.test('without the Mac, and with a wrong key', async () => {
    const t0 = Date.now()
    assert.equal((await get('/what')).status, 503)
    assert.ok(Date.now() - t0 > 4000, 'it waits a moment for the Mac')
    const wrong = line({ address: at, key: crypto.randomBytes(32).toString('base64url'), door: port })
    assert.equal(await wrong.up, false)
    assert.match(await wrong.ended, /403/)
  })
  let d = await door(port)
  done.unshift(() => d.stop())
  let l = mac()
  done.unshift(() => l.stop())
  assert.equal(await l.up, true)

  await t.test('requests and answers arrive as they are', async () => {
    const r = await get('/what?a=%20b&c=%C3%A9', { headers: { Cookie: 'k=v; ok=1', Origin: 'https://x.org', Authorization: 'Bearer abc' } })
    const x = await r.json()
    assert.deepEqual([r.status, x.method, x.url, x.headers.cookie, x.headers.origin, x.headers.authorization, x.length], [200, 'GET', '/what?a=%20b&c=%C3%A9', 'k=v; ok=1', 'https://x.org', 'Bearer abc', 0])
    assert.deepEqual(Object.keys(x.headers).filter(k => /^(cf-|x-forwarded|x-real)/.test(k)), [], 'nothing about the visitor')
    assert.deepEqual(r.headers.getSetCookie(), ['a=1; Path=/; HttpOnly', 'b=2; Path=/'])
    const post = await (await get('/what', { method: 'POST', body: JSON.stringify({ text: 'é € 𝑥' }), headers: { 'Content-Type': 'application/json' } })).json()
    assert.deepEqual([post.method, post.sha], ['POST', sha(JSON.stringify({ text: 'é € 𝑥' }))])
    const [to, same, head, none] = [await get('/to'), await get('/same'), await get('/big', { method: 'HEAD' }), await get('/nothing')]
    assert.deepEqual([to.status, to.headers.get('location'), same.status, same.headers.get('etag'), head.status, none.status, await none.text()], [303, '/what', 304, '"x"', 200, 404, 'Not here.'])
    assert.equal(await (await get('/pieces')).text(), 'piece 0\npiece 1\npiece 2\npiece 3\npiece 4\n')
    assert.equal(await (await get('/packed')).text(), 'compressed on the Mac '.repeat(500))
    const raw = await new Promise(resolve => http.get(at + '/packed', { headers: { 'Accept-Encoding': 'gzip' } }, r => { const b = []; r.on('data', d => b.push(d)).on('end', () => resolve(zlib.gunzipSync(Buffer.concat(b)).toString())) }))
    assert.equal(raw, 'compressed on the Mac '.repeat(500), 'compressed once only')
  })

  await t.test('large bodies in both directions, also for a slow reader', async () => {
    const r = await get('/big')
    // (wrangler's own runtime leaves out Content-Length; at the real address it is there.)
    const reader = r.body.getReader(); const got = []
    for (let n = 0; ; n++) { const { done, value } = await reader.read(); if (done) break; got.push(value); if (n < 20) await sleep(20) }
    assert.equal(sha(Buffer.concat(got)), sha(BIG))
    const up = await (await get('/what', { method: 'POST', body: BIG })).json()
    assert.deepEqual([up.length, up.sha], [BIG.length, sha(BIG)])
    const no = await get('/no', { method: 'POST', body: BIG }).catch(e => ({ status: 'closed' }))
    assert.ok([403, 'closed'].includes(no.status))
    assert.equal((await get('/robots.txt')).status, 200)
  })

  await t.test('many at the same time; somebody leaves; an answer that breaks off', async () => {
    const all = await Promise.all(Array.from({ length: 60 }, (_, i) => (i % 3 ? get('/what?n=' + i).then(r => r.json()).then(x => x.url === '/what?n=' + i) : get('/wait').then(r => r.text()).then(x => x === 'nothing new'))))
    assert.deepEqual(all, Array(60).fill(true))
    assert.ok((await get('/breaks').then(r => r.text()).catch(() => '')).length < 100000)
    const c = new AbortController()
    const r = await get('/big', { signal: c.signal })
    await r.body.getReader().read()
    c.abort()
    await until(async () => (await get('/robots.txt')).status === 200, 'still alive')
  })

  const open = (headers = { Cookie: 'ok=1', Origin: 'https://latex.yanweisun.com' }) => { const s = new WebSocket(at.replace('http', 'ws') + '/ws', { headers, perMessageDeflate: false }); s.heard = []; s.on('message', (d, b) => s.heard.push(b ? d : String(d))); s.on('error', () => {}); s.closed = new Promise(resolve => s.on('close', (c, r) => resolve([c, String(r)]))); return s }
  await t.test('a page that stays connected', async () => {
    const s = open()
    await until(() => s.heard.length === 1, 'the greeting')
    assert.equal(s.heard[0], 'hello from the door to https://latex.yanweisun.com')
    s.send('é € 𝑥'); const b = crypto.randomBytes(700000); s.send(b)
    for (let i = 0; i < 200; i++) s.send('n' + i)
    await until(() => s.heard.length === 203, 'all echoes')
    assert.equal(s.heard[1], 'é € 𝑥')
    assert.ok(Buffer.from(s.heard[2]).equals(b))
    assert.deepEqual(s.heard.slice(3), Array.from({ length: 200 }, (_, i) => 'n' + i), 'in this order')
    s.send('close 4403')
    assert.deepEqual(await s.closed, [4403, 'as you wish'])
    const two = open()
    await until(() => two.heard.length === 1, 'the greeting')
    two.close(4001, 'bye')
    await until(() => seen.closed?.[0] === 4001, 'the door hears it')
    const refused = open({ Origin: 'https://x.org' })
    assert.equal((await refused.closed)[0], 1006)
  })

  await t.test('LaTeX Live gets a new version: a request meanwhile waits and is answered', async () => {
    await d.stop()
    const r = get('/what?later')
    await sleep(1200)
    d = await door(port)
    assert.equal((await (await r).json()).url, '/what?later')
  })

  await t.test('the line breaks and comes back', async () => {
    const s = open()
    await until(() => s.heard.length === 1, 'the greeting')
    const waiting = get('/wait')
    await until(() => seen.open === 1, 'it waits at the door')
    l.stop()
    assert.equal((await waiting).status, 503)
    assert.equal((await s.closed)[0], 1012)
    await until(() => seen.open === 0, 'and the door is told')
    const later = get('/what?after')
    await sleep(700)
    l = mac()
    assert.equal(await l.up, true)
    assert.equal((await (await later).json()).url, '/what?after')
    // A second one takes the place of the first.
    const old = l
    l = mac()
    assert.equal(await l.up, true)
    assert.match(await old.ended, /4000/)
    assert.equal((await get('/robots.txt')).status, 200)
  })
})
