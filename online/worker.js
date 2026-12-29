// At the address: hands every request to the server, over a line that the computer with the server opens itself and keeps
// open (line.mjs). So that computer needs no open port, and no tunnel of somebody else.
// Who may do what is decided there, not here.

import { DurableObject } from 'cloudflare:workers'
import { ANSWER, ASK, BYTES, CLOSE, DATA, END, GONE, HOP, PIECE, ROOM, TEXT, WINDOW, code, pack, unpack, words } from './frames.mjs'

const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="20"><title>LaTeX Live</title><style>body{font:16px/1.5 -apple-system,system-ui,sans-serif;color:#1f2328;background:#fff;display:grid;place-items:center;min-height:90vh;margin:0;padding:0 24px;text-align:center}@media(prefers-color-scheme:dark){body{color:#e6e6e6;background:#1b1d21}}</style><p>LaTeX Live is not reachable at the moment. This page tries again by itself.</p></html>`
const away = () => new Response(PAGE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } })
// What Cloudflare adds about the visitor stays here.
const OWN = /^(cf-.*|cdn-loop|x-forwarded-.*|x-real-ip|sec-websocket-(key|version|extensions|accept))$/i
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

export default {
  async fetch (request, env) {
    const url = new URL(request.url)
    if (url.protocol === 'http:' && !env.LOCAL) { url.protocol = 'https:'; return Response.redirect(url.href, 301) }
    try { return await env.LINE.get(env.LINE.idFromName('mac')).fetch(request) } catch { return away() }
  }
}

/** The end of the line on this side. There is one, for everybody. */
export class Line extends DurableObject {
  constructor (ctx, env) {
    super(ctx, env)
    this.asked = new Map() // number -> what becomes of this request
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  mac () {
    let last = null
    for (const w of this.ctx.getWebSockets('mac')) if (w.readyState === 1 && (!last || w.deserializeAttachment().t > last.deserializeAttachment().t)) last = w
    return last
  }

  send (ws, type, id, data) { try { ws.send(pack(type, id, data)) } catch {} }

  async fetch (request) {
    const url = new URL(request.url)
    if (url.pathname === '/.mac') return this.connect(request)
    // The Mac is away for a moment when it gets a new version. Nothing of the request has been sent yet, so it can wait.
    let mac = this.mac()
    for (let n = 0; !mac && n < 24; n++) { await sleep(250); mac = this.mac() }
    if (!mac) return away()
    const up = request.headers.get('Upgrade')?.toLowerCase() === 'websocket'
    const q = { mac, flight: 0, head: request.method === 'HEAD' }
    let id
    do { id = crypto.getRandomValues(new Uint32Array(1))[0] } while (!id || this.asked.has(id) || this.ctx.getWebSockets(String(id)).length)
    const answer = new Promise(resolve => { q.answer = resolve })
    this.asked.set(id, q)
    const headers = [...request.headers].filter(([k]) => !HOP.test(k) && !OWN.test(k))
    this.send(mac, ASK, id, JSON.stringify({ method: request.method, path: url.pathname + url.search, headers, up, body: !up && !!request.body }))
    if (!up && request.body) this.ctx.waitUntil(this.body(request.body, id, q))
    return answer
  }

  /** The body of a request, piece by piece to the Mac. */
  async body (stream, id, q) {
    const r = stream.getReader()
    try {
      for (;;) {
        const { done, value } = await r.read()
        if (done || q.over) break
        for (let i = 0; i < value.length && !q.over; i += PIECE) {
          const part = value.subarray(i, i + PIECE)
          while (q.flight > WINDOW && !q.over) await new Promise(resolve => { q.room = resolve })
          q.flight += part.length
          this.send(q.mac, DATA, id, part)
        }
      }
      if (!q.over) this.send(q.mac, END, id)
    } catch { this.stop(id, q) }
    r.cancel().catch(() => {})
  }

  /** The browser has gone away in the middle. */
  stop (id, q) {
    if (q.over) return
    this.over(id, q)
    this.send(q.mac, GONE, id)
  }

  over (id, q) { q.over = true; q.room?.(); this.asked.delete(id) }

  webSocketMessage (ws, data) {
    const at = ws.deserializeAttachment() || {}
    if (at.id) { // a page of the editor speaks
      const mac = this.mac()
      return mac ? this.send(mac, typeof data === 'string' ? TEXT : BYTES, at.id, data) : ws.close(1012, 'LaTeX Live starts anew')
    }
    if (typeof data === 'string') return
    const { type, id, data: d } = unpack(data)
    const q = this.asked.get(id)
    if (type === ANSWER) { if (q && !q.begun) this.begin(ws, id, q, JSON.parse(words(d))) } else if (type === DATA) {
      if (q?.w) q.w.write(d).then(() => this.send(ws, ROOM, id, String(d.length)), () => this.stop(id, q))
    } else if (type === END) {
      if (!q) return
      this.over(id, q)
      q.w?.close().catch(() => {})
    } else if (type === ROOM) {
      if (q) { q.flight -= Number(words(d)); q.room?.() }
    } else if (type === GONE) {
      if (q) { this.over(id, q); if (q.begun) q.w?.abort().catch(() => {}); else q.answer(away()) }
      for (const w of this.ctx.getWebSockets(String(id))) w.close(1011)
    } else {
      for (const w of this.ctx.getWebSockets(String(id))) {
        try {
          if (type === TEXT) w.send(words(d)); else if (type === BYTES) w.send(d); else if (type === CLOSE) { const c = JSON.parse(words(d)); w.close(code(c.code), c.reason) }
        } catch {}
      }
    }
  }

  begin (ws, id, q, { status, headers = [], protocol }) {
    q.begun = true
    if (status === 101) {
      const { 0: client, 1: server } = new WebSocketPair()
      this.ctx.acceptWebSocket(server, [String(id)])
      server.serializeAttachment({ id })
      this.asked.delete(id)
      return q.answer(new Response(null, { status: 101, webSocket: client, headers: protocol ? { 'Sec-WebSocket-Protocol': protocol } : {} }))
    }
    const h = new Headers()
    for (const [k, v] of headers) if (!HOP.test(k)) h.append(k, v)
    if (q.head || [204, 205, 304].includes(status)) return q.answer(new Response(null, { status, headers: h }))
    const length = h.get('Content-Length')
    const { readable, writable } = /^\d+$/.test(length) ? new FixedLengthStream(Number(length)) : new IdentityTransformStream()
    q.w = writable.getWriter()
    q.w.closed.catch(() => this.stop(id, q))
    // What the Mac has compressed is not compressed once more.
    q.answer(new Response(readable, { status, headers: h, encodeBody: h.has('Content-Encoding') ? 'manual' : 'automatic' }))
  }

  webSocketClose (ws, c, reason) {
    const { id } = ws.deserializeAttachment() || {}
    if (id) {
      const mac = this.mac()
      if (mac) this.send(mac, CLOSE, id, JSON.stringify({ code: code(c), reason }))
      try { ws.close(code(c), reason) } catch {}
    } else {
      try { ws.close(code(c), reason) } catch {}
      if (!this.mac()) this.lost()
    }
  }

  webSocketError (ws) { this.webSocketClose(ws, 1011, '') }

  /** The Mac says who it is by a key; only a fingerprint of it is known here. */
  async connect (request) {
    const key = /^Bearer ([\w-]{30,})$/.exec(request.headers.get('Authorization') || '')?.[1]
    const print = key && [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)))].map(b => b.toString(16).padStart(2, '0')).join('')
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket' || !this.env.LINE_PRINT || print !== this.env.LINE_PRINT) return new Response('This is only for the Mac.', { status: 403 })
    this.lost()
    for (const w of this.ctx.getWebSockets('mac')) try { w.close(4000, 'a newer line') } catch {}
    const { 0: client, 1: server } = new WebSocketPair()
    this.ctx.acceptWebSocket(server, ['mac'])
    server.serializeAttachment({ t: Date.now() })
    return new Response(null, { status: 101, webSocket: client })
  }

  /** The line is broken: whoever waits hears it, and the pages connect anew. */
  lost () {
    for (const [id, q] of this.asked) { this.over(id, q); if (q.begun) q.w?.abort().catch(() => {}); else q.answer(away()) }
    for (const w of this.ctx.getWebSockets()) if (w.deserializeAttachment()?.id) try { w.close(1012, 'LaTeX Live starts anew') } catch {}
  }
}
