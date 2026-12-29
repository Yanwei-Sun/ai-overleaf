// The half of the extension that touches the paper. It runs among the scripts of Overleaf's own page, because only there
// the editor can be reached (window.overleaf.unstable.store, which Overleaf offers for this and calls unstable). It knows
// no key and talks to nobody but box.js, the other half: a request comes as an event and is answered with another one.
//
// It decides nothing. Where new words belong is worked out in our page (client/overleaf.js), which can be improved without a
// new installation. A change is made here only if the text is still the very one that the page has seen (v, its number).

(() => {
  if (window !== window.top && !/^ask-ai-aside( |$)/.test(window.name)) return // but it runs in the second page as well: see aside.js
  // A newer version makes this one go, in a page that stays open (bg.js): there is only one at a time.
  const end = new AbortController()
  const { signal } = end
  document.dispatchEvent(new CustomEvent('ask-claude:new', { detail: 'paper' }))
  document.addEventListener('ask-claude:new', e => { if (e.detail === 'paper') end.abort() }, { signal })

  const get = k => { try { return window.overleaf.unstable.store.get(k) } catch { return undefined } }
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const meta = name => document.querySelector(`meta[name="ol-${name}"]`)?.content || ''

  /** The editor of the open file, if one is there. */
  function editor () {
    const v = get('editor.view')
    return v?.state?.doc && v.dom?.isConnected ? v : null
  }
  const need = () => { const v = editor(); if (!v) throw new Error('No file is open in Overleaf.'); return v }

  // ---- the files --------------------------------------------------------------------------------------------------------

  const items = () => [...document.querySelectorAll('[data-file-id]')]
  const row = el => el.closest('[role=treeitem]')
  const nameOf = el => row(el)?.getAttribute('aria-label') || el.querySelector('.item-name')?.textContent.trim() || ''

  // The folders of the tree are lists inside lists: the row of a folder stands just before the list of what is in it.
  function pathOf (id) {
    const el = items().find(x => x.dataset.fileId === id)
    if (!el) return null
    const names = [nameOf(el)]
    for (let at = row(el); at;) {
      const list = at.parentElement?.closest('ul')
      let up = list?.previousElementSibling
      if (!up?.matches?.('[role=treeitem]')) up = list?.parentElement?.closest('[role=treeitem]')
      if (!up || !up.closest('[role=tree]')) break
      const folder = up.getAttribute('aria-label')
      if (!folder) break
      names.unshift(folder)
      at = up
    }
    return names.join('/')
  }

  // Where a file is, from when it was in the list the last time: a closed folder hides what is in it. guess: only its name is known.
  const paths = new Map()
  function file () {
    const id = get('editor.open_doc_id') || ''
    const name = get('editor.open_doc_name') || ''
    const path = id && pathOf(id)
    if (path) paths.set(id, path)
    const known = paths.get(id)
    const at = path || (known?.split('/').at(-1) === name && known)
    return at ? { id, name, path: at } : { id, name, path: name, guess: true }
  }

  // ---- the words -----------------------------------------------------------------------------------------------------------

  // Every text that the editor has had gets a number: with the first letter that anybody writes it is another one.
  let doc = null
  let count = 0
  const version = v => { if (v.state.doc !== doc) { doc = v.state.doc; count++ } return count }
  const state = (v = need()) => ({ file: file(), v: version(v), text: v.state.doc.toString() })

  // Overleaf names a file as soon as he clicks it, and goes on showing the text of the one before until the new one has come.
  // A text that is put into the editor as a whole (setState makes a new viewState there; letters and settings keep it) is
  // the one of the file that Overleaf has joined last, as it says itself; an Overleaf that says nothing: of the named one.
  // As soon as another file is named or joined, that text is given up, also if he is back at once: Overleaf fetches the
  // file anew then, and what is written into the old text is lost.
  let last = null // { sign, owner, over }: over = since when it is given up
  let joined = null
  window.addEventListener('doc:after-opened', e => {
    if (!e.detail?.isNewDoc || !e.detail.docId) return
    look()
    joined = { id: e.detail.docId, t: Date.now() }
    if (last) last.over = joined.t
  }, { signal })
  let clicked = 0 // when he has clicked somewhere else than into the text
  /** Is the text of the named file in the editor? */
  function look () {
    const v = editor()
    if (!v) return false
    const sign = v.viewState || v.scrollDOM.querySelector('.cm-gutters')
    const id = get('editor.open_doc_id')
    if (!last || sign !== last.sign) { last = { sign, owner: joined?.id || id, over: 0 }; file() }
    if (last.owner !== id) last.over ||= Date.now()
    // It has joined the file, and no new text comes: it goes on with the one that is there.
    if (last.over && joined?.id === id && joined.t >= last.over && Date.now() - joined.t > 4000) Object.assign(last, { owner: id, over: 0 })
    return !last.over && Date.now() - clicked >= 100
  }
  const eyes = setInterval(() => { look(); watch() }, 60)
  signal.addEventListener('abort', () => {
    clearInterval(eyes)
    clearTimeout(due)
    eye.disconnect()
    CSS.highlights?.delete(NAME)
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(x => x !== sheet)
  })
  // A click or a key can name another file: what is there has its owner before that. Overleaf leaves the open document at once
  // and names the other one some 20 ms later: what is written in between is lost. So nothing is written for a moment. Our own
  // clicks (open) do not count: after them comes a new text anyway.
  for (const e of ['click', 'keydown']) window.addEventListener(e, x => { look(); if (x.isTrusted && (e === 'click' || x.key === 'Enter') && !x.target.closest?.('.cm-content, #ask-claude')) clicked = Date.now() }, { capture: true, signal })
  async function loaded () {
    need()
    for (const t = Date.now(); !look(); await wait(50)) if (Date.now() - t > 12000) throw new Error('Overleaf is still loading this file.')
  }

  /** Opens a file of the paper as he would, with a click in the tree, and gives its text. opened: it was another one before. */
  async function open ({ file: { id, path } }) {
    const is = () => editor() && (id ? get('editor.open_doc_id') === id : file().path === path)
    look()
    if (is()) { await loaded(); if (is()) return state() } // while it waited he can have clicked on another one
    const click = el => (el.querySelector('.entity-name') || el).click()
    let el = id && items().find(x => x.dataset.fileId === id)
    if (!el && path) {
      const parts = path.split('/')
      for (let n = 1; n <= parts.length; n++) {
        const want = parts.slice(0, n).join('/')
        const find = () => items().find(x => nameOf(x) === parts[n - 1] && pathOf(x.dataset.fileId) === want)
        for (let t = 0; t < 20 && !(el = find()); t++) await wait(100)
        if (!el) break
        if (n < parts.length && row(el).getAttribute('aria-expanded') !== 'true') (el.querySelector('.folder-expand-collapse-button, button') || el).click()
      }
    }
    if (!el) throw new Error(`${path || 'This file'} is not in the list of files.`)
    // It can be open already, in a folder that was closed in the list.
    const key = el.dataset.fileId
    const there = () => editor() && get('editor.open_doc_id') === key
    const opened = !there()
    for (const t0 = Date.now(); Date.now() - t0 < 20000;) {
      if (!there()) { look(); click(items().find(x => x.dataset.fileId === key) || el) }
      for (let t = 0; t < 10 && !there(); t++) await wait(100)
      if (!there()) continue
      await loaded()
      if (there()) return { ...state(), opened }
    }
    throw new Error(`${path || 'This file'} did not open.`)
  }

  /**
   * All that was written into the open file has arrived at Overleaf. It sends that up to two seconds later, but before it opens
   * another file at once, and does not open that one until it has been taken: so another one is opened. (Second page only.)
   */
  async function saved () {
    const id = get('editor.open_doc_id')
    const el = items().find(x => x.dataset.fileType === 'doc' && x.dataset.fileId !== id)
    if (!el) { await wait(4000); return true }
    const t = Date.now()
    ;(el.querySelector('.entity-name') || el).click()
    while (joined?.id !== el.dataset.fileId || joined.t < t) { if (Date.now() - t > 20000) throw new Error('Overleaf did not save this.'); await wait(50) }
    return true
  }

  const line = r => r && { left: r.left, right: r.right, top: r.top, bottom: r.bottom }

  /** What is selected, or where the cursor stands, and where that is on the screen. whole: with all the text around it. */
  async function selection ({ whole = false } = {}) {
    await loaded()
    const v = need()
    const { from, to } = v.state.selection.main
    const { text, ...is } = state(v)
    return { ...is, from, to, text: text.slice(from, to), line: v.state.doc.lineAt(from).number, start: line(v.coordsAtPos(from)), end: line(v.coordsAtPos(to)), box: line(v.scrollDOM.getBoundingClientRect()), ...(whole ? { whole: text } : {}) }
  }

  const paste = (v, changes, cursor) => v.dispatch({ changes, selection: { anchor: cursor }, effects: v.constructor.scrollIntoView(cursor, { y: 'nearest', yMargin: 60 }), userEvent: 'input.paste' })

  /**
   * The words alone: the editor itself takes care of his cursor and of what he has selected, and he goes on seeing the same
   * lines. It finds its place at once (steady), not with the next picture: a letter that he types before that would make it
   * forget where it was. As long as he is writing there, his undo takes back what he has written, and leaves these alone.
   */
  function slip (v, changes) {
    const steady = () => v.coordsAtPos(v.viewport.from)
    steady()
    const set = v.state.changes(changes)
    const { addToHistory } = v.state.update({}).constructor
    v.dispatch({ changes: set, effects: v.scrollSnapshot ? v.scrollSnapshot().map(set) : [], annotations: v.hasFocus && addToHistory ? addToHistory.of(false) : [] })
    steady()
  }

  /**
   * Makes these changes in one step, so that one undo takes them back. The cursor stands behind them then and nothing is
   * selected: what he types next goes on from there. quiet: he has not clicked, and may be writing in this file himself: he
   * is not disturbed. stale: the text is not the one of v any more, and nothing was done; busy: he is in the middle of a word
   * (Chinese for instance).
   */
  function change ({ v: seen, changes, cursor, quiet = false }) {
    const v = need()
    if (v.state.readOnly) throw new Error('Overleaf does not let you edit at the moment.')
    if (!look() || version(v) !== seen) return { stale: true }
    if (quiet && v.composing) return { stale: true, busy: true }
    const put = quiet ? slip : paste
    const was = v.state.doc.toString()
    let want = ''
    let at = 0
    for (const c of changes) { want += was.slice(at, c.from) + c.insert; at = c.to }
    want += was.slice(at)
    put(v, changes, cursor)
    const is = v.state.doc.toString()
    if (is === want) return { v: version(v) }
    // Overleaf has made something else of it: then as it was before.
    let a = 0
    while (a < is.length && a < was.length && is[a] === was[a]) a++
    let b = 0
    while (b < Math.min(is.length, was.length) - a && is[is.length - 1 - b] === was[was.length - 1 - b]) b++
    if (is !== was) put(v, [{ from: a, to: is.length - b, insert: was.slice(a, was.length - b) }], a)
    throw new Error('Overleaf did not take the new words.')
  }

  /** Shows him a place, as the search does: selected, in the middle of the window. */
  async function show ({ v: seen, from, to }) {
    const v = need()
    // A picture that he looks at, or the PDF alone, hides the text: a click on the file brings it back.
    if (!v.dom.getClientRects().length) {
      const el = items().find(x => x.dataset.fileId === get('editor.open_doc_id'))
      if (el) { (el.querySelector('.entity-name') || el).click(); await wait(300) }
    }
    if (!look() || version(v) !== seen) return { stale: true }
    v.dispatch({ selection: { anchor: from, head: to }, effects: v.constructor.scrollIntoView(from, { y: 'center' }) })
    return {}
  }

  /** Where on the screen these words stand, piece by piece. */
  function place ({ v: seen, from, to }) {
    const v = need()
    if (!look() || version(v) !== seen) return []
    const { viewport } = v // only this is drawn
    if (from === to || to <= viewport.from || from >= viewport.to) return []
    const [a, b] = [Math.max(from, viewport.from), Math.min(to, viewport.to)].map(i => v.domAtPos(i))
    const all = document.createRange()
    all.setStart(a.node, a.offset)
    all.setEnd(b.node, b.offset)
    const texts = document.createTreeWalker(v.contentDOM, NodeFilter.SHOW_TEXT)
    const out = []
    while (texts.nextNode() && out.length < 200) {
      const t = texts.currentNode
      if (!all.intersectsNode(t)) continue
      const r = document.createRange()
      r.setStart(t, t === a.node ? a.offset : 0)
      r.setEnd(t, t === b.node ? b.offset : t.length)
      out.push(...[...r.getClientRects()].filter(r => r.width > 1).map(line))
    }
    return out
  }

  // ---- the words of the AI ----------------------------------------------------------------------------------------------------

  // As long as he has not checked them they stand in \ai{...}, or in a mark with another name (names), which gives them a colour
  // in the PDF. Here they have the same one, lightly, behind them. The browser draws it over the text that is on the screen
  // (CSS.highlights): nothing is changed in Overleaf's own page.
  const NAME = 'ask-ai'
  const sheet = new CSSStyleSheet()
  let shade = '' // the colour, as box.js has said it
  let names = ['ai']
  let words = [] // where they begin and end in this text:
  let of = null
  let drawn = 0
  let due = 0

  function find (text) {
    const out = []
    for (const m of text.matchAll(new RegExp(`\\\\(?:${names.join('|')})(?![A-Za-z@])\\s*\\{`, 'g'))) {
      const from = m.index + m[0].length
      let deep = 1
      let i = from
      for (; deep && i < text.length && i < from + 50000; i++) {
        const c = text[i]
        if (c === '\\') i++
        else if (c === '%') i = (text.indexOf('\n', i) + 1 || text.length) - 1
        else if (c === '{') deep++
        else if (c === '}') deep--
      }
      if (!deep) out.push([from, i - 1])
    }
    return out
  }

  function draw () {
    clearTimeout(due)
    due = 0
    drawn = Date.now()
    const v = editor()
    if (!v || !shade || !CSS.highlights) return
    if (v.state.doc !== of) { of = v.state.doc; const text = of.toString(); words = names.some(n => text.includes('\\' + n)) ? find(text) : [] }
    const { from, to } = v.viewport
    const all = words.filter(([a, b]) => a < b && a < to && b > from).slice(0, 400).map(([a, b]) => {
      const r = document.createRange()
      const [x, y] = [v.domAtPos(Math.max(a, from)), v.domAtPos(Math.min(b, to))]
      r.setStart(x.node, x.offset)
      r.setEnd(y.node, y.offset)
      return r
    })
    if (all.length) CSS.highlights.set(NAME, new Highlight(...all)); else CSS.highlights.delete(NAME)
    if (all.length && !document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets.push(sheet)
  }

  // Whatever is written, or comes into sight, changes what is drawn there: seen at once, and then ten times a second at most.
  const eye = new MutationObserver(() => { if (due) return; const left = drawn + 100 - Date.now(); if (left > 0) due = setTimeout(draw, left); else draw() })
  let seen = null
  function watch () {
    const v = editor()
    if (!v || v.contentDOM === seen) return
    eye.disconnect()
    eye.observe(seen = v.contentDOM, { childList: true, subtree: true, characterData: true })
    draw()
  }

  /** The colour: [r, g, b], the names of the marks that have it, and whether Overleaf is dark. */
  function tint ({ color, marks, dark }) {
    if (Array.isArray(marks) && String(marks) !== String(names)) { names = marks.filter(n => /^[A-Za-z]+$/.test(n)); of = null }
    shade = dark ? `rgb(${color.map(n => Math.round(n * 0.5 + 127))} / .3)`.replaceAll(',', ' ') : `rgb(${color.join(' ')} / .14)`
    sheet.replaceSync(`::highlight(${NAME}) { background-color: ${shade}; }`)
    draw()
    return true
  }

  const can = {
    project: () => ({ id: meta('project_id'), name: meta('projectName') || document.title.replace(/ - Online LaTeX Editor Overleaf$/, '') }),
    ready: () => !!editor(),
    selection, open, change, saved, show, place, tint,
    text: async () => { await loaded(); return state() },
    files: () => items().filter(x => x.dataset.fileType === 'doc').map(x => pathOf(x.dataset.fileId)), // without those in closed folders
    focus: () => { editor()?.focus(); return true },
    // Can a newer version take the place of this one now? Not while the box is open.
    leaves: () => !document.getElementById('ask-claude')?.shadowRoot.querySelector('iframe:not(.away), .note:not([hidden])')
  }

  // ---- a link that names a file -----------------------------------------------------------------------------------------

  // .../project/<id>#file=folder/name.tex opens that file, as a click in the list of files would. Overleaf itself has no such
  // link: it opens the file that was open the last time. Once per link: the address is as before afterwards, so that loading
  // the page again later leaves him where he is.
  async function link () {
    if (window !== window.top) return
    const m = /^#file=([^&]+)$/.exec(location.hash)
    if (!m) return
    let path
    try { path = decodeURIComponent(m[1]).replace(/^\/+/, '') } catch { return }
    history.replaceState(history.state, '', location.pathname + location.search)
    // Overleaf opens its own file first: a click before that would be undone by it. A picture that was open has no editor.
    for (const t = Date.now(); !signal.aborted && !(items().length && (editor() || Date.now() - t > 15000)); await wait(200)) if (Date.now() - t > 60000) return
    if (!signal.aborted) await open({ file: { path } }).catch(() => {})
  }
  link()
  window.addEventListener('hashchange', link, { signal })

  document.addEventListener('ask-claude:do', async e => {
    let q
    try { q = JSON.parse(e.detail) } catch { return }
    let a
    try { if (!Object.hasOwn(can, q.what)) throw new Error('Unknown.'); a = { result: await can[q.what](q.args || {}) } } catch (x) { a = { error: String(x?.message || x) } }
    if (!signal.aborted) document.dispatchEvent(new CustomEvent('ask-claude:done', { detail: JSON.stringify({ id: q.id, ...a }) }))
  }, { signal })
})()
