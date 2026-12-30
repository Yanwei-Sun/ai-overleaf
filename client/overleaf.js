// The page that the extension shows in a box inside Overleaf (extension/box.js). He asks about the words that he has
// selected, reads the answer, and puts new words into the paper. Everything that he sees of the AI there is drawn here.
//
// It sees nothing of Overleaf itself: the extension hands over the selected words and the text of the file, and changes
// the paper only through requests of this page. Where new words belong is worked out here, by comparing the text as it was
// when he asked with the text as it is now (shared/place.js). The key for our server comes from the extension too.
//
// The new words of an answer to him go into the paper by themselves (auto), also while the box is closed, without moving his
// cursor. There they have a colour until he has kept them (shared/tint.js).

import { h, fill, icon, iconButton, ago, startTips, hideTip, menu, closeMenu } from './ui.js'
import { answerText } from './answer.js'
import { diffHunks } from '../shared/textdiff.js'
import { apply, begins, defined, definition, enter, marks, plain, unmark, where } from '../shared/tint.js'
import { MAIN } from '../shared/model.js'
import { brief } from '../shared/brief.js'

const S = { key: null, project: null, name: '', v: -1, agent: null, threads: new Map(), wrong: null, marks: ['ai'] } // marks: the names of the marks in this paper
const BUILD = document.querySelector('meta[name=build]')?.content || ''
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const box = h('div.box')
let shown = false
let view = { at: 'new' } // new: he writes; thread: a conversation (id); list: all of them (check: those with changes to check; news: those with new answers)
let context = null // the words that the next question is about
let draft = '' // what he has written and not sent
let wrong = '' // what did not work
const doing = new Set() // the changes that are just going into the paper
const quiet = new Set() // those of them that do it by themselves: the box can be closed meanwhile
const mine = new Map() // change -> what has become of it here and the server does not know yet
const clash = new Map() // change -> the words that somebody has written there since: { other, back }
const slow = new Map() // change that did not go in yet -> { n: how often it was tried, from: since when, next: when it is tried again, go: now }
const failed = new Map() // change -> why it could not go into the paper

// ---- the extension around us -------------------------------------------------------------------------------------------------

const tell = m => parent.postMessage({ claude: 1, ...m }, '*') // nothing in it is a secret
let count = 0
const asked = new Map()
/** A request to the paper: text, open, change, show, mark. */
const paper = (what, args, ms = 30000) => new Promise((resolve, reject) => {
  const id = ++count
  const timer = setTimeout(() => { asked.delete(id); reject(new Error('Overleaf did not answer.')) }, ms)
  asked.set(id, a => { clearTimeout(timer); if (a.error) reject(new Error(a.error)); else resolve(a.result) })
  tell({ type: 'do', id, what, args })
})

addEventListener('message', e => {
  if (e.source !== parent || !e.data?.claude) return
  const m = e.data
  if (m.type === 'hello') {
    const first = !S.project
    const had = S.key
    Object.assign(S, { key: m.key || null, project: m.project, version: m.version, updates: m.updates, blind: m.blind })
    document.documentElement.dataset.theme = m.theme
    if (m.most) box.style.setProperty('--most', m.most + 'px')
    if (first) { restore(); if (S.key) begin(); else connect() } else if (S.key && S.key !== had) joined() // connected in another window
  } else if (m.type === 'theme') document.documentElement.dataset.theme = m.theme
  else if (m.type === 'open') {
    shown = true
    moved = leaving = false
    hideTip()
    if (m.most) box.style.setProperty('--most', m.most + 'px')
    wrong = ''
    again()
    const news = !m.news ? [] : unread().length ? unread() : threads().filter(fresh)
    if (news.length) view = news.length > 1 ? { at: 'list', news: true } : { at: 'thread', id: news[0].id }
    else { context = m.context || null; view = { at: 'new' } }
    if (S.project && !S.key) connect()
    draw()
    focusField()
    direct()
    if (S.key) call('opened').catch(() => {})
  } else if (m.type === 'leave') close()
  else if (m.type === 'closed') { shown = false; corner(); if (old) renew() } else if (m.type === 'done') { const f = asked.get(m.id); asked.delete(m.id); f?.(m) }
})
// The first letter that he types goes into the field, also when it comes before the page has drawn anything new.
const focusField = () => { const f = box.querySelector('textarea'); if (f && document.activeElement !== f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length) } }
addEventListener('focus', focusField)

// ---- the server --------------------------------------------------------------------------------------------------------------------

const AWAY = 'The AI cannot be reached at the moment.'
async function call (method, o, ms = 20000) {
  let r, x
  const { key } = S
  try {
    r = await fetch('/ask/' + method, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, body: JSON.stringify({ project: S.project, ...o }), signal: AbortSignal.timeout(ms) })
    x = await r.json()
  } catch { throw Object.assign(new Error(AWAY), { away: true }) }
  if (x.error) { if (x.code === 'KEY') lost(key); throw Object.assign(new Error(x.error), { code: x.code, key }) }
  if (x.build && BUILD && x.build !== BUILD) renew()
  return x.result
}

// There is a newer page: take it when he is not looking.
let old = false
function renew () { old = true; if (!shown && !draft && !out.length && !mine.size && !doing.size) location.reload() }

// What did not reach the server is tried again: after a while, or at once when he is here (again).
const waiting = new Set()
const again = () => { for (const f of [...waiting]) f() }
const pause = n => new Promise(resolve => { const f = () => { clearTimeout(timer); waiting.delete(f); resolve() }; const timer = setTimeout(f, Math.min(10000, 500 * 2 ** n)); waiting.add(f) })
/** Refused because the key was replaced: it waits for the new one, as it does when the server cannot be reached. */
const replaced = e => e.code === 'KEY' && (!S.key || S.key !== e.key)
async function surely (method, o) { for (let n = 0; ; n++) try { return await call(method, o) } catch (e) { if (!e.away && !replaced(e)) throw e; await pause(n) } }

let turn = 0
async function listen () {
  const now = ++turn
  for (let n = 0; ;) {
    try {
      const r = await call('wait', { v: S.v, agent: S.agent, wait: 25, version: S.version }, 45000)
      if (now !== turn || !S.key) return // the answer to a key that does not count any more
      good(S.key)
      if (r.all) S.threads.clear()
      // What the program itself has asked the session about the other version of the paper is not for him to read (side).
      for (const t of r.threads) S.threads.set(t.id, { ...t, messages: t.messages.filter(m => m.role !== 'user' || !m.twin), side: t.messages.filter(m => m.role === 'user' && m.twin) })
      for (const id of r.removed) S.threads.delete(id)
      if (S.wrong) again()
      const nobody = S.agent?.none
      Object.assign(S, { v: r.v, agent: r.agent, name: r.name, guide: r.guide, computer: r.computer, newest: r.newest, marks: r.marks || S.marks, wrong: null })
      if (choice && (r.v >= choice.v || (r.all && choice.v < Infinity))) choice = null
      n = 0
      ink(r.color)
      changed()
      if (nobody && !r.agent.none && shown && document.hasFocus()) focusField() // now he can ask
    } catch (e) {
      if (now !== turn || !S.key) return
      const before = S.wrong
      S.wrong = e.message
      if (before !== S.wrong && n > 0) changed()
      if (e.code === 'KEY') { changed(); return }
      await pause(n++)
    }
  }
}

// The words of the AI have one colour everywhere: in the PDF, in Overleaf's source and in this box.
let inked = ''
function ink (color) {
  const now = `${color} ${S.marks}`
  if (!Array.isArray(color) || now === inked) return
  inked = now
  document.documentElement.style.setProperty('--ai', `rgb(${color})`)
  tell({ type: 'color', color, marks: S.marks })
}

function begin () {
  listen()
  post()
  if (S.blind) call('trouble', { text: 'its editor cannot be reached from the extension any more' }).catch(() => {})
}

// The first time on a computer: the button from GitHub has no key. The box shows a number, he types it into the chat with
// his AI, and a moment later the box goes on with what he has selected. The browser keeps the key.
const C = { id: null, code: '', ai: '' }
/** The number outlives this page: he can load Overleaf again, and say it then. */
const shows = x => { Object.assign(C, x); try { sessionStorage.setItem('number', JSON.stringify(C)) } catch {} }
try { Object.assign(C, JSON.parse(sessionStorage.getItem('number'))) } catch {}
let connecting = false
async function connect () {
  if (connecting) return
  connecting = true
  for (let n = 0; !S.key;) {
    try {
      if (!C.id) {
        if (!shown) break // the next number comes when he opens the box again
        shows(await call('connect'))
      }
      S.wrong = null
      changed()
      const { key, over } = await call('connected', { id: C.id }, 45000)
      n = 0
      if (key && !S.key) { S.key = key; good(key); joined() } else if (over) shows({ id: null, code: '' })
    } catch (e) { if (S.key) break; S.wrong = e.message; changed(); await pause(n++) }
  }
  connecting = false
}
function joined () {
  S.wrong = null
  wrong = ''
  for (const q of out) q.stuck = false
  begin()
  again()
  changed()
  if (shown && document.hasFocus()) focusField() // he can be writing in the paper by now
}
/** The server has taken this key: the browser keeps it, and there is no number any more. */
let told = null
function good (key) {
  if (C.id) shows({ id: null, code: '' })
  if (told !== key && S.version && !older(S.version, '1.3')) { told = key; tell({ type: 'key', key }) }
}
/** This key does not count any more. An older button cannot keep a new one: it has to be installed anew. */
let asks = true // whether the box asks him for it
function lost (key) {
  if (!key || S.key !== key || !S.version || older(S.version, '1.3')) return
  S.key = null
  asks = false
  tell({ type: 'lost', key }) // perhaps another computer has a newer one: then it is here in a moment
  setTimeout(() => { asks = true; if (S.key) return; connect(); changed() }, 300)
}

const last = t => t.messages.reduce((n, m) => Math.max(n, m.t), 0)
const fresh = t => t.messages.some(m => m.role === 'ai' && m.t > t.read)
const open = m => m.role === 'user' && (m.running || (m.state && m.state !== 'done'))
const threads = () => [...S.threads.values()].sort((a, b) => last(b) - last(a))
/** The conversations with an answer that he has not opened yet. One whose new words are just going into the paper has not come yet. */
const unread = () => threads().filter(t => fresh(t) && !changes(...t.messages).some(c => comes(c) && !c.twin && !slow.has(c.id)))
/** What stands in this list. */
const listed = v => v.news ? unread() : v.check ? threads().filter(t => unkept(t).length) : threads()

function changed () {
  arrived()
  if (view.at === 'thread' && !S.threads.has(real(view.id)) && !out.some(q => real(q.to) === real(view.id))) view = { at: 'new' }
  if (view.at === 'connect' && !S.agent?.none && chats() !== before) view = { at: 'new' } // the chat is there
  if (view.at === 'list' && view.news && !unread().length) view = { at: 'new' } // he has seen all of them
  // For new words that he may take in a moment: the texts of then, and whether they have a colour there.
  for (const t of threads().slice(0, 3)) for (const m of t.messages) for (const c of m.changes || []) if (!c.used) { if (c.base) base(c.base).catch(() => {}); if (!paints.has(c.file.path)) paintOf(c.file).catch(() => {}) }
  if (old) renew()
  if (shown) { if (pressed) late = true; else draw() }
  corner()
  if (S.v && !looked) { looked = true; lookAfter().catch(() => {}) }
  direct()
}

// A button that is just being pressed stays where it is: what is new is drawn after the click.
let pressed = false
let late = false
addEventListener('pointerdown', () => { pressed = true }, true)
for (const e of ['pointerup', 'pointercancel', 'blur']) addEventListener(e, x => { if (e === 'blur' && x.target !== window) return; pressed = false; if (late) setTimeout(() => { if (late && !pressed) { late = false; draw() } }, 30) }, true)

// The button in the corner of the editor says what goes on while the box is closed.
let said = null
function corner () {
  const all = [...S.threads.values()]
  const news = all.filter(fresh)
  const n = unread().length
  const revised = n === 1 && news.length === 1 ? changes(news[0].messages.findLast(m => m.role === 'ai')) : []
  const text = n ? (n > 1 ? `${n} new answers` : revised.length && revised.every(c => c.used || (c.twin && moving(c))) ? 'Revised' : 'New answer') : news.length ? 'Working' : stuck() && out.some(q => !q.back) ? 'Not sent yet' : all.some(t => t.messages.some(m => m.running || m.late || (open(m) && askedOf(m)?.on))) ? 'Working' : all.some(t => t.messages.some(m => open(m) && askedOf(m)?.known)) ? 'Question waits' : 'Ask AI'
  if (said !== text + n) { said = text + n; tell({ type: 'corner', text, fresh: n > 0 }) }
}

// ---- which AI he asks --------------------------------------------------------------------------------------------------------------------

let choice = null // { id, v }: the one that he has chosen just now, until the server says so too (with its change v)
const ais = () => S.agent?.ais || []
/** The AI that stands at the top: what he asks goes to it. */
const chosen = () => ais().find(a => a.id === (choice?.id ?? S.agent.ai)) || S.agent
/** The one that this question went to. */
const askedOf = m => ais().find(a => a.id === (m.ai || MAIN)) || S.agent

let choosing = Promise.resolve() // one after the other: the last one counts
function choose (id, solo = false) {
  if (id !== chosen().id || solo) {
    const now = choice = { id, v: Infinity }
    choosing = choosing.then(() => surely('choose', { ai: id, ...(solo && { solo }) })).then(v => { now.v = v; if (choice === now && S.v >= v) choice = null }, e => { if (choice === now) choice = null; wrong = e.message }).then(changed)
  }
  changed()
  focusField()
}

/** The list of them, below the name at the top. */
function pick (button, byKey) {
  const all = ais()
  const list = [...all.map(a => ({ label: [title(a), point(a)], checked: a.id === chosen().id, run: () => choose(a.id, !a.known) })), '-', { label: all.some(a => a.known) ? 'Connect another chat' : 'Connect a chat', run: another }]
  const el = menu(button, list, { align: 'right', done: () => { box.style.minHeight = '' } })
  if (!el) return
  // The box can be lower than the list: then it grows as long as that is there.
  const top = button.getBoundingClientRect().bottom + 3
  el.style.top = top + 'px'
  box.style.minHeight = Math.ceil(top + el.offsetHeight + 8) + 'px'
  const items = [...el.querySelectorAll('.menu-item')].slice(0, all.length)
  items.forEach((x, i) => { x.setAttribute('role', 'menuitemradio'); x.setAttribute('aria-checked', all[i].id === chosen().id) })
  if (byKey) items[all.findIndex(a => a.id === chosen().id)]?.focus()
}

// ---- what he asks ----------------------------------------------------------------------------------------------------------------------

/**
 * His questions that have not arrived yet: { key, to, text, c }. Each one stands in its conversation at once and is sent, one
 * after the other, until it has arrived; the server takes the same key only once. to: the conversation; that of a new one is
 * called by the key of its first question until it has a name of its own (names). c: the words it is about, and the text.
 */
const out = []
const stuck = () => out.some(q => q.stuck)
const names = new Map()
const real = id => names.get(id) || id

/** typed: the words come out of the field. What else stands there stays. */
function send (text, typed = true, quick = false) {
  text = text.trim()
  if (!text) return
  const key = Math.random().toString(36).slice(2) + Date.now().toString(36)
  const reply = view.at === 'thread'
  if (typed && !reply && context?.selection && brief(text)) quick = true // "exalin it", "grammry": a new AI does that in seconds
  const q = { key, to: reply ? real(view.id) : key, text, quick, ai: chosen()?.id, c: reply ? null : context || {}, t: Date.now() }
  // A further question is about the same words, as they are now: the server follows them, if it gets the text.
  if (reply) q.ready = paper('text').then(({ file, text }) => ({ file, whole: text }), () => ({})).then(c => { q.c = c })
  else view = { at: 'thread', id: key }
  out.push(q)
  if (typed) draft = ''
  wrong = ''
  keep()
  draw(true)
  post()
}

let posting = false
async function post () {
  if (posting || !S.key) return
  posting = true
  for (let n = 0, q; (q = out.find(q => !q.id || q.back));) {
    await q.ready
    try {
      if (q.back) { if (q.tried) await call('back', { key: q.key }); drop(q) } else {
        q.tried = true
        const { thread, id, base } = await call('send', { ...q.c, key: q.key, text: q.text, quick: q.quick || undefined, ai: q.ai, thread: q.to === q.key ? undefined : real(q.to) }, 30000)
        if (base && typeof q.c.whole === 'string') remember(base, q.c.whole)
        Object.assign(q, { id, stuck: false })
        if (q.to === q.key) names.set(q.key, thread)
      }
      n = 0
    } catch (e) {
      if (e.away) { q.stuck = true; changed(); await pause(n++); continue }
      if (replaced(e)) { if (S.key) continue; q.stuck = true; posting = false; keep(); return } // it goes when this browser is connected again
      // It is not accepted: his words go back into the field, also those of what he has asked after it.
      if (!q.back) for (const x of out.filter(x => x === q || (q.to === q.key && x.to === q.key)).reverse()) { unsay(x.text); drop(x) }
      drop(q)
      if (q.to === q.key && view.id === q.key) { context = q.c; view = { at: 'new' } }
      wrong = e.message
    }
    keep()
    changed()
  }
  posting = false
}

const drop = q => { if (out.includes(q)) out.splice(out.indexOf(q), 1); keep() }
/** His words stand in the field again, before what he has written there since. */
const unsay = text => { draft = [text, draft].filter(s => s.trim()).join('\n'); keep() }

// What has arrived stands among the messages of the server, perhaps even before the reply came.
function arrived () {
  for (const t of S.threads.values()) for (const m of t.messages) {
    const q = m.key && out.find(q => q.key === m.key && !q.back)
    if (!q) continue
    if (q.to === q.key) names.set(q.key, t.id)
    q.id = m.id
    drop(q)
  }
}

/** He takes back what is not answered yet. */
async function back (t, m) {
  const was = draft
  if (out.includes(m)) m.back = true
  unsay(m.text)
  const now = draft
  if (m.back) { if (m.to === m.key) { context = m.c; view = { at: 'new' } }; draw(); focusField(); again(); post(); return }
  if (t.messages.length === 1) { context = m.file || m.where === 'page' ? { where: m.where, file: m.file, line: m.line, selection: m.selection, at: m.at, ...(m.page ? { page: m.page } : {}), ...(m.near ? { near: m.near } : {}) } : null; view = { at: 'new' } }
  draw()
  focusField()
  await surely('back', { id: m.id }).catch(e => { if (draft === now) draft = was; wrong = e.message; view = { at: 'thread', id: t.id }; keep(); draw() })
}

// What he has written, and what the server has not heard yet, outlive this page: he can load Overleaf again, or close it.
// Two windows of one project share the place: what this one has never had belongs to the other one, and stays there.
const store = () => 'ask ' + S.project?.id
const stored = () => { try { return JSON.parse(localStorage.getItem(store())) || {} } catch { return {} } }
const had = new Set() // the questions and the changes of this window
let written = '' // and its draft, as it stands there
function keep () {
  const list = out.filter(q => !q.id || q.back).map(({ key, to, text, quick, ai, t, c, back }) => ({ key, to: real(to), text, quick, ai, t, back, tried: true, c: { ...c, whole: undefined } }))
  for (const x of [...list.map(q => q.key), ...mine.keys()]) had.add(x)
  const x = stored()
  const theirs = x.draft !== written && (draft === written || !draft.trim()) && x.draft // the other one has written something there since
  const all = { t: Date.now(), draft: theirs || draft, list: [...(x.list || []).filter(q => !had.has(q.key)), ...list], used: [...(x.used || []).filter(([id]) => !had.has(id)), ...mine] }
  written = draft
  const write = o => localStorage.setItem(store(), JSON.stringify(o))
  try {
    if (!all.list.length && !all.draft.trim() && !all.used.length) localStorage.removeItem(store())
    else try { write(all) } catch { write({ ...all, used: [] }) } // no room for the texts in it: at least his questions
  } catch {}
}
function restore () {
  const x = stored()
  const recent = t => Date.now() - t <= 14 * 864e5 // also over his holidays
  if (recent(x.t)) { written = String(x.draft || ''); draft ||= written }
  for (const q of x.list || []) { had.add(q.key); if (q.key && q.text && recent(q.t)) out.push(q) }
  for (const [id, c] of x.used || []) mine.set(id, c)
  // Which new words are in the paper: that they went in, and in place of which ones; then that he took them out again.
  for (const [id, c] of x.used || []) {
    if (c.used || c.whole) report({ id }, { on: true, old: c.old, at: c.at, whole: c.whole, ai: c.ai })
    if (c.used === null) report({ id }, { on: false })
    if (c.auto === false && c.used === undefined) report({ id }, { hold: true })
    if (c.kept) checked([{ id }])
  }
}

// ---- new words for the paper -----------------------------------------------------------------------------------------------------------

const texts = new Map() // the texts of then, by the name that the server has for them
function remember (name, text) { texts.delete(name); texts.set(name, Promise.resolve(text)); if (texts.size > 12) texts.delete(texts.keys().next().value) }
function base (name) {
  if (!texts.has(name)) {
    const p = call('was', { base: name }, 30000)
    remember(name, p)
    p.catch(() => texts.delete(name))
  }
  return texts.get(name)
}

/** A change as it is now: the server sends its conversation anew whenever something happens in it. */
const live = c => ({ ...([...S.threads.values()].flatMap(t => t.messages.flatMap(m => m.changes || [])).find(x => x.id === c.id) || c), ...mine.get(c.id) })
/** All of a conversation, or of one message, as they are now. */
const changes = (...messages) => messages.flatMap(m => m.changes || []).map(c => mine.has(c.id) ? { ...c, ...mine.get(c.id) } : c)
/** Those that stand in the paper and that he has not checked. Of several for the words of his question the last one counts. */
function unkept (t) {
  const all = changes(...t.messages)
  const his = c => c.here || all.some(x => x.id === c.twin && x.here)
  return all.filter(c => c.used && c.kept === null && (!his(c) || c === all.findLast(x => x.used && his(x) && !x.twin === !c.twin)))
}
/**
 * A paper can have two versions in two folders of the project. The same change in the other one (c.twin: whose it is) belongs
 * to the first one: they stand in one card, and its buttons are for both. Alone it stands only where something else has become
 * of it than of the first one.
 */
const first = c => c.twin && changes(...[...S.threads.values()].flatMap(t => t.messages)).find(x => x.id === c.twin)
const moving = c => doing.has(c.id) || (comes(c) && !slow.has(c.id))
const together = (c, d) => !failed.has(d.id) && !clash.has(d.id) && (!c.used === !d.used || moving(c) || moving(d))
/** The cards of these changes: [[a change, the same in the other version], ...] */
const cards = all => { const twin = c => all.find(d => d.twin === c.id && together(c, d)); return all.filter(d => !all.some(c => twin(c) === d)).map(c => [c, twin(c)].filter(Boolean)) }
const MOVED = 'This passage has changed too much since.'
/**
 * The text in which its words were found. null: there never was one, and only words that stand there once are looked for. If
 * there was one, and it does not come, nothing is looked for: the words could stand once more somewhere else.
 */
async function then (c) {
  const text = c.whole ?? (c.base ? await base(c.base) : null)
  if (c.base && typeof text !== 'string') throw new Error('This is too old: its place in the paper is not known any more.')
  return text
}

// One after the other: two changes in two files would take the open file away from each other.
let hand = Promise.resolve()
const inTurn = f => { const p = hand.then(f); hand = p.catch(() => {}); return p }

// The server hears of it in the same order.
let telling = Promise.resolve()
function report (c, o) {
  const now = o.error ? null : o.hold ? { auto: false, held: true } : o.on ? { used: Date.now(), held: undefined, ...(o.ai === undefined ? {} : { ai: o.ai, kept: null }) } : { used: null, kept: undefined, ai: undefined }
  if (now) mine.set(c.id, { ...mine.get(c.id), ...now })
  tellIt(c, 'used', { change: c.id, ...o })
}
function tellIt (c, method, o) {
  keep()
  const is = mine.get(c.id)
  telling = telling.then(() => surely(method, o)).catch(() => {}).then(now => {
    for (const t of S.threads.values()) for (const m of t.messages) for (const x of m.changes || []) if (x.id === c.id) Object.assign(x, method === 'keep' ? { kept: is?.kept } : now)
    if (mine.get(c.id) === is) { mine.delete(c.id); keep() }
    if (old) renew()
  })
}
/** He has checked them. */
function checked (list) { for (const c of list) { mine.set(c.id, { ...mine.get(c.id), kept: Date.now() }); tellIt(c, 'keep', { changes: [c.id] }) } }

/**
 * Whether the AI's words have a colour in a file (on: the names of their marks there), and which files need its definition
 * first: _paint in server/overleaf.js.
 * While the server cannot be reached, what it has said last counts: a click on Replace or Undo works then as well.
 */
const paints = new Map() // file -> { t: when the server was asked, paint: its answer }
const lines = new Map() // file -> when the definition went in from here
async function paintOf (file) {
  const was = paints.get(file.path)
  const x = was && Date.now() - was.t < 10000 ? was : { t: Date.now() }
  if (x !== was) {
    x.paint = call('paint', { file: file.path }, was ? 3000 : 20000).catch(e => { if (!was) { paints.delete(file.path); throw e } x.t = was.t; return was.paint })
    paints.set(file.path, x)
  }
  const paint = await x.paint
  return { ...paint, line: paint.line.filter(f => !(lines.get(f) >= x.t)) }
}

// The server has never seen the main file of a paper that does not come over Git: it is looked for on the second page, once.
const sought = new Set()
async function seek (file) {
  const top = file.path.includes('/') ? file.path.split('/')[0] + '/' : ''
  if (sought.has(top)) return
  sought.add(top)
  const files = (await paper('files', { file, aside: true }, 60000)).filter(f => /\.tex$/i.test(f) && f !== file.path && !f.includes('/'))
  for (const path of new Set([top + 'main.tex', ...files.sort((a, b) => /^main\.tex$/i.test(b) - /^main\.tex$/i.test(a)).slice(0, 5)])) {
    const s = await sheet({ path }, true).catch(() => null)
    if (!s || begins(s.t.text) < 0) continue
    await call('main', { file: path, text: s.t.text })
    paints.clear()
    return
  }
}

const same = (a, b) => b.id ? a.id === b.id : a.path === b.path
/**
 * A file of the paper: t, its text now; read(), its text a little later; change(). The file that he has open stays open: any
 * other one is opened on a second page, out of sight (aside), and saved() there says that Overleaf has all of it. An older
 * button cannot do that: then the file is opened before his eyes, but only if he has clicked, and not by itself (auto).
 * near: he has clicked, and the second page did not come before: it is opened before his eyes at once.
 */
async function sheet (file, auto, far = () => {}, near = false) {
  const own = await paper('text').catch(() => null) // null: he is looking at a picture, or it is still coming
  const is = !!own && same(own.file, file)
  if (silent() && !is && !near) {
    const there = (what, args) => paper(what, { ...args, aside: true }, 60000)
    far()
    try {
      const t = await there('open', { file })
      const { id } = t.file
      return { t, opened: true, aside: true, read: async () => { const t = await there('text'); return t.file.id === id ? t : there('open', { file }) }, change: o => there('change', { ...o, quiet: true }), saved: () => there('saved') }
    } catch (e) { if (auto) throw Object.assign(e, { elsewhere: /second page did not come/i.test(e.message) }) }
  }
  if (auto && !is) throw Object.assign(new Error('Another file is open.'), { elsewhere: true })
  const t = is ? own : await paper('open', { file })
  const { opened, file: { id } } = t
  // He can have clicked on another one meanwhile.
  return { t, opened, read: async () => { const t = await paper('text'); if (t.file.id === id) return t; if (auto) throw new Error('He has opened another file.'); return paper('open', { file }) }, change: o => paper('change', o) }
}

/**
 * Puts the new words into the paper, those of one file in one step; back: takes them out again. If somebody has changed the
 * words that go, nothing happens to them until he has seen what stands there now, and wants it anyway. auto: he has not
 * clicked. What does not work then is tried again for a while, and after that it waits for his click. again: see lookAfter.
 */
async function use (these, { back = false, anyway = false, auto = false, again = false } = {}) {
  const files = new Map()
  // The second page has not come: he does not wait for it. The other version goes in by itself then, and he stays in this one.
  const near = !auto && these.some(c => slow.has(c.id))
  if (near) these = these.filter(c => !c.twin || !these.some(x => x.id === c.twin))
  for (const c of these.map(live)) { doing.add(c.id); if (auto && silent()) quiet.add(c.id); if (!auto) slow.delete(c.id); failed.delete(c.id); const f = c.file.id || c.file.path; files.set(f, [...files.get(f) || [], c]) }
  draw()
  // What he has selected comes first: he is looking at it.
  for (const list of [...files.values()].sort((a, b) => b.some(c => c.here) - a.some(c => c.here))) {
    await inTurn(async () => {
      // In the other version nothing happens before it has happened in the first one.
      const now = list.filter(c => !c.twin || (!auto && !these.some(x => x.id === c.twin)) || !first(c)?.used === back)
      const done = !now.length ? [] : await into(now, { back, anyway, auto, again, near }).catch(e => now.map(() => ({ error: e.message, away: auto || e.away, elsewhere: e.elsewhere })))
      for (const c of list) { doing.delete(c.id); quiet.delete(c.id) }
      now.forEach((c, i) => {
        const { error, away, elsewhere, other, ...o } = done[i]
        clash.delete(c.id)
        if (auto && c.twin && (other !== undefined || (error && !away))) report(c, { hold: true, lost: true }) // a session can do that better than he
        else if (other !== undefined) { slow.delete(c.id); clash.set(c.id, { other, back }); if (auto) report(c, { hold: true, why: 'Its words have changed since.' }) } else if (error && auto && away) {
          if (document.hidden) later = true
          else if (elsewhere || slow.has(c.id) || Date.now() - (since.get(c.id) || Date.now()) > PATIENCE) postpone(c, error)
        } else if (error) { failed.set(c.id, error); if (!away) report(c, { error }) } else { slow.delete(c.id); if (o.old !== undefined) mine.set(c.id, o); report(c, { on: !back, ...o }) }
      })
    })
    draw()
  }
  corner()
  const sound = c => !clash.has(c.id) && !failed.has(c.id)
  if (leaving && !loud() && these.every(sound)) tell({ type: 'close' })
  leaving = false
}

// He closes the box while new words are on their way into the paper: it waits for them, a moment only. Not for those that go
// in where he does not see it.
let leaving = false
const loud = () => [...doing].some(id => !quiet.has(id))
const far = list => { for (const c of list) quiet.add(c.id); if (leaving && !loud()) { leaving = false; tell({ type: 'close' }) } }
const close = () => { if (loud()) leaving = true; else tell({ type: 'close' }) }

async function into (list, { back, anyway, auto, again, near }) {
  const was = await Promise.all(list.map(then))
  const seen = list.map(c => clash.get(c.id)?.other)
  let paint = await paintOf(list[0].file)
  if (paint.unknown && !back && silent() && list.some(c => c.new.trim())) {
    far(list)
    await seek(list[0].file).catch(() => {})
    paint = await paintOf(list[0].file)
  }
  // The definition of the colour stands in another file: it comes first. If it cannot, the words go in without a colour.
  if (silent() && !back && paint.on && paint.line.length && paint.line.join() !== list[0].file.path && list.some(c => c.new.trim())) {
    await define(paint.line, nameOf(paint.on)).catch(() => {})
    paint = await paintOf(list[0].file)
  }
  const s = await sheet(list[0].file, auto, () => far(list), near)
  if (auto && !again) await still(list)
  let { t } = s
  let wrote = false
  const out = [] // what has become of each
  for (let n = 0; ; n++) {
    const all = list.flatMap((c, i) => out[i] ? [] : [{ i, c, x: where(c, was[i], t.text, back, paint.on) }])
    if (!all.length) break
    if (n > 60) throw new Error('Somebody is writing in this file all the time.')
    const sure = a => a.x.from !== undefined && (a.x.other === undefined || (anyway && a.x.other === seen[a.i]))
    // A file that has just been opened: its text can come a moment later.
    if (s.opened && n < 20 && !all.some(a => a.x.done || sure(a))) { await sleep(150); t = await s.read(); continue }
    for (const a of all) {
      if (a.x.done) out[a.i] = back ? {} : { ai: paint.on && tinted(a.c, was[a.i], t.text, paint.on) }
      else if (a.x.gone) out[a.i] = { error: MOVED }
      else if (!sure(a)) out[a.i] = { other: a.x.other }
    }
    // Two of them can be so near to each other that they go in one after the other.
    const go = all.filter(a => !out[a.i]).sort((a, b) => a.x.from - b.x.from).filter((a, k, all) => !k || a.x.from >= all[k - 1].x.to)
    if (!go.length) continue
    let edits = enter(t.text, go, { back, on: paint.on })
    let line = []
    if (!back && paint.on && paint.line.length && edits.some(e => marks(e.insert, paint.on).length)) {
      const i = paint.line.join() === t.file.path ? begins(t.text) : -1
      const name = nameOf(paint.on)
      const is = i >= 0 && defined(t.text.slice(0, i), name) // it can have come there a moment ago
      if (i < 0 || is === 'other') edits = enter(t.text, go, { on: false }); else if (!is) line = [{ from: i, to: i, insert: definition(name) + '\n' }]
    }
    const parts = [...line, ...edits.flatMap(e => diffHunks(t.text.slice(e.from, e.to), e.insert).map(d => ({ from: e.from + d.fromA, to: e.from + d.toA, insert: e.insert.slice(d.fromB, d.toB) })))].sort((a, b) => a.from - b.from)
    const text = apply(t.text, parts)
    if (parts.length) {
      const [first] = edits
      const at = first.from + (line.length && line[0].from <= first.from ? line[0].insert.length : 0)
      const r = await s.change({ v: t.v, changes: parts, cursor: at + first.insert.length, quiet: auto })
      if (r.stale) { if (r.busy) await sleep(300); t = await s.read(); continue } // somebody is writing
      wrote = true
      if (!s.aside && !back) note(...go.map(a => a.c.id), ...(line.length ? [DEFINES + t.file.path] : []))
      if (!s.aside) paper('mark', { v: r.v, ...within(text, at, at + first.insert.length) }).catch(() => {})
      if (line.length) { lines.set(t.file.path, Date.now()); call('lined', { file: t.file.path }).catch(() => {}) }
      t = { ...t, v: r.v }
    }
    go.forEach(({ i, x }, k) => {
      out[i] = back ? {} : { ai: paint.on && (marks(edits[k].insert, paint.on).length > 0 || !!x.mark) }
      // In place of words that were not those of then: these are the ones that come back.
      if (x.other !== undefined && !back) Object.assign(out[i], { old: t.text.slice(x.raw.from, x.raw.to), at: x.raw.from, whole: t.text })
    })
    t = { ...t, text }
  }
  if (wrote) await s.saved?.()
  return out
}

/** The mark that new words get: the first one of these. */
const nameOf = on => on?.[0] || 'ai'

/** Puts the definition of the mark into these files. */
async function define (files, name) {
  for (const path of files) {
    const s = await sheet({ path }, true)
    for (let { t } = s, n = 0; ; t = await s.read()) {
      const i = begins(t.text)
      const is = defined(t.text.slice(0, i), name)
      if (i < 0 || n++ > 60 || is === 'other') throw new Error('It has no place there.')
      if (is) break // it has come there since
      const r = await s.change({ v: t.v, changes: [{ from: i, to: i, insert: definition(name) + '\n' }], cursor: i, quiet: true })
      if (!r.stale) { if (s.aside) await s.saved(); else note(DEFINES + path); break }
      if (r.busy) await sleep(300)
    }
    lines.set(path, Date.now())
    await call('lined', { file: path }).catch(() => {})
  }
}

/** From here to there; if that is one mark with all of the words in it, the words alone. */
const within = (text, from, to) => { const m = marks(text, S.marks).find(m => m.from === from && m.to === to); return m ? { from: m.in, to: m.out } : { from, to } }

/** Do the new words of a change that is in the paper have the colour there? */
function tinted (c, was, text, on) {
  const x = where(c, was, text, true, on)
  return x.from !== undefined && (!!x.mark || marks(text.slice(x.raw.from, x.raw.to), on).length > 0)
}

// ---- the answers to him: their new words go in by themselves

const NAME = Math.random().toString(36).slice(2) + Date.now().toString(36) // of this page, for the server
const PATIENCE = 25000 // so long it is tried at once
// After that it is tried again and again, with longer and longer pauses; its button is there meanwhile. In the end the words wait for
// his click. The second page is fetched first then, and nobody waits for it: everything else goes on.
const PAUSES = [5000, 10000, 20000, 40000, 60000]
const LIMIT = 20 * 6e4
function postpone (c, why) {
  const x = slow.get(c.id) || { n: 0, from: Date.now() }
  // A file that the paper does not have will not be there later either; but its list can be late.
  if (Date.now() - x.from > LIMIT || (x.n > 2 && /is not in the list of files/.test(why))) { slow.delete(c.id); report(c, { hold: true, why }) } else slow.set(c.id, { n: x.n + 1, from: x.from, next: Date.now() + PAUSES[Math.min(x.n, PAUSES.length - 1)], go: false })
}
let coming = false
async function fetchPage (list) {
  if (coming) return
  coming = true
  const own = await paper('text').catch(() => null)
  // He can have opened the file himself by now. An older button does not know 'ready': there it is just tried once more.
  const here = own ? list.filter(c => same(own.file, c.file)) : []
  const is = here.length ? null : await paper('ready', { file: list[0].file, aside: true, fresh: true }, 90000).then(() => null, e => e.message === 'Unknown.' ? null : e)
  coming = false
  for (const c of here.length ? here : list) if (slow.has(c.id)) { if (is) postpone(c, is.message); else slow.get(c.id).go = true }
  draw()
  corner()
  direct()
}

// Overleaf sends what comes into the file that he has open up to two seconds later. If the page ends before that (he loads it
// again), it is lost there, and the server has heard that it is in. So a page writes down for some seconds what it has just put
// in. What such a page has left behind when it is gone (it holds its lock no more), the next one looks after.
const SENT = 5000
const DEFINES = 'the definition in '
let looked = false
try { navigator.locks.request(NAME, () => new Promise(() => {})).catch(() => {}) } catch {}
/** Changes the list, { what: [the page, when] }, and gives what f gives. */
const unsent = f => { try { const x = JSON.parse(localStorage.getItem('unsent')) || {}; const r = f(x); localStorage.setItem('unsent', JSON.stringify(x)); return r } catch { return [] } }
function note (...names) {
  const now = Date.now()
  unsent(x => { for (const n of names) x[n] = [NAME, now] })
  setTimeout(() => unsent(x => { for (const n of names) if (x[n]?.[1] === now) delete x[n] }), SENT)
}
async function lookAfter () {
  const pages = new Set((await navigator.locks.query()).held.map(l => l.name))
  const left = unsent(x => Object.keys(x).filter(n => !pages.has(x[n][0]) && delete x[n]))
  await inTurn(() => define(left.filter(n => n.startsWith(DEFINES)).map(n => n.slice(DEFINES.length)), nameOf(S.marks)))
  for (const c of changes(...[...S.threads.values()].flatMap(t => t.messages)).filter(c => c.used && left.includes(c.id))) {
    if (!await inTurn(async () => where(c, await then(c), (await sheet(c.file, true)).t.text, true, S.marks).done)) continue
    report(c, { on: false })
    await use([c], { auto: true, again: true })
  }
}
/** An older button moves the cursor with each change, does nothing while the box is closed, and has no second page. */
const silent = () => !!S.version && !older(S.version, '1.5')
const able = () => !S.blind && (silent() || (shown && document.hasFocus()))
/** These words will go in without him. */
const comes = c => !!c.auto && !c.used && !clash.has(c.id) && !failed.has(c.id) && able() && (!c.twin || goes(first(c)))
const goes = c => !!c && (!!c.used || comes(c))
const since = new Map() // change -> when it was tried first

// He can have the paper open twice, and only one window puts them in: the server says which one. What has taken its time (a
// second page that had to come first) asks once more.
let claimed = 0
async function claim (list) {
  const r = await call('claim', { changes: list.map(c => c.id), page: NAME })
  claimed = Date.now()
  for (const [path, x] of Object.entries(r.paint)) paints.set(path, { t: claimed, paint: x })
  return r
}
async function still (list) {
  if (Date.now() - claimed < 3000) return
  const { mine } = await claim(list)
  if (!list.every(c => mine.includes(c.id))) throw new Error('Another window does this.')
}

let busy = false
let soon = null
let later = false // out of sight everything takes its time, and it did not work: the next time is when he is back
async function direct () {
  if (busy || !S.key || !S.v || (later && document.hidden)) return
  const wanted = [...S.threads.values()].flatMap(t => changes(...t.messages)).filter(c => comes(c) && !doing.has(c.id))
  const slowly = c => slow.get(c.id) || (c.twin && slow.get(c.twin)) // the other version waits for the first one
  const all = wanted.filter(c => !slowly(c) || slowly(c).go)
  const waits = wanted.filter(c => slow.has(c.id) && !slow.get(c.id).go)
  if (waits.length && !document.hidden) { // out of sight: when he is back
    const due = waits.filter(c => slow.get(c.id).next <= Date.now())
    if (due.length) fetchPage(due).catch(() => {}); else if (!all.length) { clearTimeout(soon); soon = setTimeout(direct, Math.min(...waits.map(c => slow.get(c.id).next)) - Date.now() + 50) }
  }
  if (!all.length) return
  busy = true
  clearTimeout(soon)
  let next = 700
  try {
    // Of two windows with the same paper the one that he sees comes first.
    if (document.hidden) await sleep(3000)
    const { mine, wait } = await claim(all)
    const list = all.filter(c => mine.includes(c.id))
    for (const c of list) if (!since.has(c.id)) since.set(c.id, Date.now())
    if (list.length) await use(list, { auto: true }); else next = wait + 500
  } catch (e) { if (e.code === 'KEY') next = 0 }
  busy = false
  if (next) soon = setTimeout(direct, next)
}
addEventListener('focus', () => direct())
document.addEventListener('visibilitychange', () => { later = false; since.clear(); for (const x of slow.values()) x.next = 0; direct() })

// ---- he has looked at them

/** Takes the colour away from these words: they are his now. */
async function keepThem (list) {
  const files = new Map()
  for (const c of list.map(live)) { doing.add(c.id); quiet.add(c.id); const f = c.file.id || c.file.path; files.set(f, [...files.get(f) || [], c]) }
  draw()
  for (const list of files.values()) {
    await inTurn(async () => {
      const now = list.map(live) // some of them can just have gone in
      const error = await off(now.filter(c => c.ai)).then(() => null, e => e)
      for (const c of now) { doing.delete(c.id); quiet.delete(c.id); if (error) failed.set(c.id, error.message); else failed.delete(c.id) }
      if (!error) checked(now.filter(c => c.used))
    })
    draw()
  }
}
async function off (list) {
  if (!list.length) return
  const was = await Promise.all(list.map(then))
  const s = await sheet(list[0].file, false)
  let { t } = s
  for (let n = 0; n < 60; n++) {
    // Also around what he has written into them since. What is nowhere any more has no colour either.
    const all = list.map((c, i) => where(c, was[i], t.text, true, S.marks)).filter(x => x.from !== undefined)
    if (s.opened && n < 20 && !all.length) { await sleep(150); t = await s.read(); continue }
    const cuts = new Map(all.flatMap(x => unmark(t.text, x.raw.from, x.raw.to, S.marks)).map(e => [e.from, e]))
    if (!cuts.size) return
    const r = await s.change({ v: t.v, changes: [...cuts.values()].sort((a, b) => a.from - b.from), cursor: all[0].raw.from, quiet: true })
    if (!r.stale) return s.saved?.()
    if (r.busy) await sleep(300)
    t = await s.read()
  }
  throw new Error('Somebody is writing in this file all the time.')
}

/** Shows him where the words of a change stand now. */
async function look (c) {
  const was = await then(c)
  let t = await paper('open', { file: c.file })
  const { opened } = t
  for (let n = 0; n < 60; n++) {
    let x = where(c, was, t.text, !!c.used, S.marks)
    if (x.done) x = where(c, was, t.text, !c.used, S.marks)
    if (x.from === undefined) {
      if (!opened || n >= 20) break
      await sleep(150)
    } else if (!(await paper('show', { v: t.v, ...within(t.text, x.raw.from, x.raw.to) })).stale) return
    t = await paper('text')
  }
  throw new Error(MOVED)
}

/** Into the clipboard. Is it there? */
async function clip (text) {
  try { await navigator.clipboard.writeText(text); return true } catch {
    const t = h('textarea', { style: { position: 'fixed', opacity: '0' } })
    t.value = text
    document.body.append(t)
    t.select()
    const done = document.execCommand('copy')
    t.remove()
    return done
  }
}
async function copy (text, button) {
  await clip(text)
  fill(button, 'Copied')
  setTimeout(() => fill(button, 'Copy'), 1800)
}

// The extension around this page is as old as the day when he installed it, unless it comes from GitHub: that one renews
// itself (extension/bg.js).
const older = (a, b) => { const [x, y] = [a, b].map(s => String(s).split('.').map(Number)); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); return false }
/** It should have renewed itself, and has not for more than a day. */
function behind () {
  let x = null
  try { x = JSON.parse(localStorage.getItem('behind')) } catch {}
  if (x?.version !== S.version) { x = { version: S.version, t: Date.now() }; try { localStorage.setItem('behind', JSON.stringify(x)) } catch {} }
  return Date.now() - x.t > 864e5
}
let packed = false
async function renewed () {
  const { name, data } = await call('pack', {}, 30000)
  const a = h('a', { download: name })
  a.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))], { type: 'application/zip' }))
  a.click()
  packed = true
  draw()
}

const run = p => p.catch(e => { wrong = e.message; draw() })

// ---- how it looks -----------------------------------------------------------------------------------------------------------------------------

// What looks the same stays the very same element. So words that he has selected in an answer, a button that he is just
// pressing, how far he has scrolled, and an unfinished Chinese word in the field are left alone when something new comes.
let there = new Map()
let next = new Map()
const stay = (key, el) => { const was = there.get(key); const x = was?.isEqualNode(el) ? was : el; next.set(key, x); return x }
const holder = (key, make) => { const x = there.get(key) || make(); next.set(key, x); return x }

/** Sets the children of an element. Those that stand there already are not even moved. */
function children (el, ...list) {
  list = list.flat(Infinity).filter(Boolean)
  for (const c of [...el.childNodes]) if (!list.includes(c)) c.remove()
  let at = el.firstChild
  for (const x of list) if (x === at) at = at.nextSibling; else el.insertBefore(x, at)
  return el
}

const line = s => String(s || '').replace(/\s+/g, ' ').trim()
const cut = (s, n) => s.length > n ? s.slice(0, n - 2).trimEnd() + ' …' : s

/** Old or new words, marked from the first letter to the last: the spaces around them are not. */
const mark = (name, s) => { const x = s.trim(); const i = s.indexOf(x); return x ? [s.slice(0, i), h(name, x), s.slice(i + x.length)] : h(name, s) }

/** Old and new words in one text. Where almost everything is new, only the new ones; whole: the old ones above them. */
function difference (a, b, whole) {
  ;[a, b] = [a, b].map(s => plain(s, S.marks))
  const list = diffHunks(a, b, { join: true })
  const gone = list.reduce((n, x) => n + x.toA - x.fromA, 0)
  if (!a.trim() || gone > a.length * 0.65) {
    const old = whole && a.trim()
    return [old ? h('div', h('del', old)) : null, b.trim() ? h(old ? 'ins' : 'ins.all', b.trim()) : null]
  }
  const out = []
  let i = 0
  // What stays as it is is only shown near a change.
  const same = (s, first, end) => { const n = 160; if (s.length < 2.6 * n) return s; return [first ? '' : s.slice(0, n), h('span.gap', ' … '), end ? '' : s.slice(-n)] }
  for (const x of list) {
    out.push(same(a.slice(i, x.fromA), !i, false))
    if (x.toA > x.fromA) out.push(mark('del', a.slice(x.fromA, x.toA)))
    if (x.toB > x.fromB) out.push(mark('ins', b.slice(x.fromB, x.toB)))
    i = x.toA
  }
  out.push(same(a.slice(i), false, true))
  return out
}

/** both: a change, and the same in the other version of the paper. check: they stand in the paper, and he has not checked them. */
function change (both, check) {
  const [c, twin] = both
  const busy = doing.has(c.id)
  const copies = h('button.btn', { type: 'button', onclick: () => copy(plain(c.new, S.marks), copies) }, 'Copy')
  const button = (name, does, main) => h('button.btn', { class: main ? 'primary' : '', type: 'button', disabled: busy, onclick: does }, name)
  const x = clash.get(c.id)?.back === !!c.used ? clash.get(c.id) : null
  const verb = !c.old ? 'Insert' : c.new ? 'Replace' : 'Delete'
  const side = !twin && [...S.threads.values()].flatMap(t => t.side || []).find(m => m.twin === c.id && open(m) && askedOf(m)?.on) // a session does the other version
  return h('div.change', { class: c.used && !check && !x ? 'used' : '' },
    failed.has(c.id) ? h('div.state.bad', failed.get(c.id)) : x ? h('div.state', c.used ? 'These words have changed since. Undo would do this:' : 'These words have changed since you asked. Now it would do this:') : null,
    c.here && !twin && !side ? null : both.map(x => h('div.where', h('span.grow', x.file.path), x === twin && moving(x) && !busy ? h('span.spin') : null, h('button.link', { type: 'button', onclick: () => run(inTurn(() => look(x))) }, 'Show'))),
    side ? h('div.where', h('span.grow', side.file.path), h('span.spin')) : null,
    // In the paper itself the old words are not to be seen any more.
    h('div.words', x ? difference(x.other, c.used ? c.old : c.new, true) : difference(c.old, c.new, !c.here || !c.new || !!c.used)),
    h('div.row', c.used
      ? [h('span.grow.done', { Insert: 'Inserted', Replace: 'Replaced', Delete: 'Deleted' }[verb]), button(x ? 'Undo anyway' : 'Undo', () => use(both, { back: true, anyway: !!x })), check ? button('Keep', () => keepThem(both), true) : null]
      : comes(c) && !slow.has(c.id) ? h('span.spin') : [(c.held || slow.has(c.id)) && !x ? h('span.grow', 'Not in the paper yet') : null, slow.has(c.id) ? h('span.spin') : null, button(x ? verb + ' anyway' : verb, () => use(both, { anyway: !!x }), true), c.new ? copies : null]))
}

/** The AI that a question waits for; its name only if he has chosen another one since. */
const called = a => a && a.id !== chosen().id ? model(a) : 'The AI'
/** Which model answers here: that of the session that is connected, or a new one for each question. */
const model = a => a?.known ? a.model || a.name : a?.other || ''
/** What stands at the top: the chat that answers here, by its name, and the model. */
const title = a => a?.known ? [a.name, a.model].filter(Boolean).join(' · ') : a?.other ? 'New chat · ' + a.other : ''
/** Its point: green while it is connected. One that is new for each question has none. */
const point = a => a.known ? h('i', { class: a.on ? 'on' : '' }) : null
/** Above an answer that does not come from the one that stands at the top. */
const by = m => [m.name === 'New AI' ? m.name : '', m.model && m.model !== model(chosen()) ? m.model : ''].filter(Boolean).join(' · ')
function state (t, m) {
  const agent = askedOf(m)
  if (m.error) return h('div.state.bad', h('span.grow', m.error), h('button.link', { type: 'button', onclick: () => send(m.text, false) }, 'Try again'))
  // A project without a session of its own: a new AI answers, as soon as it has the files (late).
  if (m.running) return h('div.state', h('span.spin'), h('span.grow', 'Working on it'), h('button.link', { type: 'button', onclick: () => run(call('stop', { id: m.id })) }, 'Stop'))
  if (m.late && !agent?.known) return h('div.state', h('span.spin'), 'Working on it')
  if (!open(m)) return null
  const other = late => agent?.other ? h('button.link', { type: 'button', onclick: () => run(call('fresh', { id: m.id, late, ai: chosen()?.id })) }, 'Ask a new AI') : null
  // Whoever works on it is not heard of all the time.
  if (m.state === 'working' && agent?.on && agent.lost) return h('div.state', h('span.spin'), h('span.grow', m.doing ? 'Working: ' + m.doing : 'Working on it'), other(true)) // a thread of Codex: it need not say anything for long
  if (m.state === 'working' ? agent?.lost : !agent?.on) return h('div.state', h('span.grow', called(agent) + ' is not connected right now. Your question waits.'), other(false))
  if (m.state === 'working') return h('div.state', h('span.spin'), m.doing ? 'Working: ' + m.doing : 'Working on it')
  // He has waited long: the AI is there, but busy with something else.
  if (Date.now() - m.t > 45000) return h('div.state', h('span.grow', called(agent) + ' is busy. Your question waits.'), other(true))
  return h('div.state', h('span.spin'), h('span.grow', 'Sent'), h('button.link', { type: 'button', onclick: () => run(back(t, m)) }, 'Take back'))
}

/** A question that is still on its way. */
const going = q => [stay(q.key, h('div.his', q.text)), stay(q.key + ' state', stuck()
  ? h('div.state.mine', h('span', 'Not sent yet'), h('button.link', { type: 'button', onclick: () => run(back(null, q)) }, 'Take back'))
  : h('div.state', h('span.spin'), 'Sending'))]

function message (t, m) {
  if (m.role === 'user') { const s = state(t, m); return [stay(m.key || m.id, h('div.his', m.text)), s && stay(m.id + ' state', s)] }
  const all = cards(changes(m))
  const check = new Set(unkept(t).map(c => c.id))
  const [left, unchecked] = [all.filter(([c]) => !c.used && !comes(c)), all.filter(x => x.some(c => check.has(c.id)))]
  const [name, list, does] = left.length > 1 ? ['Replace', left, use] : ['Keep', unchecked, keepThem]
  return stay(m.id, h('div.answer', by(m) ? h('div.name', by(m)) : null, m.text ? h('div.text', answerText(m.text)) : null,
    list.length > 1 ? h('div.row', h('button.btn.primary', { type: 'button', disabled: doing.size > 0, onclick: () => does(list.flat()) }, `${name} all ${list.length}`)) : null,
    all.map(x => change(x, x.some(c => check.has(c.id))))))
}

/** Where the words of a conversation are, and the way back to them: he can be in another file by now. */
function spot (t) {
  const m = t?.messages.find(m => m.role === 'user')
  if (!m?.file || m.where === 'page') return null
  const c = changes(...t.messages).findLast(c => c.here) || { ...m, old: m.selection, new: m.selection }
  return stay('spot', h('div.where.spot', h('span.grow', [m.file.name, m.line && 'line ' + m.line].filter(Boolean).join(', ')), h('button.link', { type: 'button', onclick: () => run(inTurn(() => look(c))) }, 'Show')))
}

/** Which chat answers here; he can choose another one. */
function who () {
  const a = chosen()
  if (!title(a)) return null
  if (S.agent.none) return h('span.who', 'Not connected')
  return h('button.who', { type: 'button', class: document.querySelector('.menu') ? 'open' : null, 'aria-haspopup': 'menu', onclick: e => pick(e.currentTarget, !e.detail) }, point(a), h('span', title(a)), icon('chevron-down', 13))
}

// ---- a project that has no chat yet, or gets another one ---------------------------------------------------------------------------

/** What he gives to the chat that shall answer here. The file says the rest. The name of the project is not in it: others can write that. */
const invite = () => `Read ${/\s/.test(S.guide) ? `"${S.guide}"` : S.guide || 'AGENTS.md of ai-overleaf'} and follow it: from now on you answer what I ask with "Ask AI" in this Overleaf project, https://www.overleaf.com/project/${S.project.id}`
const chats = () => JSON.stringify(ais().map(a => a.known && a.name + a.model))
let before = '' // which chats were connected when he wanted another one
let copied = false
function another () {
  before = chats()
  copied = false
  view = { at: 'connect' }
  copyWords()
  draw(true)
}
async function copyWords () { copied = await clip(invite()); if (view.at === 'connect') draw() }
/** Nobody answers here yet: he says who shall. */
const choices = () => stay('choices', h('div.choices', h('button.btn.primary', { type: 'button', onclick: another }, 'Connect a chat'), ais().map(a => h('button.btn', { type: 'button', onclick: () => choose(a.id, true) }, title(a)))))

/** The words that it is about, in one line; the box is moved with it. bare: nothing else, while this computer is not connected. */
function head (words, { back = false, bare = false } = {}) {
  const list = view.from && listed(view.from).length ? view.from : null
  const el = h('div.head', !back ? null : list ? iconButton('arrow-left', 'Back', () => { view = list; draw() }) : iconButton('arrow-left', 'New question', () => { view = { at: 'new' }; draw(); focusField() }),
    h('span.grow.quote', words ? cut(line(words), 160) : ''),
    view.news ? h('button.link', { type: 'button', onclick: () => { for (const t of unread()) run(call('read', { thread: t.id })) } }, 'Mark all as read') : bare ? null : who(),
    !bare && (view.at !== 'list' || view.news) && S.threads.size ? iconButton('history', 'Earlier questions', () => { view = { at: 'list' }; draw() }) : null,
    iconButton('x', 'Close', close, { keys: 'Esc' }))
  el.addEventListener('pointerdown', e => {
    if (e.button || e.target.closest('button')) return
    e.preventDefault()
    el.setPointerCapture(e.pointerId)
    let [x, y] = [e.screenX, e.screenY]
    const move = e => { tell({ type: 'move', x: e.screenX - x, y: e.screenY - y }); [x, y] = [e.screenX, e.screenY] }
    el.addEventListener('pointermove', move)
    el.addEventListener('lostpointercapture', () => el.removeEventListener('pointermove', move), { once: true })
  })
  return el
}

const field = h('textarea', { rows: 1, 'aria-label': 'Question' })
function grow () { field.style.height = 'auto'; field.style.height = Math.min(180, field.scrollHeight + 2) + 'px' }
field.addEventListener('input', () => { draft = field.value; grow(); kept(); keep() })
field.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(field.value) } })
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); close() }
  // After a click on a button he can write on at once.
  if (e.target !== field && e.key.length === 1 && e.key !== ' ' && !e.metaKey && !e.ctrlKey && !e.altKey) { closeMenu(); focusField() }
})
// While he writes, or reads an answer or the number, a click into the paper leaves the box where it is.
const kept = () => tell({ type: 'keep', on: !!draft.trim() || view.at === 'thread' || !!view.news || doing.size > 0 || (!S.key && !!C.code) })

const writing = h('div.ask', field)
function ask (reply) {
  if (S.agent?.none) return choices()
  field.placeholder = reply ? 'Reply' : 'Ask AI'
  if (field.value !== draft) field.value = draft
  const words = view.at === 'new' && context?.selection
  const quick = words ? [['Explain', 'Explain this.'], ['Fix grammar', 'Fix the grammar.']] : [] // everything else he writes
  const row = h('div.row', quick.map(([name, text]) => h('button.btn.quick', { type: 'button', onclick: () => send(text + ' ' + field.value, true, !field.value.trim()) }, name)), h('span.grow'), h('button.btn.primary', { type: 'button', onclick: () => send(field.value) }, 'Send'))
  return children(writing, field, stay('row', row))
}

/** The newest is in sight; of a long answer its beginning, with the question above it if that is short. */
function toEnd (talk) {
  const end = talk.lastElementChild
  const his = end?.previousElementSibling
  const from = his?.classList.contains('his') && his.offsetHeight < talk.clientHeight / 5 ? his : end
  talk.scrollTop = end?.classList.contains('answer') && end.offsetHeight > talk.clientHeight - 24 ? from.offsetTop - talk.offsetTop - 12 : talk.scrollHeight
}

/** Opens a conversation. from: the list in which he has found it. */
function read (t, from) { view = { at: 'thread', id: t.id, from }; draw(true) }

/** Draws what is there now. down: he has just done something here, and wants to see what comes of it. */
function draw (down = false) {
  const focused = document.activeElement === field
  const caret = [field.selectionStart, field.selectionEnd]
  const t = view.at === 'thread' ? S.threads.get(real(view.id)) : null
  const pending = view.at === 'thread' ? out.filter(q => real(q.to) === real(view.id) && !q.back && !t?.messages.some(m => m.key === q.key)) : []
  const alone = S.project && !S.key && asks // this computer is not connected
  const problem = alone ? S.wrong : wrong || (pending.length && stuck() ? AWAY : S.wrong)
  const note = problem ? stay('note', h('div.state.bad', problem)) : null
  let after = null
  if (alone) {
    children(box, stay('head', head('Connect this computer', { bare: true })), S.wrong && !C.code ? null : stay('connect', h('div.connect', h('div.number', C.code || '\u00a0'), h('div', C.code ? `Type this number in your ${C.ai} chat.` : '\u00a0'))), note)
  } else if (view.at === 'connect') {
    children(box, stay('head', head('Connect a chat', { back: true, bare: true })), stay('paste', h('div.paste', h('div', `Paste this into the chat that should answer here${S.computer ? ` (a chat on ${S.computer})` : ''}:`), h('div.words', invite()), h('div.row', h('span.grow'), h('button.btn', { type: 'button', onclick: copyWords }, copied ? 'Copied' : 'Copy')))), note)
  } else if (view.at === 'list') {
    const list = holder('list', () => h('div.talk.list'))
    const at = listed(view)
    const items = at.map(t => {
      const m = t.messages.find(m => m.role === 'user') || t.messages[0]
      // Of a new answer its beginning stands there: often that is all he wants to know.
      const answer = view.news && line(t.messages.findLast(m => m.role === 'ai')?.text)
      return stay(t.id, h('div.item', { class: fresh(t) ? 'fresh' : '' }, h('button.open', { type: 'button', onclick: () => read(t, { ...view, top: list.scrollTop }) }, h('div.title', cut(line(m.text) || 'New words', 90)), h('div.soft', [answer ? cut(answer, 120) : m.file?.name, ago(last(t))].filter(Boolean).map((x, i) => h('span', { class: i ? 'ago' : 'what' }, x)))),
        iconButton('trash-2', 'Delete', () => run(call('remove', { thread: t.id })))))
    })
    const { top } = view
    if (top !== undefined) { delete view.top; after = () => { list.scrollTop = top } }
    children(box, stay('head', head(view.news ? (at.length > 1 ? `${at.length} new answers` : 'New answer') : '', { back: true })), children(list, items), note)
  } else if (t || pending.length) {
    const words = t ? t.messages.find(m => m.role === 'user')?.selection : pending[0].c?.selection
    const name = 'talk ' + view.id
    const was = there.get(name)
    const talk = holder(name, () => h('div.talk'))
    const low = !was || talk.scrollTop + talk.clientHeight > talk.scrollHeight - 30
    const newest = t?.messages.at(-1).id
    children(talk, t?.messages.map(m => message(t, m)), pending.map(going))
    const more = unread().filter(x => x !== t)
    const onward = more.length ? stay('next', h('div.state', h('button.link', { type: 'button', onclick: () => read(more[0], view.from) }, more.length > 1 ? `Next new answer (${more.length} left)` : 'Next new answer'))) : null
    children(box, stay('head', head(words, { back: true })), spot(t), talk, onward, note, ask(true))
    // A new answer comes into sight, unless he has scrolled up to read something else.
    if (!was || down || (low && talk.dataset.newest !== newest)) after = () => toEnd(talk)
    talk.dataset.newest = newest || ''
    if (t && shown && fresh(t)) call('read', { thread: t.id }).catch(() => {})
  } else {
    const newer = !S.version || !S.newest || !older(S.version, S.newest) || (S.updates && !behind()) ? null : stay('newer', S.updates
      ? h('div.state', location.hostname === '127.0.0.1' ? 'There is a newer version of this button. Press the round arrow on its card on chrome://extensions.' : 'Updates do not reach this button. Run install.sh on this computer again.')
      : packed ? h('div.state', 'Drag the file onto chrome://extensions, then load Overleaf again.')
      : h('div.state', h('span.grow', 'There is a newer version of this button.'), h('button.link', { type: 'button', onclick: () => run(renewed()) }, 'Download')))
    const n = threads().reduce((n, t) => n + cards(unkept(t)).length, 0)
    const news = unread()
    const left = n || news.length ? stay('check', h('div.state',
      news.length ? h('button.link', { type: 'button', onclick: () => { if (news.length > 1) { view = { at: 'list', news: true }; draw() } else read(news[0]) } }, news.length > 1 ? `${news.length} new answers` : 'New answer') : null,
      n ? h('button.link', { type: 'button', onclick: () => { view = { at: 'list', check: true }; draw() } }, `${n} AI ${n > 1 ? 'changes' : 'change'} to check`) : null)) : null
    children(box, stay('head', head(context?.selection)), ask(false), left, note, newer)
  }
  there = next
  next = new Map()
  grow()
  after?.()
  if (focused && document.activeElement !== field && field.isConnected) { field.focus(); field.setSelectionRange(...caret) }
  kept()
}

document.body.append(box)
// The name of a button is for the mouse. After the box was closed Chrome still takes the mouse to be where it was.
let moved = false
document.addEventListener('mousemove', () => { moved = true }, true)
startTips(() => moved)
draw()
new ResizeObserver(() => tell({ type: 'size', h: Math.ceil(box.getBoundingClientRect().height) + 2 })).observe(box)
// When a question has waited long, its line says so.
setInterval(() => { if (shown && view.at === 'thread' && S.threads.get(real(view.id))?.messages.some(open)) changed() }, 10000)
tell({ type: 'ready' })
