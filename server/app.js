// The running program: settings, open projects, and the list of recent ones.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'
import { Project } from './project.js'
import { Compiler } from './compile.js'
import { Assistant } from './ai.js'
import { Overleaf } from './overleaf.js'
import { Pairing } from './pairing.js'
import { Git } from './git.js'
import { Links, may } from './access.js'
import { Stage, readJson, writeOwn, sha1, PathError } from './fsutil.js'

export const TOOL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const VERSION = JSON.parse(fs.readFileSync(path.join(TOOL, 'package.json'), 'utf8')).version

const DEFAULTS = {
  name: '',
  theme: 'light',
  fontSize: 13,
  lineHeight: 1.6,
  font: 'menlo',
  spelling: 'en-US',
  dictionary: [],
  autoClose: true,
  autoComplete: true,
  tectonic: path.join(os.homedir(), '.local', 'bin', 'tectonic'),
  aiCommand: 'claude',
  aiModel: '',
  aiEffort: '',
  aiQuick: 'medium', // the effort for the quick buttons in Overleaf: seconds instead of half a minute
  aiDirect: true, // the new words of an answer go into the paper in Overleaf by themselves; false: with a click
  aiMark: 'ai', // the name of the mark around the new words of his AI in Overleaf: \ai{...}; each co-author can have an own one (\abai)
  aiGuide: '', // what a chat reads that shall answer in a project of Overleaf; without it the AGENTS.md of this program
  aiNew: false, // in a project of Overleaf without a session of his a new AI answers at once; false: he chooses there first
  // Which AIs he can choose between in Overleaf (ais.js). The first one is the command above.
  ais: [{ id: 'opus' }, { id: 'gpt', command: 'codex exec', model: 'gpt-6.3-astra', effort: 'max', quick: 'max' }],
  aiEdit: true,
  recent: []
}

function fullName () {
  try { if (process.platform === 'darwin') return execFileSync('/usr/bin/id', ['-F'], { encoding: 'utf8', timeout: 2000 }).trim().split(/\s+/)[0] } catch {}
  return os.userInfo().username
}

// Two programs with one paper take each other's words for changes of an agent, and what he is typing could come twice.
// The system keeps this lock on the folder of the paper until the program is gone, however it ends.
function holdFolder (root) {
  const { O_RDONLY, O_NONBLOCK } = fs.constants
  const O_EXLOCK = 0x20 // macOS
  for (let t = 0; ; t += 50) {
    try { return fs.openSync(root, O_RDONLY | O_NONBLOCK | O_EXLOCK) } catch (e) {
      if (e.code !== 'EAGAIN') return null // a disk without locks
      if (t >= 2000) throw new PathError('This paper is open in another copy of LaTeX Live. Close that copy first.')
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50) // the other one may be ending just now
    }
  }
}

export class App extends EventEmitter {
  constructor ({ data = process.env.LATEX_LIVE_DATA || path.join(TOOL, 'data') } = {}) {
    super()
    this.data = path.resolve(data)
    fs.mkdirSync(this.data, { recursive: true, mode: 0o700 })
    this.settingsFile = path.join(this.data, 'settings.json')
    this.settings = { ...DEFAULTS, ...readJson(this.settingsFile, {}) }
    if (!this.settings.name) this.settings.name = fullName() || 'You'
    this.stage = new Stage([path.join(this.data, 'tmp'), path.join(os.tmpdir(), 'latex-live')])
    this._cleanStage()
    this.projects = new Map()
    this.token = this._token()
    this.links = new Links(this.data)
    // Is the outside door open, and at which address does the world find it? `also`: further addresses that lead here.
    this.online = { on: false, address: null, also: [], ...readJson(path.join(this.data, 'online.json'), {}) }
    this.overleaf = new Overleaf(this)
    this.pairing = new Pairing()
  }

  _token () {
    const f = path.join(this.data, 'token')
    try { const t = fs.readFileSync(f, 'utf8').trim(); if (/^[\w-]{32,}$/.test(t)) return t } catch {}
    const t = crypto.randomBytes(32).toString('base64url')
    writeOwn(f, t + '\n')
    return t
  }

  // Replaced files that a crash left behind. They are only copies of what is in the diary; old ones go.
  _cleanStage () {
    for (const d of this.stage.dirs) {
      let list = []
      try { list = fs.readdirSync(d) } catch {}
      for (const n of list) { const f = path.join(d, n); try { if (n.startsWith('ll-') && Date.now() - fs.statSync(f).mtimeMs > 864e5) fs.rmSync(f, { force: true }) } catch {} }
    }
  }

  saveSettings () { writeOwn(this.settingsFile, JSON.stringify(this.settings, null, 1)) }

  setOnline (o) {
    const clean = a => { const u = new URL(String(a)); if (!/^https?:$/.test(u.protocol)) throw new Error('This is not an address.'); return u.origin }
    if ('address' in o) this.online.address = o.address ? clean(o.address) : null
    if ('also' in o) this.online.also = (o.also || []).map(clean)
    if ('on' in o) this.online.on = !!o.on
    writeOwn(path.join(this.data, 'online.json'), JSON.stringify(this.online, null, 1))
  }

  /** The browser that shows this number gets the key of the extension. */
  allow (code) {
    const { who } = this.pairing.allow(code, this.links.set('ask', null, { on: true }).key)
    this.visit(`button | ${who}`)
    return { who }
  }

  /** Who came in through the outside door, one line each. */
  visit (text) { try { fs.appendFileSync(path.join(this.data, 'visits.log'), `${new Date().toISOString()} ${text}\n`, { mode: 0o600 }) } catch {} }

  setSettings (o) {
    for (const k of Object.keys(DEFAULTS)) {
      if (!(k in o) || k === 'recent') continue
      if (typeof o[k] !== typeof DEFAULTS[k] && !Array.isArray(DEFAULTS[k])) continue
      this.settings[k] = o[k]
    }
    this.saveSettings()
    for (const p of this.projects.values()) p.say('settings', null)
  }

  /** What a window may know of the settings. A guest gets the look and his own name; the programs of this Mac stay here. */
  publicSettings (right = 'local', name = null) {
    const { recent, ...s } = this.settings
    if (right === 'local') return s
    const { aiCommand, ais, tectonic, ...mine } = s
    if (may(right, 'me')) return mine
    const { theme, fontSize, lineHeight, font, spelling, autoClose, autoComplete } = DEFAULTS
    return { theme, fontSize, lineHeight, font, spelling, autoClose, autoComplete, dictionary: s.dictionary, name }
  }

  recents () {
    return this.settings.recent.map(r => { const p = this.projects.get(this.idOf(r.path)); return { ...r, id: this.idOf(r.path), name: p ? p.name : r.name, exists: fs.existsSync(r.path), open: !!p } })
  }

  forget (p) { this.settings.recent = this.settings.recent.filter(r => r.path !== p); this.saveSettings() }

  idOf (root) { return sha1(root).slice(0, 12) }

  /** Opens a folder (or the folder of a .tex file) as a project. */
  open (folder) {
    let p = path.resolve(String(folder).replace(/^~(?=\/|$)/, os.homedir()))
    let main = null
    if (!fs.existsSync(p)) throw new PathError('This folder does not exist: ' + p)
    p = fs.realpathSync.native(p)
    if (!fs.statSync(p).isDirectory()) { if (/\.(tex|ltx)$/i.test(p)) main = path.basename(p); p = path.dirname(p) }
    if (p === '/' || p === os.homedir() || p === TOOL) throw new PathError('Please choose the folder of the paper itself.')
    const id = this.idOf(p)
    let project = this.projects.get(id)
    if (!project) {
      const lock = holdFolder(p)
      project = new Project({ root: p, dir: path.join(this.data, 'projects', id), stage: this.stage, settings: this.settings })
      project.id = id
      project.lock = lock
      project.compiler = new Compiler(project, this.settings)
      project.compiler.guarded = () => this.links.guests(id)
      project.ai = new Assistant(project, this)
      project.git = new Git(project)
      this.projects.set(id, project)
      this.emit('project', project)
    }
    if (main && project.exists(main)) project.set({ main })
    this.settings.recent = [{ path: p, name: project.name, t: Date.now() }, ...this.settings.recent.filter(r => r.path !== p)].slice(0, 30)
    this.saveSettings()
    return project
  }

  /** A project by id; a recent one is opened again if necessary. */
  project (id) {
    const p = this.projects.get(id)
    if (p) return p
    const r = this.settings.recent.find(r => this.idOf(r.path) === id)
    if (r) return this.open(r.path)
    throw new PathError('This project is not known.')
  }

  /** For agents: the open project that contains this folder, or the only one, or the last one used. */
  find (where) {
    const list = [...this.projects.values()]
    if (where) {
      const byId = this.projects.get(where)
      if (byId) return byId
      let w = path.resolve(String(where))
      try { w = fs.realpathSync.native(w) } catch {}
      const hit = list.filter(p => w === p.root || w.startsWith(p.root + path.sep) || p.root.startsWith(w + path.sep)).sort((a, b) => b.root.length - a.root.length)[0]
      if (hit) return hit
    }
    return list.sort((a, b) => (b.used || 0) - (a.used || 0))[0] || null
  }

  async closeProject (id) {
    const p = this.projects.get(id)
    if (!p) return
    this.projects.delete(id)
    p.compiler.stop()
    p.ai.stopAll()
    await p.close()
    if (p.lock !== null) fs.closeSync(p.lock)
  }

  async close () { await this.overleaf.end(); for (const id of [...this.projects.keys()]) await this.closeProject(id) }
}
