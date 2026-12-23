// The diary of one open document: every change is appended to a file before anybody else hears of it, so
// that a crash loses nothing. Each record: length (4 bytes), type (1), time (8), content, checksum (4).
// If the disk is full or away, the records wait in memory (`behind`) until it takes them again.

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

export const META = 1 //    JSON: { docId, rel, form }
export const STATE = 2 //   the whole Yjs document
export const UPDATE = 3 //  who (1 byte), then a Yjs update
export const WRITE = 4 //   the present text takes the place of the file now. JSON: { old, ino }, see replaceFile
export const DISK = 5 //    somebody else's text was found in the file and merged (compressed)
export const VERSION = 6 // an earlier text of the file, after the diary was shortened (1 byte: ours or not; compressed)
export const WROTE = 7 //   the text of the last WRITE is in the file now
export const STEP = 8 //    the next earlier text, as the change from the one before (1 byte: ours or not; JSON)
const BATCH = 9 //          records that belong together: after a crash all of them are there, or none

const HEAD = 13

function frame (type, t, content) {
  const b = Buffer.allocUnsafe(HEAD + content.length + 4)
  b.writeUInt32LE(content.length, 0)
  b.writeUInt8(type, 4)
  b.writeDoubleLE(t, 5)
  b.set(content, HEAD)
  b.writeUInt32LE(zlib.crc32(b.subarray(0, HEAD + content.length)), HEAD + content.length)
  return b
}

// The whole records in `buf`. Returns where they end.
function parse (buf, out) {
  let i = 0
  while (i + HEAD + 4 <= buf.length) {
    const end = i + HEAD + buf.readUInt32LE(i)
    if (end + 4 > buf.length || zlib.crc32(buf.subarray(i, end)) !== buf.readUInt32LE(end)) break
    const type = buf.readUInt8(i + 4)
    const content = buf.subarray(i + HEAD, end)
    if (type === BATCH) parse(content, out)
    else out.push({ type, t: buf.readDoubleLE(i + 5), content })
    i = end + 4
  }
  return i
}

export const pack = s => zlib.deflateRawSync(Buffer.from(s, 'utf8'), { level: 3 })
export const unpack = b => zlib.inflateRawSync(b).toString('utf8')

export class DocLog {
  constructor (file) {
    this.file = file
    this.fd = null
    this.size = 0
    this.count = 0
    this.pending = null
    this.next = null
    this.dirty = false
    this.behind = null
  }

  /** The records of an earlier session. A last record that was cut off by a crash is dropped. */
  read () {
    let buf
    try { buf = fs.readFileSync(this.file) } catch (e) { if (e.code === 'ENOENT') return []; throw e }
    const out = []
    const i = parse(buf, out)
    if (i < buf.length) {
      try { fs.copyFileSync(this.file, this.file + '.damaged') } catch {}
      fs.truncateSync(this.file, i)
    }
    this.size = i
    this.count = out.length
    return out
  }

  _open () {
    if (this.fd === null) {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      this.fd = fs.openSync(this.file, 'a', 0o600)
    }
    return this.fd
  }

  append (type, t, content = Buffer.alloc(0)) {
    const b = frame(type, t, content)
    this.count++
    if (this.pending) this.pending.push(b)
    else this._write(b)
  }

  _write (b) {
    if (this.behind) b = Buffer.concat([this.behind, b])
    try {
      const fd = this._open()
      let done = 0
      while (done < b.length) done += fs.writeSync(fd, b, done, b.length - done)
      this.size += b.length
      this.dirty = true
      this.behind = null
    } catch (e) {
      // Half a record in the middle would hide everything behind it.
      try { fs.ftruncateSync(this.fd, this.size) } catch {}
      this.behind = b
      this.error = e
    }
  }

  /** Everything that `f` appends reaches the file in one piece. */
  batch (f) {
    if (this.pending) return f()
    this.pending = []
    this.next = []
    try { return f() } finally {
      const { pending, next } = this
      this.pending = null
      if (pending.length) this._write(pending.length > 1 ? frame(BATCH, 0, Buffer.concat(pending)) : pending[0])
      for (const g of next) g()
    }
  }

  /** Runs `g` as soon as everything that was appended is in the file. */
  after (g) { if (this.pending) this.next.push(g); else g() }

  /** Asks the disk to really store what was appended. */
  sync () {
    if (this.behind) this._write(Buffer.alloc(0))
    if (!this.dirty || this.fd === null) return Promise.resolve()
    this.dirty = false
    const { fd } = this
    return new Promise(resolve => fs.fdatasync(fd, e => { if (e && fd === this.fd) { this.error = e; this.behind ||= Buffer.alloc(0) } resolve() }))
  }

  /** Starts the diary anew with these records. */
  rewrite (records) {
    const data = Buffer.concat(records.map(r => frame(r.type, r.t, r.content || Buffer.alloc(0))))
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    const tmp = this.file + '.new'
    const fd = fs.openSync(tmp, 'w', 0o600)
    try { let done = 0; while (done < data.length) done += fs.writeSync(fd, data, done, data.length - done); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
    this.behind = null
    this.close()
    fs.renameSync(tmp, this.file)
    this.size = data.length
    this.count = records.length
  }

  close () {
    if (this.behind) this._write(Buffer.alloc(0))
    if (this.fd !== null) { try { fs.closeSync(this.fd) } catch {} this.fd = null }
  }
}
