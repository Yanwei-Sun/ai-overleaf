// Compiling with tectonic, the list of errors and warnings, and the way between the PDF and the source.
// The last good PDF stays until a new one is complete.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { spawn } from 'node:child_process'
import { SyncTex } from './synctex.js'
import { Project } from './project.js'
import { readMessages, readBib } from './texlog.js'
import { readJson, writeOwn, slash } from './fsutil.js'
import { parseAux } from '../shared/latexindex.js'
import { diffHunks } from '../shared/textdiff.js'
import { jail, canJail } from './jail.js'

export class Compiler {
  constructor (project, settings) {
    this.project = project
    this.settings = settings
    this.out = path.join(project.dir, 'build', 'out')
    this.good = path.join(project.dir, 'build', 'good')
    this.last = readJson(path.join(this.good, 'last.json'), null)
    this.proc = null
    this.promise = null
    this.map = null
    this.absent = new Set() // packages that do not exist online either
    this.guarded = () => false // do other people write in this paper?
    if (this.last) project.aux = this.last.aux || {}
    this.numbers = this.last?.numbers || {} // of the labels, for each main document that was compiled
  }

  pdf () { const f = path.join(this.good, 'output.pdf'); return this.last?.pdf && fs.existsSync(f) ? f : null }
  state () {
    const l = this.last
    return { running: !!this.promise, since: this.since || null, ok: l ? l.ok : null, t: l?.t, seconds: l?.seconds, pages: l?.pages, messages: l?.messages || [], pdf: this.pdf() ? l.pdf : null, failed: l?.failed || null }
  }

  log () { try { return this._short(fs.readFileSync(path.join(this.out, this.stem() + '.log'), 'utf8').slice(-400000)) } catch { return '' } }
  // Without the folders of this computer: the log and the messages are also shown to guests.
  _short (text) { for (const [p, by] of [[this.project.root + '/', ''], [this.out + '/', ''], [this.project.root, '.'], [os.homedir(), '~']]) text = text.split(p).join(by); return text }
  // this.main: the document of the newest run; he may have chosen another one since.
  stem () { return path.basename(this.main || this.project.conf.main || 'main').replace(/\.[^.]*$/, '') }

  /** After a change: compiles soon if he switched automatic compiling on. */
  changed () {
    if (!this.project.conf.autoCompile) return
    const now = Date.now()
    this.firstChange ??= now
    clearTimeout(this.auto)
    this.auto = setTimeout(() => { this.firstChange = null; if (this.promise) this.again = true; else this.run({ auto: true }) }, Math.max(100, Math.min(1500, this.firstChange + 10000 - now)))
  }

  /** He has chosen another main document: a run for the old one is of no use any more. */
  mainChanged () {
    const { main } = this.project.conf
    if (Object.hasOwn(this.numbers, main)) this._show(this.numbers[main]) // those of its last run, until the next one is through
    this.dropped = true
    if (!this._kill()) this.changed()
  }

  run ({ auto = false } = {}) {
    if (this.promise) return this.promise
    clearTimeout(this.auto)
    this.firstChange = null
    this.stopped = false
    this.promise = this._run().catch(e => this._finish({ ok: false, failed: e.message, messages: [], t: Date.now() })).finally(() => {
      this.promise = null
      this.project.say('compile', this.state())
      if (this.again) { this.again = false; this.changed() }
    })
    this.project.say('compile', this.state())
    return this.promise
  }

  async _run () {
    this.since = Date.now()
    for (let i = 0; !this.project.flushAll() && i < 20; i++) await new Promise(resolve => setTimeout(resolve, 100))
    const main = this.main = this.project.conf.main
    this.dropped = false
    const other = () => !this.stopped && (this.dropped || this.project.conf.main !== main)
    if (!main || !this.project.exists(main)) throw new Error('There is no main file. Choose the .tex file with \\documentclass in the settings.')
    const sources = {}
    for (const f of this.project.documentOrder()) { try { sources[f] = this.project.text(f) } catch {} }
    fs.mkdirSync(this.out, { recursive: true })
    let r = await this._tectonic(main, true)
    if (other()) return this._run()
    // A package or font that is not on this computer yet: tectonic may fetch it once.
    // BibTeX says it in its own words and in a file of its own, and for tectonic this is no failure.
    const styles = () => { const f = path.join(this.out, this.stem() + '.blg'); try { return fs.statSync(f).mtimeMs > this.since - 2000 ? [...fs.readFileSync(f, 'utf8').matchAll(/I couldn't open style file (\S+\.bst)/g)].map(m => m[1]) : [] } catch { return [] } }
    const wanted = [...[...r.text.matchAll(/File `([^']+)' not found/g)].map(m => m[1]).filter(f => /\.\w+$/.test(f) && !/\.(tex|bib|pdf|png|jpe?g|eps)$/i.test(f)), ...styles()].filter(f => !this.absent.has(f))
    const font = r.code !== 0 && /(not loadable|Font .* not found|failed to open|no such file|is not cached|not found in (the )?cache)/i.test(r.text)
    if (!this.stopped && (wanted.length || font || this._noFormat(r))) {
      const online = await this._tectonic(main, false)
      if (online.code === 0 || !/(resolve|connect|network|dns|error sending request|timed out)/i.test(online.text.slice(-3000))) {
        r = online
        const still = styles()
        for (const f of wanted) if (r.text.includes(`File \`${f}' not found`) || still.includes(f)) this.absent.add(f)
      } else r = await this._tectonic(main, true) // no connection: the result of the first run once more
    }
    if (other()) return this._run()
    if (this.stopped) return this._finish({ ...this.last, ok: false, failed: 'Stopped.', stopped: true, t: Date.now() })
    const stem = path.join(this.out, this.stem())
    const log = readOr(stem + '.log') || ''
    const read = (f, otherwise) => this._read(f, otherwise)
    const messages = read(() => readMessages(r.text, log, this.project), [{ level: 'error', file: null, line: null, text: 'The messages of LaTeX could not be read.' }])
    const dir = path.posix.dirname(main) === '.' ? '' : path.posix.dirname(main) + '/'
    const bib = read(() => readBib(readOr(stem + '.blg') || '', name => [dir + name, dir + name + '.bib', name, name + '.bib'].find(f => this.project.exists(f)) || null), [])
    messages.unshift(...bib.filter(m => m.level === 'error'))
    messages.push(...bib.filter(m => m.level !== 'error'))
    const pdf = this._complete(stem + '.pdf')
    const errors = messages.filter(m => m.level === 'error').length
    const pages = /Output written on [^(]*\((\d+) pages?/.exec(log)
    if (pdf) {
      fs.mkdirSync(this.good, { recursive: true })
      for (const [a, b] of [['.pdf', 'output.pdf'], ['.synctex.gz', 'output.synctex.gz']]) {
        try { fs.copyFileSync(stem + a, path.join(this.good, b + '.new')); fs.renameSync(path.join(this.good, b + '.new'), path.join(this.good, b)) } catch {}
      }
      writeOwn(path.join(this.good, 'sources.json'), JSON.stringify(sources))
      this.map = null
      const aux = this._numbers(stem + '.aux')
      this.numbers = Object.fromEntries([...Object.entries(this.numbers).filter(([k]) => k !== main).slice(-4), [main, aux]])
      this._show(aux)
    }
    return this._finish({
      ok: !!pdf && !errors,
      failed: pdf ? null : errors ? 'There are errors, so no new PDF was made.' : (r.text.split('\n').filter(l => /^error:/.test(l)).pop() || 'error: No PDF was made.').slice(7),
      messages,
      pages: pages ? Number(pages[1]) : null,
      seconds: Math.round((Date.now() - this.since) / 100) / 10,
      t: Date.now(),
      pdf: pdf ? Date.now() : this.last?.pdf || null,
      aux: this.project.aux,
      numbers: this.numbers
    })
  }

  // The very first run on this computer has nothing at all in its cache.
  _noFormat (r) { return r.code !== 0 && !/note: Running TeX/.test(r.text) }

  _finish (last) {
    if (last.failed) last.failed = this._short(last.failed)
    for (const m of last.messages || []) for (const k in m) if (typeof m[k] === 'string') m[k] = this._short(m[k])
    this.last = last
    try { fs.mkdirSync(this.good, { recursive: true }); writeOwn(path.join(this.good, 'last.json'), JSON.stringify(last)) } catch {}
    return last
  }

  async _tectonic (main, cached) {
    const abs = this.project.abs(main)
    const args = ['-X', 'compile', abs, '--synctex', '--keep-logs', '--keep-intermediates', '--outdir', this.out, '-Z', 'continue-on-errors', '-Z', `search-path=${this.out}`]
    if (cached) args.push('--only-cached')
    // A new run must not be mistaken for the last one.
    for (const x of ['.pdf', '.log']) fs.rmSync(path.join(this.out, this.stem() + x), { force: true })
    let cmd = this.settings.tectonic
    let all = args
    let { env } = process
    if (this.guarded()) {
      if (!canJail) throw new Error('Other people write in this paper, and the sandbox of macOS is missing: it is not compiled.')
      // With its own packages: what a run leaves there must not get into his other papers.
      const cache = await this._packages()
      if (this.stopped) return { code: null, text: '' }
      env = { ...env, TECTONIC_CACHE_DIR: cache }
      ;[cmd, all] = jail(cmd, args, { read: [this.project.root], write: [this.out, cache], net: !cached })
    }
    return new Promise((resolve, reject) => {
      const p = spawn(cmd, all, { cwd: path.dirname(abs), env, stdio: ['ignore', 'pipe', 'pipe'] })
      // A document that never ends must not run for ever.
      const limit = this.guarded() ? setTimeout(() => { text += '\nerror: Stopped after five minutes.\n'; p.kill('SIGKILL') }, 300e3) : null
      this.proc = p
      let text = ''
      const take = d => { text += d; if (text.length > 8e6) text = text.slice(-4e6) }
      p.stdout.setEncoding('utf8').on('data', take)
      p.stderr.setEncoding('utf8').on('data', take)
      p.on('error', e => { this.proc = null; reject(new Error(e.code === 'ENOENT' ? `Tectonic was not found at ${this.settings.tectonic}.` : e.message)) })
      p.on('close', code => { clearTimeout(limit); this.proc = null; resolve({ code, text }) })
    })
  }

  /** Other people may write in this paper from now on: the copy of the packages takes a while, so it is made before they come. */
  prepare () { if (canJail && this.guarded()) this._packages().catch(() => {}) }

  // A copy of the packages that tectonic has fetched so far.
  async _packages () {
    const own = path.join(this.project.dir, 'packages')
    if (fs.existsSync(own)) return own
    return this.copying ??= this._copyPackages(own).finally(() => { this.copying = null })
  }

  async _copyPackages (own) {
    const all = process.env.TECTONIC_CACHE_DIR || path.join(os.homedir(), 'Library', 'Caches', 'TectonicProject.Tectonic')
    await fs.promises.rm(own + '.new', { recursive: true, force: true })
    if (fs.existsSync(all)) await fs.promises.cp(all, own + '.new', { recursive: true, mode: fs.constants.COPYFILE_FICLONE })
    else await fs.promises.mkdir(own + '.new', { recursive: true })
    await fs.promises.rename(own + '.new', own)
    return own
  }

  _complete (f) {
    try {
      const size = fs.statSync(f).size
      if (size < 100) return false
      const fd = fs.openSync(f, 'r')
      const b = Buffer.alloc(Math.min(size, 1024))
      fs.readSync(fd, b, 0, b.length, size - b.length)
      fs.closeSync(fd)
      return b.includes('%%EOF')
    } catch { return false }
  }

  // What a strange document leaves behind can take very long to read. The program has more to do than this: it stops, and
  // tries again only after some time, sooner in a paper in which nobody else can write.
  _read (f, otherwise) {
    if (Date.now() < (this.rest || 0)) return otherwise
    const t = performance.now()
    try { return Project.limited(f, 2000) } catch { this.rest = Date.now() + 20 * (performance.now() - t); return otherwise }
  }

  // The numbers of the labels: from the .aux file of the main document and those that it names. In the same folder are the
  // ones of other main documents. What it names comes from the paper, so nothing outside of this folder is read.
  _numbers (main) {
    return this._read(() => {
      const all = {}
      const files = new Set([main])
      for (const f of files) {
        const s = readOr(f) || ''
        parseAux(s, all)
        for (const [, name] of s.matchAll(/\\@input\{([^{}]+)\}/g)) {
          const g = path.join(this.out, name.replaceAll('"', ''))
          if (files.size < 1000 && g.endsWith('.aux') && g.startsWith(this.out + path.sep)) files.add(g)
        }
      }
      return all
    }, this.project.aux)
  }

  _show (aux) { this.project.aux = aux; this.project.say('aux', aux) }

  stop () {
    clearTimeout(this.auto)
    this.again = false
    if (this._kill()) this.stopped = true
  }

  _kill () {
    const p = this.proc
    if (!p) return false
    p.kill('SIGTERM')
    setTimeout(() => { if (p.exitCode === null && p.signalCode === null) p.kill('SIGKILL') }, 1500).unref()
    return true
  }

  /** Forgets the helper files of earlier runs, so that the next run starts from nothing. */
  clear () {
    if (this.promise) throw new Error('Stop the running compile first.')
    for (const d of [this.out, path.join(this.project.dir, 'packages')]) fs.rmSync(d, { recursive: true, force: true })
  }

  // ---- PDF <-> source -----------------------------------------------------------------------------------------------

  _sync () {
    if (this.map) return this.map
    const f = path.join(this.good, 'output.synctex.gz')
    if (!fs.existsSync(f)) throw new Error('Compile first.')
    const root = this.project.root
    const files = [...this.project.files.keys()]
    this.map = new SyncTex(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8'), p => {
      let rel = slash(path.relative(root, p))
      if (rel.startsWith('..')) { try { rel = slash(path.relative(root, fs.realpathSync.native(p))) } catch { return null } }
      if (rel.startsWith('..')) return null
      return files.includes(rel) ? rel : files.includes(rel + '.tex') ? rel + '.tex' : null
    })
    this.map.sources = readJson(path.join(this.good, 'sources.json'), {})
    return this.map
  }

  // Lines move while he types on; the PDF knows them as they were when it was made.
  _line (file, line, from, to) {
    if (from === undefined || to === undefined || from === to) return line
    let at = 0
    for (let i = 1; i < line; i++) { const n = from.indexOf('\n', at); if (n < 0) break; at = n + 1 }
    let shift = 0
    for (const h of diffHunks(from, to, { ms: 100 })) {
      if (h.fromA > at) break
      if (h.toA > at) return to.slice(0, h.fromB).split('\n').length
      shift = h.toB - h.toA
    }
    return to.slice(0, at + shift).split('\n').length
  }

  forward (file, line) {
    const s = this._sync()
    return s.forward(file, this._line(file, line, this.project.text(file), s.sources[file]))
  }

  inverse (page, x, y) {
    const s = this._sync()
    const r = s.inverse(page, x, y)
    if (!r) return null
    return { file: r.file, line: this._line(r.file, r.line, s.sources[r.file], this.project.text(r.file)) }
  }
}

function readOr (f) { try { return fs.readFileSync(f, 'utf8') } catch { return null } }
