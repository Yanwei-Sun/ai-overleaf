// One open text file: the shared (Yjs) text that people type in, and the merge with whatever
// other programs write to the same file on disk. No file access in here.
//
// The hard part is an agent that writes the whole file from a copy it read some time ago, perhaps hours. Its
// text lacks what was typed since, and taken at face value it would delete those words. So the document
// remembers every version that was on disk, finds the one the agent started from (the one that explains its
// text with the smallest change), and applies only the agent's own changes.

import * as Y from 'yjs'
import { ChangeSet, Text } from '@codemirror/state'
import { EventEmitter } from 'node:events'
import { diffHunks, hunkCost, slideRange, tokenize } from '../shared/textdiff.js'
import { TEXT, CHANGES, locateAll, emptyRecords, relRange, newId } from '../shared/review.js'

// When an agent's text lacks a passage, either the agent has not seen it yet or it removed it on purpose.
// These times (ms) decide the doubtful cases. The rule behind them: words that he typed stay in the text;
// at most they get a suggestion. Time alone is no proof, because a slow agent can come back after an hour.
const TIME = {
  protect: 8000, //       words typed this recently are never removed by a write to the file
  userInPlace: 5000, //   something else stands where he typed, and nothing else is missing: ask
  userGoneOnly: 20000, // the write did nothing but remove one passage: believe it, but show it
  userAsk: 10000, //      one passage is missing and other places changed: ask
  agentGone: 10000, //    the same for a passage by an agent: believe it
  agentTwin: 3000, //     two agents added something at the same place at the same moment
  pause: 30000, //        he has not typed for so long, and the version that fits was there for a moment only
  lines: 600000, //       an agent may not know lines that are not older than this
  cut: 10000, //          he deletes some words and types others for them: one change if it takes no longer
  tooNew: 2000 //         nobody can have read this yet
}
const PROOF = 12 // characters that two texts share at one place by more than chance

// The versions share their unchanged parts, so thousands of them take little room.
const KEEP_MS = 48 * 3600e3
const KEEP_VERSIONS = 10000
const KEEP_CHARS = 40e6 // new text in all of them together
const GROUP_GAP = 30 // edits of one write that are at most this far apart are one change
const MAX_SUGGESTIONS = 12

export const NOBODY = { name: 'LaTeX Live', kind: 'system' }

const isBlank = w => w.charCodeAt(0) <= 32
const isWord = c => c !== undefined && /[\p{L}\p{N}\p{M}]/u.test(c)

export function toChangeSet (a, b, opts) {
  return ChangeSet.of(diffHunks(a, b, opts).map(h => ({ from: h.fromA, to: h.toA, insert: Text.of(b.slice(h.fromB, h.toB).split('\n')) })), a.length)
}

function composeAll (list, lo, hi) {
  if (hi - lo === 1) return list[lo].cs
  const mid = (lo + hi) >> 1
  return composeAll(list, lo, mid).compose(composeAll(list, mid, hi))
}

// Joins the single letters of earlier typing to passages: about 4 seconds each, longer ones the older they are.
function packLog (log, now, cuts = new Set()) {
  const out = []
  let group = []
  const close = () => { if (group.length) out.push(group.length === 1 ? group[0] : { cs: composeAll(group, 0, group.length), author: group[0].author, t0: group[0].t0, t: group[group.length - 1].t, s0: group[0].s0, s1: group[group.length - 1].s1 }); group = [] }
  for (const e of log) {
    if (group.length && (now - e.t < 15000 || cuts.has(e.s0) || e.author.kind !== group[0].author.kind || e.t - group[0].t0 > Math.max(4000, (now - e.t) / 50))) close()
    group.push(e)
  }
  close()
  return out
}

// A text that was in the file. `cs` leads to it from the version before, `delta` says which words that added or took.
class Version {
  constructor (o) { Object.assign(this, o) }
  get text () { return this.doc.toString() }

  follow (last, cs) {
    this.cs = cs
    this.doc = cs.apply(last.doc)
    this.size = 200
    const words = new Map()
    const count = (s, k) => { for (const w of tokenize(s)) if (!isBlank(w)) words.set(w, (words.get(w) || 0) + k) }
    cs.iterChanges((fromA, toA, fromB, toB, insert) => { this.size += insert.length; count(last.doc.sliceString(fromA, toA), -1); count(insert.toString(), 1) }, true)
    this.delta = [...words].filter(x => x[1])
    return this
  }

  /** Did he or an agent add words between the version before and this one that are in from..to? */
  isNew (from, to) {
    let hit = false
    this.cs?.iterChangedRanges((fA, tA, fB, tB) => { if (fB < to && from < tB) hit = true })
    return hit
  }
}

export class LiveDoc extends EventEmitter {
  constructor ({ now = () => Date.now() } = {}) {
    super()
    this.now = now
    this.ydoc = new Y.Doc()
    // Where he and an agent add something at the same place, Yjs puts the lower number first: his word stays whole.
    this.ydoc.clientID = 0xff000000 + Math.floor(Math.random() * 0xffffff)
    this.ytext = this.ydoc.getText(TEXT)
    this.records = this.ydoc.getMap(CHANGES)
    this.text = Text.empty // the same text in CodeMirror's form, to turn Yjs events into change sets
    this.log = [] // every change of the text: { cs, author, t0, t, s0, s1 }; it covers the numbers s0 to s1
    this.seq = 0 // how many changes there were
    this.versions = [] // what was on disk, oldest first: { origin: 'live' | 'disk', t, seq, cs0 } and see Version
    this.began = null // versions of an earlier session have no log: everything since then was changed before this time
    this.anchors = new Map() // places that must keep their position: id -> { from, to }
    this.trackAgents = true
    this.trackUser = false
    this.trackGuests = true
    this.replaying = false // while the diary of an earlier session is read
    this._string = ''
    this._disk = null
    this._runs = []
    this._bag = new Map()
    this.ytext.observe((ev, tr) => this._onText(ev, tr))
    this._back = new Map() // marks that a guest's browser has changed: id -> what they were
    this.records.observe((ev, tr) => {
      this._stale = true
      this._recordsChanged = true
      if (tr.origin?.author?.guest) for (const [id, c] of ev.changes.keys) this._back.set(id, c.action === 'add' ? null : c.oldValue)
    })
    this.ydoc.on('update', (update, origin) => this.emit('update', update, origin))
  }

  destroy () { this.ydoc.destroy(); this.removeAllListeners() }

  get length () { return this.text.length }
  /** The text of the newest version. */
  get disk () {
    if (this._disk === null && this.versions.length) this._disk = this.versions[this.versions.length - 1].text
    return this._disk
  }

  toString () {
    if (this._string === null) this._string = this.text.toString()
    return this._string
  }

  // ---- changes of the text ---------------------------------------------------------------------

  /** An update from a browser. */
  applyUpdate (update, origin) {
    Y.applyUpdate(this.ydoc, update, origin)
    // Which changes are marked is not for a guest to decide, whatever his browser sends.
    if (this._back.size) {
      const back = [...this._back]
      this._back.clear()
      this.ydoc.transact(() => { for (const [id, rec] of back) if (rec) this.records.set(id, rec); else this.records.delete(id) }, { author: NOBODY })
    }
    this._settle()
  }

  /** Changes from the server side: [{ from, to, insert }] in positions of the current text. */
  edit (edits, origin) {
    const list = edits.filter(e => e.to > e.from || e.insert).sort((a, b) => a.from - b.from || a.to - b.to)
    for (let i = 1; i < list.length; i++) if (list[i].from < list[i - 1].to) throw new Error('overlapping edits')
    if (!list.length) return
    this.ydoc.transact(() => {
      for (let i = list.length - 1; i >= 0; i--) {
        const { from, to, insert } = list[i]
        // Insert behind the deleted words, so that they are shown before their replacement.
        if (insert) this.ytext.insert(to, insert)
        if (to > from) this.ytext.delete(from, to - from)
      }
    }, origin)
    this._settle()
  }

  /** Makes the text equal to `text`, changing only the words that differ. */
  setText (text, origin) {
    const now = this.toString()
    this.edit(diffHunks(now, text).map(h => ({ from: h.fromA, to: h.toA, insert: text.slice(h.fromB, h.toB) })), origin)
  }

  _onText (ev, tr) {
    const origin = tr.origin && tr.origin.author ? tr.origin : { author: NOBODY }
    const spec = []
    let pos = 0
    for (const d of ev.delta) {
      if (d.retain) pos += d.retain
      else if (d.delete) { spec.push({ from: pos, to: pos + d.delete }); pos += d.delete } else if (d.insert) spec.push({ from: pos, insert: d.insert })
    }
    const cs = ChangeSet.of(spec, this.text.length)
    if (cs.empty) return
    this.text = cs.apply(this.text)
    this._string = null
    const t = this.now()
    this.log.push({ cs, author: origin.author, t0: t, t, s0: this.seq, s1: ++this.seq })
    for (const a of this.anchors.values()) {
      const to = cs.mapPos(a.to, -1)
      a.from = Math.min(cs.mapPos(a.from, 1), Math.max(to, cs.mapPos(a.from, -1)))
      a.to = Math.max(a.from, to)
    }
    const track = !this.replaying && (origin.track ?? (origin.author.kind === 'user' ? (origin.author.guest ? this.trackGuests : this.trackUser) : origin.author.kind === 'system' ? false : this.trackAgents))
    if (track) this._runs.push({ author: origin.author, runs: this._collect(ev) })
    if (tr.deleteSet.clients.size || this._asked) this._touched = true
    this.emit('text', cs, origin)
  }

  // What one transaction inserted and deleted, by the identity of the characters.
  _collect (ev) {
    const runs = []
    const pending = this._pendingIndex()
    let index = 0
    for (let item = this.ytext._start; item !== null; item = item.right) {
      const added = ev.adds(item)
      if (!item.deleted) {
        if (!item.countable) continue
        if (added) runs.push({ type: 'ins', index, client: item.id.client, clock: item.id.clock, len: item.length })
        index += item.length
      } else if (!added && ev.deletes(item) && item.content instanceof Y.ContentString) {
        // Words that were themselves only a pending insertion just disappear.
        const { client, clock } = item.id
        const str = item.content.str
        let k = 0
        const flush = to => { if (to > k) runs.push({ type: 'del', index, client, clock: clock + k, text: str.slice(k, to) }) }
        for (const [from, to] of pending(client, clock, item.length)) { flush(from - clock); k = to - clock }
        flush(str.length)
      }
    }
    return runs
  }

  _pendingIndex () {
    if (this._stale !== false) {
      const map = new Map()
      this._asked = false
      this.records.forEach(rec => {
        if (rec.kind === 'suggestion') this._asked = true
        for (const [client, clock, len] of rec.ins || []) {
          if (!map.has(client)) map.set(client, [])
          map.get(client).push([clock, clock + len])
        }
      })
      for (const list of map.values()) list.sort((a, b) => a[0] - b[0])
      this._pending = map
      this._stale = false
    }
    return (client, clock, len) => (this._pending.get(client) || [])
      .filter(r => r[1] > clock && r[0] < clock + len)
      .map(r => [Math.max(r[0], clock), Math.min(r[1], clock + len)])
  }

  // After every change: mark tracked changes, drop marks that lost their text.
  _settle () {
    if (this._recordsChanged) this._pendingIndex()
    if (this.replaying) { this._runs = []; this._touched = false; this._recordsChanged = false; return }
    while (this._runs.length) {
      const { author, runs } = this._runs.shift()
      if (runs.length) this._record(author, runs)
    }
    if (this._touched && this.records.size) {
      const gone = emptyRecords(this.ydoc)
      if (gone.length) this.ydoc.transact(() => { for (const id of gone) this.records.delete(id) }, { author: NOBODY })
    }
    this._touched = false
    if (this._recordsChanged) { this._recordsChanged = false; this.emit('records') }
  }

  _record (author, runs) {
    const text = this.toString()
    const groups = []
    let end = -1
    for (const r of runs) {
      const g = groups[groups.length - 1]
      if (g && r.index - end <= GROUP_GAP && !/\n\s*\n/.test(text.slice(end, r.index))) g.runs.push(r)
      else groups.push({ from: r.index, runs: [r] })
      end = r.index + (r.type === 'ins' ? r.len : 0)
      groups[groups.length - 1].to = end
    }
    this.ydoc.transact(() => {
      const found = [...locateAll(this.ydoc)]
      for (const g of groups) {
        const rec = { id: newId(), kind: 'edit', author: { name: author.name, kind: author.kind, ...(author.guest ? { guest: true } : {}) }, t: this.now(), ins: [], del: [] }
        let loc = { rec, from: g.from, to: g.to, ins: [], del: [] }
        for (const r of g.runs) {
          if (r.type === 'ins') {
            const last = rec.ins[rec.ins.length - 1]
            if (last && last[0] === r.client && last[1] + last[2] === r.clock) last[2] += r.len
            else rec.ins.push([r.client, r.clock, r.len])
            loc.ins.push({ from: r.index, to: r.index + r.len })
          } else {
            rec.del.push([r.client, r.clock, r.text])
            loc.del.push({ at: r.index, text: r.text, client: r.client, clock: r.clock })
          }
        }
        // A change that touches an earlier pending change of the same author continues it.
        let first = null
        for (const [id, l] of found) {
          const o = l.rec
          if (o.kind === 'suggestion' || o.author.name !== author.name || l.from > g.to || l.to < g.from || !this.records.has(id)) continue
          rec.ins = [...o.ins, ...rec.ins]
          rec.del = [...o.del, ...rec.del]
          if (first === null) first = id
          else this.records.delete(id)
        }
        if (first !== null) {
          rec.id = first
          this.records.set(rec.id, rec)
          loc = locateAll(this.ydoc).get(rec.id)
        }
        const tidy = loc && this._tidy(loc)
        if (tidy) this.records.set(rec.id, tidy)
        else if (first !== null) this.records.delete(rec.id)
      }
    }, { author: NOBODY })
  }

  // Joins neighbouring deletions; returns null when a change leaves the text as it was before.
  _tidy (loc) {
    const text = this.toString()
    const del = []
    for (const d of loc.del) {
      const p = del[del.length - 1]
      // Not across words that somebody else deleted in between: all of them must come back in their old order.
      if (p && p.at === d.at && p.client === d.client && p.clock + p.text.length === d.clock) p.text += d.text
      else del.push({ ...d })
    }
    const parts = [...del.map(d => ({ at: d.at, old: d.text })), ...loc.ins.map(r => ({ at: r.from, end: r.to }))]
      .sort((a, b) => a.at - b.at || (a.end ? 1 : 0) - (b.end ? 1 : 0))
    let before = ''
    let i = loc.from
    for (const p of parts) {
      if (p.at > i) { before += text.slice(i, p.at); i = p.at }
      if (p.end) i = Math.max(i, p.end)
      else before += p.old
    }
    before += text.slice(i, loc.to)
    if (before === text.slice(loc.from, loc.to)) return null
    return { ...loc.rec, del: del.map(d => [d.client, d.clock, d.text]) }
  }

  // ---- versions on disk --------------------------------------------------------------------------

  /** The first content of the document, from disk. Not a change by anybody. */
  init (text) {
    this.ydoc.transact(() => { if (text) this.ytext.insert(0, text) }, { author: NOBODY })
    this._settle()
    this.versions = []
    this._version(text, { origin: 'live', t: this.now(), seq: this.seq })
  }

  _version (text, o) {
    const last = this.versions[this.versions.length - 1]
    this.remember(last ? toChangeSet(this.disk, text, { ms: 60, natural: false }) : text, o)
    this._disk = text
  }

  /** Adds a version: the first one as a text, the others as the change from the one before. */
  remember (x, o) {
    const last = this.versions[this.versions.length - 1]
    const v = new Version(o)
    if (last) v.follow(last, x)
    else {
      Object.assign(v, { doc: Text.of(x.split('\n')), cs: null, delta: [], size: x.length })
      this._bag = new Map() // how often every word is in the newest version
      for (const w of tokenize(x)) if (!isBlank(w)) this._bag.set(w, (this._bag.get(w) || 0) + 1)
    }
    for (const [w, k] of v.delta) { const n = (this._bag.get(w) || 0) + k; if (n) this._bag.set(w, n); else this._bag.delete(w) }
    this.versions.push(v)
    this._size = (last ? this._size : 0) + v.size
    this._disk = null
  }

  /** We wrote the text that was live at position `seq` of the log. */
  recordWrite (text, seq = this.seq) {
    this._version(text, { origin: 'live', t: this.now(), seq })
    this._prune()
  }

  /** A text that somebody else wrote. */
  recall (text, origin, t) {
    const now = this.toString()
    this._version(text, { origin, t, seq: this.seq, cs0: text === now ? null : toChangeSet(text, now) })
  }

  // The first version always stays: it is the right start for a copy that is older than all the others.
  _prune () {
    const v = this.versions
    const old = this.now() - KEEP_MS
    let n = 0
    if (v.length > KEEP_VERSIONS) n = KEEP_VERSIONS / 5
    if (v.length > 2 && v[1].t < old - 3600e3) while (n < v.length - 2 && v[n + 1].t < old) n++
    if (this._size > KEEP_CHARS) for (let k = this._size; n < v.length - 2 && k > KEEP_CHARS * 0.8; n++) k -= v[n + 1].size
    if (n) {
      v.splice(1, n)
      v[1].follow(v[0], toChangeSet(v[0].text, v[1].text, { ms: 200, natural: false }))
      this._size = v.reduce((k, x) => k + x.size, 0)
      this.gap = true // copies from between the first two versions are not known exactly
    }
    if (this.log.length > 600 && this.log.length > 2 * (this._packed || 0)) {
      this.log = packLog(this.log, this.now(), new Set(v.map(x => x.seq)))
      this._packed = this.log.length
    }
  }

  // The place in the log where number `seq` begins.
  _at (seq) {
    let lo = 0
    let hi = this.log.length
    while (lo < hi) { const mid = (lo + hi) >> 1; if (this.log[mid].s0 < seq) lo = mid + 1; else hi = mid }
    return lo
  }

  _candidate (index, text) {
    const version = this.versions[index]
    const base = version.text
    const hunks = diffHunks(base, text, { ms: 120 })
    place(hunks, base, text)
    return { index, version, base, hunks, cost: hunkCost(hunks) }
  }

  // The changes from version v to the live text.
  _since (v, base) {
    if (v.old) return toChangeSet(base, this.toString())
    const rest = v.seq < this.seq ? composeAll(this.log, this._at(v.seq), this.log.length) : null
    return v.cs0 ? (rest ? v.cs0.compose(rest) : v.cs0) : rest || ChangeSet.empty(base.length)
  }

  // Where the agent started from: the version that explains `text` with the smallest change. The newest
  // wins a tie. A change that somebody else had already made counts twice: if the agent's text has it, the
  // agent most likely started from a version that had it.
  _baseFor (text) {
    const all = this.versions
    // A first estimate for every version: which words does it have more or less often than `text`?
    const more = new Map(this._bag)
    for (const w of tokenize(text)) if (!isBlank(w)) more.set(w, (more.get(w) || 0) - 1)
    const price = (w, k) => (k > 0 ? 2 * k : -k) * w.length
    let sum = 0
    for (const [w, k] of more) sum += price(w, k)
    const list = []
    for (let i = all.length - 1; i >= 0; i--) {
      list.push({ i, sum })
      for (const [w, k] of all[i].delta) {
        const x = more.get(w) || 0
        sum += price(w, x - k) - price(w, x)
        more.set(w, x - k)
      }
    }
    list.sort((x, y) => x.sum - y.sum || y.i - x.i)
    // Then the exact difference for the best of them.
    let found = []
    let least = Infinity
    for (const { i, sum } of list.slice(0, 12)) {
      if (sum > least * 1.5 + 8) break
      const c = this._candidate(i, text)
      least = Math.min(least, c.cost)
      found.push(c)
    }
    found = found.filter(c => c.cost <= least * 1.5 + 8).sort((x, y) => x.cost - y.cost || y.index - x.index).slice(0, 6)
    const live = this.toString()
    const complete = c => {
      c.map = this._since(c.version, c.base)
      c.regions = this._regions(c, live)
      const done = new Set(c.regions.map(r => r.key))
      c.weight = c.cost + hunkCost(c.hunks.filter(h => done.has(h.key)))
      return c
    }
    let best = found.map(complete).sort((x, y) => x.weight - y.weight || y.index - x.index)[0]
    // Its copy may lie in the gap behind the first version. Then the first one is the right start: what he typed in
    // between is missing in the copy, not deleted by the agent.
    if (this.gap && best.index === 1 && best.hunks.some(h => h.toA > h.fromA && best.version.isNew(h.fromA, h.toA))) best = complete(this._candidate(0, text))
    const start = this._startOf(best)
    if (start < best.index) best = complete(this._candidate(start, text))
    // Does it turn lines that he has just written into other lines, such as his "\usepackage{a}" into "\usepackage{b}"?
    // Then the agent may not know his lines at all, and added its own to a copy from before them: both are kept.
    for (const h of best.hunks.filter(h => h.toA > h.fromA && h.toB > h.fromB).slice(0, 8)) {
      const k = this._beforeIt(best.index, h.fromA, h.toA)
      if (k < 0) continue
      const c = complete(this._candidate(k, text))
      const strange = r => {
        const own = c.hunks.filter(h => h.lo <= r.hi && r.lo <= h.hi)
        return r.x?.includes('\n') && own.length && own.every(h => h.x?.includes('\n')) && !revises(own.map(h => h.x).join(''), r.x, c.base)
      }
      if (c.regions.some(strange) && !c.regions.some(r => c.hunks.some(h => h.key === r.key))) return c
    }
    return best
  }

  /** The text of the version that is the most like `text`. */
  nearest (text) { return this._baseFor(text).base }

  // The last version without the passage from..to of version `index`, if he wrote it in the last minutes; otherwise -1.
  _beforeIt (index, from, to) {
    let fresh = false
    for (let i = index; i > 0; i--) {
      const { cs, t } = this.versions[i]
      if (!fresh && this.now() - t > TIME.lines) return -1
      let hit = false
      cs.iterChangedRanges((fA, tA, fB, tB) => { if (fB < tB && fB <= to && from <= tB) hit = true })
      if (!hit && from === to) return i
      fresh ||= hit
      const back = cs.desc.invertedDesc
      from = back.mapPos(from, 1)
      to = Math.max(from, back.mapPos(to, -1))
    }
    return from === to ? 0 : -1
  }

  // Was the best version one from the middle of what he did? Then goes back to the version in which he had not begun:
  // - both added lines at the same place, and this version has the first half of his (such as "@article{");
  // - both replaced the same words, and in this version the old ones were gone and his new ones not there yet.
  _startOf ({ index, hunks, regions }) {
    let start = index
    for (const r of regions) {
      const there = hunks.filter(h => h.key !== r.key && h.lo <= r.hi && r.lo <= h.hi)
      if (!there.length || r.fromB === r.toB) continue
      if (!r.x?.includes('\n') || !there.some(h => h.x?.includes('\n'))) {
        const k = this._beforeCut(index, r.fromA)
        if (k >= 0) start = Math.min(start, k)
        continue
      }
      let at = r.fromA
      for (let i = index; i > 0; i--) {
        let from = -1
        this.versions[i].cs.iterChangedRanges((fA, tA, fB, tB) => { if (fB <= at && at <= tB && fB < tB) from = fA })
        if (from < 0) break
        at = from
        start = Math.min(start, i - 1)
      }
    }
    return start
  }

  // The version before the words at this place of version `index` were deleted, if he typed there right afterwards;
  // otherwise -1.
  _beforeCut (index, at) {
    const next = this.versions[index + 1]
    for (let i = index; i > 0; i--) {
      const { cs, t, origin } = this.versions[i]
      if (origin !== 'live' || this.versions[i - 1].origin !== 'live' || (next && next.t - t > TIME.cut)) break // only what he did
      let cut = false
      let from = -1
      cs.iterChangedRanges((fA, tA, fB, tB) => { if (fB <= at && at <= tB) { from = fA; cut = tA > fA } })
      if (cut) return i - 1
      if (from < 0) break
      at = from
    }
    return -1
  }

  // The passages in which the live text differs from the base version.
  _regions ({ map, base }, live) {
    const regions = []
    map.iterChangedRanges((fromA, toA, fromB, toB) => regions.push({ fromA, toA, fromB, toB, user: false, first: Infinity, last: 0 }))
    placeRegions(regions, base, live)
    return regions
  }

  // Who changed these passages, and when.
  _date (regions, v) {
    if (!regions.length) return
    const mark = (from, to, author, t) => {
      let lo = 0
      let hi = regions.length
      while (lo < hi) { const mid = (lo + hi) >> 1; if (regions[mid].toB < from) lo = mid + 1; else hi = mid }
      for (let i = lo; i < regions.length && regions[i].fromB <= to; i++) {
        const r = regions[i]
        if (author.kind !== 'agent') r.user = true
        r.first = Math.min(r.first, t)
        r.last = Math.max(r.last, t)
      }
    }
    if (v.old) for (const r of regions) mark(r.fromB, r.toB, { kind: 'user' }, this.began)
    const log = packLog(this.log.slice(this._at(v.seq)), this.now())
    let later = null
    for (let k = log.length - 1; k >= 0; k--) {
      const e = log[k]
      e.cs.iterChangedRanges((fA, tA, fB, tB) => mark(later ? later.mapPos(fB, -1) : fB, later ? later.mapPos(tB, 1) : tB, e.author, e.t))
      later = later ? e.cs.desc.composeDesc(later) : e.cs.desc
    }
    if (v.cs0) {
      // What this disk text lacked when it was written had been typed here.
      v.cs0.iterChangedRanges((fA, tA, fB, tB) => mark(later ? later.mapPos(fB, -1) : fB, later ? later.mapPos(tB, 1) : tB, { kind: 'user' }, v.t - 1))
    }
  }

  // Whether the agent knew the passages that were written after its version: r.verdict =
  //   'unseen'  it did not: the passage stays
  //   'seen'    it did, and its own version of this passage counts
  //   'ask'     unclear: the passage stays, and the agent's version becomes a suggestion
  _judge ({ index, version, hunks, regions, base }, text, live) {
    const now = this.now()
    const exact = !hunks.length
    let until = 0 // the agent has seen something that was written at this time
    let proof = 0
    let his = 0 // letters that he typed and that the agent's text repeats: nobody else can know them
    for (const r of regions) {
      const typed = live.slice(r.fromB, r.toB)
      r.place = hunks.filter(h => h.lo <= r.hi && r.lo <= h.hi)
      if (!r.place.length) continue
      const theirs = r.place.map(h => text.slice(h.fromB, h.toB)).join('')
      r.same = r.place.some(h => h.key === r.key)
      r.like = !r.same && revises(theirs, typed, base)
      if (r.like && index === 0 && this.gap && !newWords(theirs, typed)) {
        // The agent has an older state of this passage, from a version that we no longer have, and changed nothing in it.
        for (const h of r.place) h.skip = true
        r.old = true
      }
      if (r.same || r.like) {
        until = Math.max(until, r.same ? r.last : r.first)
        proof += r.same ? Math.max(typed.trim().length, r.toA - r.fromA) : Math.min(typed.trim().length, theirs.trim().length)
        if (r.same && r.user) his += typed.trim().length
      }
    }
    const missing = regions.filter(r => !r.place.length)
    const dropped = missing.filter(r => r.last < until) // older than something the agent has seen
    const own = missing.filter(r => !r.user && r.first < until)
    const alone = missing.filter(r => now - r.last > TIME.tooNew).length === 1
    // The version was in the file for a moment only, in the middle of his typing, and the finished text ever since:
    // the agent most likely read the finished text.
    const passing = index > 0 && regions.length === 1 && now - regions[0].last > Math.max(TIME.pause, 30 * (this.versions[index + 1].t - version.t))
    let unseen = false
    for (const r of [...regions].sort((x, y) => x.first - y.first)) {
      const age = now - r.last
      if (r.same || r.old) { r.verdict = 'unseen'; continue }
      const sure = r.last < until && proof >= PROOF && age > TIME.protect
      if (!r.place.length) {
        const known = r.last < until && dropped.length <= 2
        if (r.user) {
          if (exact) r.verdict = regions.length === 1 && age > TIME.userGoneOnly ? 'seen' : 'ask'
          else if (known) r.verdict = sure && dropped.length === 1 ? 'seen' : 'ask'
          else r.verdict = !alone || age < TIME.userAsk ? 'unseen' : 'ask'
        } else {
          const took = own.length === 1 && own[0] === r && (his >= 3 || proof >= PROOF)
          r.verdict = exact || took || (known && proof >= PROOF && dropped.length === 1) ? 'seen' : known ? 'ask' : alone && age > TIME.agentGone ? 'seen' : 'unseen'
        }
      } else if (r.like) {
        r.verdict = (r.user ? !missing.length && age > TIME.protect : missing.length <= 1) ? 'seen' : 'ask'
      } else if (r.user) {
        // Whole lines that both added at the same place, like two entries of a bibliography, both stay.
        const lines = r.x?.includes('\n') && r.place.every(h => h.x?.includes('\n'))
        r.verdict = sure ? 'seen' : lines ? 'unseen' : passing ? 'seen' : !missing.length && age > TIME.userInPlace ? 'ask' : 'unseen'
      } else {
        const twin = r.fromA === r.toA && r.place.every(h => h.fromA === h.toA)
        r.verdict = missing.length > 1 || (twin && age < TIME.agentTwin) ? 'unseen' : 'seen'
      }
      // Who has not seen an older passage has not seen a newer one either.
      if (unseen && !exact && r.verdict === 'seen') r.verdict = r.like ? 'ask' : 'unseen'
      if (r.verdict === 'unseen') unseen = true
    }
  }

  // The words the user typed a moment ago, as ranges of the live text.
  _justTyped () {
    const out = []
    const since = this.now() - TIME.protect
    let later = null
    for (let k = this.log.length - 1; k >= 0 && this.log[k].t >= since; k--) {
      const e = this.log[k]
      if (e.author.kind === 'user') {
        e.cs.iterChangedRanges((fA, tA, fB, tB) => {
          const from = later ? later.mapPos(fB, 1) : fB
          const to = later ? later.mapPos(tB, -1) : tB
          if (to > from) out.push({ from, to })
        }, true)
      }
      later = later ? e.cs.desc.composeDesc(later) : e.cs.desc
    }
    return out
  }

  /**
   * Another program wrote `text` to the file. Brings its changes into the live text.
   * @returns {{same?: boolean, edits: number, suggestions: number, kept: number}}
   */
  mergeExternal (text, { author, t = this.now(), track } = {}) {
    if (text === this.disk) return { same: true, edits: 0, suggestions: 0, kept: 0 }
    let result = { edits: 0, suggestions: 0, kept: 0 }
    if (text !== this.toString()) {
      const c = this._baseFor(text)
      if (c.index < this.versions.length - 1) { this._date(c.regions, c.version); this._judge(c, text, this.toString()) }
      // Where words of his go because we believe that the agent wanted it, he sees it, also with review switched off.
      if (c.regions.some(r => r.user && r.verdict === 'seen')) track = true
      result = this._merge({ ...c, text, author, track, protect: true })
    }
    this.recall(text, 'disk', t)
    this._prune()
    return result
  }

  /** A merge whose starting point is known (from git, or from a request that we sent ourselves). */
  mergeKnown (base, text, { author, track } = {}) {
    const live = this.toString()
    if (text === base || text === live) return { edits: 0, suggestions: 0, kept: 0 }
    const map = toChangeSet(base, live)
    const hunks = diffHunks(base, text)
    place(hunks, base, text)
    return this._merge({ base, text, hunks, map, regions: this._regions({ map, base }, live), author, track, protect: false })
  }

  // base -> text are the agent's changes (hunks), base -> live are everybody else's (map, regions).
  _merge ({ base, text, hunks, map, regions, author, track, protect }) {
    const live = this.toString()
    const theirs = ChangeSet.of(hunks.map(h => ({ from: h.fromA, to: h.toA, insert: text.slice(h.fromB, h.toB) })), base.length)
    let edits = []
    const suggestions = []
    let kept = 0
    const refine = (from, to, insert) => {
      const now = live.slice(from, to)
      for (const h of diffHunks(now, insert)) edits.push({ from: from + h.fromA, to: from + h.toA, insert: insert.slice(h.fromB, h.toB) })
    }
    for (const c of clusters(hunks.filter(h => !h.skip), regions, base, live)) {
      if (!c.u.length) {
        const e = c.e[0]
        const insert = text.slice(e.fromB, e.toB)
        const from = map.mapPos(e.fromA, 1)
        const to = Math.max(from, map.mapPos(e.toA, -1))
        // Both sides added something here: keep both, unless it is the same.
        if (e.x !== undefined && regions.some(r => r.x !== undefined && r.lo <= e.hi && e.lo <= r.hi &&
          (r.x === e.x || (insert.trim().length >= 4 && r.x.includes(insert.trim()))))) continue
        // If the user's words are right beside the agent's, keep a space between them.
        const l = isWord(live[from - 1])
        const r = isWord(live[to])
        const tl = isWord(text[e.fromB - 1])
        const tr = isWord(text[e.toB])
        if (!insert) edits.push({ from, to, insert: l && r && !(tl && tr) ? ' ' : '' })
        else edits.push({ from, to, insert: (l && !tl && isWord(insert[0]) ? ' ' : '') + insert + (r && !tr && isWord(insert[insert.length - 1]) ? ' ' : '') })
        continue
      }
      const verdict = c.u.some(r => r.verdict === 'unseen') ? 'unseen' : c.u.some(r => r.verdict === 'ask') ? 'ask' : 'seen'
      if (!c.e.length) {
        const r = c.u[0]
        const before = base.slice(r.fromA, r.toA)
        if (verdict === 'seen') refine(r.fromB, r.toB, before)
        else if (verdict === 'ask') suggestions.push({ from: r.fromB, to: r.toB, text: before })
        else kept++
        continue
      }
      const from = map.mapPos(c.from, -1)
      const to = map.mapPos(c.to, 1)
      const wanted = text.slice(theirs.mapPos(c.from, -1), theirs.mapPos(c.to, 1))
      if (live.slice(from, to) === wanted) continue
      if (verdict === 'seen') { refine(from, to, wanted); continue }
      if (c.e.every(e => e.fromB === e.toB) && c.u.every(r => r.fromB === r.toB)) {
        // Both sides only deleted: delete what is left of the agent's passage.
        for (const e of c.e) {
          const a = map.mapPos(e.fromA, 1)
          const b = map.mapPos(e.toA, -1)
          if (b > a) edits.push({ from: a, to: b, insert: '' })
        }
        continue
      }
      suggestions.push({ from, to, text: wanted })
    }

    edits = joinEdits(edits, live, regions)
    if (protect && edits.some(e => e.to > e.from)) {
      const fresh = this._justTyped()
      edits = edits.filter(e => {
        if (e.to === e.from || !fresh.some(r => r.from < e.to && e.from < r.to)) return true
        if (e.insert && sharesText(live.slice(e.from, e.to), e.insert)) return true
        suggestions.push({ from: e.from, to: e.to, text: e.insert })
        return false
      })
    }

    const seq = this.seq
    this.edit(edits, { author, track, external: true })
    if (suggestions.length) {
      const moved = this.seq > seq ? composeAll(this.log, this._at(seq), this.log.length) : null
      this.suggest(suggestions.slice(0, MAX_SUGGESTIONS).map(s => {
        if (!moved) return s
        const to = moved.mapPos(s.to, -1)
        return { ...s, from: Math.min(moved.mapPos(s.from, 1), to), to }
      }), author)
    }
    return { edits: edits.length, suggestions: suggestions.length, kept }
  }

  /** Records proposals that were not applied: [{ from, to, text }] in positions of the current text. */
  suggest (list, author) {
    this.ydoc.transact(() => {
      const found = locateAll(this.ydoc)
      for (const s of list) {
        let known = false
        for (const [id, loc] of found) {
          if (loc.rec.kind !== 'suggestion' || loc.rec.author.name !== author.name) continue
          if (loc.from === s.from && loc.to === s.to && loc.rec.x === s.text) known = true
          else if (loc.from <= s.to && s.from <= loc.to) this.records.delete(id)
        }
        if (known) continue
        const id = newId('s')
        this.records.set(id, { id, kind: 'suggestion', author: { name: author.name, kind: author.kind }, t: this.now(), ...relRange(this.ytext, s.from, s.to), x: s.text })
      }
    }, { author: NOBODY })
    this._settle()
  }

  /** The text as it is counts as decided. */
  dropMarks () {
    this.ydoc.transact(() => { for (const id of [...this.records.keys()]) this.records.delete(id) }, { author: NOBODY })
    this._settle()
  }

  // ---- anchors (comments) -------------------------------------------------------------------------

  relAnchor (id) {
    const a = this.anchors.get(id)
    return a ? relRange(this.ytext, a.from, a.to) : null
  }
}

// Where each change is, in positions of the base text. The same insertion can often be described at several
// places ("We| now| study" or "We |now |study"), so a pure insertion gets the whole range, and its text as
// it reads at the first of these places. Two changes with the same key are the same change.
function place (hunks, base, text) {
  for (const h of hunks) {
    h.lo = h.fromA
    h.hi = h.toA
    const x = text.slice(h.fromB, h.toB)
    if (h.fromA === h.toA) { const s = slideRange(base, h.fromA, x); h.lo = s.lo; h.hi = s.hi; h.x = s.text }
    h.key = h.x === undefined ? `${h.fromA}-${h.toA}:${x}` : `${h.lo}+${h.x}`
  }
}

function placeRegions (regions, base, live) {
  for (const r of regions) {
    r.verdict = 'unseen'
    r.lo = r.fromA
    r.hi = r.toA
    const x = live.slice(r.fromB, r.toB)
    if (r.fromA === r.toA) { const s = slideRange(base, r.fromA, x); r.lo = s.lo; r.hi = s.hi; r.x = s.text }
    r.key = r.x === undefined ? `${r.fromA}-${r.toA}:${x}` : `${r.lo}+${r.x}`
  }
}

// "the| a|optimal| simple|price| cost|" reads better as one change. Only where nobody else changed anything.
function joinEdits (edits, live, regions) {
  const out = []
  for (const e of edits.sort((a, b) => a.from - b.from || a.to - b.to)) {
    const p = out[out.length - 1]
    if (p && p.to > p.from && e.to > e.from && e.from > p.to) {
      const gap = live.slice(p.to, e.from)
      const size = x => Math.max(x.to - x.from, x.insert.length)
      if ((gap.length <= 3 || !gap.trim()) && !gap.includes('\n') && gap.length <= size(p) && gap.length <= size(e) &&
        !regions.some(r => r.fromB <= e.from && p.to <= r.toB)) {
        p.insert += gap + e.insert
        p.to = e.to
        continue
      }
    }
    out.push({ ...e })
  }
  return out
}

// Is the agent's passage x another version of his passage y? Then they share a run of words that the rest of the
// paper does not have. Two entries of a bibliography look alike, but are different if their keys are.
function revises (x, y, base) {
  const keys = s => [...s.matchAll(/@\w+\s*\{\s*([^\s,{}]+)/g)].map(m => m[1])
  const his = keys(y)
  const theirs = keys(x)
  if (his.length && theirs.length && !his.some(k => theirs.includes(k))) return false
  return sharesText(x, y, base)
}

// Whether two passages have a run of words in common that cannot be chance.
export function sharesText (x, y, elsewhere = '') {
  const short = Math.min(x.trim().length, y.trim().length)
  if (short < 4) return false
  const a = tokenize(x).slice(0, 800)
  const b = tokenize(y).slice(0, 800)
  let row = new Int32Array(b.length + 1) // how many tokens before this pair are equal
  for (let i = 1; i <= a.length; i++) {
    const next = new Int32Array(b.length + 1)
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] !== b[j - 1]) continue
      next[j] = row[j - 1] + 1
      if (i < a.length && j < b.length && a[i] === b[j]) continue // the run goes on
      const run = a.slice(i - next[j], i)
      const words = run.filter(t => isWord(t[0]) || t[0] === '\\').length
      const s = run.join('')
      if (words && ((words >= 2 && s.length >= 12) || (s.length >= 4 && s.length >= 0.6 * short)) && !elsewhere.includes(s.trim())) return true
    }
    row = next
  }
  return false
}

// Does x contain words that are not in y, or in another order?
function newWords (x, y) {
  const b = tokenize(y).filter(t => t.trim())
  let j = 0
  for (const t of tokenize(x)) {
    if (!t.trim()) continue
    while (j < b.length && b[j] !== t) j++
    if (j++ >= b.length) return true
  }
  return false
}

// Groups the agent's hunks and the user's regions that touch the same words. Everything else stands alone.
function clusters (hunks, regions, base, live) {
  const items = [
    ...hunks.map(h => ({ h, from: h.fromA, to: h.toA })),
    ...regions.map(r => ({ r, from: r.fromA, to: r.toA }))
  ].sort((a, b) => a.from - b.from || a.to - b.to)
  const near = (x, y) => x.from <= y.to && y.from <= x.to
  // Neighbouring words that the agent changed stay together when a part of them clashes: "basic part" is what nobody wrote.
  const beside = (x, g) => near(x, g) || (x.h && /^[ \t]{1,3}$/.test(x.from > g.to ? base.slice(g.to, x.from) : base.slice(x.to, g.from)))
  const same = (x, y) => {
    if (!x.h === !y.h) return false
    const [e, u] = x.h ? [x, y] : [y, x]
    if (!near(e, u)) return false
    if (u.r.verdict !== 'unseen') return true
    const eIns = e.from === e.to
    const uIns = u.from === u.to
    if (eIns && uIns) return false
    if (eIns) return u.from < e.from && e.from < u.to
    if (!uIns) return e.from < u.to && u.from < e.to
    if (e.from < u.from && u.from < e.to) return true
    // The user continued the very word that the agent replaced.
    const typed = live.slice(u.r.fromB, u.r.toB)
    if (u.from === e.to) return isWord(base[e.to - 1]) && isWord(typed[0])
    return isWord(typed[typed.length - 1]) && isWord(base[e.from])
  }
  const out = []
  const used = new Set()
  // His passages first, so that a clash finds all of the agent's words around it.
  for (const i of [...items.keys()].sort((a, b) => !items[a].r - !items[b].r)) {
    if (used.has(i)) continue
    const group = [i]
    used.add(i)
    let { from, to } = items[i]
    let mixed = false
    for (let grown = true; grown;) {
      grown = false
      for (let j = 0; j < items.length; j++) {
        if (used.has(j)) continue
        if (items[j].from > to + 3) break
        if (mixed ? beside(items[j], { from, to }) : group.some(g => same(items[g], items[j]))) {
          used.add(j)
          group.push(j)
          from = Math.min(from, items[j].from)
          to = Math.max(to, items[j].to)
          mixed = true
          grown = true
        }
      }
    }
    out.push({ from, to, e: group.map(g => items[g].h).filter(Boolean), u: group.map(g => items[g].r).filter(Boolean) })
  }
  return out.sort((a, b) => a.from - b.from)
}
