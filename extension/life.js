// Stands before box.js, in the world of this extension in the page. When a newer version comes into a page that is open
// (bg.js), the one before goes without a trace: its button, and every listener and timer that was made after this point.
// (paper.js, in the world of the page itself, does the same for itself.) So every version has to begin like this.

(() => {
  const end = new AbortController()
  const { signal } = end
  document.dispatchEvent(new CustomEvent('ask-claude:new', { detail: 'box' }))
  const { listen, every } = globalThis.ASK_KEPT ??= { listen: EventTarget.prototype.addEventListener, every: globalThis.setInterval }
  EventTarget.prototype.addEventListener = function (type, f, o) {
    const x = typeof o === 'object' && o ? o : { capture: !!o }
    return listen.call(this ?? globalThis, type, f, { ...x, signal: x.signal ? AbortSignal.any([x.signal, signal]) : signal })
  }
  globalThis.setInterval = (f, ms, ...a) => { const t = every(f, ms, ...a); listen.call(signal, 'abort', () => clearInterval(t)); return t }
  document.addEventListener('ask-claude:new', e => { if (e.detail === 'box') { end.abort(); document.getElementById('ask-claude')?.remove() } })
})()
