// Tracked changes. Used by the server (which records them) and by the browser (which shows them
// and accepts or rejects them).
//
// The document text always contains the current version: inserted words are in it, deleted words
// are not. A record in the shared map "changes" remembers what a change did:
//
//   edit        { id, kind: 'edit', author, t, ins: [[client, clock, length]...], del: [[client, clock, text]...] }
//   suggestion  { id, kind: 'suggestion', author, t, s, e, x, w }
//
// `ins` names the inserted characters by their Yjs identity, so they stay marked exactly, however
// the text around them (or between them) is edited. A deleted passage is anchored to the identity
// of its first character. A suggestion was not applied, because the user was changing the same
// words: x is the agent's text for the passage between the relative positions s and e.

import * as Y from 'yjs'
import { diffHunks } from './textdiff.js'

export const TEXT = 'text'
export const CHANGES = 'changes'

let counter = 0
export function newId (prefix = 'c') {
  counter = (counter + 1) % 1e6
  return prefix + Date.now().toString(36) + counter.toString(36) + Math.random().toString(36).slice(2, 7)
}

class RangeIndex {
  constructor () { this.byClient = new Map(); this.sorted = false }

  add (client, clock, len, value) {
    let list = this.byClient.get(client)
    if (!list) this.byClient.set(client, list = [])
    list.push({ from: clock, to: clock + len, value })
  }

  // Calls f(value, from, to) for every range that overlaps [clock, clock + len) of this client.
  each (client, clock, len, f) {
    const list = this.byClient.get(client)
    if (!list) return
    if (!list.sorted) { list.sort((a, b) => a.from - b.from); list.sorted = true; list.longest = list.reduce((m, r) => Math.max(m, r.to - r.from), 0) }
    let lo = 0
    let hi = list.length
    const start = clock - list.longest
    while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].from < start) lo = mid + 1; else hi = mid }
    for (let i = lo; i < list.length && list[i].from < clock + len; i++) {
      const r = list[i]
      if (r.to > clock) f(r.value, Math.max(r.from, clock), Math.min(r.to, clock + len))
    }
  }
}

function resolve (rel, ydoc, follow = true) {
  try {
    const p = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(rel), ydoc, follow)
    return p ? p.index : null
  } catch { return null }
}

/** A pair of positions that keep their place while the text changes. */
export function relRange (ytext, from, to) {
  return {
    s: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(ytext, from, 0)),
    e: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(ytext, to, to > from ? -1 : 0))
  }
}

export function absRange (ydoc, rel) {
  const from = resolve(rel.s, ydoc)
  const to = resolve(rel.e, ydoc)
  if (from === null || to === null) return null
  return { from: Math.min(from, to), to: Math.max(from, to) }
}

/**
 * Where every record is in the current text.
 * @returns {Map<string, {rec: object, from: number, to: number, ins: {from: number, to: number}[],
 *   del: {at: number, text: string, client: number, clock: number}[]}>} in document order
 */
export function locateAll (ydoc) {
  const ytext = ydoc.getText(TEXT)
  const records = ydoc.getMap(CHANGES)
  const found = new Map()
  if (!records.size) return found
  const insIndex = new RangeIndex()
  const delIndex = new RangeIndex()
  let edits = 0
  records.forEach((rec, id) => {
    if (!rec || typeof rec !== 'object') return
    if (rec.kind === 'suggestion') {
      const r = absRange(ydoc, rec)
      if (r) found.set(id, { rec, from: r.from, to: r.to, ins: [], del: [] })
      return
    }
    edits++
    const loc = { rec, from: Infinity, to: -1, ins: [], del: [] }
    found.set(id, loc)
    for (const [client, clock, len] of rec.ins || []) insIndex.add(client, clock, len, loc)
    for (const [client, clock, text] of rec.del || []) delIndex.add(client, clock, 1, { loc, text, client, clock })
  })
  if (edits) {
    let index = 0
    for (let item = ytext._start; item !== null; item = item.right) {
      const { client, clock } = item.id
      const live = !item.deleted && item.countable
      const at = index
      delIndex.each(client, clock, item.length, (v, from) => {
        const p = live ? at + from - clock : at
        v.loc.del.push({ at: p, text: v.text, client: v.client, clock: v.clock })
        v.loc.from = Math.min(v.loc.from, p)
        v.loc.to = Math.max(v.loc.to, p)
      })
      if (live) {
        insIndex.each(client, clock, item.length, (loc, from, to) => {
          const a = at + from - clock
          const b = at + to - clock
          const last = loc.ins[loc.ins.length - 1]
          if (last && last.to === a) last.to = b
          else loc.ins.push({ from: a, to: b })
          loc.from = Math.min(loc.from, a)
          loc.to = Math.max(loc.to, b)
        })
        index += item.length
      }
    }
  }
  for (const [id, loc] of found) if (loc.to < 0) found.delete(id)
  return new Map([...found].sort((x, y) => x[1].from - y[1].from || x[1].to - y[1].to))
}

/** Records that no longer change anything (for example, the user deleted an inserted sentence). */
export function emptyRecords (ydoc) {
  const found = locateAll(ydoc)
  const text = ydoc.getText(TEXT).toString()
  const out = []
  ydoc.getMap(CHANGES).forEach((rec, id) => {
    const loc = found.get(id)
    if (!loc) out.push(id)
    else if (rec.kind === 'suggestion') { if (text.slice(loc.from, loc.to) === rec.x) out.push(id) }
    // The new words are gone and the old ones are back: he rejected the change, undid that, and did it again.
    else if (rec.ins?.length && !loc.ins.length && loc.del.length) {
      const old = loc.del.map(d => d.text).join('')
      const at = loc.del[0].at
      if (text.slice(at, at + old.length) === old || text.slice(at - old.length, at) === old) out.push(id)
    }
  })
  return out
}

// Passages to cut and words to insert, in positions of the present text: from its end to its start.
function applyOps (ytext, ops) {
  for (const op of ops.sort((a, b) => b.at - a.at || (a.cut ? -1 : 1) - (b.cut ? -1 : 1))) {
    if (op.cut) ytext.delete(op.at, op.cut)
    else ytext.insert(op.at, op.text)
  }
}

// Puts deleted words back exactly where they were: before the character with this identity, which is still there,
// marked as deleted. (By its number a place between deleted characters is not certain, and the words of two changes
// would come back in the wrong order.)
function putBack (tr, ytext, { client, clock, text }) {
  const right = Y.getItemCleanStart(tr, Y.createID(client, clock))
  const { left } = right
  const { store, clientID } = tr.doc
  new Y.Item(Y.createID(clientID, Y.getState(store, clientID)), left, left && left.lastId, right, right.id, ytext, null, new Y.ContentString(text)).integrate(tr, 0)
  if (ytext._searchMarker) ytext._searchMarker.length = 0
}

/** Accept: an edit stays as it is, a suggestion is put into the text. */
export function acceptChanges (ydoc, ids, origin) {
  const ytext = ydoc.getText(TEXT)
  const records = ydoc.getMap(CHANGES)
  ydoc.transact(() => {
    const found = locateAll(ydoc)
    const text = ytext.toString()
    const ops = []
    const taken = []
    for (const id of ids) {
      const rec = records.get(id)
      if (!rec) continue
      const loc = found.get(id)
      if (rec.kind === 'suggestion' && loc) {
        // Two suggestions for the same words: only the first can be used, the other stays.
        if (taken.some(r => loc.from < r.to && r.from < loc.to)) continue
        taken.push(loc)
        const now = text.slice(loc.from, loc.to)
        for (const h of diffHunks(now, rec.x)) {
          if (h.toB > h.fromB) ops.push({ at: loc.from + h.toA, text: rec.x.slice(h.fromB, h.toB) })
          if (h.toA > h.fromA) ops.push({ at: loc.from + h.fromA, cut: h.toA - h.fromA })
        }
      }
      records.delete(id)
    }
    applyOps(ytext, ops)
  }, origin)
}

/** Reject: inserted words are removed, deleted words come back. Words the user typed in between stay. */
export function rejectChanges (ydoc, ids, origin) {
  const ytext = ydoc.getText(TEXT)
  const records = ydoc.getMap(CHANGES)
  ydoc.transact(tr => {
    const found = locateAll(ydoc)
    const text = ytext.toString()
    const word = c => c !== undefined && /[\p{L}\p{N}]/u.test(c)
    const ops = []
    const back = []
    for (const id of ids) {
      const rec = records.get(id)
      if (!rec) continue
      const loc = found.get(id)
      if (loc && rec.kind !== 'suggestion') {
        for (const r of loc.ins) {
          ops.push({ at: r.from, cut: r.to - r.from })
          // A word typed inside the passage must not run into the word beside it.
          if ((r.from > loc.from || r.to < loc.to) && word(text[r.from - 1]) && word(text[r.to]) && !loc.del.some(d => d.at >= r.from && d.at <= r.to)) ops.push({ at: r.from, text: ' ' })
        }
        back.push(...loc.del)
      }
      records.delete(id)
    }
    applyOps(ytext, ops)
    for (const d of back) putBack(tr, ytext, d)
  }, origin)
}

// After an undo the restored characters have a new identity. Yjs knows it only in the browser that did
// the undo, so that browser renews the records, and drops those that an undo made empty.
export function repairRecords (ydoc, origin) {
  const records = ydoc.getMap(CHANGES)
  const store = ydoc.store
  const renewed = []
  const follow = (client, clock, len, out, depth = 0) => {
    let k = clock
    const end = clock + len
    while (k < end) {
      if (Y.getState(store, client) <= k) return
      const item = Y.getItem(store, Y.createID(client, k))
      const n = Math.min(item.id.clock + item.length, end) - k
      if (item instanceof Y.Item && item.deleted && item.redone && depth < 50) {
        follow(item.redone.client, item.redone.clock + (k - item.id.clock), n, out, depth + 1)
      } else out.push([client, k, n])
      k += n
    }
  }
  records.forEach((rec, id) => {
    if (!rec || rec.kind === 'suggestion') return
    const ins = []
    for (const [client, clock, len] of rec.ins || []) follow(client, clock, len, ins)
    if (JSON.stringify(ins) !== JSON.stringify(rec.ins || [])) renewed.push([id, { ...rec, ins }])
  })
  if (renewed.length) ydoc.transact(() => { for (const [id, rec] of renewed) records.set(id, rec) }, origin)
  const empty = emptyRecords(ydoc)
  if (empty.length) ydoc.transact(() => { for (const id of empty) records.delete(id) }, origin)
}

/** What a change says, for the review panel: the words added and the words deleted. */
export function describe (loc, text) {
  if (loc.rec.kind === 'suggestion') return { added: loc.rec.x, deleted: text.slice(loc.from, loc.to), suggestion: true }
  let added = ''
  let prev = null
  for (const r of loc.ins) {
    if (prev !== null && r.from > prev) added += r.from - prev <= 40 ? text.slice(prev, r.from) : ' … '
    added += text.slice(r.from, r.to)
    prev = r.to
  }
  let deleted = ''
  let at = null
  for (const d of loc.del) {
    if (at !== null && d.at > at && deleted && !/\s$/.test(deleted)) deleted += ' … '
    deleted += d.text
    at = d.at
  }
  return { added, deleted, suggestion: false }
}
