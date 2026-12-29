// The line from the computer with the server to its address (worker.js). The computer opens one connection outwards and keeps it; the requests
// from outside come in over it and go to the outside door of LaTeX Live, which decides who may do what.

import http from 'node:http'
import net from 'node:net'
import WebSocket from 'ws'
import { ANSWER, ASK, BYTES, CLOSE, DATA, END, GONE, HOP, PIECE, ROOM, TEXT, WINDOW, code, pack, unpack, words } from './frames.mjs'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/** The program is away for a second or two when it gets a new version. */
async function listening (port, ms = 8000) {
  for (const end = Date.now() + ms; ; await sleep(150)) {
    const there = await new Promise(resolve => { const s = net.connect(port, '127.0.0.1', () => { s.destroy(); resolve(true) }); s.on('error', () => resolve(false)) })
    if (there || Date.now() > end) return there
  }
}

/** → { up: whether it could be opened, ended: why it has ended, stop () } */
export function line ({ address, key, door, beat = 15000 }) {
  const ws = new WebSocket(address.replace(/^http/, 'ws') + '/.mac', { headers: { Authorization: 'Bearer ' + key }, maxPayload: 256e6, perMessageDeflate: false, handshakeTimeout: 15000 })
  const asked = new Map()
  const send = (type, id, data) => { if (ws.readyState === 1) ws.send(pack(type, id, data)) }
  let heard = Date.now()
  let why = ''
  // Is anybody still there? After a sleep of the Mac, or in another network, the line can be dead without a word.
  const timer = setInterval(() => { if (Date.now() - heard > 2.5 * beat) { why = 'no answer'; ws.terminate() } else if (ws.readyState === 1) ws.send('ping') }, beat)
  const up = new Promise(resolve => { ws.once('open', () => { heard = Date.now(); resolve(true) }); ws.once('close', () => resolve(false)) })
  ws.on('error', e => { why = e.message })
  const ended = new Promise(resolve => ws.once('close', (c, reason) => {
    clearInterval(timer)
    for (const q of asked.values()) q.stop()
    asked.clear()
    resolve(why || `${c} ${reason}`.trim())
  }))
  ws.on('message', (data, binary) => {
    heard = Date.now()
    if (!binary) return
    const m = unpack(data)
    if (m.type === ASK && !asked.has(m.id)) begin(m.id, JSON.parse(words(m.data))); else asked.get(m.id)?.take(m.type, m.data)
  })

  async function begin (id, x) {
    const early = []
    const q = { take: (...m) => early.push(m), stop () { q.gone = true } }
    asked.set(id, q)
    const there = await listening(door)
    if (q.gone || ws.readyState !== 1) return
    if (!there) { asked.delete(id); return send(GONE, id) }
    const headers = {}
    for (const [k, v] of x.headers) if (!HOP.test(k)) headers[k] = v
    if (x.up) socket(id, q, x, headers); else request(id, q, x, headers)
    for (const m of early) q.take(...m)
  }

  function request (id, q, { method, path, body }, headers) {
    let flight = 0
    let answer = null
    // Kept open until the answer is there: the door can refuse a request without reading all of it.
    headers.connection = 'keep-alive'
    const r = http.request({ host: '127.0.0.1', port: door, method, path, headers, agent: false })
    const broken = () => { if (asked.delete(id)) send(GONE, id) }
    r.on('response', a => {
      answer = a
      const h = []
      for (let i = 0; i < a.rawHeaders.length; i += 2) if (!HOP.test(a.rawHeaders[i])) h.push([a.rawHeaders[i], a.rawHeaders[i + 1]])
      send(ANSWER, id, JSON.stringify({ status: a.statusCode, headers: h }))
      a.on('data', d => {
        for (let i = 0; i < d.length; i += PIECE) send(DATA, id, d.subarray(i, i + PIECE))
        flight += d.length
        if (flight > WINDOW) a.pause()
      })
      a.on('end', () => { if (!a.complete) return broken(); if (asked.delete(id)) send(END, id); if (!r.writableEnded) r.destroy() })
      a.on('error', broken)
      a.on('close', broken)
    })
    r.on('error', broken)
    q.stop = () => r.destroy()
    q.take = (type, data) => {
      if (type === DATA) r.write(data, () => send(ROOM, id, String(data.length))); else if (type === END) r.end(); else if (type === ROOM) {
        flight -= Number(words(data))
        if (flight <= WINDOW) answer?.resume()
      } else if (type === GONE) { asked.delete(id); r.destroy() }
    }
    if (!body) r.end()
  }

  function socket (id, q, { path }, headers) {
    const protocols = String(headers['sec-websocket-protocol'] || '').split(',').map(p => p.trim()).filter(Boolean)
    delete headers['sec-websocket-protocol']
    const w = new WebSocket(`ws://127.0.0.1:${door}${path}`, protocols, { headers, maxPayload: 256e6, perMessageDeflate: false })
    w.on('open', () => send(ANSWER, id, JSON.stringify({ status: 101, protocol: w.protocol })))
    w.on('unexpected-response', (r, a) => {
      if (asked.delete(id)) { send(ANSWER, id, JSON.stringify({ status: a.statusCode, headers: [] })); send(END, id) }
      a.resume()
      r.destroy()
    })
    w.on('message', (d, binary) => send(binary ? BYTES : TEXT, id, d))
    w.on('error', () => { if (w.readyState !== 1 && w.readyState !== 2 && asked.delete(id)) send(GONE, id) })
    w.on('close', (c, reason) => { if (asked.delete(id)) send(CLOSE, id, JSON.stringify({ code: code(c), reason: String(reason) })) })
    q.stop = () => w.terminate()
    q.take = (type, data) => {
      if (type === TEXT) w.send(words(data)); else if (type === BYTES) w.send(data); else if (type === CLOSE) {
        asked.delete(id)
        const c = JSON.parse(words(data))
        w.close(code(c.code), c.reason)
      } else if (type === GONE) { asked.delete(id); w.terminate() }
    }
  }

  return { up, ended, stop: () => { why ||= 'ended'; ws.close(); setTimeout(() => ws.terminate(), 1000).unref() } }
}
