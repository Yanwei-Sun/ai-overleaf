// extension/paper.js as it is, in a model of Overleaf with a clock of its own, without a browser: thousands of moments can be
// tried, and it is known at each of them which file the text in the editor belongs to.
//
// The model follows Overleaf's public source (editor-manager-context.tsx: openDoc, openNewDocument; document-container.ts;
// use-codemirror-scope.ts) and what was measured on the real page: with a click the open document is left, and what is written
// into it from then on is lost. Some 20 ms later the other file has its name, while the old text is still there and gets new
// settings. Then the new document is joined, 'doc:after-opened' is told, and a new state comes into the editor.
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { Compartment, EditorState } from '@codemirror/state'
import { TOOL } from './harness.mjs'

const code = fs.readFileSync(path.join(TOOL, 'extension', 'paper.js'), 'utf8')

/**
 * @param {Record<string, string>} files their names and texts; the first one is open
 * @param {{ join?: (name: string) => number, leave?: number, react?: number, r?: () => number }} o how long the steps take (ms)
 */
export function model (files, { join = () => 300, leave = 40, react = 12, r = () => 0.5 } = {}) {
  // ---- the clock
  let now = 1e6
  let count = 0
  let queue = []
  const at = (ms, f, every = 0) => { const x = { t: now + Math.max(0, ms || 0), n: ++count, f, every }; queue.push(x); return x.n }
  const off = id => { queue = queue.filter(x => x.n !== id) }
  /** Lets this much time pass. */
  async function pass (ms) {
    const end = now + ms
    const rest = () => new Promise(resolve => setImmediate(resolve)) // what waits for a promise goes on
    for (await rest(); ; await rest()) {
      const x = queue.filter(x => x.t <= end).sort((a, b) => a.t - b.t || a.n - b.n)[0]
      if (!x) break
      now = Math.max(now, x.t)
      if (x.every) x.t = now + x.every; else off(x.n)
      x.f()
    }
    now = end
  }

  // ---- the server, and the editor
  const server = { ...files }
  const lost = [] // files into which something was written after Overleaf had left them
  const names = Object.keys(files)
  const id = name => 'f' + names.indexOf(name)
  const setting = new Compartment()
  let made = 0
  const other = () => EditorState.tabSize.of(++made)
  const settings = () => view.dispatch({ effects: setting.reconfigure(other()) })
  let bound = null // the document that the text in the editor belongs to
  const view = {
    state: null, viewState: null, dom: { isConnected: true, getClientRects: () => [1] },
    dispatch (t) {
      const u = this.state.update(t)
      this.state = u.state
      if (!u.docChanged || t.foreign) return
      if (bound.left) lost.push(bound.name); else server[bound.name] = this.state.doc.toString()
    },
    constructor: { scrollIntoView: () => [] },
    viewport: { from: 0, to: 0 }, coordsAtPos: () => null, hasFocus: false, composing: false
  }
  const put = doc => { bound = doc; view.viewState = {}; view.state = EditorState.create({ doc: server[doc.name], extensions: [setting.of(other())] }); settings(); at(5 + r() * 30, settings) }

  const heard = {}
  const window = { addEventListener: (k, f) => { (heard[k] ||= []).push(f) } }
  const tell = (type, x) => { for (const f of heard[type] || []) f({ type, ...x }) }
  let named = names[0]
  let epoch = 0
  let current = { name: named, left: false }
  put(current)
  const store = { 'editor.view': view, 'editor.open_doc_id': id(named), 'editor.open_doc_name': named }

  /** A click on a file in the list. own: by the extension, not by a hand. */
  function click (name, own = false) {
    tell('click', { isTrusted: !own, target: { closest: () => null } })
    if (name === named) { tell('doc:after-opened', { detail: { isNewDoc: false, docId: id(name) } }); return }
    named = name
    at(react, () => { store['editor.open_doc_id'] = id(name); store['editor.open_doc_name'] = name; at(0, settings) })
    const mine = ++epoch
    const enter = () => at(join(name), () => {
      if (epoch !== mine) return // he has gone on to another one
      const doc = current = { name, left: false }
      tell('doc:after-opened', { detail: { isNewDoc: true, docId: id(name) } })
      at(react / 2, () => { if (current === doc) put(doc) })
    })
    if (current.name === name) enter(); else { current.left = true; at(leave, () => { if (epoch === mine) enter() }) }
  }

  // ---- the page
  const row = name => {
    const li = { getAttribute: k => k === 'aria-label' ? name : null, parentElement: null }
    return { dataset: { fileId: id(name) }, closest: () => li, querySelector: () => ({ click: () => click(name, true) }) }
  }
  const waiting = new Map()
  let ask = null
  const document = {
    title: '', querySelector: () => null, querySelectorAll: () => names.map(row),
    addEventListener: (k, f) => { if (k === 'ask-claude:do') ask = f },
    dispatchEvent: e => { if (e.type !== 'ask-claude:done') return; const a = JSON.parse(e.detail); waiting.get(a.id)(a) }
  }
  window.overleaf = { unstable: { store: { get: k => store[k] } } }
  window.top = window
  vm.runInNewContext(code, {
    // What draws the colour of the AI's words: there is nothing to be seen here.
    CSS: {}, CSSStyleSheet: class { replaceSync () {} }, MutationObserver: class { observe () {} disconnect () {} }, clearTimeout: off,
    location: { hash: '', pathname: '/project/x', search: '' }, document, window, AbortController, CustomEvent: class { constructor (type, { detail }) { Object.assign(this, { type, detail }) } }, Date: class extends Date { static now () { return now } },
    setTimeout: (f, ms) => at(ms, f), setInterval: (f, ms) => at(ms, f, ms), clearInterval: off, Object, JSON, Math, Array, Promise, Error, String, Map
  })

  return {
    server, lost, id, click, pass, at,
    now: () => now,
    /** The file whose text is in the editor. */
    shown: () => bound.name,
    /** A co-author writes something at the end of this file. */
    foreign (name, text) {
      const end = server[name].length
      server[name] += text
      if (bound.name === name && !bound.left) view.dispatch({ changes: { from: end, insert: text }, foreign: true })
    },
    /** A request to the extension, answered after some time. */
    async ask (what, args) {
      let a = null
      const n = ++count
      waiting.set(n, x => { a = x })
      ask({ detail: JSON.stringify({ id: n, what, args }) })
      for (const t = now; !a;) { await pass(5); if (now - t > 60000) throw new Error(`${what}: no answer`) }
      if (a.error) throw new Error(a.error)
      return a.result
    }
  }
}
