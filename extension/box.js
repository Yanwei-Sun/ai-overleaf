// The other half of the extension: the button beside the selected words, and a frame with our page in it (/ask, on the Mac
// mini). That page draws all that he reads and writes, so it can be improved without a new installation. It comes from
// another address than Overleaf: it cannot look into the paper and gets only what is handed to it here.

(() => {
  const { server, key: given = null, updates, stay = 240000, come = 25000 } = globalThis.ASK || {} // stay: how long the second page is kept; come: how long it may take to come (ms)
  if (!server || !document.querySelector('meta[name="ol-project_id"]')) return
  const { version } = globalThis.chrome?.runtime?.getManifest?.() || {} // asked for now: after an update (bg.js) this one cannot ask any more
  // The button from GitHub comes without a key. It gets one when he connects this browser, which keeps it for the next time,
  // and his Chrome account carries it to his other computers. If he installs a button with another key in it later, that one
  // counts.
  let key = given
  let bad = false // the server does not take it any more
  const store = globalThis.chrome?.storage
  const known = (async () => {
    try { const { access } = await store.local.get('access'); if (access?.key && access.given === given) key = access.key } catch {}
    try { if (!key) key = (await store.sync.get('key')).key || null } catch {}
  })()
  /** The server has taken this key. */
  const good = async k => {
    key = k
    bad = false
    try {
      const { access } = await store.local.get('access')
      if (access?.key !== k || access.given !== given) await store.local.set({ access: { key: k, given } })
      if ((await store.sync.get('key')).key !== k) await store.sync.set({ key: k })
    } catch {}
  }
  const other = k => { if (typeof k === 'string' && k !== key) { key = k; bad = false; if (ready) hello() } }
  const MAC = /Mac/.test(navigator.platform)
  const WIDTH = 420

  // ---- the half that touches the paper ------------------------------------------------------------------------------------

  /** The way to it in a page: his own one, or the second one. */
  function way (page) {
    let count = Date.now() // no number that an older version of this in the same page has used (bg.js)
    const asked = new Map()
    page.addEventListener('ask-claude:done', e => {
      let a
      try { a = JSON.parse(e.detail) } catch { return }
      const f = asked.get(a.id)
      asked.delete(a.id)
      f?.(a)
    })
    return (what, args, ms = 25000) => new Promise((resolve, reject) => {
      const id = ++count
      const timer = setTimeout(() => { asked.delete(id); reject(new Error('Overleaf did not answer.')) }, ms)
      asked.set(id, a => { clearTimeout(timer); if (a.error) reject(new Error(a.error)); else resolve(a.result) })
      page.dispatchEvent(new CustomEvent('ask-claude:do', { detail: JSON.stringify({ id, what, args }) }))
    })
  }
  const paper = way(document)

  // ---- what is on the screen --------------------------------------------------------------------------------------------------

  const host = document.createElement('div')
  host.id = 'ask-claude'
  host.style.cssText = 'all: initial; position: fixed; z-index: 1040; top: 0; left: 0; width: 0; height: 0;'
  const root = host.attachShadow({ mode: 'open' })
  root.innerHTML = `<style>
    button { all: unset; box-sizing: border-box; position: fixed; display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 11px 0 9px; border-radius: 14px; font: 600 12.5px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif; background: #fff; color: #0b6c37; border: 1px solid #b9dcc7; box-shadow: 0 2px 10px rgba(20,30,45,.18); cursor: pointer; white-space: nowrap; user-select: none; -webkit-user-select: none; }
    button:hover { background: #eef8f1; }
    button:focus-visible { outline: 2px solid #1f63c4; outline-offset: 1px; }
    button.new { background: #098842; border-color: #098842; color: #fff; }
    button.new:hover { background: #07703a; }
    [hidden] { display: none !important; }
    .beside { z-index: 1; }
    svg { width: 15px; height: 15px; flex: none; }
    iframe, .note { position: fixed; box-sizing: border-box; border: 1px solid #cfd5db; border-radius: 11px; background: #fff; box-shadow: 0 10px 34px rgba(20,30,45,.24), 0 1px 3px rgba(20,30,45,.14); color-scheme: normal; }
    .note { padding: 13px 15px; font: 13.5px/1.5 -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif; color: #1b222c; outline: none; }
    iframe.away { visibility: hidden; pointer-events: none; }
    iframe.second { left: -4000px; top: 0; width: 1200px; height: 800px; border: 0; border-radius: 0; box-shadow: none; pointer-events: none; }
    i { position: fixed; z-index: -1; pointer-events: none; border-radius: 2px; background: var(--ai, rgba(9,136,66,.3)); animation: mark 1.8s ease-in forwards; }
    @keyframes mark { 0%, 35% { opacity: 1; } 100% { opacity: 0; } }
    :host([data-theme=dark]) button:not(.new) { background: #222a35; color: #a8e3bf; border-color: #3c5a48; }
    :host([data-theme=dark]) iframe, :host([data-theme=dark]) .note { background: #1c232c; border-color: #36404d; color: #e4e8ed; }
  </style>
  <button type="button" class="beside" hidden></button><button type="button" class="corner" hidden></button><div class="note" tabindex="-1" hidden></div>`
  const star = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.14-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0l1.58 6.14a2 2 0 0 0 1.44 1.44l6.14 1.58a.5.5 0 0 1 0 .96l-6.14 1.58a2 2 0 0 0-1.44 1.44l-1.58 6.14a.5.5 0 0 1-.96 0z"/></svg>'
  const beside = root.querySelector('.beside')
  const corner = root.querySelector('.corner')
  const label = (button, text) => { button.innerHTML = star; button.append(text) }
  label(beside, 'Ask AI')
  label(corner, 'Ask AI')
  // A click on a button must not take the selection out of the editor.
  for (const b of [beside, corner]) b.addEventListener('mousedown', e => e.preventDefault())

  // ---- the frame ---------------------------------------------------------------------------------------------------------------------

  const frame = document.createElement('iframe')
  frame.title = 'Ask AI'
  frame.allow = 'clipboard-write'
  frame.sandbox = 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-downloads' // it cannot lead this tab away
  frame.className = 'away'
  const note = root.querySelector('.note') // stands there as long as our page has not come
  let ready = false // our page is there and listens
  let readyAt = 0
  let since = 0 // when he began to wait for it
  let shown = false
  let height = 150
  let anchor = null // the words: { start, end } on the screen, and the editor around them (box)
  let placed = null // where he has pulled the box to
  let keep = false // something is written in the box: a click beside it does not close it
  const tell = m => frame.contentWindow?.postMessage({ claude: 1, ...m }, server)
  const most = () => Math.max(Math.min(innerHeight - 16, 230), Math.round(innerHeight * 0.72))

  function layout () {
    const el = ready ? frame : note
    const w = Math.min(ready ? WIDTH : 340, innerWidth - 16)
    el.style.width = w + 'px'
    const h = ready ? Math.min(height, most()) : note.offsetHeight || 48
    const inside = (v, size, all) => Math.max(8, Math.min(v, all - size - 8))
    let x, y
    if (placed) ({ x, y } = placed)
    else if (anchor) {
      x = Math.max(anchor.end.left - 60, (anchor.box?.left ?? 0) + 8)
      const below = anchor.end.bottom + 8
      const above = anchor.start.top - h - 8
      y = below + h <= innerHeight - 8 || above < 8 ? below : above
    } else {
      const c = corner.getBoundingClientRect()
      x = (c.width ? c.right : innerWidth - 24) - w
      y = (c.width ? c.bottom : innerHeight - 24) - h
    }
    Object.assign(el.style, { left: inside(x, w, innerWidth) + 'px', top: inside(y, h, innerHeight) + 'px', ...(ready ? { height: h + 'px' } : {}) })
  }

  // Either our page, or a word about why it is not there. What he types never goes into the paper meanwhile.
  function up () {
    note.hidden = ready || !shown
    frame.classList.toggle('away', !ready || !shown)
    if (!shown) return
    if (!ready) note.textContent = asked() ? 'Please click "Allow" at the top left.' : may?.state === 'denied' ? 'Chrome does not let Overleaf reach your AI. Click the sign left of the address and switch on "Apps on device".' : Date.now() - since > 5000 ? 'The AI cannot be reached at the moment.' : 'Connecting'
    layout()
    if (ready) frame.focus(); else note.focus()
  }
  // A server on the same computer: Chrome asks once whether Overleaf may reach it, and our page waits for the answer.
  let may = null
  if (/^https?:\/\/(127\.0\.0\.1|localhost):/.test(server)) navigator.permissions?.query({ name: 'loopback-network' }).then(p => { may = p }, () => {})
  let left = 0 // since when our page is on its way; 0: it has come, or an error in its place
  const asked = () => may?.state === 'prompt' && left && Date.now() - left > 3000
  const load = () => { if (asked()) return; left = Date.now(); frame.src = server + '/ask' }
  // Our page loads itself again when there is a newer one. If something else comes then, it is not there any more.
  frame.addEventListener('load', () => { const t = Date.now(); left = 0; setTimeout(() => { if (readyAt < t - 8000) { if (ready) since = t; ready = false; up() } }, 1500) })

  /** The box opens, and the next letter that he types is for it, not for the paper. */
  function show (what) {
    beside.hidden = true
    shown = true
    placed = null
    keep = leaving = false
    waiting = what
    if (!ready) { since = Date.now(); load() }
    up()
    if (ready) tell({ type: 'open', most: most(), ...what })
  }
  let waiting = null // what he has opened the box with: a page that has just come, or has just come anew, gets it as well

  let leaving = false // the page has been told that he wants to close it
  function hide (focus = true) {
    if (!shown) return
    shown = false
    waiting = null
    up()
    tell({ type: 'closed' })
    if (focus) paper('focus').catch(() => {})
    corners()
  }

  /** below: he has pressed the button in the corner; without words of his the box opens there. */
  async function ask (below) {
    // What is selected now counts; picked is what the button stands for that he has just pressed.
    let c = await pick() || picked
    let s = null
    try { s = await paper('selection', { whole: true }) } catch {}
    if (c?.where === 'page') c = { ...c, file: s?.file, whole: s?.whole }
    else c = s && { where: 'source', file: s.file, line: s.line, selection: s.text, at: s.from, whole: s.whole, start: s.start, end: s.end, box: s.box }
    const { start, end, box, ...context } = c || {}
    anchor = start && end && !(below === true && !c.selection) ? { start, end, box } : null
    show({ context: c ? context : null })
  }

  /** The keys: a question about what is selected. If nothing new is, back into the box that is open. */
  async function keys () {
    if (shown && !inside() && !await pick()) { (ready ? frame : note).focus(); return }
    if (!shown || !inside()) ask()
  }

  const hello = async () => { const dark = theme(); tell({ type: 'hello', key, project: await paper('project'), theme: dark ? 'dark' : 'light', most: most(), blind, version, updates }) }
  // He has connected another window of this browser, or another computer.
  store?.onChanged?.addListener((now, area) => {
    if (area === 'local' && now.access?.newValue?.given === given) other(now.access.newValue.key)
    if (area === 'sync' && (!key || bad)) other(now.key?.newValue)
  })

  addEventListener('message', async e => {
    if (e.source !== frame.contentWindow || e.origin !== server || !e.data?.claude) return
    const m = e.data
    if (m.type === 'ready') {
      ready = true
      readyAt = Date.now()
      await known
      await hello()
      if (shown) { up(); tell({ type: 'open', most: most(), ...(waiting || {}) }) }
    } else if (m.type === 'size') { height = Math.max(60, Math.min(4000, Number(m.h) || 150)); if (shown) layout() } else if (m.type === 'close') hide()
    else if (m.type === 'keep') keep = !!m.on
    else if (m.type === 'color') tint(m.color, m.marks)
    else if (m.type === 'key') good(String(m.key))
    else if (m.type === 'lost') { bad = true; try { other((await store.sync.get('key')).key) } catch {} }
    else if (m.type === 'move') { const r = frame.getBoundingClientRect(); placed = { x: r.left + Number(m.x), y: r.top + Number(m.y) }; layout() } else if (m.type === 'corner') { label(corner, String(m.text).slice(0, 40)); corner.classList.toggle('new', !!m.fresh); corners() } else if (m.type === 'do') {
      let a
      try { a = { result: await work(m.what, m.args) } } catch (x) { a = { error: x.message } }
      tell({ type: 'done', id: m.id, ...a })
    }
  })

  /**
   * What our page wants from the paper. While the box is closed only what does not disturb him: the new words of an answer to
   * him, which leave his cursor and what he sees as they are (quiet).
   */
  async function work (what, args) {
    if (args?.aside) { if (['ready', 'text', 'open', 'change', 'saved', 'files'].includes(what)) return aside(what, args); throw new Error('Unknown.') }
    if (!['text', 'open', 'change', 'show', 'mark'].includes(what)) throw new Error('Unknown.')
    if (!shown && what !== 'text' && what !== 'mark' && !(what === 'change' && args?.quiet)) throw new Error('The box was closed before this was done.')
    if (what === 'mark') return mark(args)
    busy++
    if (inside()) hold = Infinity
    try { return await paper(what, args) } finally { if (--busy === 0 && hold) hold = Date.now() + 700 }
  }

  // A file that opens takes the keyboard for itself: what he types next would go into the paper. Until a moment later it
  // stays with the box, unless he clicks somewhere else.
  let busy = 0
  let hold = 0
  document.addEventListener('focusin', e => { if (shown && Date.now() < hold && !e.composedPath().includes(host)) frame.focus() }, true)

  // Words for a file that he does not have open go into it on a second page of the project, out of sight (aside.js): his own page
  // stays as it is. It is there only while it is needed, and some minutes longer.
  let second = null // { frame, ask, busy, timer }
  let never = 0 // when it did not come: then it is not tried again for a while
  function bring (file, long) {
    const frame = document.createElement('iframe')
    Object.assign(frame, { className: 'second', name: `ask-ai-aside ${String(file?.id || '').replace(/\W/g, '')}`, src: `${location.origin}/project/${mine}`, inert: true, tabIndex: -1, ariaHidden: 'true' })
    root.append(frame)
    const s = { frame, busy: 0, timer: null }
    s.ask = (async () => {
      let page = null
      let ask = null
      for (const t = Date.now(); ; await new Promise(resolve => setTimeout(resolve, 200))) {
        const now = frame.contentDocument
        if (now && now !== page) { page = now; ask = way(page) }
        if (ask && await ask('ready', null, 500).catch(() => false)) return ask
        if (Date.now() - t < (document.hidden ? 55000 : long ? 2 * come : come)) continue // out of sight Chrome lets it wait
        if (!document.hidden) never = Date.now()
        drop(s)
        throw new Error('The second page did not come.')
      }
    })()
    return s
  }
  function drop (s) { clearTimeout(s.timer); s.frame.remove(); if (second === s) second = null }
  async function aside (what, args) {
    // fresh: it is tried again, and nobody waits for it. His click does not wait for a page that has just not come.
    if (!second && !args.fresh && Date.now() - never < 6e4) throw new Error('The second page did not come.')
    const s = second ||= bring(args.file, args.fresh)
    clearTimeout(s.timer)
    s.busy++
    try { return await (await s.ask)(what, args) } catch (e) { if (/did not answer/.test(e.message)) drop(s); throw e } finally {
      if (--s.busy === 0 && second === s) s.timer = setTimeout(drop, stay, s)
    }
  }

  /** The new words light up for a moment: he sees where they went. */
  async function mark (args) {
    await new Promise(resolve => setTimeout(resolve, 120)) // it is just being scrolled there
    unmark()
    const box = document.querySelector('.cm-scroller')?.getBoundingClientRect()
    for (const r of await paper('place', args)) {
      if (box && (r.bottom < box.top || r.top > box.bottom)) continue
      const x = document.createElement('i')
      Object.assign(x.style, { left: r.left + 'px', top: r.top + 'px', width: r.right - r.left + 'px', height: r.bottom - r.top + 'px' })
      x.addEventListener('animationend', () => x.remove())
      root.append(x)
    }
    return true
  }
  const unmark = () => { for (const x of root.querySelectorAll('i')) x.remove() }

  // ---- the selected words -----------------------------------------------------------------------------------------------------------------

  let picked = null
  let blind = false // Overleaf's editor cannot be reached any more: only what the browser knows is left
  let down = false
  let off = false // he has pressed something else, a menu for instance: nothing is in its way until he selects other words
  let timer = null
  const later = (ms = 140) => { clearTimeout(timer); timer = setTimeout(look, ms) }
  const inside = () => document.activeElement === host // he writes or presses something in the box

  /** Text around a page/PDF selection (within its textLayer/page, falling back to adjacent rendered PDF pages). */
  function around (range) {
    const el = n => n && (n.nodeType === 1 ? n : n.parentElement)
    const at = el(range.startContainer)
    const both = el(range.commonAncestorContainer)
    const pageEl = at?.closest?.('[data-page-number]') || both?.closest?.('[data-page-number]')
    const page = Number(pageEl?.dataset?.pageNumber) || null
    const scope = at?.closest?.('.textLayer') || pageEl?.querySelector?.('.textLayer') || pageEl || at?.closest?.('.page, .log-entry, .logs-pane, [role="log"], #pdf') || both
    if (!scope) return { page, near: null }
    const skip = n => !!n.parentElement?.closest?.('script, style, .endOfContent')
    const join = parts => parts.reduce((acc, s) => {
      if (!s) return acc
      if (!acc) return s
      const need = !/\s$/.test(acc) && !/^\s/.test(s) && !/^[,.;:!?)\]]/.test(s) && !/[(\[-]$/.test(acc)
      return acc + (need ? ' ' : '') + s
    }, '').replace(/\s+/g, ' ')
    const textOf = root => {
      if (!root) return ''
      const out = []
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let n; (n = w.nextNode());) if (n.data && !skip(n)) out.push(n.data)
      return join(out).trim()
    }
    const pre = []
    const post = []
    const w = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT)
    for (let n; (n = w.nextNode());) {
      if (!n.data || skip(n)) continue
      if (n === range.startContainer && n === range.endContainer) { pre.push(n.data.slice(0, range.startOffset)); post.push(n.data.slice(range.endOffset)) }
      else if (n === range.startContainer) pre.push(n.data.slice(0, range.startOffset))
      else if (n === range.endContainer) post.push(n.data.slice(range.endOffset))
      else {
        const c0 = range.comparePoint(n, 0)
        const c1 = range.comparePoint(n, n.length)
        if (c1 < 0 || (c0 < 0 && c1 === 0)) pre.push(n.data)
        else if (c0 > 0 || (c0 === 0 && c1 > 0)) post.push(n.data)
      }
    }
    let before = join(pre).replace(/^\s+/, '')
    let after = join(post).replace(/\s+$/, '')
    const splitStart = range.startContainer.nodeType === 3 && range.startOffset > 0 && range.startOffset < range.startContainer.data.length
    const splitEnd = range.endContainer.nodeType === 3 && range.endOffset > 0 && range.endOffset < range.endContainer.data.length
    if (before && !splitStart && !/\s$/.test(before) && !/[(\[-]$/.test(before)) before += ' '
    if (after && !splitEnd && !/^\s/.test(after) && !/^[,.;:!?)\]]/.test(after)) after = ' ' + after
    if (pageEl && page) {
      if (before.length < 80) {
        const prev = textOf(document.querySelector(`[data-page-number="${page - 1}"] .textLayer`))
        if (prev) before = before ? `${prev} ${before}` : `${prev} `
      }
      if (after.length < 80) {
        const next = textOf(document.querySelector(`[data-page-number="${page + 1}"] .textLayer`))
        if (next) after = after ? `${after} ${next}` : ` ${next}`
      }
    }
    if (before.length > 220) before = before.slice(-220).replace(/^\S+\s+/, '')
    if (after.length > 220) after = after.slice(0, 220).replace(/\s+\S+$/, '')
    return { page, near: before || after ? { before, after } : null }
  }

  /** What is selected: in the source, or anywhere else on the page (the PDF, the log), and where on the screen it is. */
  async function pick () {
    const s = getSelection()
    if (!s || s.isCollapsed || !s.rangeCount) return null
    const range = s.getRangeAt(0)
    const el = n => n && (n.nodeType === 1 ? n : n.parentElement)
    const at = el(range.startContainer) || el(s.anchorNode)
    if (!at) return null
    if (at.closest('.cm-editor')) {
      try { const x = await paper('selection'); if (x.text.trim().length > 1) return { where: 'source', start: x.start, end: x.end, box: x.box } } catch { blind = !await paper('ready').catch(() => false) }
    }
    if ((!blind && at.closest('.cm-editor .cm-content[contenteditable=true]')) || at.closest('input, textarea')) return null
    const text = s.toString().trim()
    const r = [...range.getClientRects()].filter(r => r.width > 1)
    if (text.length < 2 || !r.length) return null
    const box = x => ({ left: x.left, right: x.right, top: x.top, bottom: x.bottom })
    const { page, near } = around(range)
    return { where: 'page', selection: text, ...(page ? { page } : {}), ...(near ? { near } : {}), start: box(r[0]), end: { ...box(r.at(-1)), left: r.at(-1).right } }
  }

  async function look () {
    // An answer can still be open while he selects the next words.
    if (down || (shown && inside())) return
    picked = await pick()
    if (!picked || off) { beside.hidden = true; return }
    const { start, end, box } = picked
    beside.hidden = false
    const w = beside.offsetWidth || 104
    const limit = box || { left: 0, right: innerWidth, top: 0, bottom: innerHeight }
    let y = end ? end.bottom + 6 : limit.bottom - 40
    if (y + 28 > Math.min(limit.bottom, innerHeight) - 4) y = start && start.top - 34 > limit.top ? start.top - 34 : Math.min(limit.bottom, innerHeight) - 36
    const x = end ? end.left - 20 : limit.right - w - 30
    beside.style.left = Math.max(limit.left + 4, Math.min(x, Math.min(limit.right, innerWidth) - w - 18)) + 'px'
    beside.style.top = Math.max(limit.top + 4, y) + 'px'
  }

  document.addEventListener('mousedown', e => {
    if (e.composedPath().includes(host)) return
    down = true
    hold = 0
    off = !beside.hidden || off
    beside.hidden = true
    if (shown && !keep) hide(false)
  }, true)
  addEventListener('mouseup', () => { down = false; later() }, true)
  addEventListener('dragend', () => { down = false }, true)
  document.addEventListener('selectionchange', () => { off = false; later() })
  document.addEventListener('keydown', e => {
    if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.length === 1) beside.hidden = true
    const k = MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
    if (!k || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'k') return
    e.preventDefault()
    e.stopImmediatePropagation()
    keys()
  }, true)
  document.addEventListener('scroll', () => { unmark(); if (!beside.hidden) { beside.hidden = true; later(250) } }, true)
  beside.addEventListener('click', () => ask())
  corner.addEventListener('click', () => {
    // As with Escape, the new words that are on their way into the paper come first. A second press closes at once.
    if (shown) { if (ready && !leaving) { leaving = true; tell({ type: 'leave' }) } else hide(); return }
    anchor = null
    corner.classList.contains('new') ? show({ news: true }) : ask(true)
  })

  // ---- the button that is always there ---------------------------------------------------------------------------------------------------------

  function theme () {
    const el = document.querySelector('.cm-editor')
    const c = el && /(\d+)\D+(\d+)\D+(\d+)/.exec(getComputedStyle(el).backgroundColor)
    const dark = !!c && getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)' && (+c[1] * 3 + +c[2] * 6 + +c[3]) / 10 < 100
    host.dataset.theme = dark ? 'dark' : 'light'
    return dark
  }

  // The words of the AI that he has not checked have the colour in the source that they have in the PDF. Our page knows it from
  // the paper; the next time it is there at once, also when the Mac cannot be reached. marks: the names of their marks there.
  let color = null
  let marks = null
  const mine = document.querySelector('meta[name="ol-project_id"]').content
  async function tint (c, names = marks) {
    if (Array.isArray(c) && c.length === 3 && c.every(n => n >= 0 && n <= 255) && `${c} ${names}` !== `${color} ${marks}`) {
      color = c
      marks = names
      try { const has = await store.local.get(['colors', 'marks']); await store.local.set({ colors: { ...has.colors, [mine]: c }, ...(names && { marks: { ...has.marks, [mine]: names } }) }) } catch {}
    }
    if (!color) return
    host.style.setProperty('--ai', `rgb(${color.join(' ')} / .3)`)
    paper('tint', { color, marks, dark: host.dataset.theme === 'dark' }).catch(() => {})
  }
  const tinted = async () => { try { const has = await store.local.get(['colors', 'marks']); marks ||= has.marks?.[mine] || null; color ||= has.colors?.[mine] || null } catch {} tint() }

  function corners () {
    const r = document.querySelector('.cm-editor')?.getBoundingClientRect()
    corner.hidden = !r || r.width < 180 || r.height < 80
    if (corner.hidden) return
    corner.style.left = Math.min(r.right, innerWidth) - corner.offsetWidth - 22 + 'px'
    corner.style.top = Math.min(r.bottom, innerHeight) - 42 + 'px'
  }

  function start () {
    document.documentElement.append(host)
    theme()
    tinted()
    load()
    root.append(frame)
    note.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); if (!e.metaKey && !e.ctrlKey) e.preventDefault(); e.stopPropagation() })
    corners()
    later() // he may have selected words already
    setInterval(() => { if (!host.isConnected) document.documentElement.append(host); corners() }, 700)
    addEventListener('resize', () => { corners(); if (shown) layout() })
    setInterval(() => { const was = host.dataset.theme; theme(); if (was === host.dataset.theme) return; tint(); if (ready) tell({ type: 'theme', theme: host.dataset.theme }) }, 3000)
    // The Mac could not be reached: try again by itself, sooner when he waits for it.
    let n = 0
    setInterval(() => { if (ready) return; if (shown) up(); if (++n % (shown ? 2 : 7) === 0) load() }, 3000)
  }
  const born = Date.now()
  const begin = setInterval(async () => {
    let there = false
    try { there = await paper('ready') } catch {}
    // The page of a project without a text in the editor: he is looking at a picture, or Overleaf has changed.
    if (!there && (Date.now() - born < 20000 || !document.querySelector('.cm-editor .cm-content'))) return
    clearInterval(begin)
    blind = !there
    if (!document.getElementById(host.id)) start()
  }, 400)
})()
