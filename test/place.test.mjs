// New words find their place in a paper that has gone on changing: with the true place known, in very repetitive texts.
import test from 'node:test'
import assert from 'node:assert/strict'
import { follow, plan, after } from '../shared/place.js'

const random = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
const SENTENCES = ['The guest pays a mint tea and a roasted apple.', 'The farmer cannot see the type.', 'The guest pays a mint tea.', 'It is healthy to forget the evening.', 'The apple is paid only on Sundays.', 'Then \\(b_t = 0\\) for all \\(t\\).', 'We compare two formats.']

/** A text with a passage in it, and edits at other places; the true place of the passage is known at every moment. */
function world (seed, { edits, moves = false }) {
  const r = random(seed)
  const pick = list => list[Math.floor(r() * list.length)]
  const paragraph = () => Array.from({ length: 1 + Math.floor(r() * 4) }, () => pick(SENTENCES)).join(' ')
  let text = Array.from({ length: 4 + Math.floor(r() * 8) }, paragraph).join('\n\n') + '\n'
  const cuts = [...text.matchAll(/[^\s]+/g)]
  const a = pick(cuts)
  let from = a.index
  const words = cuts.filter(x => x.index >= from).slice(0, 1 + Math.floor(r() * 14))
  let to = words.at(-1).index + words.at(-1)[0].length
  const was = { text, from, to }
  const put = (x, y, s) => { // text.slice(x, y) becomes s; never inside of the passage
    if (!(y <= from || x >= to)) return false
    if (x === from && y === from) { from += s.length; to += s.length } else if (y <= from) { const n = s.length - (y - x); from += n; to += n }
    text = text.slice(0, x) + s + text.slice(y)
    return true
  }
  const spans = re => [...text.matchAll(re)].map(m => [m.index, m.index + m[0].length])
  for (let n = 0, tries = 0; n < edits && tries < 200; tries++) {
    const kind = r()
    let ok
    if (kind < 0.35) { const [x, y] = pick(spans(/[A-Za-z]+/g)); ok = put(x, y, pick(['price', 'tea', 'type', 'menu', 'the'])) } else if (kind < 0.55) { const [, y] = pick(spans(/[^\s][^.]*\./g)); ok = put(y, y, ' ' + pick(SENTENCES)) } else if (kind < 0.75) { const [x, y] = pick(spans(/[^\s][^.]*\. ?/g)); ok = put(x, y, '') } else if (kind < 0.9) { const [x] = pick(spans(/[^\s]+/g)); ok = put(x, x, pick(['also ', 'the ', 'a base ', 'tea '])) } else if (moves) { // a copy of a paragraph somewhere else
      const list = spans(/[^\n]+/g)
      const [x, y] = pick(list)
      const [z] = pick(list)
      ok = put(z, z, text.slice(x, y) + '\n\n')
    } else { const [x, y] = pick(spans(/\n\n/g)); ok = put(x, y, '\n\n' + paragraph() + '\n\n') }
    if (ok) n++
  }
  assert.equal(text.slice(from, to), was.text.slice(was.from, was.to), 'the test itself')
  return { was, now: { text, from, to } }
}

test('a passage is followed through edits at other places: hardly ever into another copy', () => {
  // Seven sentences again and again: the same one can stand there twice in a row, and then nobody could say which it was.
  const table = []
  for (const [edits, moves, runs] of [[1, false, 3000], [4, false, 3000], [12, false, 1500], [2, true, 3000]]) {
    let [wrong, refused] = [0, 0]
    for (let seed = 1; seed <= runs; seed++) {
      const { was, now } = world(seed * 7919 + edits, { edits, moves })
      const r = follow(was.text, now.text, was.from, was.to)
      const put = i => now.text.slice(0, i) + 'NEW' + now.text.slice(i + was.to - was.from)
      if (!r?.same) refused++
      else {
        assert.equal(now.text.slice(r.from, r.to), was.text.slice(was.from, was.to), 'it is said to be the same')
        if (r.from !== now.from && put(r.from) !== put(now.from)) wrong++
      }
    }
    table.push({ edits, copies: moves, runs, wrong, refused })
    assert.ok(wrong <= runs * 0.015 && refused <= runs * 0.015, JSON.stringify(table.at(-1)))
  }
  console.table(table)
})

// Prose as in a paper: no sentence twice, but for a theorem that is stated again further down.
const WORDS = 'the a guest farmer agent price tea apple task type menu outcome success failure format contract market optimal revenue surplus rent effort level quality cost signal prior belief truthful report mechanism allocation incentive constraint binding slack monotone convex concave increasing decreasing function value threshold customer service queue delay capacity rate usage platform firm model result theorem proof lemma case example data evidence paper question answer'.split(' ')
function prose (seed) {
  const r = random(seed)
  const pick = list => list[Math.floor(r() * list.length)]
  const sentence = () => { const w = Array.from({ length: 5 + Math.floor(r() * 14) }, () => pick(WORDS)); return w.join(' ').replace(/^./, c => c.toUpperCase()) + pick(['.', '.', '.', ', where $\\theta_j \\geq 0$.', ' \\citep{key}.']) }
  const paragraph = () => Array.from({ length: 1 + Math.floor(r() * 5) }, sentence).join(pick([' ', ' ', '\n']))
  const theorem = `\\begin{theorem}\n${paragraph()}\n\\end{theorem}`
  const text = [...Array.from({ length: 6 }, paragraph), theorem, ...Array.from({ length: 6 }, paragraph), '\\section{Proofs}', theorem, ...Array.from({ length: 4 }, paragraph)].join('\n\n') + '\n'
  return { r, pick, sentence, paragraph, text }
}

test('new words: in the right place, once, and out again; what somebody has changed since is left to him', () => {
  const n = { place: 0, done: 0, back: 0, other: 0, wrong: 0, refused: 0 }
  const examples = []
  for (let seed = 1; seed <= (Number(process.env.RUNS) || 1500); seed++) {
    const { r, pick, sentence, paragraph, text: was } = prose(seed)
    const cuts = [...was.matchAll(/[^\s]+/g)]
    const i = Math.floor(r() * (cuts.length - 40))
    const last = cuts[i + Math.floor(r() * r() * 38)]
    const c = { at: cuts[i].index, old: was.slice(cuts[i].index, last.index + last[0].length) }
    if (r() < 0.08) c.old = '' // at the cursor
    const w = c.old.split(' ')
    c.new = !c.old ? pick([' ', '\n\n', '']) + sentence() : pick([() => sentence(), () => c.old + ' ' + sentence(), () => pick(WORDS) + ' ' + c.old, () => w.slice(0, Math.ceil(w.length / 2)).join(' '), () => w.map(x => r() < 0.2 ? pick(WORDS) : x).join(' '), () => [...w.slice(0, 1), pick(WORDS), ...w.slice(1)].join(' '), () => ''])()
    if (c.new === c.old || (!c.old && !c.new.trim())) continue
    // Edits outside of [from, to); the bounds go along.
    const edit = (s, times) => {
      for (let k = 0; k < times; k++) {
        const spots = [...s.text.matchAll(/[^\s]+/g)].filter(m => m.index + m[0].length < s.from || m.index > s.to)
        const near = spots.filter(m => Math.abs(m.index - s.from) < 160)
        const m = pick(r() < 0.5 && near.length ? near : spots)
        const what = pick([[m.index, m.index + m[0].length, pick(WORDS)], [m.index, m.index, pick(WORDS) + ' '], [m.index, m.index + m[0].length + 1, ''], [m.index, m.index, sentence() + ' '], [m.index, m.index, paragraph() + '\n\n']])
        if (what[1] > s.from && what[0] < s.to) continue
        if (what[1] <= s.from) { const d = what[2].length - (what[1] - what[0]); s.from += d; s.to += d }
        s.text = s.text.slice(0, what[0]) + what[2] + s.text.slice(what[1])
      }
      return s
    }
    const check = (what, ok, x) => { if (ok) n[what]++; else if (x.gone || x.other !== undefined) n.refused++; else { n.wrong++; if (examples.length < 4) examples.push([what, seed, c, x]) } }
    const same = (s, x, words) => { const f = i => s.text.slice(0, i) + '#' + s.text.slice(i + words.length); return s.text.startsWith(words, x.from) && x.to === x.from + words.length && f(x.from) === f(s.from) }

    const s = edit({ text: was, from: c.at, to: c.at + c.old.length }, Math.floor(r() * 4))
    const x = plan(c, was, s.text)
    check('place', x.from !== undefined && x.other === undefined && same(s, x, c.old), x)
    // Somebody has changed a word of the passage itself.
    const inner = [...c.old.matchAll(/[A-Za-z]{3,}/g)]
    if (inner.length > 4) {
      const m = inner[2]
      const t = s.text.slice(0, s.from + m.index) + 'QQQ' + s.text.slice(s.from + m.index + m[0].length)
      const y = plan(c, was, t)
      check('other', y.other === t.slice(s.from, s.to + 3 - m[0].length) && y.from === s.from, y)
    }
    // They go in, he writes on elsewhere, and the word that they are in got lost: they are not put in twice.
    const d = edit({ text: s.text.slice(0, s.from) + c.new + s.text.slice(s.to), from: s.from, to: s.from + c.new.length }, Math.floor(r() * 3))
    if (c.new) { const y = plan(c, was, d.text); check('done', y.done === true, y) }
    const z = plan(c, was, d.text, true)
    check('back', z.from !== undefined && z.other === undefined && same(d, z, c.new), z)
  }
  console.table([n])
  const all = n.place + n.done + n.back + n.other
  // What is left are passages that are repeated word by word right beside themselves.
  assert.ok(n.wrong <= all * 0.0008 && n.refused <= all * 0.0008, JSON.stringify([n, examples], null, 1))
})

test('a passage that is to go, and somebody has written it anew meanwhile: it is not said to be gone', () => {
  const S = 'It is worth noting that the second one is better in many cases.'
  const text = s => `We compare two formats. ${s} The next sentence stays.\n\nThe end is near.\n`
  const was = text(S)
  const c = { at: was.indexOf(S), old: S, new: '' }
  for (const s of ['We show that the second format dominates whenever tasks are hard.', 'The second one is better in many cases.', 'Note that it is better.']) {
    assert.equal(plan(c, was, text(s)).other, s)
    // The other way round: words that were put in at the cursor and have been changed since, and he takes them out again.
    assert.equal(plan({ at: c.at, old: '', new: S }, text(''), text(s), true).other, s)
  }
  assert.deepEqual(plan(c, was, was), { from: c.at, to: c.at + S.length })
  assert.deepEqual(plan(c, was, text('')), { done: true })
  assert.deepEqual(plan(c, was, text('').replace('two formats', 'three formats').replace('near', 'here')), { done: true })
  // It was cut out there and stands somewhere else now, whatever has been written at its old place.
  for (const s of ['', 'We show more.']) {
    const now = text(s).replace('The end', () => S + ' The end')
    const x = { from: now.indexOf(S), to: now.indexOf(S) + S.length }
    assert.deepEqual(plan(c, was, now), x)
    assert.deepEqual(plan({ at: c.at, old: '', new: S }, text(''), now, true), x)
  }
})

test('without the text of then only words that stand there once are found', () => {
  assert.deepEqual(plan({ at: null, old: 'a tea', new: 'a price' }, null, 'He pays a tea.'), { from: 8, to: 13 })
  assert.deepEqual(plan({ at: null, old: 'a tea', new: 'a price' }, null, 'He pays a tea, a tea.'), { gone: true })
  assert.deepEqual(plan({ at: null, old: 'a tea', new: 'a tea now' }, null, 'He pays a tea now.'), { done: true })
  assert.deepEqual(plan({ at: null, old: 'a tea', new: 'one price' }, null, 'He pays one price.'), { done: true })
  assert.deepEqual(plan({ at: null, old: 'a tea', new: 'one price' }, null, 'He pays one price.', true), { from: 8, to: 17 })
  assert.deepEqual(plan({ at: null, old: 'a tea', new: 'one price' }, null, 'He pays a tea.', true), { gone: true })
  assert.deepEqual(plan({ at: null, old: 'a tea', new: 'one price' }, null, 'He pays one price for one price.'), { gone: true })
  assert.deepEqual(plan({ at: null, old: 'utilize', new: 'use' }, null, 'They use it, and apply it.'), { gone: true })
  assert.deepEqual(plan({ at: null, old: '', new: 'x' }, null, 'He pays.'), { gone: true })
  assert.equal(after('He pays a tea.', { at: 8, old: 'a tea', new: 'a price' }), 'He pays a price.')
})

test('a passage that was moved is found where it stands now, also when something else was written in its old place', () => {
  const S = 'The guest pays the mint tea for every cake, whether or not the cake is devoured.'
  const N = 'The guest pays the mint tea for every cake, devoured or not.'
  const O = 'Section 4 compares the two formats when the farmer cannot observe the type.'
  const text = `First comes a paragraph about the model.\n\n${S} The apple is due only on Sundays.\n\nThe last paragraph is about costs.\n`
  const at = text.indexOf(S)
  const c = { at, old: S, new: N }
  const words = (t, p) => t.slice(p.from, p.to)
  const moved = (t, w, instead) => t.replace(w, instead).replace('The last', w + ' The last')

  let now = moved(text, S, O)
  let p = plan(c, text, now)
  assert.deepEqual([p.other, words(now, p), p.from], [undefined, S, now.indexOf(S)], 'the old words, where they are now')
  p = plan({ ...c, new: '' }, text, now)
  assert.deepEqual([p.other, words(now, p)], [undefined, S], 'also when they are to go')
  now = moved(after(text, c), N, O)
  p = plan(c, text, now, true)
  assert.deepEqual([p.other, words(now, p), p.from], [undefined, N, now.indexOf(N)], 'Undo as well')
  assert.deepEqual(plan(c, text, now), { done: true }, 'and the new words are not put in twice')

  // A copy at the end, and the first one rewritten: both are his, so he decides.
  const E = 'The guest pays the mint tea for each cake, whether or not the UN has devoured it.'
  now = moved(text, S, E)
  p = plan(c, text, now)
  assert.equal(p.other, E)
  // Others words altogether, and the old ones are gone: he decides, too.
  p = plan(c, text, text.replace(S, O))
  assert.equal(p.other, O)
})
