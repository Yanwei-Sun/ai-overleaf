// A page that is built like the one of an Overleaf project, as far as the extension touches it: the list of files with its
// folders, the editor (CodeMirror 6, behind window.overleaf.unstable.store) and a PDF whose words can be selected.
import https from 'node:https'
import esbuild from 'esbuild'
import { certificate } from '../online-lib.mjs'
import { TOOL } from '../page-lib.mjs'

export const ID = '0123456789abcdef01234533'
const PAGE = `
import { EditorState, Compartment } from '@codemirror/state'
import { EditorView, keymap, lineNumbers, drawSelection } from '@codemirror/view'
import { history, historyKeymap, defaultKeymap } from '@codemirror/commands'
const files = window.FILES
const ids = Object.fromEntries(Object.keys(files).map((p, i) => [p, 'f' + String(i).padStart(23, '0')]))
const values = {}
const look = EditorView.theme({ '&': { height: '100%', fontSize: '13px', backgroundColor: window.DARK ? '#1e1e1e' : '#fff', color: window.DARK ? '#ddd' : '#222' }, '.cm-scroller': { fontFamily: 'Menlo, monospace', lineHeight: 1.6 }, '.cm-gutters': { background: window.DARK ? '#1e1e1e' : '#f7f7f8', border: 0, color: '#999' } }, { dark: window.DARK })
const name = new Compartment()
const state = p => EditorState.create({ doc: files[p], extensions: [name.of([]), lineNumbers(), drawSelection(), history(), keymap.of([...historyKeymap, ...defaultKeymap]), EditorView.lineWrapping, look, EditorState.readOnly.of(!!window.READONLY), EditorView.updateListener.of(u => { if (u.docChanged && window.joined === p) files[p] = u.state.doc.toString() })] })
let view
window.now = 'main.tex'
window.epoch = 0
window.joined = 'main.tex' // the file whose text the editor has; what is written into a text that it has given up is lost
const setting = p => view.dispatch({ effects: name.reconfigure(EditorView.contentAttributes.of({ 'data-name': p })) })
const store = { get (k) { if (!(k in values)) throw new Error('unknown ' + k); return values[k] } }
if (!window.GONE) window.overleaf = { unstable: { store } }
const tree = {}
for (const p of Object.keys(files)) { let at = tree; const names = p.split('/'); for (const n of names.slice(0, -1)) at = at[n] ||= {}; at[names.at(-1)] = p }
const open = new Set()
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
let count = 0
const rows = (at, path) => '<ul role="tree"><div class="file-tree-folder-list-inner">' + Object.entries(at).map(([n, x]) => {
  const p = path + n
  const folder = typeof x !== 'string'
  const li = '<li role="treeitem" tabindex="0" aria-label="' + esc(n) + '"' + (folder ? ' aria-expanded="' + open.has(p) + '"' : ' aria-selected="' + (window.now === p) + '"') + '><div class="entity" role="presentation" data-file-id="' + (folder ? 'd-' + p : ids[p]) + '" data-file-type="' + (folder ? 'folder' : 'doc') + '"><div class="entity-name" data-path="' + esc(p) + '"><div class="file-tree-entity-details">' + (folder ? '<div class="folder-expand-collapse-button" data-folder="' + esc(p) + '">' + (open.has(p) ? '▾' : '▸') + '</div>' : '') + '<div class="item-name"><span>' + esc(n) + '</span></div></div></div></div></li>'
  return li + (folder && open.has(p) ? rows(x, p + '/') : '')
}).join('') + '</div></ul>'
const draw = () => { document.querySelector('#tree').innerHTML = rows(tree, '') }
document.querySelector('#tree').addEventListener('click', e => {
  const f = e.target.closest('[data-folder]')
  if (f) { const p = f.dataset.folder; open.has(p) ? open.delete(p) : open.add(p); draw(); return }
  const p = e.target.closest('.entity-name')?.dataset.path
  if (!(p in files) || p === window.now) return
  // Its name is there at once, its text a moment later; until then the text of the file before stays in the editor.
  setTimeout(() => {
    window.now = p; values['editor.open_doc_id'] = ids[p]; values['editor.open_doc_name'] = p.split('/').at(-1); draw()
    const n = ++window.epoch
    window.joined = null
    setting(p)
    // Whoever is back before it has come gets it anew all the same, from what the server has.
    setTimeout(() => {
      if (n !== window.epoch) return
      window.dispatchEvent(new CustomEvent('doc:after-opened', { detail: { isNewDoc: true, docId: ids[p] } }))
      setTimeout(() => { if (n === window.epoch) { window.joined = p; view.setState(state(p)); setTimeout(() => setting(p), 20) } }, 35)
    }, window.SLOW || 110)
  }, 15)
})
draw()
setTimeout(() => {
  view = new EditorView({ state: state(window.now), parent: document.querySelector('#editor') })
  values['editor.view'] = view; values['editor.open_doc_id'] = ids[window.now]; values['editor.open_doc_name'] = 'main.tex'
  window.view = view
}, 300)
`
let script = null
export async function overleaf (files, { name = 'A paper', at = {} } = {}) {
  script ||= (await esbuild.build({ stdin: { contents: PAGE, resolveDir: TOOL, loader: 'js' }, bundle: true, format: 'iife', write: false, minify: true })).outputFiles[0].text
  const o = { ...at }
  const html = () => `<!doctype html><html><head><meta charset="utf-8"><title>${name} - Online LaTeX Editor Overleaf</title><meta name="ol-project_id" content="${ID}"><meta name="ol-projectName" content="${name}">
<style>body{margin:0;font:14px 'Noto Sans',Arial,sans-serif;height:100vh;display:grid;grid-template:40px 1fr/210px 1fr 1fr;background:${o.dark ? '#1b222c' : '#fff'};color:${o.dark ? '#e7e9ee' : '#1b222c'}}header{grid-column:1/4;background:#1b222c;color:#fff;display:flex;align-items:center;justify-content:center}#tree{background:${o.dark ? '#2f3a4c' : '#f4f5f6'};padding:8px 0}#tree ul{list-style:none;margin:0;padding:0 0 0 14px}#tree li{line-height:27px}.file-tree-entity-details{display:flex;gap:6px}[aria-selected=true]>.entity{background:#098842;color:#fff}#editor{min-width:0;overflow:hidden;border-right:6px solid #e7e9ee}#pdf{background:#e7e9ee;overflow:auto;padding:14px}#pdf .page{background:#fff;color:#000;width:520px;min-height:640px;margin:auto;padding:50px;box-sizing:border-box;font:15px/1.5 'Times New Roman',serif;box-shadow:0 1px 4px #0003}</style></head>
<body><header>${name}<button id="menu" type="button" style="position:fixed;right:20px;top:8px;user-select:none">Layout</button></header><div id="tree"></div><div id="editor"></div><div id="pdf"><div class="page"><h3>1 Introduction</h3><p><span>Farmers price each task that an uncle completes.</span> <span id="line">The roasted apple is α(t) and the mint tea is β(t).</span></p></div></div>
<script>window.FILES=${JSON.stringify(files).replace(/</g, '\\u003c')};window.DARK=${!!o.dark};window.READONLY=${!!o.readonly};window.GONE=${!!o.gone}</script><script>${script.replace(/<\/script/g, '<\\/script')}</script></body></html>`
  // The rules that Overleaf's own page has.
  const server = https.createServer(certificate(), (q, r) => { r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "object-src 'none'; base-uri 'none'" }); r.end(html()) })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { port: server.address().port, set: x => Object.assign(o, x), url: `https://www.overleaf.com/project/${ID}`, close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections() }) }
}
