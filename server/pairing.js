// The button on a new computer. The one from GitHub has no key in it: it shows a number, he types this number into the chat
// with his AI on this Mac (bridge/allow.mjs), and only then that browser gets the key. The number alone opens nothing, and
// what the browser waits with is a long secret of its own, which nobody else ever sees.

import crypto from 'node:crypto'

const COUNTS = 15 * 60e3 // so long a number counts
const MOST = 40 // at one time; the oldest one makes room
const MANY = 3000 // in half an hour: then somebody only tries them out, and there are no more for a while

export class Pairing {
  constructor ({ now = Date.now } = {}) { this.now = now; this.open = new Map(); this.given = new Map() }

  _end (id) { const x = this.open.get(id); this.open.delete(id); for (const f of [...(x?.waits || [])]) f() }
  _old () {
    for (const [id, x] of this.open) if (this.now() - x.t > COUNTS) this._end(id)
    for (const [code, t] of this.given) { if (this.now() - t <= 2 * COUNTS) break; this.given.delete(code) }
  }

  /** A browser that has no key: the number that it shows, and what it waits with. */
  begin (who) {
    this._old()
    if (this.given.size >= MANY) throw new Error('Too many computers ask for a number right now. Please try again in half an hour.')
    while (this.open.size >= MOST) this._end(this.open.keys().next().value)
    // A number that has made room is still on his screen, and he may say it a moment later. So nobody else gets the same one:
    // otherwise a stranger who asks for many of them could be the one that he connects.
    let code
    do code = String(crypto.randomInt(1000, 10000)); while (this.given.has(code))
    this.given.set(code, this.now())
    const id = crypto.randomBytes(24).toString('base64url')
    this.open.set(id, { code, who, t: this.now(), key: null, waits: new Set() })
    return { id, code }
  }

  /** { key } as soon as he has said the number; {} if not yet; { over } if it does not count any more. */
  wait (id, ms = 25000, closed) {
    this._old()
    const now = () => { const x = this.open.get(id); return !x ? { over: true } : x.key ? { key: x.key } : {} }
    const x = this.open.get(id)
    if (!x || x.key) return now()
    if (x.waits.size > 3) x.waits.values().next().value() // of a page that is gone
    return new Promise(resolve => {
      const end = () => { clearTimeout(timer); x.waits.delete(end); resolve(now()) }
      const timer = setTimeout(end, ms)
      timer.unref()
      x.waits.add(end)
      closed?.(end)
    })
  }

  /** He has said this number. Which browser it is, for him to read. */
  allow (code, key) {
    this._old()
    const n = String(code ?? '').replace(/\D/g, '')
    const x = n && [...this.open.values()].find(x => x.code === n)
    if (!x) throw new Error('No computer shows this number now. A number counts for 15 minutes; the box shows a new one when it is opened again.')
    x.key = key
    for (const f of [...x.waits]) f()
    return { who: x.who }
  }
}

/** "Chrome on a Mac", from what a browser says of itself. */
export function browser (agent) {
  const s = String(agent || '')
  const name = [[/\bEdg\//, 'Edge'], [/\bOPR\//, 'Opera'], [/\bFirefox\//, 'Firefox'], [/\bChrome\//, 'Chrome'], [/\bSafari\//, 'Safari']].find(([r]) => r.test(s))?.[1] || 'A browser'
  const on = [[/Windows/, 'Windows'], [/\bCrOS\b/, 'a Chromebook'], [/Mac OS X/, 'a Mac'], [/Linux/, 'Linux']].find(([r]) => r.test(s))?.[1]
  return on ? `${name} on ${on}` : name
}
