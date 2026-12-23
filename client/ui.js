// Small helpers for the page: elements, icons, menus, dialogs, messages.

import { icons } from './icons.js'

/** This page is on the Mac on which the program runs. */
export const here = ['127.0.0.1', 'localhost', '[::1]'].includes(globalThis.location?.hostname ?? 'localhost')

export class Events {
  constructor () { this._on = new Map() }
  on (name, f) { if (!this._on.has(name)) this._on.set(name, new Set()); this._on.get(name).add(f); return () => this._on.get(name).delete(f) }
  emit (name, data) { for (const f of [...(this._on.get(name) || [])]) { try { f(data) } catch (e) { console.error(e) } } }
}

/** h('button.primary', { onclick }, 'Text', child): makes an element. */
export function h (spec, props, ...children) {
  if (props instanceof Node || typeof props === 'string' || typeof props === 'number' || Array.isArray(props)) { children.unshift(props); props = null }
  const [tag, ...classes] = spec.split('.')
  const el = document.createElement(tag || 'div')
  if (classes.length) el.className = classes.join(' ')
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'spellcheck') { el.setAttribute(k, String(v)); continue } // off must be said
    if (v === undefined || v === null || v === false) continue
    if (k === 'class') el.className += (el.className ? ' ' : '') + v
    else if (k === 'style' && typeof v === 'object') for (const [a, b] of Object.entries(v)) el.style.setProperty(a, b)
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k in el && k !== 'list' && typeof v !== 'string' && !/html/i.test(k)) el[k] = v
    else el.setAttribute(k, v === true ? '' : v)
  }
  put(el, ...children)
  return el
}

export function put (el, ...children) {
  for (const c of children.flat(Infinity)) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)))
  return el
}

export function fill (el, ...children) { el.replaceChildren(); return put(el, ...children) }

const drawn = new Map()
export function icon (name, size) {
  if (!drawn.has(name)) {
    const t = document.createElement('template')
    t.innerHTML = (icons[name] || '').replace(/<!--[\s\S]*?-->/g, '').trim()
    const svg = t.content.firstElementChild
    if (!svg) { console.error('no icon', name); return document.createTextNode('') }
    svg.setAttribute('class', 'icon')
    svg.setAttribute('aria-hidden', 'true')
    svg.setAttribute('stroke-width', '1.75')
    drawn.set(name, svg)
  }
  const svg = drawn.get(name).cloneNode(true)
  if (size) { svg.setAttribute('width', size); svg.setAttribute('height', size) }
  return svg
}

/** A button with an icon; `tip` is its name, shown when the mouse rests on it. */
export function iconButton (name, tip, onclick, { keys, cls = '', size } = {}) {
  return h('button.ib', { type: 'button', class: cls, onclick, 'aria-label': tip, 'data-tip': tip, 'data-keys': keys }, icon(name, size))
}

const MAC = /Mac|iP(hone|ad)/.test(navigator.platform)
export const CMD = MAC ? 'Cmd' : 'Ctrl'
export function keys (s) {
  if (!s) return ''
  s = s.replace(/(?<![A-Za-z])[a-z]$/, c => c.toUpperCase())
  return MAC ? s.replace(/Mod/g, '⌘').replace(/Shift/g, '⇧').replace(/Alt/g, '⌥').replace(/Ctrl/g, '⌃').replace(/Enter/g, '↩').replace(/-(?=.)/g, '') : s.replace(/Mod/g, 'Ctrl').replace(/-(?=.)/g, '+')
}

// ---- names of buttons, shown on hover ------------------------------------------------------------------------

let tip = null
let tipTimer = null
export function hideTip () { clearTimeout(tipTimer); tip?.remove(); tip = null }
/** may: asked when the name is about to appear. */
export function startTips (may = () => true) {
  document.addEventListener('mouseover', e => {
    const el = e.target instanceof Element && e.target.closest('[data-tip]')
    if (!el) return
    if (tip && tip.of === el) return
    const wait = tip ? 60 : 450
    hideTip()
    tipTimer = setTimeout(() => {
      if (!el.isConnected || !may()) return
      tip = h('div.tip', el.dataset.tip, el.dataset.keys ? h('span.tip-keys', keys(el.dataset.keys)) : null)
      tip.of = el
      document.body.append(tip)
      const r = el.getBoundingClientRect()
      const t = tip.getBoundingClientRect()
      const side = el.dataset.side === 'right'
      let x = side ? r.right + 8 : r.left + r.width / 2 - t.width / 2
      let y = side ? r.top + r.height / 2 - t.height / 2 : r.bottom + 7
      if (y + t.height > innerHeight - 4) y = r.top - t.height - 7
      x = Math.max(6, Math.min(x, innerWidth - t.width - 6))
      tip.style.left = x + 'px'
      tip.style.top = y + 'px'
    }, wait)
  })
  document.addEventListener('mouseout', e => { const el = e.target instanceof Element && e.target.closest('[data-tip]'); if (el && !el.contains(e.relatedTarget)) hideTip() })
  for (const ev of ['mousedown', 'keydown', 'wheel']) document.addEventListener(ev, hideTip, true)
}

// ---- menus ----------------------------------------------------------------------------------------------------------

let open = null
export function closeMenu () { if (open) { const m = open; open = null; m.el.remove(); m.off(); m.from?.classList?.remove('open'); m.done?.() } }

/**
 * @param {Element|{x: number, y: number}} at an element (the menu opens below it) or a point
 * @param {({label: string, icon?: string, run?: () => void, checked?: boolean, disabled?: boolean, keys?: string,
 *   danger?: boolean}|'-'|{heading: string}|Node)[]} items
 */
export function menu (at, items, { align = 'left', width, done } = {}) {
  const same = open && open.from === at
  closeMenu()
  if (same) return null
  const checks = items.some(i => i && i.checked !== undefined)
  const el = h('div.menu', { role: 'menu', style: width ? { width: width + 'px' } : {} })
  for (const i of items) {
    if (!i) continue
    if (i === '-') el.append(h('div.menu-line'))
    else if (i instanceof Node) el.append(i)
    else if (i.heading) el.append(h('div.menu-head', i.heading))
    else {
      const b = h('button.menu-item', { type: 'button', role: 'menuitem', class: i.danger ? 'danger' : '', disabled: !!i.disabled, onclick: () => { closeMenu(); i.run?.() } },
        checks ? h('span.menu-check', i.checked ? icon('check', 15) : null) : i.icon ? icon(i.icon, 16) : null,
        h('span.menu-label', i.label), i.keys ? h('span.menu-keys', keys(i.keys)) : null)
      el.append(b)
    }
  }
  document.body.append(el)
  const m = el.getBoundingClientRect()
  let x
  let y
  if (at instanceof Element) {
    const r = at.getBoundingClientRect()
    x = align === 'right' ? r.right - m.width : r.left
    y = r.bottom + 4
    if (y + m.height > innerHeight - 6 && r.top - m.height - 4 > 6) y = r.top - m.height - 4
    at.classList.add('open')
  } else { x = at.x; y = at.y }
  el.style.left = Math.max(6, Math.min(x, innerWidth - m.width - 6)) + 'px'
  el.style.top = Math.max(6, Math.min(y, innerHeight - m.height - 6)) + 'px'
  const away = e => { if (!el.contains(e.target) && !(at instanceof Element && at.contains(e.target) && e.type === 'mousedown')) closeMenu() }
  const key = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); return }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    e.stopPropagation()
    const list = [...el.querySelectorAll('.menu-item:not(:disabled)')]
    const k = list.indexOf(document.activeElement)
    list[(k + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus()
  }
  document.addEventListener('mousedown', away, true)
  document.addEventListener('keydown', key, true)
  addEventListener('blur', closeMenu)
  open = { el, from: at instanceof Element ? at : null, done, off: () => { document.removeEventListener('mousedown', away, true); document.removeEventListener('keydown', key, true); removeEventListener('blur', closeMenu) } }
  return el
}

// ---- dialogs ----------------------------------------------------------------------------------------------------------

/** A dialog. `buttons`: [{ label, run, primary, danger }]; run may return false to keep the dialog open. must: it cannot be
    closed without its button. */
export function dialog ({ title, body, buttons = [], width = 480, cls = '', must = false, onclose }) {
  const before = document.activeElement
  let closed = false
  const close = () => { if (closed) return; closed = true; back.remove(); document.removeEventListener('keydown', key, true); onclose?.(); if (before?.isConnected) before.focus?.() }
  const foot = h('div.dialog-foot')
  const box = h('div.dialog', { role: 'dialog', 'aria-modal': 'true', class: cls, style: { width: typeof width === 'number' ? width + 'px' : width } },
    h('div.dialog-head', h('h2', title), must ? null : iconButton('x', 'Close', close)),
    h('div.dialog-body', body))
  const run = async b => {
    if (b.el.disabled) return
    b.el.disabled = true
    try { if ((await b.run?.()) !== false) close() } catch (e) { fail(e) } finally { b.el.disabled = false }
  }
  for (const b of buttons) { b.el = h('button.btn', { type: 'button', class: (b.primary ? 'primary' : '') + (b.danger ? ' danger' : ''), onclick: () => run(b) }, b.label); foot.append(b.el) }
  if (buttons.length) box.append(foot)
  const error = h('div.dialog-error', { role: 'alert' })
  const fail = e => { error.textContent = e?.message || String(e); if (!error.isConnected) box.insertBefore(error, foot.isConnected ? foot : null) }
  const back = h('div.dialog-back', { onmousedown: e => { if (e.target === back && !must) close() } }, box)
  const key = e => {
    if (back !== [...document.querySelectorAll('.dialog-back')].pop()) return
    if (e.key === 'Escape') { if (open) return; e.preventDefault(); e.stopPropagation(); if (!must) close() }
    const main = buttons.find(b => b.primary)
    if (e.key === 'Enter' && main && !e.isComposing && (e.metaKey || e.ctrlKey || (e.target.tagName === 'INPUT' && e.target.type !== 'checkbox'))) { e.preventDefault(); e.stopPropagation(); run(main) }
    if (e.key === 'Tab') {
      const list = [...box.querySelectorAll('button, input, select, textarea, a[href], [tabindex="0"]')].filter(x => !x.disabled && x.offsetParent)
      if (!list.length) return
      const i = list.indexOf(document.activeElement)
      if (e.shiftKey ? i <= 0 : i === list.length - 1) { e.preventDefault(); list[e.shiftKey ? list.length - 1 : 0].focus() }
    }
  }
  document.addEventListener('keydown', key, true)
  document.body.append(back)
  const first = box.querySelector('[autofocus]') || box.querySelector('.dialog-body input, .dialog-body textarea, .dialog-body select') || box.querySelector('.dialog-foot .primary')
  first?.focus()
  if (first?.select && first.type === 'text') first.select()
  return { close, el: box, fail, body: box.querySelector('.dialog-body'), foot, buttons }
}

export function confirm ({ title, text, ok = 'OK', danger = false }) {
  return new Promise(resolve => {
    let answer = false
    dialog({ title, body: text ? h('p', text) : null, width: 420, buttons: [{ label: 'Cancel' }, { label: ok, primary: !danger, danger, run: () => { answer = true } }], onclose: () => resolve(answer) })
  })
}

export function prompt ({ title, value = '', ok = 'OK', label, select }) {
  return new Promise(resolve => {
    let answer = null
    const input = h('input.field', { type: 'text', value, spellcheck: false, 'aria-label': label || title })
    input.value = value
    const d = dialog({ title, body: input, width: 420, buttons: [{ label: 'Cancel' }, { label: ok, primary: true, run: () => { if (!input.value.trim()) return false; answer = input.value.trim() } }], onclose: () => resolve(answer) })
    input.focus()
    if (select) input.setSelectionRange(select[0], select[1])
    else input.select()
    return d
  })
}

// ---- messages ------------------------------------------------------------------------------------------------------------

let toasts = null
export function toast (text, { kind = '', action, ms = 5000 } = {}) {
  if (!toasts) { toasts = h('div.toasts', { role: 'status' }); document.body.append(toasts) }
  for (const t of toasts.children) if (t.text === text) t.remove()
  const el = h('div.toast', { class: kind }, h('span', text), action ? h('button.link', { type: 'button', onclick: () => { el.remove(); action.run() } }, action.label) : null, iconButton('x', 'Close', () => el.remove(), { size: 14 }))
  el.text = text
  toasts.append(el)
  if (ms) setTimeout(() => el.remove(), ms)
  return el
}
export const oops = e => {
  const off = e?.code === 'OFFLINE' || e?.code === 'ENDED'
  // The bar above the text says it already, unless the history or the sending lies over it.
  if (e?.code === 'QUIET' || (off && document.querySelector('.banner:not([hidden])') && !document.querySelector('.history, .send'))) return
  console.warn(e)
  toast(e?.message || String(e), { kind: off ? 'bad offline' : 'bad', ms: 9000 })
}
/** The connection is back: what said the opposite goes. */
export const online = () => { document.querySelectorAll('.toast.offline').forEach(t => t.remove()) }

// ---- other ------------------------------------------------------------------------------------------------------------------

/** Drags a divider: move(dx, dy, start) is called while the button is down. */
export function draggable (el, start, move, end) {
  el.addEventListener('pointerdown', e => {
    if (e.button) return
    e.preventDefault()
    const s = start(e)
    if (s === false) return
    const x = e.clientX
    const y = e.clientY
    el.setPointerCapture(e.pointerId)
    document.body.classList.add('dragging', getComputedStyle(el).cursor === 'row-resize' ? 'drag-row' : 'drag-col')
    const m = e => move(e.clientX - x, e.clientY - y, s, e)
    const u = () => { el.removeEventListener('pointermove', m); el.removeEventListener('pointerup', u); el.removeEventListener('pointercancel', u); document.body.classList.remove('dragging', 'drag-row', 'drag-col'); end?.() }
    el.addEventListener('pointermove', m)
    el.addEventListener('pointerup', u)
    el.addEventListener('pointercancel', u)
  })
}

export function ago (t) {
  const s = (Date.now() - t) / 1000
  if (s < 50) return 'just now'
  if (s < 3000) return `${Math.max(1, Math.round(s / 60))} min ago`
  const d = new Date(t)
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (new Date().toDateString() === d.toDateString()) return time
  if (new Date(Date.now() - 864e5).toDateString() === d.toDateString()) return `yesterday ${time}`
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }) + ' ' + time
}

export const store = {
  get (k, d) { try { const v = localStorage.getItem('ll.' + k); return v === null ? d : JSON.parse(v) } catch { return d } },
  set (k, v) { try { localStorage.setItem('ll.' + k, JSON.stringify(v)) } catch {} }
}

export const basename = p => p.slice(p.lastIndexOf('/') + 1)
export const dirname = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''
export const debounce = (ms, f) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms) } }
