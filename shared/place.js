// Where new words belong in a text that has gone on changing since somebody asked for them.
//
// He asks about a passage; while the answer is on its way he and his co-authors go on writing. So the text of then is
// compared with the text of now, as for a merge, and the passage moves with the words around it. Looking for its words alone
// would not do: a theorem that is stated again in the appendix stands there twice, letter by letter.
//
// Three outcomes: the old words are there (replace them), the new ones are there already (nothing to do), or somebody has
// changed the passage itself (then he decides, with both versions before his eyes).

import { diffHunks, hunkCost } from './textdiff.js'

const seen = [] // the texts that were compared last: often several passages of one file are looked up
function compare (was, now) {
  let x = seen.find(x => x.now === now && x.was === was)
  if (!x) { const hunks = diffHunks(was, now); seen.unshift(x = { was, now, hunks, cost: hunkCost(hunks) }); seen.length = Math.min(seen.length, 3) }
  return x
}

// An insertion or a deletion can often stand at several places with the same result: "a fee.| New.| Next", "a fee. |New. |Next".
// If one of them leaves the passage alone, that is the one.
function aside (hunks, k, was, now, from, to) {
  const h = hunks[k]
  const [ins, del] = [h.fromA === h.toA, h.fromB === h.toB]
  if (ins === del) return h
  const s = ins ? now : was
  const [x, y] = ins ? [h.fromB, h.toB] : [h.fromA, h.toA]
  const low = k ? (ins ? hunks[k - 1].toB : hunks[k - 1].toA) : 0
  const high = k + 1 < hunks.length ? (ins ? hunks[k + 1].fromB : hunks[k + 1].fromA) : s.length
  const shift = d => ({ fromA: h.fromA + d, toA: h.toA + d, fromB: h.fromB + d, toB: h.toB + d })
  const left = h.toA - from // so far to the left, and it ends where the passage begins
  let n = 0
  while (n < left && x - n > low && s.charCodeAt(x - n - 1) === s.charCodeAt(y - n - 1)) n++
  if (n === left) return shift(-n)
  const right = to - h.fromA
  n = 0
  while (n < right && y + n < high && s.charCodeAt(x + n) === s.charCodeAt(y + n)) n++
  return n === right ? shift(n) : h
}

/**
 * The passage was.slice(from, to) in the text of now.
 * @returns {{from: number, to: number, same: boolean} | null} same: not a letter of it is different; null: its beginning or its
 *   end is gone, so that nobody can say where it is
 */
export function follow (was, now, from, to) {
  if (was === now) return { from, to, same: true }
  const { hunks } = compare(was, now)
  let shift = 0 // of what stands before the passage
  let more = 0 // by which the passage itself has grown
  let same = true
  for (let k = 0; k < hunks.length; k++) {
    let h = hunks[k]
    const outside = () => h.toA <= from || h.fromA >= to
    if (!outside()) h = aside(hunks, k, was, now, from, to)
    const n = h.toB - h.fromB - (h.toA - h.fromA)
    // At the cursor (an empty passage) new text of his stands behind the place.
    if (h.toA <= from && !(from === to && h.fromA === from && h.toA === from)) shift += n
    else if (h.fromA >= to) break
    else if (h.fromA < from || h.toA > to) return null
    else { more += n; same = false }
  }
  return { from: from + shift, to: to + shift + more, same }
}

/**
 * Somebody has cut the words out and put them in somewhere else: they stood only at `at` before, and stand only once now.
 * Not for a few words, which somebody can write anew. @returns where, or -1
 */
export function moved (was, now, at, words) {
  if (words.trim().length < 20 || was.indexOf(words) !== at || was.indexOf(words, at + 1) >= 0) return -1
  const i = now.indexOf(words)
  return i >= 0 && now.indexOf(words, i + 1) < 0 ? i : -1
}

// Is one of them the other with changes in it? Two sentences about different things have little but small words in common:
// in his papers at least 0.74 of them is different, and at most 0.71 when half of the words of one sentence are new.
function alike (a, b) {
  let n = 0
  for (const h of diffHunks(a, b)) n += h.toA - h.fromA + h.toB - h.fromB
  return n < 0.72 * (a.length + b.length)
}

/** The text after a change: `old` at `at` has become `new`. */
export const after = (was, { at, old, new: fresh }) => was.slice(0, at) + fresh + was.slice(at + old.length)

/**
 * What to do for a change { at, old, new } of the text `was`, now that the text is `now`. back: he takes it out again.
 * @returns one of
 *   { from, to }        the words that go are here
 *   { done: true }      the new ones are there already
 *   { from, to, other } somebody has changed the passage since: these words are there now
 *   { gone: true }      nobody can say where it was
 * Without the text of then (was: null) only words that stand there exactly once are found.
 */
export function plan (c, was, now, back = false) {
  const [old, fresh] = back ? [c.new, c.old] : [c.old, c.new]
  if (typeof was !== 'string' || !Number.isInteger(c.at)) {
    const i = old ? now.indexOf(old) : -1
    // The old ones are nowhere, and the new ones are there: so it is done. Not of a few letters, which can stand there by chance.
    if (i < 0 && fresh.trim().length > 7 && now.split(fresh).length === 2) return { done: true }
    if (i < 0 || now.indexOf(old, i + 1) >= 0) return { gone: true }
    // The new words can contain the old ones: then these stand there also after the change.
    for (let k = 0; k <= fresh.length - old.length; k++) if (k <= i && fresh.length > old.length && fresh.startsWith(old, k) && now.startsWith(fresh, i - k)) return { done: true }
    return { from: i, to: i + old.length }
  }
  const done = after(was, c)
  const [then, next] = back ? [done, was] : [was, done]
  const here = follow(then, now, c.at, c.at + old.length)
  const there = follow(next, now, c.at, c.at + fresh.length)
  // Is it done already? Then the text of now is nearer to that after the change. (To look for the words would not do: the new
  // ones can contain the old ones, "a fee" and "a base fee", or the other way round.)
  const over = compare(next, now).cost < compare(then, now).cost
  if (!over && here?.same) return { from: here.from, to: here.to }
  if (over && there?.same && fresh) return { done: true }
  // Nothing is left of it where it was, or something quite different stands there: perhaps it is somewhere else now, the old
  // words or already the new ones. (Where one of them has the other in it, the longer one counts.)
  const empty = x => !x || x.from === x.to
  const place = over ? there : here
  const lost = empty(here) || empty(there) || ![old, fresh].some(w => w && alike(w, now.slice(place.from, place.to)))
  const [i, k] = lost ? [moved(then, now, c.at, old), moved(next, now, c.at, fresh)] : [-1, -1]
  // Words that are to go: somebody can have written others instead, or have put them in somewhere else. Then it is not done.
  const instead = !fresh && here && now.slice(here.from, here.to).trim() ? here : null
  if (over && there?.same && !instead && i < 0) return { done: true }
  if (k >= 0 && (i < 0 || fresh.length > old.length)) return { done: true }
  if (i >= 0) return { from: i, to: i + old.length }
  const x = instead || (over && there) || here || there
  const other = x && now.slice(x.from, x.to)
  return x && other.length <= 2 * Math.max(old.length, fresh.length) + 200 ? { from: x.from, to: x.to, other } : { gone: true }
}
