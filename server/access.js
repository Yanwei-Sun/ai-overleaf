// The outside door: the links, and what each kind of link allows.
//
// A link is https://<address>/s/<key>. The keys are random (192 bits) and lie in data/links.json, which only he can read.
// The browser keeps the keys it was given in a cookie; for each paper the strongest one counts. Kinds:
//   me    he himself on another computer: all his papers
//   edit  a co-author: one paper
//   view  a reader: one paper
//   ask   the extension of his browser, inside Overleaf: it may ask and read the answers (overleaf.js), and
//         opens no paper. It is no link: it comes in a header, never in an address or a cookie

import crypto from 'node:crypto'
import path from 'node:path'
import { AsyncLocalStorage } from 'node:async_hooks'
import * as Y from 'yjs'
import { TEXT } from '../shared/review.js'
import { readJson, writeOwn } from './fsutil.js'

/** Who is acting at the moment: { name, kind: 'user', guest }. Empty: he himself. */
export const acting = new AsyncLocalStorage()

const RANK = { view: 1, edit: 2, me: 3, local: 4 }
export const may = (right, needed) => !!needed && (RANK[right] || 0) >= RANK[needed]
export const stronger = (a, b) => (RANK[b] || 0) > (RANK[a] || 0) ? b : a

// The weakest right that is enough for a request from outside. What is not here is only possible on this Mac: a new
// function of the program is closed to the outside until somebody writes it down here.
const view = ['home', 'project.join', 'project.words', 'doc.open', 'doc.close', 'selection', 'search', 'comment.list', 'compile.state', 'sync.forward', 'sync.inverse']
const edit = ['doc.restore', 'doc.rescue', 'doc.flush', 'review.list', 'project.set', 'file.create', 'file.folder', 'file.rename', 'file.delete', 'trash.list', 'trash.restore', 'search.replace',
  'comment.add', 'comment.reply', 'comment.resolve', 'comment.edit', 'comment.delete', 'history.list', 'history.compare', 'history.label',
  'compile', 'compile.stop', 'compile.clear', 'compile.log', 'doi', 'bib.add']
// What settles marked changes is only for him, and so is his AI.
const me = ['review.act', 'history.restoreFile', 'history.restoreProject', 'settings.set', 'share.get', 'share.set', 'ai.edit', 'ai.chat', 'ai.back', 'ai.fresh', 'ai.comment', 'ai.reply', 'ai.stop', 'ai.clear', 'git.brief', 'git.fetch', 'git.merge', 'git.outgoing', 'git.send']
const NEEDS = new Map([...view.map(m => [m, 'view']), ...edit.map(m => [m, 'edit']), ...me.map(m => [m, 'me'])])
export const needs = method => NEEDS.get(method) || null

/** Files of a paper: /p/<id>/<what> */
export const FILES = { file: 'view', 'output.pdf': 'view', 'source.zip': 'view', version: 'edit', upload: 'edit' }

// What a guest's window hears. Not in this list: his chat, his settings, Overleaf, the links.
export const HEARS = new Set(['tree', 'history', 'conf', 'index', 'aux', 'compile', 'pending', 'comments', 'renamed', 'missing', 'problem', 'trouble', 'suggestions', 'saved', 'file', 'people', 'reload'])

/** What a guest may change with project.set. */
export const GUEST_SETS = ['main', 'autoCompile']

/**
 * What a guest's browser may send into a document: words, written under the number of his own window. Anything else (marks,
 * pictures in the text, words under somebody else's number, parts that lead nowhere) comes only from a changed program.
 * Throws, or returns nothing. mine: whether a number belongs to this window; have: how much of a number is there already.
 */
export function onlyWords (update, mine, have) {
  const next = new Map()
  for (const s of Y.decodeUpdate(update).structs) {
    const { client, clock } = s.id
    const at = next.get(client) ?? have(client)
    if (!(s instanceof Y.Item || s instanceof Y.GC) || clock > at || !mine(client)) throw new Error('This is not a change of the text.')
    next.set(client, Math.max(at, clock + s.length))
    if (s instanceof Y.GC || s.content instanceof Y.ContentDeleted) continue
    if (!(s.content instanceof Y.ContentString) || s.parentSub !== null || (s.parent !== null && s.parent !== TEXT) || s.content.str.includes('\r')) throw new Error('This is not a change of the text.')
  }
}

export const COOKIE = '__Host-latexlive'
const KEY = /^[\w-]{32}$/
const hash = s => crypto.createHash('sha256').update(String(s)).digest('base64')

const DAY = Number(process.env.LATEX_LIVE_DAY) || 400e6
/** What one link may use, so that a link in wrong hands can neither stop the program for the others nor fill the disk: about a third of the time, and so much a day. */
export class Budget {
  constructor () { this.free = 0; this.day = 0; this.bytes = 0 }

  spend (ms, bytes = 0) {
    const now = Date.now()
    this.free = Math.max(now, this.free) + 2 * ms
    if (now - this.day > 864e5) { this.day = now; this.bytes = 0 }
    this.bytes += bytes
  }

  /** ms until the next request is taken */
  get wait () { const n = this.free - Date.now(); return n > 100 ? Math.min(n, 8000) : 0 }
  get full () { return this.bytes > DAY && Date.now() - this.day < 864e5 }
}
export class Links {
  constructor (data) {
    this.file = path.join(data, 'links.json')
    const x = readJson(this.file, {})
    this.list = Array.isArray(x.links) ? x.links.filter(l => l && KEY.test(l.key) && (RANK[l.kind] || l.kind === 'ask')) : []
    this.budgets = new Map()
    this._index()
  }

  _index () {
    const on = ask => new Map(this.list.filter(l => l.on && (l.kind === 'ask') === ask).map(l => [hash(l.key), l]))
    this.byKey = on(false)
    this.asking = on(true)
  }
  _save () { writeOwn(this.file, JSON.stringify({ links: this.list }, null, 1)); this._index() }

  /** The link with this key, if it is switched on. */
  find (key) { return KEY.test(key) ? this.byKey.get(hash(key)) || null : null }
  /** Is this the key of the extension? */
  asks (key) { return KEY.test(key) && this.asking.has(hash(key)) }
  get (kind, project) { return this.list.find(l => l.kind === kind && (kind === 'me' || kind === 'ask' || l.project === project)) || null }

  set (kind, project, { on, fresh }) {
    if (!['me', 'edit', 'view', 'ask'].includes(kind)) throw new Error('This kind of link does not exist.')
    let l = this.get(kind, project)
    if (!l) { l = { id: crypto.randomBytes(6).toString('hex'), kind, project: kind === 'me' || kind === 'ask' ? null : project, key: '', on: false, t: Date.now() }; this.list.push(l) }
    if (!l.key || fresh) { l.key = crypto.randomBytes(24).toString('base64url'); l.t = Date.now(); if (fresh) l.on = true }
    if (typeof on === 'boolean') l.on = on
    this._save()
    return l
  }

  /** What the links of a browser have used so far. */
  budget (keys) {
    const id = this.list.find(l => l.kind !== 'me' && keys.includes(l.key))?.key || keys[0]
    if (!this.budgets.has(id)) this.budgets.set(id, new Budget())
    return this.budgets.get(id)
  }

  /** Has anybody else ever been able to write in this paper? */
  guests (project) { return this.list.some(l => l.kind === 'edit' && l.project === project) }

  /** The keys in the cookie of a request. */
  keys (header) {
    const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w.-]+)`).exec(header || '')
    return m ? m[1].split('.').filter(k => KEY.test(k)).slice(0, 20) : []
  }

  /** What the holder of these keys may do in this paper: 'view', 'edit', 'me' or null. */
  right (keys, project) {
    let best = null
    for (const k of keys) { const l = this.find(k); if (l && (l.kind === 'me' || l.project === project)) best = stronger(best, l.kind) }
    return best
  }

  /** The strongest right in any paper. */
  best (keys) { return keys.reduce((b, k) => stronger(b, this.find(k)?.kind || null), null) }

  /** The cookie after a link was opened: the newest first, those that no longer work are dropped. */
  cookie (keys, key) {
    const list = [key, ...keys.filter(k => k !== key && this.find(k))].slice(0, 20)
    return `${COOKIE}=${list.join('.')}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=31536000`
  }
}

/** The name that a guest gave, fit to be shown. Nobody can call himself like him or like an AI agent. */
export function guestName (name, taken) {
  const n = String(name ?? '').normalize('NFC').replace(/[\p{C}<>]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40).trim()
  if (!n || n === '__proto__') return null
  return [...taken, 'claude', 'codex', 'gemini', 'agent', 'ai', 'outside'].some(t => t.toLowerCase() === n.toLowerCase()) ? n + ' (guest)' : n
}
