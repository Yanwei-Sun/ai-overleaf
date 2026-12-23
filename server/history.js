// The local history of a project: a snapshot of a file for every change, with its author. Contents are stored
// once each, compressed and named by their checksum; the list of events is a plain file with one line each.

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { sha1, writeOwn } from './fsutil.js'

export class History {
  constructor (dir) {
    this.dir = dir
    this.logFile = path.join(dir, 'log.jsonl')
    this.entries = []
    this.last = new Map() // file -> checksum of its newest snapshot
    this.n = 0
    let text = ''
    try { text = fs.readFileSync(this.logFile, 'utf8') } catch {}
    for (const line of text.split('\n')) {
      if (!line) continue
      let e
      try { e = JSON.parse(line) } catch { continue }
      this._take(e)
    }
    if (text && !text.endsWith('\n')) fs.appendFileSync(this.logFile, '\n') // a crash in the middle of a line
  }

  _take (e) {
    this.n = Math.max(this.n, e.id)
    this.entries.push(e)
    if (e.aside) return
    if (e.kind === 'delete') this.last.delete(e.file)
    else if (e.kind === 'rename') { const h = this.last.get(e.from); this.last.delete(e.from); if (h) this.last.set(e.file, h) } else if (e.hash) this.last.set(e.file, e.hash)
  }

  _object (hash) { return path.join(this.dir, 'objects', hash.slice(0, 2), hash.slice(2) + '.gz') }

  put (data) {
    const b = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8')
    const hash = sha1(b)
    const file = this._object(hash)
    if (!fs.existsSync(file)) writeOwn(file, zlib.gzipSync(b, { level: 6 }))
    return hash
  }

  get (hash) {
    if (!/^[0-9a-f]{40}$/.test(hash)) throw new Error('Not a version.')
    return zlib.gunzipSync(fs.readFileSync(this._object(hash)))
  }

  text (hash) { return this.get(hash).toString('utf8') }

  /**
   * @param {{file?: string, text?: string|Buffer, author?: object, kind?: string, t?: number, from?: string,
   *   label?: string, aside?: boolean, group?: string}} o
   *   kind: base (first seen), edit, create, delete, rename, restore, label; aside: an agent's text that was not
   *   taken over completely
   */
  add ({ file, text, author, kind = 'edit', t = Date.now(), from, label, aside, group }) {
    const e = { id: this.n + 1, t, kind }
    if (file !== undefined) e.file = file
    if (from) e.from = from
    if (label) e.label = label
    if (group) e.group = group
    if (aside) e.aside = true
    if (author) e.author = { name: author.name, kind: author.kind }
    if (text !== undefined) {
      e.hash = this.put(text)
      const before = this.last.get(file)
      if (!aside && kind !== 'base' && before === e.hash) return null
      if (before) e.prev = before
    } else if (kind === 'delete' && this.last.get(file)) e.prev = this.last.get(file)
    fs.mkdirSync(this.dir, { recursive: true })
    fs.appendFileSync(this.logFile, JSON.stringify(e) + '\n', { mode: 0o600 })
    this._take(e)
    return e
  }

  setLabel (id, label) {
    const e = this.entries.find(x => x.id === id)
    if (!e) throw new Error('This version does not exist.')
    if (label) e.label = label
    else delete e.label
    writeOwn(this.logFile, this.entries.map(x => JSON.stringify(x)).join('\n') + '\n')
    return e
  }

  /** The state of the whole project right after event `id`: Map file -> checksum. */
  stateAt (id) {
    const state = new Map()
    for (const e of this.entries) {
      if (e.id > id) break
      if (e.aside) continue
      if (e.kind === 'delete') state.delete(e.file)
      else if (e.kind === 'rename') { const h = state.get(e.from); state.delete(e.from); if (h) state.set(e.file, h) } else if (e.hash) state.set(e.file, e.hash)
    }
    return state
  }

  list ({ file, before = Infinity, limit = 400 } = {}) {
    const out = []
    for (let i = this.entries.length - 1; i >= 0 && out.length < limit; i--) {
      const e = this.entries[i]
      if (e.id >= before || e.kind === 'base') continue
      if (file && e.file !== file && e.from !== file && e.kind !== 'label') continue
      out.push(e)
    }
    return out
  }
}
