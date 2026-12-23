// Word-level differences between two texts.
//
// Every merge, tracked change and history view rests on this file. The one rule that must
// always hold: applying the hunks of diffHunks(a, b) to a gives exactly b.
//
// A hunk is { fromA, toA, fromB, toB }: a.slice(fromA, toA) became b.slice(fromB, toB).
// Hunks are sorted, do not overlap and are aligned to whole words, so that a surrogate pair
// is never cut and a change reads naturally.

import DiffMatchPatch from 'diff-match-patch'

const dmp = new DiffMatchPatch()
const DEL = -1
const INS = 1

// A LaTeX command, an escaped character, a Han character, a number (0.05 and 12,345 are one: two changes of it must
// not mix), a word (with inner - '), a line break, a run of blanks, or any single character.
const TOKEN = /\\[A-Za-z@]+\*?|\\[^\n]|\p{Script=Han}|\p{N}+(?:[.,]\p{N}+)+|[\p{L}\p{N}\p{M}]+(?:['’\-][\p{L}\p{N}\p{M}]+)*|\n|[^\S\n]+|./gsu

export function tokenize (s) {
  return s.match(TOKEN) || []
}

export function commonPrefix (a, b) {
  const n = Math.min(a.length, b.length)
  let i = 0
  // Long equal stretches are compared piece by piece, which is much faster than letter by letter.
  while (i + 1024 <= n && a.slice(i, i + 1024) === b.slice(i, i + 1024)) i += 1024
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++
  return i
}

export function commonSuffix (a, b, max = Math.min(a.length, b.length)) {
  let i = 0
  while (i + 1024 <= max && a.slice(a.length - i - 1024, a.length - i) === b.slice(b.length - i - 1024, b.length - i)) i += 1024
  while (i < max && a.charCodeAt(a.length - 1 - i) === b.charCodeAt(b.length - 1 - i)) i++
  return i
}

function splitLines (s) {
  const out = []
  let start = 0
  for (let i = s.indexOf('\n'); i >= 0; i = s.indexOf('\n', start)) {
    out.push(s.slice(start, i + 1))
    start = i + 1
  }
  if (start < s.length) out.push(s.slice(start))
  return out
}

// Encodes two lists of strings as two strings with one character per element. Returns null when
// there are too many different elements (then the caller treats the block as replaced).
function encode (x, y) {
  const codes = new Map()
  let next = 1
  const enc = list => {
    let out = ''
    for (const item of list) {
      let c = codes.get(item)
      if (c === undefined) {
        if (next === 0xD800) next = 0xE000
        if (next > 0xFFFE) return null
        c = String.fromCharCode(next++)
        codes.set(item, c)
      }
      out += c
    }
    return out
  }
  const ex = enc(x)
  if (ex === null) return null
  const ey = enc(y)
  return ey === null ? null : [ex, ey]
}

// Differences between two lists, as [from1, to1, from2, to2] in list positions.
function diffLists (x, y, ms) {
  if (!x.length && !y.length) return []
  if (!x.length || !y.length) return [[0, x.length, 0, y.length]]
  const e = encode(x, y)
  if (!e) return [[0, x.length, 0, y.length]]
  // Without a time limit the result is a smallest difference; with one, dmp may take shortcuts.
  dmp.Diff_Timeout = x.length + y.length < 4000 ? 0 : ms / 1000
  const out = []
  let i = 0
  let j = 0
  let open = null
  for (const [op, s] of dmp.diff_main(e[0], e[1], false)) {
    if (op === DEL || op === INS) {
      if (!open) open = [i, i, j, j]
      if (op === DEL) { i += s.length; open[1] = i } else { j += s.length; open[3] = j }
    } else {
      if (open) { out.push(open); open = null }
      i += s.length
      j += s.length
    }
  }
  if (open) out.push(open)
  return out
}

function offsets (list) {
  const o = new Array(list.length + 1)
  let n = 0
  for (let i = 0; i < list.length; i++) { o[i] = n; n += list[i].length }
  o[list.length] = n
  return o
}

const BLANK = /^\s*$/

// Joins hunks that are separated only by a blank or by a tiny word, when both neighbours are
// larger than what separates them. "a b c" -> "x b y" then reads as one change, not as three.
function joinTiny (hunks, a) {
  const out = []
  for (const h of hunks) {
    const p = out[out.length - 1]
    if (p) {
      const gap = a.slice(p.toA, h.fromA)
      const size = q => Math.max(q.toA - q.fromA, q.toB - q.fromB)
      const small = gap.length <= 3 || BLANK.test(gap)
      if (small && !gap.includes('\n') && gap.length <= size(p) && gap.length <= size(h)) {
        p.toA = h.toA
        p.toB = h.toB
        continue
      }
    }
    out.push({ ...h })
  }
  return out
}

// How natural a position is as the edge of an inserted or deleted passage. Whole lines come first, then
// the end of a sentence, then the end of a word. (The end of a word rather than the start of the next
// one: a passage that starts with its space cannot run into a word that somebody is typing there.)
function edgeScore (s, i) {
  if (i <= 0 || i >= s.length) return 6
  const l = s[i - 1]
  const r = s[i]
  if (l === '\n') return s[i - 2] === '\n' ? 6 : 5
  if (r === '\n') return 4
  if (/\s/.test(r) && !/\s/.test(l)) return /[.!?:;}]/.test(l) ? 3 : 2
  if (/\s/.test(l)) return 1
  return 0
}

// A pure insertion or deletion can often sit at several places with the same result
// ("the |new |cat"). Slides it to the most natural one, without crossing its neighbours.
function slide (hunks, a, b) {
  for (let k = 0; k < hunks.length; k++) {
    const h = hunks[k]
    const ins = h.fromA === h.toA
    const del = h.fromB === h.toB
    if (ins === del) continue
    const s = ins ? b : a
    let from = ins ? h.fromB : h.fromA
    let to = ins ? h.toB : h.toA
    const lo = k ? (ins ? hunks[k - 1].toB : hunks[k - 1].toA) + 1 : 0
    const hi = k + 1 < hunks.length ? (ins ? hunks[k + 1].fromB : hunks[k + 1].fromA) - 1 : s.length
    let left = 0
    while (from - left - 1 >= lo && left < 400 && s.charCodeAt(from - left - 1) === s.charCodeAt(to - left - 1)) left++
    let right = 0
    while (to + right < hi && right < 400 && s.charCodeAt(from + right) === s.charCodeAt(to + right)) right++
    if (!left && !right) continue
    let best = 0
    let bestScore = -1
    for (let d = -left; d <= right; d++) {
      // Never cut a surrogate pair.
      const c = s.charCodeAt(from + d)
      if (c >= 0xDC00 && c <= 0xDFFF) continue
      const e = s.charCodeAt(to + d)
      if (e >= 0xDC00 && e <= 0xDFFF) continue
      const score = edgeScore(s, from + d) + edgeScore(s, to + d)
      if (score > bestScore || (score === bestScore && Math.abs(d) < Math.abs(best))) { best = d; bestScore = score }
    }
    if (best) {
      h.fromA += best; h.toA += best; h.fromB += best; h.toB += best
      from += best; to += best
    }
  }
  return hunks
}

/** The places where text x, inserted at position at of s, could stand with the same result. */
export function slideRange (s, at, x) {
  const n = x.length
  const char = (i, before) => before // the text around the insertion, read from its edge
    ? (i < n ? x.charCodeAt(n - 1 - i) : s.charCodeAt(at - 1 - (i - n)))
    : (i < n ? x.charCodeAt(i) : s.charCodeAt(at + i - n))
  let left = 0
  while (left < at && left < 400 && s.charCodeAt(at - 1 - left) === char(left, true)) left++
  let right = 0
  while (at + right < s.length && right < 400 && s.charCodeAt(at + right) === char(right, false)) right++
  return { lo: at - left, hi: at + right, text: (s.slice(at - left, at) + x).slice(0, n) }
}

// Two blocks of changed lines with only blank or repeated lines between them are compared as one block:
// such lines often match by chance and would hide the smallest difference.
function joinBlocks (blocks, la, lb) {
  if (blocks.length < 2) return blocks
  const seen = new Map()
  for (const l of la) seen.set(l, (seen.get(l) || 0) + 1)
  const seenB = new Map()
  for (const l of lb) seenB.set(l, (seenB.get(l) || 0) + 1)
  const out = [blocks[0].slice()]
  for (const b of blocks.slice(1)) {
    const p = out[out.length - 1]
    let weak = b[0] - p[1] <= 6
    for (let i = p[1]; weak && i < b[0]; i++) weak = la[i].trim().length <= 3 || seen.get(la[i]) > 1 || seenB.get(la[i]) > 1
    if (weak) { p[1] = b[1]; p[3] = b[3] } else out.push(b.slice())
  }
  return out
}

/**
 * The changes that turn a into b, aligned to words.
 * @param {string} a
 * @param {string} b
 * @param {{ms?: number, join?: boolean, natural?: boolean}} [opts] ms: time limit for each step;
 *   join: also join changes with only a tiny word between them (to show, not to merge);
 *   natural: move insertions and deletions to the most natural of their possible places
 */
export function diffHunks (a, b, { ms = 400, join = false, natural = true } = {}) {
  if (a === b) return []
  const p = commonPrefix(a, b)
  const s = commonSuffix(a, b, Math.min(a.length, b.length) - p)
  // Widen the window that differs to whole lines, so that words are never cut.
  const start = p ? a.lastIndexOf('\n', p - 1) + 1 : 0
  let endA = a.length
  if (s) {
    const nl = a.indexOf('\n', a.length - s)
    if (nl >= 0) endA = nl
  }
  const endB = b.length - (a.length - endA)
  const wa = a.slice(start, endA)
  const wb = b.slice(start, endB)

  const la = splitLines(wa)
  const lb = splitLines(wb)
  const oa = offsets(la)
  const ob = offsets(lb)
  const hunks = []
  const blocks = la.length <= 1 && lb.length <= 1 ? [[0, la.length, 0, lb.length]] : joinBlocks(diffLists(la, lb, ms), la, lb)
  for (const [i0, i1, j0, j1] of blocks) {
    const baseA = start + oa[i0]
    const baseB = start + ob[j0]
    const ta = tokenize(wa.slice(oa[i0], oa[i1]))
    const tb = tokenize(wb.slice(ob[j0], ob[j1]))
    const pa = offsets(ta)
    const pb = offsets(tb)
    for (const [x0, x1, y0, y1] of diffLists(ta, tb, ms)) {
      hunks.push({ fromA: baseA + pa[x0], toA: baseA + pa[x1], fromB: baseB + pb[y0], toB: baseB + pb[y1] })
    }
  }
  // Two line blocks can touch: join them, so that hunks are always separated by equal text.
  const merged = []
  for (const h of hunks) {
    const q = merged[merged.length - 1]
    if (q && q.toA === h.fromA && q.toB === h.fromB) { q.toA = h.toA; q.toB = h.toB } else merged.push(h)
  }
  const list = join ? joinTiny(merged, a) : merged
  return natural ? slide(list, a, b) : list
}

/** Applies hunks to a; used by the tests and as a safety check. */
export function applyHunks (a, b, hunks) {
  let out = ''
  let i = 0
  for (const h of hunks) {
    out += a.slice(i, h.fromA) + b.slice(h.fromB, h.toB)
    i = h.toA
  }
  return out + a.slice(i)
}

/** Size of a difference in characters, plus a word for each separate change. Deleted text counts double. */
export function hunkCost (hunks) {
  let n = 0
  for (const h of hunks) n += 2 * (h.toA - h.fromA) + (h.toB - h.fromB) + 12
  return n
}
