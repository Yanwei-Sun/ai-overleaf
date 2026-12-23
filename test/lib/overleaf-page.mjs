// A page that is built like the one of an Overleaf project, as far as the extension touches it: the list of files with its
// folders, the editor (CodeMirror 6, behind window.overleaf.unstable.store) and a PDF whose words can be selected.
//
// Several of these pages can be open at once, as tabs or in a frame of one of them. They work on the same texts, as those of
// Overleaf do: the server has them, what is written goes there a moment later (FLUSH) and from there to the other pages, and
// changes that cross each other are merged. What is written into a file that is just being left is lost; what was written
// there before arrives first. Also from Overleaf's public source: which file was open stands in the browser
// (doc.open_id.<project>), a page that has come compiles the paper once, tells the others where its cursor is, and takes
// the keyboard for a file that has opened.
import https from 'node:https'
import esbuild from 'esbuild'
import { WebSocketServer } from 'ws'
import { ChangeSet, Text } from '@codemirror/state'
import { certificate } from '../online-lib.mjs'
import { TOOL } from '../page-lib.mjs'

export const ID = '0123456789abcdef01234533'
const PAGE = `
import { Annotation, ChangeSet, Compartment, EditorState, Text, Transaction } from '@codemirror/state'
import { EditorView, keymap, lineNumbers, drawSelection } from '@codemirror/view'
import { history, historyKeymap, defaultKeymap } from '@codemirror/commands'
const files = window.FILES
const ids = Object.fromEntries(Object.keys(files).map((p, i) => [p, 'f' + String(i).padStart(23, '0')]))
const values = {}
const look = EditorView.theme({ '&': { height: '100%', fontSize: '13px', backgroundColor: window.DARK ? '#1e1e1e' : '#fff', color: window.DARK ? '#ddd' : '#222' }, '.cm-scroller': { fontFamily: 'Menlo, monospace', lineHeight: 1.6 }, '.cm-gutters': { background: window.DARK ? '#1e1e1e' : '#f7f7f8', border: 0, color: '#999' } }, { dark: window.DARK })
const name = new Compartment()

// ---- the line to the server, one document at a time
const theirs = Annotation.define()
const socket = new WebSocket('wss://' + location.host + '/live')
const online = new Promise(resolve => { socket.onopen = resolve })
const say = m => { if (socket.readyState === 1) socket.send(JSON.stringify(m)) }
let doc = null // { path, v, text, sent, more, timer, gone, left }: sent is on its way, more comes after it
const joining = {}
const saved = d => !d.sent && !d.more
function flush (d) {
  clearTimeout(d.timer)
  d.timer = null
  if (d.sent || !d.more) return
  Object.assign(d, { sent: d.more, more: null })
  say({ op: d.path, v: d.v, changes: d.sent.toJSON() })
}
const wrote = (d, changes) => { if (d.gone) return; d.more = d.more ? d.more.compose(changes) : changes; if (!d.sent) d.timer ??= setTimeout(flush, window.FLUSH, d) }
const shown = d => d === doc && !d.gone && window.joined === d.path
socket.onmessage = e => {
  const m = JSON.parse(e.data)
  if (m.joined) { joining[m.joined]?.(m); delete joining[m.joined] }
  if (m.whole !== undefined && window.joined !== m.path) files[m.path] = m.whole
  if (m.cursor !== undefined) window.others[m.who] = m.cursor
  if (m.gone) delete window.others[m.gone]
  const d = doc
  if (!d || m.op !== d.path) return
  d.v++
  if (m.ack) { d.sent = null; if (d.more) flush(d); if (saved(d)) d.left?.(); return }
  let r = ChangeSet.fromJSON(m.changes)
  for (const k of ['sent', 'more']) if (d[k]) { const mine = d[k]; d[k] = mine.map(r); r = r.map(mine, true) }
  if (shown(d)) view.dispatch({ changes: r, annotations: [theirs.of(true), Transaction.addToHistory.of(false)] }); else d.text = r.apply(d.text)
}
const leave = async d => { d.gone = true; flush(d); if (!saved(d)) await new Promise(resolve => { d.left = resolve }); say({ leave: d.path }) }
const join = async path => { await online; const p = new Promise(resolve => { joining[path] = resolve }); say({ join: path }); const m = await p; return { path, v: m.v, text: Text.of(m.text.split('\\n')) } }

// ---- the editor
const state = (p, text) => EditorState.create({ doc: text, extensions: [name.of([]), lineNumbers(), drawSelection(), history(), keymap.of([...historyKeymap, ...defaultKeymap]), EditorView.lineWrapping, look, EditorState.readOnly.of(!!window.READONLY), EditorView.updateListener.of(u => {
  if (u.selectionSet || u.docChanged) here()
  if (!u.docChanged || window.joined !== p) return
  files[p] = u.state.doc.toString()
  for (const t of u.transactions) if (t.docChanged && !t.annotation(theirs) && shown(doc)) wrote(doc, t.changes)
})] })
let telling = null
const here = () => { clearTimeout(telling); telling = setTimeout(() => say({ name: 'clientTracking.updatePosition', args: [{ doc: window.now, at: view.state.selection.main.head }] }), 150) }
let view
const last = JSON.parse(localStorage.getItem('doc.open_id.' + window.ID))
window.now = Object.keys(ids).find(p => ids[p] === last) || window.OPEN
window.epoch = 0
window.joined = null // the file whose text the editor has; what is written into a text that it has given up is lost
window.others = {} // where the cursors of the other pages are
const setting = p => view.dispatch({ effects: name.reconfigure(EditorView.contentAttributes.of({ 'data-name': p })) })
const store = { get (k) { if (!(k in values)) throw new Error('unknown ' + k); return values[k] } }
if (!window.GONE) window.overleaf = { unstable: { store } }
const tree = {}
for (const p of Object.keys(files)) { let at = tree; const names = p.split('/'); for (const n of names.slice(0, -1)) at = at[n] ||= {}; at[names.at(-1)] = p }
const open = new Set()
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
const rows = (at, path) => '<ul role="tree"><div class="file-tree-folder-list-inner">' + Object.entries(at).map(([n, x]) => {
  const p = path + n
  const folder = typeof x !== 'string'
  const li = '<li role="treeitem" tabindex="0" aria-label="' + esc(n) + '"' + (folder ? ' aria-expanded="' + open.has(p) + '"' : ' aria-selected="' + (window.now === p) + '"') + '><div class="entity" role="presentation" data-file-id="' + (folder ? 'd-' + p : ids[p]) + '" data-file-type="' + (folder ? 'folder' : 'doc') + '"><div class="entity-name" data-path="' + esc(p) + '"><div class="file-tree-entity-details">' + (folder ? '<div class="folder-expand-collapse-button" data-folder="' + esc(p) + '">' + (open.has(p) ? '▾' : '▸') + '</div>' : '') + '<div class="item-name"><span>' + esc(n) + '</span></div></div></div></div></li>'
  return li + (folder && open.has(p) ? rows(x, p + '/') : '')
}).join('') + '</div></ul>'
const draw = () => { document.querySelector('#tree').innerHTML = rows(tree, '') }
// The folders above the open file are unfolded.
const named = p => { p.split('/').slice(0, -1).forEach((n, i, all) => open.add(all.slice(0, i + 1).join('/'))); window.now = p; values['editor.open_doc_id'] = ids[p]; values['editor.open_doc_name'] = p.split('/').at(-1); localStorage.setItem('doc.open_id.' + window.ID, JSON.stringify(ids[p])); draw() }
let line = Promise.resolve() // a document is left before the next one is joined
document.querySelector('#tree').addEventListener('click', e => {
  const f = e.target.closest('[data-folder]')
  if (f) { const p = f.dataset.folder; open.has(p) ? open.delete(p) : open.add(p); draw(); return }
  const p = e.target.closest('.entity-name')?.dataset.path
  if (!(p in files) || p === window.now) return
  // Its name is there at once, its text a moment later; until then the text of the file before stays in the editor.
  setTimeout(() => {
    named(p)
    const n = ++window.epoch
    window.joined = null
    setting(p)
    const old = doc
    if (old && !old.gone) line = line.then(() => leave(old))
    // Whoever is back before it has come gets it anew all the same, from what the server has.
    setTimeout(async () => {
      await line
      if (n !== window.epoch) return
      const d = doc = await join(p)
      if (n !== window.epoch) { line = line.then(() => leave(d)); return }
      window.dispatchEvent(new CustomEvent('doc:after-opened', { detail: { isNewDoc: true, docId: ids[p] } }))
      setTimeout(() => { if (n === window.epoch) { window.joined = p; view.setState(state(p, d.text)); files[p] = d.text.toString(); setTimeout(() => { if (n === window.epoch) { setting(p); view.focus() } }, 20) } }, 35)
    }, window.SLOW || 110)
  }, 15)
})
draw()
setTimeout(async () => {
  const p = window.now
  doc = await join(p)
  named(p)
  window.joined = p
  files[p] = doc.text.toString()
  view = new EditorView({ state: state(p, doc.text), parent: document.querySelector('#editor') })
  values['editor.view'] = view
  window.view = view
  setTimeout(() => view.focus())
  fetch('/project/' + window.ID + '/compile', { method: 'POST', body: '{}' }).catch(() => {})
}, 300)
`
let script = null

/**
 * The page of this project, at www.overleaf.com for a Chrome that is told so. at: dark, readonly, gone (no editor to be
 * reached), away (there comes another page, as when he is not signed in; 'frame': only in a frame), open (the file that is
 * open at first).
 */
export async function overleaf (files, { name = 'A paper', at = {} } = {}) {
  script ||= (await esbuild.build({ stdin: { contents: PAGE, resolveDir: TOOL, loader: 'js' }, bundle: true, format: 'iife', write: false, minify: true })).outputFiles[0].text
  const o = { ...at }
  const docs = new Map(Object.entries(files).map(([p, s]) => [p, { text: Text.of(s.split('\n')), log: [] }]))
  const all = () => Object.fromEntries([...docs].map(([p, d]) => [p, d.text.toString()]))
  const html = () => `<!doctype html><html><head><meta charset="utf-8"><title>${name} - Online LaTeX Editor Overleaf</title><meta name="ol-project_id" content="${ID}"><meta name="ol-projectName" content="${name}"><link rel="icon" href="data:,">
<style>body{margin:0;font:14px 'Noto Sans',Arial,sans-serif;height:100vh;display:grid;grid-template:40px 1fr/210px 1fr 1fr;background:${o.dark ? '#1b222c' : '#fff'};color:${o.dark ? '#e7e9ee' : '#1b222c'}}header{grid-column:1/4;background:#1b222c;color:#fff;display:flex;align-items:center;justify-content:center}#tree{background:${o.dark ? '#2f3a4c' : '#f4f5f6'};padding:8px 0}#tree ul{list-style:none;margin:0;padding:0 0 0 14px}#tree li{line-height:27px}.file-tree-entity-details{display:flex;gap:6px}[aria-selected=true]>.entity{background:#098842;color:#fff}#editor{min-width:0;overflow:hidden;border-right:6px solid #e7e9ee}#pdf{background:#e7e9ee;overflow:auto;padding:14px}#pdf .page{background:#fff;color:#000;width:520px;min-height:640px;margin:auto;padding:50px;box-sizing:border-box;font:15px/1.5 'Times New Roman',serif;box-shadow:0 1px 4px #0003}</style></head>
<body><header>${name}<button id="menu" type="button" style="position:fixed;right:20px;top:8px;user-select:none">Layout</button></header><div id="tree"></div><div id="editor"></div><div id="pdf"><div class="page"><h3>1 Introduction</h3><p><span>Farmers price each task that an uncle completes.</span> <span id="line">The roasted apple is α(t) and the mint tea is β(t).</span></p></div></div>
<script>window.ID='${ID}';window.FLUSH=${o.flush ?? 250};window.FILES=${JSON.stringify(all()).replace(/</g, '\\u003c')};window.DARK=${!!o.dark};window.READONLY=${!!o.readonly};window.GONE=${!!o.gone};window.OPEN=${JSON.stringify(o.open || 'main.tex')}</script><script>${script.replace(/<\/script/g, '<\\/script')}</script></body></html>`
  const said = { compiled: 0, pages: 0, frames: 0 }
  // The rules that Overleaf's own page has.
  const server = https.createServer(certificate(), (q, r) => {
    if (/\/compile$/.test(q.url)) { said.compiled++; q.resume(); r.writeHead(200, { 'Content-Type': 'application/json' }); r.end('{}'); return }
    if (!q.url.startsWith('/project/')) { r.writeHead(404); r.end(); return }
    const frame = q.headers['sec-fetch-dest'] === 'iframe'
    said[frame ? 'frames' : 'pages']++
    r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "object-src 'none'; base-uri 'none'", 'X-Frame-Options': 'SAMEORIGIN' })
    r.end(o.away === true || (o.away === 'frame' && frame) ? '<!doctype html><title>Log in to Overleaf</title><link rel="icon" href="data:,"><p>Log in to Overleaf</p>' : html())
  })
  const live = new WebSocketServer({ server, path: '/live' })
  let count = 0
  live.on('connection', c => {
    const is = { id: ++count, in: new Set() }
    const tell = (to, m) => { if (to.readyState === 1) to.send(JSON.stringify(m)) }
    const others = f => { for (const x of live.clients) if (x !== c) f(x, x.is) }
    c.is = is
    c.on('error', () => {})
    c.on('close', () => others(x => tell(x, { gone: is.id })))
    c.on('message', data => {
      const m = JSON.parse(data)
      if (m.join) { is.in.add(m.join); const d = docs.get(m.join); tell(c, { joined: m.join, v: d.log.length, text: d.text.toString() }) }
      if (m.leave) is.in.delete(m.leave)
      if (m.name === 'clientTracking.updatePosition') others(x => tell(x, { who: is.id, cursor: m.args[0] }))
      if (!m.op) return
      const d = docs.get(m.op)
      let changes = ChangeSet.fromJSON(m.changes)
      for (const x of d.log.slice(m.v)) changes = changes.map(x)
      tell(c, { op: m.op, ack: true })
      write(m.op, changes, c)
    })
  })
  /** These changes are in this text now, and all the pages hear of it: except for the one that they come from. */
  const write = (p, changes, from) => {
    const d = docs.get(p)
    d.text = changes.apply(d.text)
    d.log.push(changes)
    for (const x of live.clients) if (x !== from && x.readyState === 1) x.send(JSON.stringify({ ...(x.is.in.has(p) ? { op: p, changes: changes.toJSON() } : {}), path: p, whole: d.text.toString() }))
  }
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    port: server.address().port, set: x => Object.assign(o, x), url: `https://www.overleaf.com/project/${ID}`, said,
    /** What the server has: the texts that count. */
    files: all,
    /** A co-author writes other words in place of these. */
    write: (p, old, now) => { const s = all()[p]; write(p, ChangeSet.of({ from: s.indexOf(old), to: s.indexOf(old) + old.length, insert: now }, s.length)) },
    close: () => new Promise(resolve => { for (const c of live.clients) c.terminate(); live.close(); server.close(resolve); server.closeAllConnections() })
  }
}
