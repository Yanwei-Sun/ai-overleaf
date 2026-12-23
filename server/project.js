// One open project: its files, the live documents, the index of labels and references, comments, trash,
// and the local history. Everything that happens is announced with emit('event', name, data).

import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { EventEmitter } from 'node:events'
import chokidar from 'chokidar'
import { FileDoc, ON_DISK } from './filedoc.js'
import { History } from './history.js'
import { inside, checkName, checkGuestName, isTextFile, kindOf, readText, decode, move, writeOwn, readJson, sha1, slash, stamp, inodeOf, PathError } from './fsutil.js'
import { indexTex, parseBib, documentFiles, countWords } from '../shared/latexindex.js'
import { newId, relRange, absRange } from '../shared/review.js'
import { acting } from './access.js'

const MAX_FILES = 6000
// Hidden files are nobody's paper: they hold settings, and sometimes keys.
const SKIP_DIR = /^(\..*|node_modules|__pycache__|venv)$/
const SKIP_FILE = /^(\.(?!latexmkrc$).*|Icon\r|.*~|#.*#|.*\.sw[a-p]|.*\.tmp\.[\w.]+)$/
const OUTSIDE = { name: 'Outside', kind: 'agent' } // changed while the project was closed

const depth = f => f.split('/').length
const room = vm.createContext({ f: null })
const go = new vm.Script('f()')
const who = a => ({ name: a.name, kind: a.kind, ...(a.guest ? { guest: true } : {}) })

// Milliseconds that the processor has worked for this thread: on a busy Mac the clock says little about a text.
const processor = () => { if (!process.threadCpuUsage) return performance.now(); const { user, system } = process.threadCpuUsage(); return (user + system) / 1000 }

export class Project extends EventEmitter {
  constructor ({ root, dir, stage, settings }) {
    super()
    this.root = fs.realpathSync.native(root)
    if (!fs.statSync(this.root).isDirectory()) throw new PathError('This is not a folder.')
    this.dir = dir
    this.stage = stage
    this.settings = settings
    this.docs = new Map()
    this.rest = new Set() // files whose document of the last session is not open yet
    this.files = new Map()
    this.index = {}
    this.theorems = {}
    this.aux = {}
    this.timers = new Map()
    this.slow = new Map() // texts that take long to read -> { at: when it is their turn again, tries: how often they were not read in time }
    this.selection = null
    this.aside = new Map() // name that an open file had until another program renamed it -> { rel: its new name, t }
    this.closed = false
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    this.conf = { title: null, main: null, trackAgents: true, trackMe: false, trackGuests: true, autoCompile: false, tabs: [], active: null, colours: {}, ...readJson(path.join(dir, 'project.json'), {}), root: this.root }
    this.history = new History(path.join(dir, 'history'))
    this.comments = this._readComments()
    this.scan()
    if (!this.conf.main || !this.files.has(this.conf.main)) this.conf.main = this._findMain()
    this._baseline()
    this._reindexAll()
    this._openRest()
    this._watch()
    this.tick = setInterval(() => this._tick(), 1000)
    this.saveConf()
  }

  say (name, data) { if (!this.closed) this.emit('event', name, data) }
  get name () { return this.conf.title || path.basename(this.root) }
  get owner () { return { name: this.settings.name || 'You', kind: 'user' } }
  /** Whoever is doing something in a window at the moment: he, or a guest who came with a link. */
  get me () { return acting.getStore() || this.owner }

  saveConf () { writeOwn(path.join(this.dir, 'project.json'), JSON.stringify(this.conf, null, 1)) }

  set (o) {
    const { main } = this.conf
    for (const k of ['title', 'main', 'trackAgents', 'trackMe', 'trackGuests', 'autoCompile', 'tabs', 'active']) if (k in o) this.conf[k] = o[k]
    if ('trackAgents' in o || 'trackMe' in o || 'trackGuests' in o) for (const d of this.docs.values()) Object.assign(d.live, this._mode())
    if (this.conf.main !== main) this.compiler?.mainChanged()
    this.saveConf()
    this.say('conf', this.publicConf())
  }

  publicConf () { const { root, ...c } = this.conf; return c }
  _mode () { return { trackAgents: this.conf.trackAgents, trackUser: this.conf.trackMe, trackGuests: this.conf.trackGuests } }

  // ---- files -------------------------------------------------------------------------------------------

  abs (rel) {
    if (this.me.guest) this._shown(rel)
    return inside(this.root, rel)
  }

  // A guest sees the files of the tree and no others.
  _shown (rel) { if (typeof rel !== 'string' || rel.split('/').some(d => d.startsWith('.') && d !== '.' || SKIP_DIR.test(d) && d !== '.')) throw new PathError('This file does not exist.') }

  scan () {
    const files = new Map()
    let n = 0
    this.tooMany = false
    const walk = (dir, prefix) => {
      let list
      try { list = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
      for (const d of list) {
        const rel = prefix + d.name
        let isDir = d.isDirectory()
        if (d.isSymbolicLink()) {
          // Links that stay inside the project are shown as what they point to, except folders (no loops).
          try { const abs = inside(this.root, rel); if (fs.statSync(abs).isDirectory()) continue; isDir = false } catch { continue }
        } else if (!isDir && !d.isFile()) continue
        if (isDir ? SKIP_DIR.test(d.name) : SKIP_FILE.test(d.name)) continue
        if (++n > MAX_FILES) { this.tooMany = true; return }
        if (isDir) { files.set(rel, { type: 'dir' }); walk(path.join(dir, d.name), rel + '/') } else files.set(rel, { type: 'file', kind: kindOf(d.name) })
        if (this.tooMany) return
      }
    }
    walk(this.root, '')
    this.files = files
    return files
  }

  tree () { return { files: [...this.files].map(([path, f]) => ({ path, ...f })), tooMany: this.tooMany } }

  _treeSoon () {
    this._once('tree', 120, () => {
      const before = JSON.stringify([...this.files.keys()].sort())
      this.scan()
      if (JSON.stringify([...this.files.keys()].sort()) !== before) this.say('tree', this.tree())
    })
  }

  _once (key, ms, f) {
    clearTimeout(this.timers.get(key))
    this.timers.set(key, setTimeout(() => { this.timers.delete(key); if (!this.closed) f() }, ms))
  }

  exists (rel) { const f = this.files.get(rel); return !!f && f.type === 'file' }
  textFiles () { return [...this.files].filter(([, f]) => f.type === 'file' && f.kind === 'text').map(([p]) => p) }

  _findMain () {
    const c = []
    for (const rel of this.textFiles()) {
      if (!rel.endsWith('.tex')) continue
      let text
      try { text = readText(this.abs(rel)).text } catch { continue }
      if (!/^[^%\n]*\\documentclass/m.test(text) || !text.includes('\\begin{document}')) continue
      c.push({ rel, score: depth(rel) * 10 + (/(^|\/)main\.tex$/.test(rel) ? 0 : 5) + (/standalone/.test(text.slice(0, 2000)) ? 50 : 0) })
    }
    c.sort((a, b) => a.score - b.score || a.rel.localeCompare(b.rel))
    return c.length ? c[0].rel : null
  }

  // ---- what changed while the project was closed -----------------------------------------------------------

  _baseline () {
    const loaded = readJson(path.join(this.dir, 'stamps.json'), {})
    this.stamps = {}
    const group = 'open-' + Date.now()
    for (const rel of this.textFiles()) {
      let s
      try { s = stamp(this.abs(rel)) } catch { continue }
      this.stamps[rel] = s
      const known = this.history.last.get(rel)
      if (known && loaded[rel] === s) continue
      let text
      try { text = readText(this.abs(rel)).text } catch { continue }
      if (!known) { this.history.add({ file: rel, text, kind: 'base', group }); continue }
      if (sha1(text) === known) continue
      if (this._logExists(rel)) this.doc(rel, OUTSIDE)
      else { try { this._open(rel, { base: this.history.text(known), baseAuthor: OUTSIDE }) } catch {} }
    }
    for (const rel of [...this.history.last.keys()]) if (!this.files.has(rel)) this.history.add({ file: rel, kind: 'delete', author: OUTSIDE })
    this._saveStamps()
  }

  // Documents of the last session may still have changes to review, and after a crash his last second is only in their
  // diaries. They are opened one after the other, or at once when somebody needs the text.
  _openRest () {
    for (const rel of this.textFiles()) if (!this.docs.has(rel) && this._logExists(rel)) this.rest.add(rel)
    const next = () => {
      if (this.closed || !this.rest.size) return
      this._openNow(this.rest.values().next().value)
      setImmediate(next)
    }
    setTimeout(next, 300)
  }

  _openNow (rel) { if (this.rest.delete(rel) && this.exists(rel)) { try { this.doc(rel) } catch {} } }

  _saveStamps () { try { writeOwn(path.join(this.dir, 'stamps.json'), JSON.stringify(this.stamps)) } catch {} } // it only saves time at the next start

  _watch () {
    this.watcher = chokidar.watch(this.root, {
      ignoreInitial: true,
      followSymlinks: false,
      ignored: p => { if (p === this.root) return false; const n = path.basename(p); return SKIP_DIR.test(n) || SKIP_FILE.test(n) }
    })
    this.watcher.on('all', (ev, p) => {
      if (this.closed) return
      const rel = slash(path.relative(this.root, p))
      if (!rel || rel.startsWith('..')) return
      if (ev === 'change') this._changed(rel)
      else { this._treeSoon(); if (ev === 'add') this._once('new ' + rel, 150, () => this._changed(rel, true)); else if (ev === 'unlink') this._once('gone ' + rel, 1200, () => { if (!this.docs.has(rel) && !fs.existsSync(p)) this._deleted(rel) }) }
    })
    this.watcher.on('error', () => {})
    this.ready = new Promise(resolve => this.watcher.once('ready', resolve))
  }

  // The watcher can miss something: compare the open files once a second.
  _tick () {
    for (const doc of this.docs.values()) {
      try { const s = stamp(doc.abs); if (s !== doc.stamp) doc.check() } catch {}
      doc.sync()
    }
  }

  // A file changed on disk, by us or by somebody else.
  _changed (rel, isNew) {
    const doc = this.docs.get(rel)
    if (doc) { doc.check(); return }
    let abs
    try { abs = this.abs(rel); if (!fs.statSync(abs).isFile()) return } catch { return }
    if (!isTextFile(abs)) { this.say('file', { path: rel }); return }
    if (!this.files.has(rel)) this._treeSoon()
    const known = this.history.last.get(rel)
    let text
    try { text = readText(abs).text } catch { return }
    if (known && sha1(text) === known) return
    if (this._back(rel, text)) return
    if (known) {
      // Followed as a live document from now on, so that he can see and undo what was changed.
      try { this._open(rel, { base: this.history.text(known) }) } catch (e) { this._noHistory(rel, e) }
      return
    }
    if (this._formerly(rel, abs)) return
    this._note({ file: rel, text, author: ON_DISK, kind: 'create' })
    this._indexSoon(rel)
    this.say('history', {})
  }

  _follow (old, rel) {
    this._renamed(old, rel, ON_DISK)
    this._commentsSoon()
    try { this.saveConf() } catch {}
    this.say('conf', this.publicConf())
    this.say('history', {})
    this._treeSoon()
  }

  // Did a program put an open file aside under another name, and is this its new version under the old name? Then the
  // window goes on with this one. It must have most of the words, or it is something else.
  _back (rel, text) {
    const to = this.aside.get(rel)
    const d = to && Date.now() - to.t < 600e3 && this.docs.get(to.rel)
    if (!d) return false
    const words = s => new Set(s.match(/\p{L}{5,}/gu))
    const there = words(text)
    const his = [...words(d.text)]
    if (his.filter(w => there.has(w)).length < his.length / 2) return false
    this.aside.delete(rel)
    this._follow(to.rel, rel)
    this._changed(to.rel) // a file of its own from now on
    return true
  }

  // A file has a new name: for its document, its history, and everything that knows it by its name.
  _renamed (from, to, author) {
    const d = this.docs.get(from)
    if (d) { this.docs.delete(from); this.docs.set(to, d); d.moved(this.abs(to), to, this._logFile(to)) } else { try { if (this._logExists(from)) fs.renameSync(this._logFile(from), this._logFile(to)) } catch {} }
    if (this.history.last.has(from)) this._note({ file: to, from, kind: 'rename', author })
    if (this.index[from]) { delete this.index[from]; this.say('index', { [from]: null }) }
    this._indexSoon(to)
    for (const c of this.comments) if (c.file === from) c.file = to
    if (this.conf.main === from) this.conf.main = to
    this.conf.tabs = this.conf.tabs.map(t => t === from ? to : t)
    if (this.conf.active === from) this.conf.active = to
    this.say('renamed', { from, to })
  }

  // A program deleted a file. Its document stays: the window may show it, and the file may come back.
  _deleted (rel) {
    if (!fs.existsSync(this.root)) return // the whole folder is away, perhaps with its disk
    if (this.history.last.has(rel)) { this._note({ file: rel, kind: 'delete', author: ON_DISK }); this.say('history', {}) }
    if (this.index[rel]) { delete this.index[rel]; this.say('index', { [rel]: null }) }
  }

  // ---- live documents ----------------------------------------------------------------------------------------

  _logFile (rel) { return path.join(this.dir, 'docs', `${sha1(rel).slice(0, 16)}-${path.basename(rel).replace(/[^\w.-]/g, '_').slice(-40)}.log`) }
  _logExists (rel) { return fs.existsSync(this._logFile(rel)) }

  /** The live document of a text file; opened when needed. */
  doc (rel, author) {
    if (this.me.guest && !this.exists(rel)) throw new PathError('This file does not exist.')
    const d = this.docs.get(rel)
    if (d) return d
    const abs = this.abs(rel)
    const real = slash(path.relative(this.root, abs))
    if (real !== rel && this.docs.has(real)) return this.docs.get(real)
    if (!isTextFile(abs)) throw new PathError('This is not a text file.')
    // An open file that was renamed a moment ago, and the watcher has not told yet (`mv a.tex b.tex`, then an edit of b.tex).
    if (this._formerly(real, abs)) return this.docs.get(real)
    return this._open(real, author ? { baseAuthor: author } : {})
  }

  // Is this an open file under a new name? Then its document goes on with it.
  _formerly (rel, abs) {
    if (!this.docs.size) return false
    const ino = inodeOf(stamp(abs))
    for (const [old, d] of this.docs) {
      if (d.stamp && ino === inodeOf(d.stamp) && !fs.existsSync(d.abs)) { this.aside.set(old, { rel, t: Date.now() }); this._follow(old, rel); return true }
    }
    return false
  }

  _open (rel, extra = {}) {
    const doc = new FileDoc({
      abs: this.abs(rel),
      rel,
      logFile: this._logFile(rel),
      stage: this.stage,
      snapshot: (d, text, author, x) => this._snapshot(d, text, author, x),
      mode: this._mode(),
      ...extra
    })
    this.docs.set(rel, doc)
    doc.on('text', (cs, origin) => {
      this._indexSoon(doc.rel)
      if (origin.author.kind === 'user') this._once('typed ' + doc.rel, 10000, () => { doc._snapshotTyped() })
      if (doc.live.anchors.size) this._commentsSoon()
      this.emit('typed', doc, origin)
    })
    doc.on('records', () => this._pendingSoon())
    doc.on('missing', (m, author) => {
      this.say('missing', { file: doc.rel, missing: m })
      this._pendingSoon()
      doc._snapshotTyped() // his newest words come before the event itself
      if (m) return this._deleted(doc.rel)
      this._snapshot(doc, doc.text, author || ON_DISK)
      this._indexSoon(doc.rel)
    })
    doc.on('problem', text => this.say('problem', { file: doc.rel, text }))
    doc.on('saved', () => { this.stamps[doc.rel] = doc.stamp; this._once('stamps', 3000, () => this._saveStamps()); this.say('saved', { file: doc.rel }) })
    doc.on('emptied', () => this.say('trouble', { file: doc.rel, text: 'A program emptied this file. Your text has been put back.' }))
    doc.on('trouble', e => this.say('trouble', { file: doc.rel, text: e.code === 'ENOSPC' || e.code === 'EDQUOT' ? 'The disk with the safety copies of LaTeX Live is full. Please make room.' : `The safety copy cannot be written (${e.code || e.message}).` }))
    doc.on('external', r => { if (r.suggestions) this.say('suggestions', { file: doc.rel, n: r.suggestions }) })
    doc.on('failure', e => { console.error(e); this.say('trouble', { file: doc.rel, text: 'A change on disk could not be merged. Your text is unchanged; the other version is in the history.' }) })
    this._anchor(doc)
    this._indexSoon(rel)
    if (doc.live.records.size) this._pendingSoon()
    this.emit('doc', doc)
    return doc
  }

  _snapshot (doc, text, author, x = {}) {
    const last = this.history.last.get(doc.rel)
    if (this._note({ file: doc.rel, text, author: author || this.me, kind: last ? 'edit' : 'create', ...x })) this.say('history', {})
  }

  // An event for the history. If it cannot be written, everything else goes on.
  _note (o) { try { const e = this.history.add(o); this.noHistory = false; return e } catch (e) { this._noHistory(o.file, e) } }

  // He is told once, not every time.
  _noHistory (file, e) {
    if (!this.noHistory) this.say('trouble', { file, text: `The history cannot be used (${e.code || e.message}).` })
    this.noHistory = true
  }

  _pendingSoon () { this._once('pending', 60, () => this.say('pending', this.pending())) }
  /** How many changes wait for his decision, for every file. */
  pending () {
    const out = {}
    for (const [rel, d] of this.docs) {
      if (!d.live.records.size || d.missing) continue
      out[rel] = d.live.records.size
      d.live.records.forEach(r => { if (r.author) this.colour(r.author) })
    }
    return out
  }

  /** Every author has a colour of their own in this project; the first agent gets the first one (blue). */
  colour (author) {
    if (author.kind === 'user' && !author.guest && author.name === this.owner.name && !author.shown) return
    if (Object.hasOwn(this.conf.colours, author.name)) return
    this.conf.colours[author.name] = Object.keys(this.conf.colours).length
    try { this.saveConf() } catch {}
    this.say('conf', this.publicConf())
  }

  text (rel) { this._openNow(rel); const d = this.docs.get(rel); return d ? d.text : readText(this.abs(rel)).text }

  flushAll () {
    for (const rel of this.rest) this._openNow(rel)
    let ok = true
    for (const d of this.docs.values()) if (!d.flush() && !d.missing) ok = false
    return ok
  }

  // ---- index of labels, references, sections, bibliography -------------------------------------------------------

  _indexSoon (rel, after = 160) {
    if (/\.(tex|bib|sty|cls|ltx|bbl)$/i.test(rel)) this._once('index ' + rel, after, () => { if (this._indexFile(rel)) this._reindexAll(); this.say('index', { [rel]: this.index[rel] || null }) })
  }

  // Returns true if the file defines other theorem environments than before.
  _indexFile (rel) {
    let text
    try { text = this.text(rel) } catch { delete this.index[rel]; this.slow.delete(rel); return false }
    const bib = /\.bib$/i.test(rel)
    const none = () => bib ? { bib: [] } : indexTex('')
    // Some texts take very long, by mistake or on purpose (thousands of open brackets). The program has more to do than this: it
    // stops after a second, and all the slow texts together get a twentieth of its time. When the Mac itself is busy, an ordinary
    // text is not read in time either: every new try may take twice as long, and what is known of the text stays until then.
    const { at = 0, tries = 0 } = this.slow.get(rel) || {}
    const wait = at - Date.now()
    if (wait > 0) { this.index[rel] ??= none(); this._indexSoon(rel, wait); return false }
    const t = performance.now()
    const work = processor()
    let i = null
    try { i = Project.limited(() => bib ? { bib: parseBib(text) } : indexTex(text, this.theorems), Math.min(2000, Math.max(50, 1000 / (1 + this.slow.size)) * 2 ** tries)) } catch {}
    const ms = i ? processor() - work : performance.now() - t
    if (!i || ms > 150) this.slow.set(rel, { at: Date.now() + 20 * ms * (1 + this.slow.size), tries: i ? tries : Math.min(tries + 1, 6) }); else this.slow.delete(rel)
    if (!i) { this.index[rel] ??= none(); this._indexSoon(rel, 20 * ms * this.slow.size + 10); return false }
    this.index[rel] = i
    if (bib) return false
    let news = false
    for (const [k, v] of Object.entries(i.theorems)) if (this.theorems[k] !== v) { this.theorems[k] = v; news = true }
    return news
  }

  _reindexAll () {
    const files = this.textFiles().filter(f => /\.(tex|bib|sty|cls|ltx)$/i.test(f))
    const t = performance.now()
    let news = false
    let later = 0
    const read = f => { if (performance.now() - t < 3000) news = this._indexFile(f) || news; else this._indexSoon(f, 300 * ++later) }
    files.forEach(read)
    if (news) files.filter(f => !/\.bib$/i.test(f)).forEach(read)
    this.say('index', this.index)
  }

  documentOrder () { return this.conf.main ? documentFiles(this.conf.main, this.index, f => this.exists(f)) : [] }

  wordCount () {
    const total = { text: 0, headers: 0, outside: 0, inline: 0, display: 0 }
    const files = this.documentOrder()
    for (const f of files) { const text = this.text(f); const c = this._limited(() => countWords(text)); for (const k in total) total[k] += c[k] }
    return { ...total, files: files.length }
  }

  // ---- what he does with files ------------------------------------------------------------------------------------

  // The place of the entry itself: a link is renamed or deleted, never the file that it points to.
  _entry (rel) { return path.join(this.abs(path.posix.dirname(rel)), path.posix.basename(rel)) }

  _checkName (rel, folder) {
    if (typeof rel !== 'string') throw new PathError('This name cannot be used.')
    for (const part of rel.split('/')) checkName(part)
    if (!this.me.guest) return
    checkGuestName(rel, folder)
    if (this.files.size > 2000) throw new PathError('This paper has too many files.')
  }

  createFile (rel, content = '', author = this.me) {
    this._checkName(rel)
    const abs = this.abs(rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content, { flag: 'wx' })
    this.files.set(rel, { type: 'file', kind: kindOf(path.basename(rel)) })
    if (isTextFile(abs)) {
      const { text } = readText(abs)
      if (author.guest && text) {
        // Everything in a guest's file is a change of his, as if he had typed it.
        fs.writeFileSync(abs, '')
        this._note({ file: rel, text: '', author, kind: 'create' })
        const d = this.doc(rel)
        d.edit([{ from: 0, to: 0, insert: text }], { author })
        d.flush()
        d._snapshot(author)
      } else this._note({ file: rel, text, author, kind: 'create' })
      this._indexSoon(rel)
    }
    this.scan()
    this.say('tree', this.tree())
    this.say('history', {})
    return rel
  }

  createFolder (rel) {
    this._checkName(rel, true)
    fs.mkdirSync(this.abs(rel), { recursive: false })
    this.scan()
    this.say('tree', this.tree())
  }

  /** Puts uploaded bytes into the project. An existing file is replaced only if he said so; a text file becomes a tracked-free edit. */
  upload (rel, data, overwrite) {
    this._checkName(rel)
    const abs = this.abs(rel)
    if (fs.existsSync(abs)) {
      if (!overwrite) throw Object.assign(new Error('A file with this name exists.'), { code: 'EXISTS' })
      if (fs.statSync(abs).isDirectory()) throw new PathError('A folder has this name.')
      this._toTrash(rel, true)
      if (isTextFile(abs)) { const d = this.doc(rel); d._snapshotTyped(); d.setText(decode(data).text, { author: this.me, ...(this.me.guest ? {} : { track: false }) }); d.flush(); d._snapshot(this.me); return rel }
      fs.writeFileSync(abs, data)
      this.say('file', { path: rel })
      return rel
    }
    return this.createFile(rel, data)
  }

  rename (from, to) {
    this._checkName(to, this.files.get(from)?.type !== 'file')
    if (from === to) return
    const a = this._entry(from)
    const b = this._entry(to)
    if (!this.files.has(from)) throw new PathError('This file does not exist.')
    if (to.startsWith(from + '/')) throw new PathError('A folder cannot be moved into itself.')
    // On a Mac "Main.tex" and "main.tex" are the same file: only then may the new name exist.
    const there = fs.lstatSync(b, { throwIfNoEntry: false })
    if (there && there.ino !== fs.lstatSync(a).ino) throw Object.assign(new Error('A file with this name exists.'), { code: 'EXISTS' })
    this.flushAll()
    fs.mkdirSync(path.dirname(b), { recursive: true })
    fs.renameSync(a, b)
    const moved = [...this.files].filter(([p, f]) => f.type === 'file' && (p === from || p.startsWith(from + '/'))).map(([p]) => p)
    for (const p of moved) this._renamed(p, to + p.slice(from.length), this.me)
    this._commentsSoon()
    this.scan()
    this.say('tree', this.tree())
    this.say('conf', this.publicConf())
    this.say('history', {})
    this.saveConf()
  }

  _toTrash (rel, copy = false) {
    const abs = copy ? this.abs(rel) : this._entry(rel)
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    const dir = path.join(this.dir, 'trash', id)
    fs.mkdirSync(dir, { recursive: true })
    const dest = path.join(dir, 'item')
    if (copy) fs.copyFileSync(abs, dest)
    else move(abs, dest)
    writeOwn(path.join(dir, 'meta.json'), JSON.stringify({ rel, t: Date.now(), dir: fs.lstatSync(dest).isDirectory(), replaced: copy || undefined }))
    return id
  }

  remove (rel) {
    if (!this.files.has(rel)) throw new PathError('This file does not exist.')
    const files = [...this.files].filter(([p, f]) => f.type === 'file' && (p === rel || p.startsWith(rel + '/'))).map(([p]) => p)
    for (const p of files) { this.docs.get(p)?.flush(); this._keepComments(p) }
    const id = this._toTrash(rel) // if this fails, nothing has happened yet
    for (const p of files) {
      const d = this.docs.get(p)
      if (d) { d.close(); this.docs.delete(p); this.emit('closed', d) }
      try { fs.rmSync(this._logFile(p), { force: true }) } catch {}
      if (this.history.last.has(p)) this._note({ file: p, kind: 'delete', author: this.me })
      if (this.index[p]) { delete this.index[p]; this.say('index', { [p]: null }) }
    }
    this.conf.tabs = this.conf.tabs.filter(t => !files.includes(t))
    if (files.includes(this.conf.active)) this.conf.active = null
    this.scan()
    this.say('tree', this.tree())
    this.say('removed', { path: rel, files })
    this._pendingSoon()
    this.say('history', {})
    this.saveConf()
    return id
  }

  trash () {
    const dir = path.join(this.dir, 'trash')
    let ids = []
    try { ids = fs.readdirSync(dir) } catch {}
    return ids.map(id => ({ id, ...readJson(path.join(dir, id, 'meta.json'), null) })).filter(x => x.rel).sort((a, b) => b.t - a.t)
  }

  restoreTrash (id) {
    if (!/^[\w-]+$/.test(id)) throw new PathError('Not in the trash.')
    const dir = path.join(this.dir, 'trash', id)
    const meta = readJson(path.join(dir, 'meta.json'), null)
    if (!meta) throw new PathError('Not in the trash.')
    let rel = meta.rel
    for (let n = 2; fs.existsSync(this.abs(rel)); n++) rel = meta.rel.replace(/(\.[^./]*)?$/, m => ` (${n})${m}`)
    const abs = this.abs(rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    move(path.join(dir, 'item'), abs)
    fs.rmSync(dir, { recursive: true, force: true })
    this.scan()
    for (const p of this.textFiles()) if (p === rel || p.startsWith(rel + '/')) { try { this.history.add({ file: p, text: readText(this.abs(p)).text, author: this.me, kind: 'create' }) } catch {} this._indexSoon(p) }
    this.say('tree', this.tree())
    this.say('history', {})
    return rel
  }

  // ---- search in all files --------------------------------------------------------------------------------------------

  static pattern ({ query, regexp, caseSensitive, wholeWord }) {
    let src = regexp ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (wholeWord) src = `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])`
    return new RegExp(src, 'gmu' + (caseSensitive ? '' : 'i'))
  }

  // A regular expression can take hours: after three seconds it is stopped.
  static limited (f, timeout) {
    room.f = f
    try { return go.runInContext(room, { timeout }) } catch (e) {
      throw e.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' ? new Error('This takes too long. In a search, use a simpler expression.') : e
    }
  }

  search (o, max) { return this._limited(() => this._search(o, max)) }

  // An expression of a guest must not hold up everybody else.
  _limited (f) { return Project.limited(f, this.me.guest ? 1000 : 3000) }

  _search (o, max = 2000) {
    if (!o.query) return { files: [], total: 0 }
    const re = Project.pattern(o)
    const files = []
    let total = 0
    for (const rel of this.textFiles().sort((a, b) => a.localeCompare(b))) {
      let text
      try { text = this.text(rel) } catch { continue }
      const hits = []
      re.lastIndex = 0
      for (let m; (m = re.exec(text));) {
        if (!m[0]) { re.lastIndex++; continue }
        const from = m.index
        const bol = text.lastIndexOf('\n', from - 1) + 1
        let eol = text.indexOf('\n', from + m[0].length)
        if (eol < 0) eol = text.length
        const a = Math.max(bol, from - 40)
        hits.push({ from, to: from + m[0].length, line: 0, before: text.slice(a, from), match: m[0].slice(0, 200), after: text.slice(from + m[0].length, Math.min(eol, from + m[0].length + 120)) })
        if (++total >= max) break
      }
      let line = 1
      let at = 0
      for (const h of hits) { for (let i = text.indexOf('\n', at); i >= 0 && i < h.from; i = text.indexOf('\n', at)) { line++; at = i + 1 } h.line = line }
      if (hits.length) files.push({ file: rel, hits })
      if (total >= max) break
    }
    return { files, total, more: total >= max }
  }

  replaceAll (o, replacement, only) {
    if (this.me.guest && String(replacement).length > 2000) throw new Error('This text is too long.')
    const re = Project.pattern(o)
    const edits = rel => this._limited(() => {
      const text = this.text(rel)
      const out = []
      re.lastIndex = 0
      for (let m; (m = re.exec(text));) {
        if (!m[0]) { re.lastIndex++; continue }
        const insert = o.regexp ? replacement.replace(/\$(\$|&|\d{1,2})|\\(n|t|\\)/g, (x, d, e) => e ? { n: '\n', t: '\t', '\\': '\\' }[e] : d === '$' ? '$' : d === '&' ? m[0] : m[Number(d)] ?? '') : replacement
        if (insert !== m[0]) out.push({ from: m.index, to: m.index + m[0].length, insert })
      }
      return out
    })
    let n = 0
    const files = this.textFiles().filter(rel => { try { return (!only || only.includes(rel)) && edits(rel).length } catch (e) { if (e.code) return false; throw e } })
    for (const rel of files) {
      const d = this.doc(rel)
      const list = edits(rel) // in the text of the open document
      d._snapshotTyped()
      d.edit(list, { author: this.me })
      d.flush()
      d._snapshot(this.me)
      n += list.length
    }
    return { n, files }
  }

  // ---- references ---------------------------------------------------------------------------------------------------------

  /** Adds an entry at the end of a .bib file. */
  addReference (file, text) {
    const entries = this._limited(() => parseBib(text))
    if (!entries.length) throw new Error('This is not a BibTeX entry.')
    if (!/\.bib$/i.test(file || '')) throw new Error('Choose a .bib file.')
    if (!this.exists(file)) this.createFile(file, '')
    const d = this.doc(file)
    const { text: there } = d
    const known = new Set(this._limited(() => parseBib(there)).map(e => e.key.toLowerCase()))
    const twice = entries.filter(e => known.has(e.key.toLowerCase()))
    if (twice.length) throw Object.assign(new Error(`The key "${twice[0].key}" is already in ${file}.`), { code: 'EXISTS' })
    d._snapshotTyped()
    const now = d.text
    const gap = !now.trim() ? '' : now.endsWith('\n\n') ? '' : now.endsWith('\n') ? '\n' : '\n\n'
    d.edit([{ from: now.length, to: now.length, insert: gap + text.trim() + '\n' }], { author: this.me, track: false })
    d.flush()
    d._snapshot(this.me)
    return entries.map(e => e.key)
  }

  // ---- comments ---------------------------------------------------------------------------------------------------------

  get commentsFile () { return path.join(this.root, '.latex-live', 'comments.json') }

  _readComments () {
    const c = readJson(this.commentsFile, null)
    return c && Array.isArray(c.comments) ? c.comments.filter(x => x && x.id && typeof x.file === 'string') : []
  }

  _saveComments () {
    for (const d of this.docs.values()) this._keepComments(d.rel)
    const f = this.commentsFile
    if (!this.comments.length && !fs.existsSync(f)) return
    fs.mkdirSync(path.dirname(f), { recursive: true })
    this._excludeFromGit()
    writeOwn(f, JSON.stringify({ comments: this.comments }, null, 1), 0o644)
  }

  // Comments stay on this machine: the folder is never sent to Overleaf.
  _excludeFromGit () {
    if (this._excluded) return
    this._excluded = true
    let dir = this.root
    while (!fs.existsSync(path.join(dir, '.git'))) { const up = path.dirname(dir); if (up === dir) return; dir = up }
    try {
      if (!fs.statSync(path.join(dir, '.git')).isDirectory()) return
      const f = path.join(dir, '.git', 'info', 'exclude')
      const text = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''
      if (/^\.latex-live\/?$/m.test(text)) return
      fs.mkdirSync(path.dirname(f), { recursive: true })
      fs.writeFileSync(f, text + (text && !text.endsWith('\n') ? '\n' : '') + '.latex-live/\n')
    } catch {}
  }

  _commentsSoon () { this._once('comments', 1000, () => this._saveComments()) }

  // Notes where the comments of an open file are now.
  _keepComments (rel) {
    const d = this.docs.get(rel)
    if (!d) return
    const text = d.text
    for (const c of this.comments) {
      const a = c.file === rel && d.live.anchors.get(c.id)
      if (!a) continue
      c.from = a.from
      c.to = a.to
      if (a.to > a.from) { c.quote = text.slice(a.from, Math.min(a.to, a.from + 2000)); c.before = text.slice(Math.max(0, a.from - 60), a.from); c.after = text.slice(a.to, a.to + 60) }
    }
  }

  // Finds the commented words again in a file that was opened.
  _anchor (doc) {
    const text = doc.text
    for (const c of this.comments) {
      if (c.file !== doc.rel) continue
      let from = Math.min(c.from ?? 0, text.length)
      const quote = c.quote || ''
      if (quote && text.slice(from, from + quote.length) !== quote) {
        let best = -1
        let score = -Infinity
        for (let i = text.indexOf(quote); i >= 0; i = text.indexOf(quote, i + 1)) {
          const s = (text.slice(Math.max(0, i - 60), i) === c.before ? 1e9 : 0) + (text.slice(i + quote.length, i + quote.length + 60) === c.after ? 1e9 : 0) - Math.abs(i - from)
          if (s > score) { score = s; best = i }
        }
        if (best >= 0) from = best
        else { doc.live.anchors.set(c.id, { from, to: from }); continue }
      }
      doc.live.anchors.set(c.id, { from, to: Math.min(text.length, from + ((c.to ?? 0) - (c.from ?? 0) || quote.length)) })
    }
  }

  commentList () {
    return this.comments.map(c => {
      const d = this.docs.get(c.file)
      const a = d && d.live.anchors.get(c.id)
      const { before, after, ...x } = c
      return a ? { ...x, from: a.from, to: a.to, rel: relRange(d.live.ytext, a.from, a.to) } : x
    })
  }

  _commentsChanged () { this._saveComments(); this.say('comments', this.commentList()) }

  /** The commented words: from, to in the present text, or `rel`, two places named by the page while he types on. */
  _words (text, none) {
    if (typeof text !== 'string' || !text.trim()) throw new Error(none)
    if (!this.me.guest) return
    if (text.length > 20000) throw new Error('This text is too long.')
    if (this.comments.reduce((n, c) => n + 1 + c.replies.length, 0) > 3000) throw new Error('This paper has too many comments.')
  }

  addComment ({ file, from, to, rel, text }, author) {
    this._words(text, 'The comment is empty.')
    const d = this.doc(file)
    const n = d.text.length
    const r = rel && absRange(d.live.ydoc, rel)
    if (r) ({ from, to } = r)
    from = Math.max(0, Math.min(from, n))
    to = Math.max(from, Math.min(to, n))
    const c = { id: newId('k'), file: d.rel, from, to, quote: d.text.slice(from, Math.min(to, from + 2000)), author: who(author), t: Date.now(), text: text.trim(), replies: [], resolved: null }
    this.comments.push(c)
    d.live.anchors.set(c.id, { from, to })
    this.colour(author)
    this._commentsChanged()
    return c.id
  }

  _comment (id) { const c = this.comments.find(x => x.id === id); if (!c) throw new Error('This comment does not exist.'); return c }

  replyComment (id, text, author) {
    this._words(text, 'The reply is empty.')
    const c = this._comment(id)
    c.replies.push({ id: newId('r'), author: who(author), t: Date.now(), text: text.trim() })
    this.colour(author)
    this._commentsChanged()
  }

  resolveComment (id, on, author) { this._comment(id).resolved = on ? { author: who(author), t: Date.now() } : null; this._commentsChanged() }

  // A guest changes and deletes only what he wrote himself.
  _own (x) { const g = acting.getStore(); if (g && (!x || !x.author.guest || x.author.name !== g.name)) throw Object.assign(new Error('Only the person who wrote it can change it.'), { code: 'RIGHT' }) }

  editComment (id, reply, text) {
    const c = this._comment(id)
    const x = reply ? c.replies.find(r => r.id === reply) : c
    if (!x) throw new Error('This cannot be changed.')
    this._words(text, 'The comment is empty.')
    this._own(x)
    x.text = text.trim()
    this._commentsChanged()
  }

  deleteComment (id, reply) {
    const c = this._comment(id)
    this._own(reply ? c.replies.find(r => r.id === reply) : c)
    if (reply) c.replies = c.replies.filter(r => r.id !== reply)
    else { this.comments = this.comments.filter(x => x !== c); this.docs.get(c.file)?.live.anchors.delete(id) }
    this._commentsChanged()
  }

  // ---- history ------------------------------------------------------------------------------------------------------------

  _label (label) { this.history.add({ kind: 'label', label, author: this.me }) }

  /** Brings one file back to an earlier version. */
  restoreFile (file, hash) {
    const text = this.history.text(hash)
    if (this.docs.get(file)?.missing) this.docs.get(file).restore(this.me) // deleted on disk while it was open
    if (this.docs.has(file) || this.exists(file)) {
      const d = this.doc(file)
      d._snapshotTyped()
      d.setText(text, { author: this.me, track: false })
      d.dropMarks() // this version is his decision: nothing in it waits for another one
      d.flush()
      this.history.add({ file, text: d.text, author: this.me, kind: 'restore' })
    } else {
      const abs = this.abs(file)
      fs.mkdirSync(path.dirname(abs), { recursive: true })
      fs.writeFileSync(abs, text, { flag: 'wx' })
      this.history.add({ file, text, author: this.me, kind: 'restore' })
      this.scan()
      this.say('tree', this.tree())
      this._indexSoon(file)
    }
    this.say('history', {})
  }

  /** Brings all text files back to their state after event `id`. Files made since then go to the trash. */
  restoreProject (id) {
    for (const d of this.docs.values()) d._snapshotTyped()
    this._label('Before restoring')
    const then = this.history.stateAt(id)
    const now = new Map(this.history.last)
    let n = 0
    const failed = []
    const go = (file, f) => { try { f(); n++ } catch { failed.push(file) } } // one bad file does not stop the others
    for (const [file, hash] of then) if (now.get(file) !== hash || !this.exists(file)) go(file, () => this.restoreFile(file, hash))
    for (const file of now.keys()) if (!then.has(file) && this.exists(file)) go(file, () => this.remove(file))
    if (failed.length) throw new Error(`These files could not be restored: ${failed.join(', ')}. All others are back.`)
    return n
  }

  // ---- end -------------------------------------------------------------------------------------------------------------------

  async close () {
    if (this.closed) return
    clearInterval(this.tick)
    this.flushAll()
    try { if (this.timers.has('comments')) this._saveComments() } catch {}
    for (const d of this.docs.values()) { d._snapshotTyped(); this.stamps[d.rel] = d.stamp }
    for (const t of this.timers.values()) clearTimeout(t)
    this.timers.clear()
    this.closed = true
    for (const d of this.docs.values()) d.close()
    this._saveStamps()
    try { this.saveConf() } catch {}
    this.docs.clear()
    await this.watcher.close()
  }
}
