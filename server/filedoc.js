// A live document and its file on disk, kept equal in both directions.
//
// Live -> disk: about 300 ms after typing stops, at the latest after a second. The new text takes the place
// of the file in one step (two names are exchanged), and what was in the file until that instant is looked
// at once more: if an agent had just written to it, those words are merged, not lost.
// Disk -> live: whatever another program writes is merged by LiveDoc.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import * as Y from 'yjs'
import { ChangeSet } from '@codemirror/state'
import { LiveDoc, NOBODY } from './livedoc.js'
import { DocLog, META, STATE, UPDATE, WRITE, WROTE, DISK, VERSION, STEP, pack, unpack } from './doclog.js'
import { native, readText, encode, replaceFile, stamp, inodeOf } from './fsutil.js'

const KINDS = ['user', 'agent', 'sync', 'system']
const QUIET = 300 //        ms without typing before the file is written
const LATEST = 1000 //      ms after the first unsaved letter, even while typing goes on
const GONE = 800 //         ms before a file that disappeared counts as deleted
const BUSY = 600e3 //      ms at most to wait for a program that is still writing the file
const OLD = 3000 //         ms for which a replaced file is still looked at
const OLD_SLOW = 3600e3 //  the same if a program was perhaps in the middle of writing it
const FULL = new Set(['ENOSPC', 'EDQUOT'])

export const ON_DISK = { name: 'Agent', kind: 'agent' }

function replay (records) {
  let at = 0
  const live = new LiveDoc({ now: () => at })
  live.replaying = true
  let meta = null
  let open = null // text of a WRITE that was not confirmed
  let last = null // where the last WRITE left the old file, and what of others was merged since then
  for (const r of records) {
    at = r.t
    const earlier = () => ({ origin: r.content[0] ? 'live' : 'disk', t: r.t, seq: 0, old: true })
    if (r.type === META) meta = JSON.parse(r.content.toString('utf8'))
    else if (r.type === STATE) { Y.applyUpdate(live.ydoc, r.content, { author: NOBODY }); live._settle(); live.log = []; live.seq = 0; live.began = r.t } else if (r.type === VERSION) live._version(unpack(r.content.subarray(1)), earlier())
    else if (r.type === STEP) live.remember(ChangeSet.fromJSON(JSON.parse(r.content.subarray(1).toString('utf8'))), earlier())
    else if (r.type === UPDATE) live.applyUpdate(r.content.subarray(1), { author: { name: '', kind: KINDS[r.content[0]] || 'system' } })
    else if (r.type === WRITE) {
      open = { text: live.toString(), seq: live.seq }
      last = r.content.length ? { ...JSON.parse(r.content.toString('utf8')), version: live.versions.at(-1), merged: [] } : null
    } else if (r.type === WROTE && open) { live.recordWrite(open.text, open.seq); open = null } else if (r.type === DISK) { const text = unpack(r.content); live.recall(text, 'disk', r.t); last?.merged.push(text) }
  }
  live.replaying = false
  live._stale = true
  return { live, meta, open, last }
}

export class FileDoc extends EventEmitter {
  /**
   * @param {{abs: string, rel: string, logFile: string, stage: import('./fsutil.js').Stage, base?: string,
   *   baseAuthor?: object, mode?: object, now?: () => number, snapshot?: Function, watch?: boolean}} o
   *   base: the last known text of the file, if it is older than what is on disk now; baseAuthor: who changed it since;
   *   mode: { trackAgents, trackUser, trackGuests }
   */
  constructor (o) {
    super()
    this.o = o
    this.abs = o.abs
    this.rel = o.rel
    this.stage = o.stage
    this.now = o.now || (() => Date.now())
    this.log = new DocLog(o.logFile)
    this.timer = null
    this.dirtySince = 0
    this.latest = Infinity
    this.reading = null // a text on disk that may still be incomplete
    this.goneSince = 0
    this.missing = false
    this.problem = null
    this.closed = false
    this.olds = new Set()
    this.author = ON_DISK // name for changes that come from the disk
    this.hands = new Map() // the numbers under which the windows write (Yjs) -> { conn, window: the window that had it first }
    this.typed = null // who typed something since the last snapshot in the history: Map of names to authors

    let disk = null
    try { disk = readText(this.abs) } catch (e) { if (e.code !== 'ENOENT') throw e }
    const records = this.log.read()
    const known = records.length ? replay(records) : null
    if (known && known.meta) {
      this.live = known.live
      this.docId = known.meta.docId
      this.form = disk ? disk.form : known.meta.form
      if (known.open && (!disk || disk.text !== this.live.disk)) this.live.recordWrite(known.open.text, known.open.seq)
      this.live.now = this.now
    } else {
      if (!disk) throw Object.assign(new Error('This file does not exist.'), { code: 'ENOENT' })
      this.live = new LiveDoc({ now: this.now })
      this.docId = crypto.randomBytes(12).toString('hex')
      this.form = disk.form
      this.live.init(o.base ?? disk.text)
      this._startLog()
    }
    if (this.log.count - this.live.versions.length > 3000) { try { this._startLog() } catch {} } // the long one is as good
    this.live.on('update', (update, origin) => {
      const kind = KINDS.indexOf(origin && origin.author ? origin.author.kind : 'system')
      const b = Buffer.allocUnsafe(update.length + 1)
      b[0] = kind < 0 ? 3 : kind
      b.set(update, 1)
      this.log.append(UPDATE, this.now(), b)
      // Not before: if the program died in between, the window would have a change that the next start does not know,
      // finds in the file and adds once more.
      this.log.after(() => this.emit('update', update, origin))
    })
    this.live.on('text', (cs, origin) => {
      if (origin.author.kind === 'user') (this.typed ??= new Map()).set(origin.author.name, origin.author)
      this._soon(origin.external ? 40 : QUIET)
      this.emit('text', cs, origin)
    })
    this.live.on('records', () => this.emit('records'))
    Object.assign(this.live, o.mode)
    this.outside = o.baseAuthor
    this.stamp = null
    this._arm()
    if (disk) this.check() // perhaps another program is just writing it
    else this.missing = true
    if (known?.last) this._lookBack(known.last)
  }

  get text () { return this.live.toString() }
  get saved () { return !this.missing && !this.problem && this.live.toString() === this.live.disk }

  _startLog () {
    const t = this.now()
    const ours = v => Buffer.from([v.origin === 'live' ? 1 : 0])
    this.log.rewrite([
      { type: META, t, content: Buffer.from(JSON.stringify({ docId: this.docId, rel: this.rel, form: this.form })) },
      { type: STATE, t, content: Buffer.from(Y.encodeStateAsUpdate(this.live.ydoc)) },
      ...this.live.versions.map((v, i) => ({ type: i ? STEP : VERSION, t: v.t, content: Buffer.concat([ours(v), i ? Buffer.from(JSON.stringify(v.cs)) : pack(v.text)]) }))
    ])
  }

  // ---- changes -----------------------------------------------------------------------------------------

  /** An update from a browser. `origin`: { author, conn, track }. */
  apply (update, origin) { this.log.batch(() => this.live.applyUpdate(update, origin)) }
  edit (edits, origin) { this.log.batch(() => this.live.edit(edits, origin)) }
  setText (text, origin) { this.log.batch(() => this.live.setText(text, origin)) }
  dropMarks () { this.log.batch(() => this.live.dropMarks()) }

  /** An agent's text whose starting point is known. */
  mergeKnown (base, text, opts) {
    this._snapshotTyped()
    const r = this.log.batch(() => this.live.mergeKnown(base, text, opts))
    this._soon(40)
    this._snapshot(opts.author)
    return r
  }

  _snapshotTyped () {
    if (!this.typed) return
    const all = [...this.typed.values()]
    this.typed = null
    this.o.snapshot?.(this, this.live.toString(), all.length === 1 ? all[0] : { name: all.map(a => a.name).join(', '), kind: 'user', guest: true })
  }

  _snapshot (author, extra) { this.o.snapshot?.(this, this.live.toString(), author, extra) }

  // ---- live -> disk ------------------------------------------------------------------------------------

  _soon (ms) {
    if (this.closed) return
    const now = this.now()
    if (!this.dirtySince) this.dirtySince = now
    // Typing puts the next write off; but after an agent's change the file must soon show both sides.
    this.latest = Math.min(this.latest, ms < QUIET ? now + ms : this.dirtySince + LATEST)
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.flush(), Math.max(0, Math.min(ms, this.latest - now)))
  }

  _later (ms) {
    clearTimeout(this.timer)
    if (!this.closed) this.timer = setTimeout(() => this.flush(), ms)
  }

  /** Writes the live text to the file if they differ. Returns whether both are equal now. */
  flush () {
    clearTimeout(this.timer)
    this.timer = null
    this.latest = Infinity
    if (this.closed || this.missing) return false
    if (this.live.toString() === this.live.disk && !this.problem && !this.emptied) { this._isSaved(); return true }
    let seen
    try { seen = stamp(this.abs) } catch (e) { this._trouble(e); return false }
    if (seen === null) { this.check(); this._later(150); return false }
    if (seen !== this.stamp) {
      const r = this.check()
      if (r === 'wait' || r === 'gone') {
        if (this.reading?.busy && this.now() - this.reading.first > 5000) this._trouble({ code: 'BUSY' })
        else this._later(this.reading?.busy ? 250 : 50)
        return false
      }
    }
    const text = this.live.toString()
    if (text === this.live.disk && !this.emptied) { this._isSaved(); return true }
    const seq = this.live.seq
    let old
    let mine
    try {
      ;({ old, stamp: mine } = replaceFile(this.abs, encode(text, this.form), this.stage, x => this.log.append(WRITE, this.now(), Buffer.from(JSON.stringify(x)))))
    } catch (e) {
      if (e.code === 'ENOENT') { this._later(150); return false }
      this._trouble(e)
      return false
    }
    // Somebody wrote to the file after we looked? Then their words are in `old`.
    const last = this.live.disk
    let left = null
    try { left = readText(old).text } catch {}
    if (left !== last) { if (left?.trim() && this._whole(left)) this._merge(left, this.author); else left = null }
    this.log.append(WROTE, this.now())
    this.live.recordWrite(text, seq)
    this.stamp = mine
    this.emptied = false
    this._watchOld(old, [last, left], this.doubt || left === null)
    this.doubt = false
    this._arm()
    this._noProblem()
    if (this.live.toString() === text) { this._isSaved(); return true }
    this.dirtySince = 0
    this._soon(40)
    return false
  }

  _isSaved () {
    this.dirtySince = 0
    this._noProblem()
    this.emit('saved')
  }

  _noProblem () { if (this.problem) { this.problem = null; this.emit('problem', null) } }

  _trouble (e) {
    const text = FULL.has(e.code)
      ? 'The disk is full. Your text is not in the file yet.'
      : e.code === 'BUSY' ? 'Another program is still writing this file. Your text is safe, and goes to the file as soon as that program has finished.' : `The file cannot be written (${e.code || e.message}).`
    if (this.problem !== text) { this.problem = text; this.emit('problem', text) }
    this._later(2000)
  }

  // The program died while it exchanged the file, or soon after that: nobody has looked at what an agent had written to
  // the old one. Unless it is our own text, which never got its place.
  _lookBack ({ old, ino, version, merged }) {
    let s = null
    try { s = stamp(old) } catch {}
    if (s === null) return
    if (inodeOf(s) === ino) fs.rm(old, { force: true }, () => {})
    else this._watchOld(old, [version?.text, ...merged], false, true)
  }

  // A program that had the file open while we exchanged it goes on writing to the old one: merged as well. That can take
  // long, as after "slow-command > main.tex", if it is `slow`. `texts`: what we know of it.
  _watchOld (file, texts, slow, now = false) {
    const item = { file }
    const known = new Set(texts)
    const began = Date.now()
    const end = slow ? OLD_SLOW : OLD
    let before = null //  how it was when we looked last
    let still = 0 //      how many times it was the same since then
    let done = null
    const look = () => {
      let now = null
      try { now = stamp(file) } catch {}
      still = now === before ? still + 1 : 0
      before = now
      if (now !== null && now !== done) {
        try {
          const next = readText(file).text
          if (known.has(next)) done = now
          else if (next.trim() && (this._whole(next) || still >= (this._cut(next) ? 10 : 2))) {
            known.add(next)
            done = now
            const { disk } = this.live
            this._merge(next, this.author)
            // The file itself still holds our text.
            if (this.live.disk !== disk) this.log.batch(() => { this.live.recall(disk, 'disk', this.now()); this.log.append(DISK, this.now(), pack(disk)) })
            this._soon(40)
          }
        } catch {}
      }
      const age = Date.now() - began
      if (now === null || age > OLD_SLOW || (age > end && now === done)) { fs.rm(file, { force: true }, () => {}); this.olds.delete(item) } else item.timer = setTimeout(look, 1000)
    }
    this.olds.add(item)
    if (now) look(); else item.timer = setTimeout(look, 150)
  }

  // ---- disk -> live ------------------------------------------------------------------------------------

  // Watches this very file. (The project has a watcher for the whole folder; this one is faster.)
  _arm () {
    if (this.closed || this.o.watch === false) return
    this.watcher?.close()
    this.watcher = null
    try {
      this.watcher = fs.watch(this.abs, { persistent: false }, () => { this._dirtyDisk() })
      this.watcher.on('error', () => {})
      // It does not tell what happened before it started, and that is in the next round of the event loop.
      setImmediate(() => { try { if (stamp(this.abs) !== this.stamp) this._dirtyDisk() } catch {} })
    } catch {}
  }

  _dirtyDisk () {
    if (this.closed || this.checkTimer) return
    this.checkTimer = setTimeout(() => { this.checkTimer = null; if (!this.closed) this.check() }, 1)
  }

  // Does this text look like a whole file, not like one that is just being written? Whole files end like one
  // of the texts we know.
  _whole (text) {
    const versions = this.live.versions
    const end = text.slice(-16)
    for (let i = versions.length - 1; i >= 0; i--) {
      const v = versions[i]
      v.tail ??= v.doc.sliceString(Math.max(0, v.doc.length - 16))
      if (v.tail === end && (end.length === 16 || v.text === text)) return true
    }
    return false
  }

  // Does it stop somewhere in the middle of the text we know?
  _cut (text) {
    if (!text.trim()) return true
    const known = this.live.disk || ''
    if (text.length >= known.length) return false
    const at = known.lastIndexOf(text.slice(-40))
    return at >= 0 && at + 40 < known.length - 4
  }

  // Does another program still have the file open for writing? It takes a moment to look through all processes: this is
  // the answer to the last question, and "yes" as long as there is none.
  _busy () {
    const q = this.reading
    if (!native?.writers || this.now() - q.first > BUSY) return false
    if (!q.asked) {
      const { stamp } = q
      q.asked = true
      native.writers(this.abs).then(n => { q.asked = false; if (q.stamp === stamp) q.busy = n > 0 })
    }
    return q.busy !== false
  }

  /** Compares the file with what we know and merges what is new. */
  check (force = false) {
    if (this.closed) return 'closed'
    clearTimeout(this.recheck)
    const again = ms => { this.recheck = setTimeout(() => this.check(), ms) }
    let seen
    try { seen = stamp(this.abs) } catch (e) { this._trouble(e); return 'wait' }
    if (seen === null) {
      this.reading = null
      if (this.missing) return 'gone'
      if (!this.goneSince) this.goneSince = this.now()
      if (this.now() - this.goneSince < GONE) { again(60); return 'wait' }
      this.missing = true
      this.emit('missing', true)
      return 'gone'
    }
    this.goneSince = 0
    if (this.missing) { this.missing = false; this.stamp = null; this.emit('missing', false) }
    if (seen === this.stamp) { this.reading = null; return 'same' }
    let r
    try { r = readText(this.abs) } catch (e) {
      if (e.code === 'ENOENT') { again(60); return 'wait' }
      if (e.code === 'TOOBIG') { this.problem = e.message; this.emit('problem', e.message); return 'wait' }
      this._trouble(e)
      return 'wait'
    }
    if (r.text !== this.live.disk) {
      if (!force && !this._whole(r.text)) {
        // Perhaps the program is still writing: wait until nothing changes any more, but not for long; longer
        // if the text stops in the middle.
        const now = this.now()
        if (!this.reading) this.reading = { stamp: r.stamp, since: now, first: now }
        else if (this.reading.stamp !== r.stamp) Object.assign(this.reading, { stamp: r.stamp, since: now, busy: undefined })
        const still = now - this.reading.since
        if ((this._cut(r.text) ? still < 1500 : still < 60 && now - this.reading.first < 250) || this._busy()) { again(this.reading.busy ? 250 : 25); return 'wait' }
        this.doubt = this.reading.busy !== false // perhaps more will come
      }
      this.reading = null
      // A program stopped between emptying the file and filling it. Nobody wants an empty paper: the text goes back.
      if (!force && !r.text.trim() && this.live.disk.trim()) {
        this.stamp = r.stamp
        this.emptied = true
        this.emit('emptied')
        this._soon(40)
        return 'merged'
      }
      this._merge(r.text, this.outside || this.author)
    }
    this.outside = null
    this.reading = null
    this.emptied = false
    this.form = r.form
    this.stamp = r.stamp
    this._arm()
    if (this.live.toString() !== this.live.disk) this._soon(40)
    else this._isSaved()
    return 'merged'
  }

  _merge (text, author) {
    this._snapshotTyped()
    const before = this.live.toString()
    let r = null
    try {
      this.log.batch(() => {
        try { r = this.live.mergeExternal(text, { author, t: this.now() }) } finally { this.log.append(DISK, this.now(), pack(text)) }
      })
    } catch (e) {
      // Never let a mistake in here cost him anything: his text stays, the other text goes to the history.
      if (this.live.disk !== text) this.live.recall(text, 'disk', this.now())
      this.o.snapshot?.(this, text, author, { aside: true })
      this.emit('failure', e)
      return null
    }
    const after = this.live.toString()
    if (r.suggestions || r.kept) this.o.snapshot?.(this, text, author, { aside: true })
    if (after !== before) this._snapshot(author)
    this.emit('external', { ...r, changed: after !== before })
    return r
  }

  /** The file was deleted: writes it again. */
  restore (author) {
    if (fs.existsSync(this.abs)) { this.check(); return } // it is back already
    fs.mkdirSync(path.dirname(this.abs), { recursive: true })
    const text = this.live.toString()
    this.log.append(WRITE, this.now())
    fs.writeFileSync(this.abs, encode(text, this.form), { flag: 'wx' })
    this.log.append(WROTE, this.now())
    this.live.recordWrite(text)
    this.missing = false
    this.goneSince = 0
    this.stamp = null
    this._arm()
    this.emit('missing', false, author)
    this.check()
  }

  /** The file has a new name (renamed by him or by somebody else). */
  moved (abs, rel, logFile) {
    this.abs = abs
    this.rel = rel
    this.missing = false
    this.goneSince = 0
    this.log.close()
    fs.mkdirSync(path.dirname(logFile), { recursive: true })
    try { fs.renameSync(this.log.file, logFile) } catch {}
    this.log.file = logFile
    this.stamp = null
    this._arm()
    this.check()
  }

  /** The diary really reaches the disk. If it cannot be written, he is told once. */
  sync () {
    // The disk was away, such as an external one without its cable: the last records may be lost with it. So as soon
    // as it is back, the diary is written anew from what is in memory.
    if (this.log.behind && !FULL.has(this.log.error.code) && fs.existsSync(path.dirname(this.log.file))) { try { this._startLog() } catch {} }
    const { behind } = this.log
    if (!!behind !== !!this.told) { this.told = !!behind; if (behind) this.emit('trouble', this.log.error) }
    return this.log.sync()
  }

  close () {
    if (this.closed) return
    this.flush()
    this._snapshotTyped()
    this.closed = true
    for (const t of [this.timer, this.recheck, this.checkTimer]) clearTimeout(t)
    this.watcher?.close()
    for (const o of this.olds) { clearTimeout(o.timer); fs.rmSync(o.file, { force: true }) }
    this.olds.clear()
    if (this.log.count - this.live.versions.length > 200) { try { this._startLog() } catch {} }
    this.log.close()
    this.live.destroy()
    this.removeAllListeners()
  }
}
