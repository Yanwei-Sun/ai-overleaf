// New words for a file that he does not have open go into it on a second page of the same project, which box.js keeps out of
// sight for a while: so his own page stays as it is, and Overleaf brings the words there as it does those of a co-author.
//
// Both pages come from the same address. They would share what Overleaf remembers in the browser (which file was open, how
// far he had scrolled, which folders were closed), each would compile the paper, and the second one could take the keyboard.
// This script runs there before Overleaf's own ones and keeps all that apart. In his own page it does nothing.

(() => {
  if (window === top || !/^ask-ai-aside( |$)/.test(window.name)) return
  const set = (o, k, value) => { try { Object.defineProperty(o, k, { configurable: true, writable: true, value }) } catch {} }

  // It remembers for itself, and only as long as it is there. The file that it is needed for is the one that was open last.
  const file = window.name.split(' ')[1]
  const project = /\/project\/([0-9a-f]+)/.exec(location.pathname)?.[1]
  const memory = first => {
    const all = new Map(first)
    const o = Object.create(Storage.prototype, {
      length: { get: () => all.size },
      key: { value: n => [...all.keys()][n] ?? null },
      getItem: { value: k => all.get(String(k)) ?? null },
      setItem: { value: (k, v) => { all.set(String(k), String(v)) } },
      removeItem: { value: k => { all.delete(String(k)) } },
      clear: { value: () => all.clear() }
    })
    return o
  }
  set(window, 'localStorage', memory(file && project ? [['doc.open_id.' + project, JSON.stringify(file)]] : []))
  set(window, 'sessionStorage', memory([]))
  set(window, 'BroadcastChannel', class extends EventTarget { postMessage () {} close () {} })

  // The keyboard, his way back in the browser and his screen are not for it.
  for (const o of [window, HTMLElement.prototype, SVGElement.prototype]) set(o, 'focus', () => {})
  for (const k of ['open', 'alert', 'confirm', 'prompt', 'print']) set(window, k, () => null)
  const { replaceState } = history
  set(history, 'pushState', (...a) => replaceState.apply(history, a))

  // It does not compile: Overleaf does that once for each page that comes, and he would have to wait with his own.
  const { fetch } = window
  set(window, 'fetch', (x, ...rest) => /\/project\/[0-9a-f]+\/(compile|output)\b/.test(String(x?.url || x)) ? Promise.reject(new TypeError('This page does not compile.')) : fetch.call(window, x, ...rest))

  // Where it stands in the text is told to nobody: he would see himself there as a co-author.
  const { send } = WebSocket.prototype
  set(WebSocket.prototype, 'send', function (m) { if (typeof m !== 'string' || !m.includes('"clientTracking.updatePosition"')) send.call(this, m) })
})()
