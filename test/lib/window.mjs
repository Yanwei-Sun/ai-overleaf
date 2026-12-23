// His window without a browser: the page's own code for connection and documents (client/net.js, client/docs.js),
// with the few things it needs from a browser. Typing goes through it letter by letter.
import { registerHooks } from 'node:module'
import WebSocket from 'ws'
import * as Y from 'yjs'
import { acceptChanges, rejectChanges, locateAll, describe } from '../../shared/review.js'
import { sleep, until, later } from './harness.mjs'

registerHooks({
  resolve: (name, ctx, next) => (name.endsWith('.svg') || name.endsWith('.css') ? { url: 'data:text/javascript,export default ""', shortCircuit: true } : next(name, ctx))
})

/** The storage of the browser, the same for all windows. */
export class Storage {
  constructor () { this.map = new Map() }
  get length () { return this.map.size }
  key (i) { return [...this.map.keys()][i] ?? null }
  getItem (k) { return this.map.get(k) ?? null }
  setItem (k, v) { this.map.set(k, String(v)) }
  removeItem (k) { this.map.delete(k) }
}

let server = null
const listeners = new Set()
const set = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
set('location', { hostname: '127.0.0.1', get host () { return `127.0.0.1:${server.port}` } })
set('localStorage', new Storage())
set('addEventListener', (name, f) => listeners.add({ name, f }))
set('WebSocket', class extends WebSocket {
  constructor (url) { super(url, { headers: { Cookie: server.cookie }, origin: server.base }); this.on('error', () => {}) }
})

/** The windows talk to this server from now on (after a new start). */
export function use (s) { server = s }

let n = 0
const TYPING = { typing: true }

export class Window {
  static async open (s) {
    use(s)
    const { Net } = await import('../../client/net.js')
    const { Hub, REVIEW } = await import(`../../client/docs.js?window=${++n}`) // every window has its own copy of the page's code
    const w = new Window()
    w.REVIEW = REVIEW
    w.server = s
    w.events = []
    const before = new Set(listeners)
    w.net = new Net(async net => { w.joined = await net.raw('project.join', { id: s.id }) })
    w.net.on('refused', e => { w.refused = e })
    for (const ev of ['saved', 'pending', 'problem', 'missing', 'renamed', 'removed', 'tree', 'comments', 'history', 'ai', 'chat', 'compile', 'suggestions', 'trouble', 'conf', 'file', 'index', 'settings', 'reload']) w.net.on('ev:' + ev, d => w.events.push({ ev, d }))
    w.hub = new Hub(w.net, s.id)
    w.listeners = [...listeners].filter(l => !before.has(l))
    w.forget = later(() => w.close())
    await until(() => w.net.connected || w.refused, 'the window connects')
    if (w.refused) throw w.refused
    return w
  }

  call (m, p) { return this.net.call(m, p) }

  async doc (file) {
    const d = await this.hub.open(file)
    if (!d.ready) {
      d.ready = true
      const hook = () => {
        d.undo.trackedOrigins.add(TYPING)
        // The cursor as CodeMirror moves it: what others insert at the cursor comes behind it.
        d.ytext.observe((ev, tr) => {
          if (d.cursor === undefined || tr.origin === TYPING) return
          let at = 0
          for (const x of ev.delta) {
            if (x.retain) at += x.retain
            else if (x.insert) { if (at < d.cursor) d.cursor += x.insert.length; at += x.insert.length } else if (at < d.cursor) d.cursor = Math.max(at, d.cursor - x.delete)
          }
        })
      }
      hook()
      d.on('replaced', () => setImmediate(hook))
    }
    return d
  }

  insert (d, at, s) { d.ydoc.transact(() => d.ytext.insert(at, s), TYPING); d.cursor = at + s.length }
  erase (d, from, to) { d.ydoc.transact(() => d.ytext.delete(from, to - from), TYPING); d.cursor = from }

  /** Types behind the words `after` (or where the cursor is), letter by letter. */
  async type (d, after, s, pause = 15) {
    if (after !== null) { const i = d.text.indexOf(after); if (i < 0) throw new Error('not found: ' + after); d.cursor = i + after.length }
    for (const c of s) { this.insert(d, d.cursor, c); if (pause) await sleep(pause) }
  }

  /** The marked changes: [{ id, author, text }] with text = "-deleted+added", "?" before a suggestion. */
  marks (d) { return [...locateAll(d.ydoc)].map(([id, l]) => { const x = describe(l, d.text); return { id, author: l.rec.author.name, text: `${x.suggestion ? '?' : ''}-${x.deleted}+${x.added}` } }) }

  /** The buttons beside a change, as client/marks.js does it. */
  act (d, action, ids) { d.undo.stopCapturing(); (action === 'accept' ? acceptChanges : rejectChanges)(d.ydoc, ids, this.REVIEW); d.undo.stopCapturing() }

  /** Until everything that was typed is in the file. */
  saved (ms = 8000) { return until(() => this.closed || this.hub.state === 'saved' && [...this.hub.docs.values()].every(d => d.received()), `saved (now: ${this.hub.state})`, ms) }

  /** He closes the window; `crash`: the browser is gone without a goodbye. */
  close ({ crash = false } = {}) {
    this.forget()
    if (!crash) for (const l of this.listeners) if (l.name === 'pagehide') l.f()
    for (const l of this.listeners) listeners.delete(l)
    this.net._open = () => {}
    for (const d of this.hub.docs.values()) clearTimeout(d.keepTimer)
    clearTimeout(this.hub.timer)
    this.net.ws?.terminate()
    this.closed = true
  }
}

export const sameState = (a, b) => Buffer.compare(Buffer.from(Y.encodeStateVector(a)), Buffer.from(Y.encodeStateVector(b))) === 0
