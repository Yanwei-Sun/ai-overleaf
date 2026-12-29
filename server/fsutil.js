// Files on disk: reading text without damaging it, replacing a file without losing what somebody else
// wrote to it in the same instant, and keeping every path inside the project.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'

export let native = null
try { native = createRequire(import.meta.url)('../native/fsextra.node') } catch { /* other machine: the slower way below */ }

export const sha1 = s => crypto.createHash('sha1').update(s).digest('hex')

export class PathError extends Error {
  constructor (message) { super(message); this.code = 'BADPATH' }
}

// ---- text ------------------------------------------------------------------------------------------

// One line of a file, valid UTF-8 or not: bytes that are not UTF-8 are read as Latin-1.
const UTF8 = /[\xC2-\xDF][\x80-\xBF]|[\xE0-\xEF][\x80-\xBF]{2}|[\xF0-\xF4][\x80-\xBF]{3}/g
const strict = b => { try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b) } catch { return null } }
const loose = s => s.replace(UTF8, x => strict(Buffer.from(x, 'latin1')) ?? x)

/**
 * Bytes to text. Line ends become \n; `form` remembers how to write the file back: with a byte order mark, with
 * Windows line ends, as Latin-1; and in a UTF-8 file with some wrong bytes, `odd`: the bytes of the lines that have
 * them, so that those he does not touch stay as they are.
 */
export function decode (buf) {
  const form = { bom: false, crlf: false, latin1: false }
  if (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) { form.bom = true; buf = buf.subarray(3) }
  let text = strict(buf)
  if (text === null) {
    const raw = buf.toString('latin1')
    if (loose(raw) === raw) { form.latin1 = true; text = raw } else {
      const lines = raw.split('\n').map(s => ({ bytes: Buffer.from(s.replace(/\r$/, ''), 'latin1'), text: loose(s).replace(/\r$/, '') }))
      const odd = new Set(lines.filter(x => strict(x.bytes) === null).map(x => x.text))
      form.odd = Map.groupBy(lines.filter(x => odd.has(x.text)), x => x.text)
      text = loose(raw)
    }
  }
  if (text.includes('\r')) {
    const crlf = text.split('\r\n').length - 1
    const all = text.split('\n').length - 1
    form.crlf = crlf > all / 2
    text = text.replace(/\r\n?/g, '\n')
  }
  return { text, form }
}

export function encode (text, form = {}) {
  if (form.odd?.size) {
    const eol = Buffer.from(form.crlf ? '\r\n' : '\n')
    const used = new Map() // the same words can be there twice, in different bytes
    const bytes = s => {
      const list = form.odd.get(s)
      if (!list) return Buffer.from(s, 'utf8')
      used.set(s, (used.get(s) ?? -1) + 1)
      return list[Math.min(used.get(s), list.length - 1)].bytes
    }
    return Buffer.concat([...(form.bom ? [Buffer.from([0xEF, 0xBB, 0xBF])] : []), ...text.split('\n').flatMap((s, i) => (i ? [eol, bytes(s)] : [bytes(s)]))])
  }
  if (form.crlf) text = text.replace(/\n/g, '\r\n')
  if (form.latin1 && /^[\0-\xFF]*$/.test(text)) return Buffer.from(text, 'latin1')
  const b = Buffer.from(text, 'utf8')
  return form.bom ? Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), b]) : b
}

export function looksBinary (buf) {
  const n = Math.min(buf.length, 8000)
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true
  return false
}

const TEXT_EXT = new Set(['tex', 'bib', 'sty', 'cls', 'bst', 'bbl', 'txt', 'md', 'markdown', 'tikz', 'ltx', 'dtx', 'ins', 'def', 'cfg', 'clo', 'csv', 'tsv', 'json', 'yml', 'yaml', 'toml', 'xml', 'html', 'css', 'js', 'mjs', 'ts', 'py', 'r', 'jl', 'm', 'sh', 'c', 'h', 'cpp', 'java', 'lua', 'rnw', 'rmd', 'gitignore', 'latexmkrc', 'asy', 'gp', 'svg', 'bbx', 'cbx', 'lbx', 'ldf', 'ist', 'log', 'out', 'aux', 'blg', 'toc', 'pgf', 'plt', 'dat', 'gitattributes', 'mk', 'tcl'])
const BINARY_EXT = new Set(['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'eps', 'ps', 'zip', 'gz', 'tgz', 'docx', 'xlsx', 'pptx', 'mp4', 'mov', 'mp3', 'wav', 'ttf', 'otf', 'woff', 'woff2', 'npz', 'npy', 'pkl', 'parquet', 'tif', 'tiff', 'bmp', 'ico', 'heic', 'synctex', 'dvi', 'xdv', 'pyc', 'node', 'dylib', 'so', 'o', 'a'])
const extOf = name => { const m = /\.([^.]+)$/.exec(name); return m ? m[1].toLowerCase() : '' }

export function kindOf (name) {
  const e = extOf(name)
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico'].includes(e)) return 'image'
  if (e === 'pdf') return 'pdf'
  if (TEXT_EXT.has(e) || /^(makefile|latexmkrc|readme|license|\.gitignore|\.gitattributes)$/i.test(name)) return 'text'
  if (BINARY_EXT.has(e)) return 'binary'
  return 'unknown'
}

/** Is this a file that opens in the editor? Unknown names are decided by their content. */
export function isTextFile (abs) {
  const k = kindOf(path.basename(abs))
  if (k !== 'unknown') return k === 'text'
  try {
    const st = fs.statSync(abs)
    if (st.size > 2e6) return false
    return !looksBinary(fs.readFileSync(abs))
  } catch { return false }
}

export const MAX_TEXT = 12e6

export function readText (abs) {
  const st = fs.statSync(abs, { bigint: true })
  if (st.size > BigInt(MAX_TEXT)) throw Object.assign(new Error('This file is too large to edit here.'), { code: 'TOOBIG' })
  const buf = fs.readFileSync(abs)
  return { ...decode(buf), stamp: stampOf(st), bytes: buf.length }
}

export const stampOf = st => `${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`
export const inodeOf = stamp => stamp ? stamp.split(':')[0] : null
export function stamp (abs) {
  try { return stampOf(fs.statSync(abs, { bigint: true })) } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw e }
}

// ---- paths -----------------------------------------------------------------------------------------

export const slash = p => p.split(path.sep).join('/')

// On Windows a name like these is no file in the folder where it seems to be: a:b, con.tex, "main.tex.".
const ODD = /[:*?"<>|]|[. ]$|^(?:con|prn|aux|nul|com[\d¹²³]|lpt[\d¹²³]|conin\$|conout\$)(?:\.|$)/i
const odd = rel => process.platform === 'win32' && rel.split(/[\\/]/).some(n => !/^\.{0,2}$/.test(n) && ODD.test(n))

/**
 * The absolute path of a project file. Refuses everything outside the project, also through symbolic links.
 * The file itself may not exist yet; then its nearest existing folder is checked.
 */
export function inside (root, rel) {
  if (typeof rel !== 'string' || rel.includes('\0')) throw new PathError('Not a valid path.')
  if (path.isAbsolute(rel)) throw new PathError('Only paths inside the project are allowed.')
  if (odd(rel)) throw new PathError('Windows cannot have a file with this name.')
  const abs = path.resolve(root, rel)
  if (abs !== root && !abs.startsWith(root + path.sep)) throw new PathError('This path is outside the project.')
  let probe = abs
  for (;;) {
    let real
    try { real = fs.realpathSync.native(probe) } catch (e) {
      // A dangling link also has no real path: never write through it.
      let link = false
      try { link = fs.lstatSync(probe).isSymbolicLink() } catch {}
      if (link) throw new PathError('This link points to a file that does not exist.')
      if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e
      const up = path.dirname(probe)
      if (up === probe) throw new PathError('This path is outside the project.')
      probe = up
      continue
    }
    if (real !== root && !real.startsWith(root + path.sep)) throw new PathError('This path leads outside the project.')
    const place = probe === abs ? real : path.join(real, path.relative(probe, abs))
    if (/(^|\/)\.git(\/|$)/i.test(slash(path.relative(root, place)))) throw new PathError('This belongs to git.')
    return place
  }
}

const BAD_NAME = /[\0-\x1F\x7F/\\:*?"<>|]/
/** A name for a new file or folder: something that also works on Overleaf and in git. */
export function checkName (name) {
  if (typeof name !== 'string' || !name.trim() || name === '.' || name === '..' || BAD_NAME.test(name) || name.length > 200 || /^\s|\s$/.test(name)) throw new PathError('This name cannot be used.')
  return name
}

// The files of a paper. A guest makes no others: a name such as CLAUDE.md, .claude/settings.json or latexmkrc is for one of
// his programs its settings, with commands that it would run on this Mac.
const PAPER_EXT = new Set(['tex', 'ltx', 'bib', 'bst', 'bbx', 'cbx', 'lbx', 'sty', 'cls', 'clo', 'def', 'tikz', 'pgf', 'csv', 'tsv', 'dat', 'txt', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'tif', 'tiff', 'eps', 'ps', 'pdf', 'ttf', 'otf'])
export function checkGuestName (rel, folder = false) {
  if (rel.split('/').some(part => part.startsWith('.'))) throw new PathError('A name cannot begin with a dot.')
  if (!folder && !PAPER_EXT.has(extOf(path.basename(rel)))) throw new PathError('Only files of a paper can be added: text, references, figures and styles.')
}

// ---- replacing a file --------------------------------------------------------------------------------

/** Finds a folder for the new version of a file on the same volume as the file, outside the project if possible. */
export class Stage {
  constructor (dirs) { this.dirs = dirs; this.byDev = new Map(); this.n = 0 }

  dirFor (target) {
    const dev = fs.statSync(path.dirname(target)).dev
    let found = this.byDev.get(dev)
    if (found === null || (found && fs.existsSync(found))) return found // macOS clears its folder for temporary files now and then
    found = null
    for (const d of this.dirs) {
      try {
        fs.mkdirSync(d, { recursive: true, mode: 0o700 })
        if (fs.statSync(d).dev === dev) { found = d; break }
      } catch {}
    }
    this.byDev.set(dev, found)
    return found
  }

  name (target) { return `ll-${process.pid}-${Date.now().toString(36)}-${++this.n}-${path.basename(target).slice(-40)}` }
}

/**
 * Puts `data` at `target` in one step. What was there until this moment is not thrown away: it is returned
 * as a file (`old`), so that the caller can see whether somebody had written to it. `stamp` names the state of the
 * file that we wrote; it is null if somebody else wrote to it again in the same instant.
 * `before` hears in the last instant where the old file will be, and the number of the new one (its inode): if the program
 * dies here, the next start knows whether what it finds at `old` is the old file, or the new one that never got its place.
 */
export function replaceFile (target, data, stage, before) {
  const st = fs.statSync(target)
  const dir = stage.dirFor(target)
  const next = dir ? path.join(dir, stage.name(target)) : path.join(path.dirname(target), '.' + stage.name(target))
  let mine = null
  const stampNow = () => { const s = fs.statSync(target, { bigint: true }); return mine && s.ino === mine.ino && s.size === mine.size && s.mtimeNs === mine.mtimeNs ? stampOf(s) : null }
  try {
    fs.writeFileSync(next, data, { mode: st.mode & 0o7777, flag: 'wx' })
    fs.chmodSync(next, st.mode & 0o7777)
    if (native) {
      try { native.copyMeta(target, next) } catch {}
      mine = fs.statSync(next, { bigint: true })
      before?.({ old: next, ino: String(mine.ino) })
      try {
        native.swap(next, target)
        return { old: next, stamp: stampNow() }
      } catch (e) { if (e.code === 'ENOENT') throw e }
    }
    // Without the exchange of two names: keep a second name for the old file, then rename over it.
    const old = next + '.old'
    mine = fs.statSync(next, { bigint: true })
    before?.({ old, ino: String(mine.ino) })
    fs.linkSync(target, old)
    fs.renameSync(next, target)
    return { old, stamp: stampNow() }
  } catch (e) {
    fs.rmSync(next, { force: true })
    if (e.code === 'ENOENT' || e.code === 'ENOSPC' || e.code === 'EDQUOT') throw e
    // Last resort (a volume without links): write in place.
    const old = path.join(os.tmpdir(), stage.name(target) + '.old')
    fs.copyFileSync(target, old)
    before?.({ old })
    fs.writeFileSync(target, data)
    return { old, stamp: null }
  }
}

/** Gives a file its place, also if one is there. On Windows another program, such as a virus scanner, can hold it for a moment. */
export function rename (a, b) {
  for (let n = 1; ; n++) {
    try { fs.renameSync(a, b); return } catch (e) {
      if (process.platform !== 'win32' || !/^E(?:PERM|ACCES|BUSY)$/.test(e.code) || n > 20) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5 * n)
    }
  }
}

/** Moves a file, a link or a folder, also to another disk. */
export function move (a, b) {
  try { fs.renameSync(a, b); return } catch (e) { if (e.code !== 'EXDEV') throw e }
  if (fs.lstatSync(a).isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(a), b)
  else fs.cpSync(a, b, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true })
  fs.rmSync(a, { recursive: true })
}

/** Writes one of our own files in one step. */
export function writeOwn (file, data, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, data, { mode })
  rename(tmp, file)
}

export function readJson (file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}
