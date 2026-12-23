// Overleaf sync: "Get changes" and "Send to Overleaf". The paper is a git clone of an Overleaf project, or a
// folder inside such a clone.
//
// Get changes: what the co-authors changed is merged into the live text word by word. There are never
// conflict marks in the files: where both sides changed the same words, his stay and the other version becomes
// a suggestion. The files are written first and the branch is moved last, so an interruption loses nothing.
// Send: only the files he ticked on the page, only what the page showed, and never without his click.

import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { decode, encode, looksBinary, isTextFile, inside, sha1, slash, replaceFile } from './fsutil.js'
import { LiveDoc } from './livedoc.js'
import { diffHunks } from '../shared/textdiff.js'

const OVERLEAF = { name: 'Overleaf', kind: 'sync' }
const MADE = /(\.(aux|log|out|toc|lof|lot|blg|fls|fdb_latexmk|synctex(\.gz)?|nav|snm|vrb|bcf|run\.xml|xdv|dvi|bak|orig)|~| \(Overleaf\)(\.[^./]*)?)$/i
const Z = s => s.split('\0').filter(Boolean)

export class Git {
  constructor (project) {
    this.project = project
    this.top = null
    this.busy = false
    let dir = project.root
    for (;;) {
      if (fs.existsSync(path.join(dir, '.git'))) { this.top = dir; break }
      const up = path.dirname(dir)
      if (up === dir) break
      dir = up
    }
    this.prefix = this.top ? slash(path.relative(this.top, project.root)) : ''
  }

  run (args, { input, raw = false, ok = [0], timeout = 60000, env = {} } = {}) {
    return new Promise((resolve, reject) => {
      const p = execFile('git', ['-C', this.top, '-c', 'core.fileMode=false', '-c', 'core.quotePath=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args], {
        encoding: 'buffer',
        maxBuffer: 512 * 1024 * 1024,
        timeout,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C', GIT_EDITOR: 'true', ...env }
      }, (e, out, err) => {
        const code = e ? (typeof e.code === 'number' ? e.code : -1) : 0
        if (e && !ok.includes(code)) {
          const text = err.toString('utf8').trim()
          reject(Object.assign(new Error(explain(text, e)), { git: text, exit: code }))
          return
        }
        resolve(raw ? out : out.toString('utf8'))
      })
      if (input !== undefined) p.stdin.end(input)
    })
  }

  async _where () {
    const branch = (await this.run(['symbolic-ref', '--quiet', '--short', 'HEAD'], { ok: [0, 1] })).trim()
    if (!branch) return null
    const remote = (await this.run(['config', `branch.${branch}.remote`], { ok: [0, 1] })).trim() || (await this.run(['remote'])).trim().split('\n')[0]
    if (!remote) return null
    const merge = (await this.run(['config', `branch.${branch}.merge`], { ok: [0, 1] })).trim() || `refs/heads/${branch}`
    const url = (await this.run(['remote', 'get-url', remote], { ok: [0, 2, 128] })).trim()
    const name = merge.replace(/^refs\/heads\//, '')
    const head = (await this.run(['rev-parse', '--verify', '--quiet', 'HEAD'], { ok: [0, 1] })).trim() || null
    const up = (await this.run(['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}/${name}`], { ok: [0, 1] })).trim() || null
    return { branch, remote, target: name, url: url.replace(/\/\/[^@/]*@/, '//'), overleaf: /overleaf/i.test(url), head, up }
  }

  async _count (range) { return Number((await this.run(['rev-list', '--count', range])).trim()) }

  /** For the buttons: null if the folder is not a clone. */
  async brief () {
    if (!this.top) return null
    try {
      const w = await this._where()
      if (!w) return null
      const ahead = w.up && w.head ? await this._count(`${w.up}..${w.head}`) : 0
      const behind = w.up && w.head ? await this._count(`${w.head}..${w.up}`) : 0
      return { branch: w.branch, url: w.url, overleaf: w.overleaf, ahead, behind, prefix: this.prefix }
    } catch { return null }
  }

  async _alone (f) {
    if (!this.top) throw new Error('This folder is not a git clone.')
    if (this.busy) throw new Error('The last request is still running.')
    this.busy = true
    try { return await f() } finally { this.busy = false }
  }

  blob (rev, file) { return this.run(['cat-file', 'blob', `${rev}:${file}`], { raw: true }) }
  _in (file) { return !this.prefix || file.startsWith(this.prefix + '/') }
  _rel (file) { return this.prefix ? file.slice(this.prefix.length + 1) : file }

  async _changes (a, b, extra = []) {
    const t = Z(await this.run(['diff-tree', '-r', '-z', '--no-renames', '--name-status', a, b, ...extra]))
    const out = []
    for (let i = 0; i + 1 < t.length; i += 2) out.push({ status: t[i][0], file: t[i + 1] })
    return out
  }

  // ---- get changes -------------------------------------------------------------------------------------------

  /** Asks Overleaf for news and says what came in. Changes nothing in the files. */
  fetch () {
    return this._alone(async () => {
      const w = await this._where()
      if (!w) throw new Error('This clone has no connection to Overleaf.')
      await this.run(['fetch', '--no-tags', w.remote, `+refs/heads/${w.target}:refs/remotes/${w.remote}/${w.target}`], { timeout: 180000 })
      return this._incoming(await this._where())
    })
  }

  async _incoming (w) {
    if (!w.up || !w.head) return { commits: [], files: [], elsewhere: 0 }
    const base = (await this.run(['merge-base', w.head, w.up], { ok: [0, 1] })).trim()
    if (!base) throw new Error('The clone and Overleaf have no common history.')
    const commits = Z(await this.run(['log', '-z', '--format=%h%x09%an%x09%at%x09%s', '-n', '200', `${w.head}..${w.up}`])).map(commit)
    const all = await this._changes(base, w.up)
    const files = []
    for (const c of all.filter(c => this._in(c.file)).slice(0, 300)) files.push({ ...c, file: this._rel(c.file), ...(await this._show(c, base, w.up)) })
    return { commits, files, elsewhere: all.length - all.filter(c => this._in(c.file)).length }
  }

  async _show (c, a, b) {
    const before = c.status === 'A' ? Buffer.alloc(0) : await this.blob(a, c.file)
    const after = c.status === 'D' ? Buffer.alloc(0) : await this.blob(b, c.file)
    return show(before, after)
  }

  /** Merges what was fetched. */
  merge () {
    return this._alone(async () => {
      const index = path.join((await this.run(['rev-parse', '--absolute-git-dir'])).trim(), 'index')
      this._lock(index + '.lock')
      const r = await this._merge(index).finally(() => fs.rmSync(index + '.lock', { force: true }))
      if (r.files) await this.run(['update-index', '-q', '--refresh'], { ok: [0, 1, 128], env: { GIT_OPTIONAL_LOCKS: '1' }, timeout: 120000 })
      return r
    })
  }

  // Git's own lock, from the first look to the last step: no other git program works in the folder meanwhile.
  _lock (file, again = false) {
    try { fs.writeFileSync(file, `LaTeX Live ${process.pid}`, { flag: 'wx' }) } catch (e) {
      if (e.code !== 'EEXIST') throw e
      // Left behind by us, when the program was killed?
      const pid = Number(/^LaTeX Live (\d+)$/.exec(readOr(file) || '')?.[1])
      let alive = true
      if (pid && pid !== process.pid) { try { process.kill(pid, 0) } catch { alive = false } }
      if (alive || again) throw new Error('Another git program is working in this folder. Please try again in a moment.')
      fs.rmSync(file, { force: true })
      this._lock(file, true)
    }
  }

  async _merge (index) {
    const w = await this._where()
    if (!w?.up || !w.head) throw new Error('This clone has no connection to Overleaf.')
    if (await this._count(`${w.head}..${w.up}`) === 0) return { files: 0, suggestions: 0, notes: [] }
    for (const f of ['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD']) if (fs.existsSync(path.join(path.dirname(index), f))) throw new Error('Another git operation in this folder is not finished yet.')
    if (!this.project.flushAll()) throw new Error('Not everything is saved to disk yet. Please try again in a moment.')
    const base = (await this.run(['merge-base', w.head, w.up])).trim()
    const forward = base === w.head

    // The new state of the branch: Overleaf's, or a merge with commits that were made here.
    let tree = w.up
    const clash = new Set()
    if (!forward) {
      const t = Z(await this.run(['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', w.head, w.up], { ok: [0, 1] }))
      for (const f of t.slice(1)) clash.add(f)
      tree = clash.size ? await this._with(t[0], [...clash], w.up) : t[0]
    }
    const changes = await this._changes(w.head, tree)
    for (const f of clash) if (!changes.some(c => c.file === f)) changes.push({ status: 'M', file: f })
    const dirty = new Map()
    const st = Z(await this.run(['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--', ...(changes.length < 500 ? changes.map(c => ':(literal)' + c.file) : ['.'])]))
    for (const s of st) dirty.set(s.slice(3), s.slice(0, 2))

    // First decide everything, then change the first file.
    const plan = []
    const refuse = []
    const notes = []
    for (const c of changes) {
      const here = path.join(this.top, c.file)
      const both = dirty.has(c.file) || clash.has(c.file)
      const theirs = clash.has(c.file) ? await this._maybe(w.up, c.file) : c.status === 'D' ? null : await this.blob(tree, c.file)
      const ours = readOr(here)
      if (!both) { plan.push({ ...c, here, theirs, ours, before: c.status === 'A' ? null : await this._maybe(w.head, c.file) }); continue }
      const before = await this._maybe(clash.has(c.file) ? base : w.head, c.file)
      if (ours && theirs && ours.equals(theirs)) continue
      if (this._in(c.file)) { plan.push({ ...c, here, theirs, ours, before, both: true }); continue }
      // A file outside this paper that is changed on both sides: only if it merges without a question.
      const m = ours && theirs && before && !looksBinary(ours) && !looksBinary(theirs) ? quietMerge(before, ours, theirs) : null
      if (m) plan.push({ ...c, here, theirs: m, ours, before })
      else refuse.push(c.file)
    }
    if (refuse.length) throw new Error(`Nothing was changed. These files outside this paper were changed here and on Overleaf: ${refuse.slice(0, 8).join(', ')}${refuse.length > 8 ? ` and ${refuse.length - 8} more` : ''}. Commit or undo them first.`)

    const next = forward ? w.up : (await this.run(['commit-tree', tree, '-p', w.head, '-p', w.up, '-m', 'Merge changes from Overleaf'])).trim()
    const trial = this._spare('index')
    if (fs.existsSync(index)) {
      fs.copyFileSync(index, trial)
      try { await this.run(['read-tree', '-i', '-m', w.head, tree], { env: { GIT_INDEX_FILE: trial } }) } catch { fs.rmSync(trial, { force: true }); await this.run(['read-tree', tree], { env: { GIT_INDEX_FILE: trial } }) }
    } else await this.run(['read-tree', tree], { env: { GIT_INDEX_FILE: trial } })

    let suggestions = 0
    let files = 0
    try {
      for (const x of plan) { const r = this._take(x, notes); files++; suggestions += r }
      if (!this.project.flushAll()) throw new Error('Not everything could be written to disk. Please press Get changes again.')
      // The list of tracked files in one step, then the branch.
      fs.copyFileSync(trial, index + '.new')
      fs.renameSync(index + '.new', index)
      await this.run(['update-ref', '-m', 'LaTeX Live: get changes', `refs/heads/${w.branch}`, next, w.head])
    } finally { fs.rmSync(trial, { force: true }) }
    this.project.history.add({ kind: 'label', label: 'Changes from Overleaf', author: OVERLEAF })
    this.project.scan()
    this.project.say('tree', this.project.tree())
    this.project.say('history', {})
    return { files, suggestions, notes }
  }

  // The tree with these files as they are in `rev`. Git leaves conflict marks in the files that both changed; the
  // commit gets Overleaf's version of them. His own is in the folder, and goes to Overleaf when he ticks it.
  async _with (tree, files, rev) {
    const env = { GIT_INDEX_FILE: this._spare('tree') }
    try {
      await this.run(['read-tree', tree], { env })
      const theirs = Z(await this.run(['ls-tree', '-r', '-z', rev, '--', ...files]))
      const gone = files.filter(f => !theirs.some(x => x.endsWith('\t' + f))).map(f => `0 ${'0'.repeat(40)}\t${f}`)
      await this.run(['update-index', '-z', '--index-info'], { env, input: [...theirs, ...gone].map(x => x + '\0').join('') })
      return (await this.run(['write-tree'], { env })).trim()
    } finally { fs.rmSync(env.GIT_INDEX_FILE, { force: true }) }
  }

  // A place for a second index file, so that the real one is never half done.
  _spare (what) { const [dir] = this.project.stage.dirs; fs.mkdirSync(dir, { recursive: true }); return path.join(dir, `${what}-${process.pid}-${Date.now()}`) }

  async _maybe (rev, file) { try { return await this.blob(rev, file) } catch { return null } }

  // Brings one incoming file into the folder. Returns the number of suggestions.
  _take ({ file, here, theirs, ours, before, both }, notes) {
    const rel = this._in(file) ? this._rel(file) : null
    if (rel !== null) inside(this.project.root, rel)
    else inside(this.top, file)
    const text = b => b && !looksBinary(b) ? decode(b).text : null
    if (theirs === null) {
      if (ours === null) return 0
      if (both) { notes.push(`${rel ?? file} was deleted on Overleaf, but changed here. It stays.`); return 0 }
      if (rel !== null && this.project.files.has(rel)) this.project.remove(rel)
      else fs.rmSync(here, { force: true })
      return 0
    }
    if (ours === null) {
      if (both) { notes.push(`${rel ?? file} was deleted here, but changed on Overleaf. It is back.`) }
      fs.mkdirSync(path.dirname(here), { recursive: true })
      fs.writeFileSync(here, theirs)
      if (rel !== null) {
        if (isTextFile(here)) this.project.history.add({ file: rel, text: text(theirs), author: OVERLEAF, kind: 'create' })
        this.project.scan()
        this.project._indexSoon(rel)
      }
      return 0
    }
    if (rel !== null && text(theirs) !== null && text(ours) !== null && this.project.exists(rel)) {
      const d = this.project.doc(rel)
      const base = before ? text(before) : null
      if (base === null) {
        // New on both sides, with different content.
        const other = rel.replace(/(\.[^./]*)?$/, m => ` (Overleaf)${m}`)
        fs.writeFileSync(path.join(this.project.root, other), theirs)
        notes.push(`${rel} is new here and on Overleaf. Overleaf's version is in ${other}.`)
        return 0
      }
      const r = d.mergeKnown(base, text(theirs), { author: OVERLEAF, track: false })
      if (r.suggestions) this.project.say('suggestions', { file: rel, n: r.suggestions })
      return r.suggestions
    }
    if (both && !(before && ours.equals(before))) {
      const other = (rel ?? file).replace(/(\.[^./]*)?$/, m => ` (Overleaf)${m}`)
      fs.writeFileSync(path.join(rel !== null ? this.project.root : this.top, other), theirs)
      notes.push(`${rel ?? file} was changed on both sides. Yours stays; Overleaf's version is in ${other}.`)
      return 0
    }
    const { old } = replaceFile(here, theirs, this.project.stage)
    fs.rmSync(old, { force: true })
    if (rel !== null) this.project.say('file', { path: rel })
    return 0
  }

  // ---- send ----------------------------------------------------------------------------------------------------

  /** Everything that a click on "Send" would send, and what stays here. */
  async outgoing () {
    if (!this.top) throw new Error('This folder is not a git clone.')
    const w = await this._where()
    if (!w?.head) throw new Error('This clone has no connection to Overleaf.')
    if (!this.project.flushAll()) throw new Error('Not everything is saved to disk yet. Please try again in a moment.')
    const commits = w.up ? Z(await this.run(['log', '-z', '--format=%h%x09%an%x09%at%x09%s', '-n', '100', `${w.up}..${w.head}`])).map(commit) : []
    const unsent = w.up && commits.length ? (await this._changes((await this.run(['merge-base', w.up, w.head])).trim(), w.head)).map(c => ({ status: c.status, file: this._in(c.file) ? this._rel(c.file) : '/' + c.file })) : []
    const behind = w.up ? await this._count(`${w.head}..${w.up}`) : 0
    const st = Z(await this.run(['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--', ...(this.prefix ? [':(literal)' + this.prefix] : ['.'])], { timeout: 120000 }))
    const files = []
    for (const s of st) {
      const file = s.slice(3)
      const code = s.slice(0, 2)
      if (!this._in(file) || code === '!!') continue
      const here = path.join(this.top, file)
      const ours = readOr(here)
      const head = await this._maybe(w.head, file)
      if (ours && head && ours.equals(head)) continue
      if (!ours && !head) continue
      const status = !ours ? 'D' : !head ? 'A' : 'M'
      const link = (() => { try { return fs.lstatSync(here).isSymbolicLink() } catch { return false } })()
      files.push({ file: this._rel(file), status, on: !MADE.test(file) && !link && !(code === '??' && this._ownPdf(file)), big: ours && ours.length > 45e6, hash: sha1(ours || Buffer.alloc(0)), ...show(head || Buffer.alloc(0), ours || Buffer.alloc(0)) })
      if (files.length >= 400) break
    }
    return { url: w.url, branch: w.target, overleaf: w.overleaf, head: w.head, up: w.up, commits, unsent, behind, files }
  }

  // The PDF that belongs to a .tex file beside it is made by compiling.
  _ownPdf (file) { return /\.pdf$/i.test(file) && fs.existsSync(path.join(this.top, file.replace(/\.pdf$/i, '.tex'))) }

  /**
   * @param {{files: {file: string, hash: string}[], message: string, head: string, up: string}} o
   *   exactly what the page showed; if anything is different now, nothing is sent
   */
  send ({ files = [], message, head, up }) {
    return this._alone(async () => {
      const w = await this._where()
      const again = () => Object.assign(new Error('Something changed since this page was made. Please look at it once more.'), { code: 'AGAIN' })
      if (!w?.head || w.head !== head || (w.up || null) !== (up || null)) throw again()
      if (!this.project.flushAll()) throw new Error('Not everything is saved to disk yet. Please try again in a moment.')
      const paths = []
      for (const f of files) {
        const p = (this.prefix ? this.prefix + '/' : '') + f.file
        if (!this._in(p) || p.split('/').includes('..') || p.split('/').includes('.git')) throw new Error('This file does not belong to the paper: ' + f.file)
        if (sha1(readOr(path.join(this.top, p)) || Buffer.alloc(0)) !== f.hash) throw again()
        paths.push(p)
      }
      if (paths.length) {
        if (!message || !message.trim()) throw new Error('Please write a short message.')
        const list = paths.join('\0') + '\0'
        const fresh = []
        for (const p of paths) if (fs.existsSync(path.join(this.top, p))) fresh.push(p)
        if (fresh.length) await this.run(['--literal-pathspecs', 'add', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: fresh.join('\0') + '\0', env: { GIT_OPTIONAL_LOCKS: '1' } })
        await this.run(['--literal-pathspecs', 'commit', '--only', '-q', '-m', message.trim(), '--pathspec-from-file=-', '--pathspec-file-nul'], { input: list, env: { GIT_OPTIONAL_LOCKS: '1' }, timeout: 120000 })
      } else if (w.up && await this._count(`${w.up}..${w.head}`) === 0) throw new Error('There is nothing to send.')
      try {
        await this.run(['push', '--porcelain', w.remote, `refs/heads/${w.branch}:refs/heads/${w.target}`], { timeout: 180000 })
      } catch (e) {
        if (/rejected|fetch first|non-fast-forward/.test(e.git || '')) throw Object.assign(new Error('Overleaf has newer changes. Press Get changes first, then send again.'), { code: 'BEHIND' })
        throw e
      }
      await this.run(['update-ref', `refs/remotes/${w.remote}/${w.target}`, `refs/heads/${w.branch}`])
      this.project.history.add({ kind: 'label', label: 'Sent to Overleaf', author: this.project.me })
      this.project.say('history', {})
      return this.brief()
    })
  }
}

function commit (line) { const [hash, author, t, ...s] = line.split('\t'); return { hash: hash.trim(), author, t: Number(t) * 1000, subject: s.join('\t') } }
function readOr (f) { try { return fs.readFileSync(f) } catch (e) { if (e.code === 'ENOENT' || e.code === 'EISDIR') return null; throw e } }

// A difference that the page can show.
function show (a, b) {
  if (looksBinary(a) || looksBinary(b)) return { binary: true, from: a.length, to: b.length }
  const x = decode(a).text
  const y = decode(b).text
  const hunks = diffHunks(x, y, { join: true, ms: 200 })
  const parts = []
  for (const h of hunks.slice(0, 60)) parts.push({ before: x.slice(Math.max(0, h.fromA - 50), h.fromA), del: x.slice(h.fromA, Math.min(h.toA, h.fromA + 1500)), ins: y.slice(h.fromB, Math.min(h.toB, h.fromB + 1500)), after: x.slice(h.toA, h.toA + 50), line: y.slice(0, h.fromB).split('\n').length })
  return { parts, more: Math.max(0, hunks.length - 60) }
}

// A merge that needs no decision, or null.
function quietMerge (base, ours, theirs) {
  const o = decode(ours)
  const doc = new LiveDoc()
  doc.init(o.text)
  const r = doc.mergeKnown(decode(base).text, decode(theirs).text, { author: OVERLEAF, track: false })
  const text = doc.toString()
  doc.destroy()
  return r.suggestions ? null : encode(text, o.form)
}

function explain (text, e) {
  if (e.killed) return 'Git did not answer in time.'
  if (e.code === 'ENOENT') return 'Git is not installed.'
  if (/could not read (Username|Password)|Authentication failed|terminal prompts disabled|access denied|403/i.test(text)) return 'Overleaf did not accept the sign-in. Run "git fetch" once in the Terminal in this folder, then try again.'
  if (/Could not resolve host|unable to access|Connection (refused|timed out)|Network is unreachable/i.test(text)) return 'Overleaf cannot be reached. Is the computer online?'
  if (/index\.lock/.test(text)) return 'Another git program is working in this folder. Please try again in a moment.'
  return text.split('\n').filter(Boolean).slice(-3).join(' ').replace(/^(fatal|error): /, '') || `Git stopped with an error (${e.code}).`
}
