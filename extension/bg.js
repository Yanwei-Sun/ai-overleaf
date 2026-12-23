// Keeps the button up to date. This extension is a folder on the disk, which is brought up to date from GitHub by itself
// (install.sh), but Chrome does not look there again on its own. So this looks every few minutes whether a newer version
// stands there, loads the extension anew, and puts its scripts into the papers that are open: Overleaf need not be loaded
// again. A box that is open is left alone.

const PAPERS = 'https://www.overleaf.com/project/*'
const EVERY = 5 // minutes
const is = chrome.runtime.getManifest()
const wait = (ms, x) => new Promise(resolve => setTimeout(resolve, ms, x))
const later = (a, b) => { const [x, y] = [a, b].map(v => v.split('.').map(Number)); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false }

/** The newer version that stands on the disk, with all its files; null if there is none, or if something of it is missing. */
async function disk () {
  const read = async name => { const r = await fetch(chrome.runtime.getURL(name), { cache: 'no-store' }); if (!r.ok) throw new Error(name); return r.text() }
  try {
    const m = JSON.parse(await read('manifest.json'))
    if (!later(m.version, is.version) || m.key !== is.key) return null
    const names = [m.background?.service_worker, ...(m.content_scripts || []).flatMap(c => [...c.js || [], ...c.css || []]), ...Object.values(m.icons || {})].filter(Boolean)
    return { version: m.version, all: JSON.stringify([m, ...await Promise.all(names.map(read))]) }
  } catch { return null }
}

async function look () {
  const found = await disk()
  if (!found) return place()
  await wait(2000) // its files come one after the other
  if ((await disk())?.all !== found.all) return
  let { update } = await chrome.storage.local.get('update')
  if (update?.from !== is.version) update = { from: is.version, seen: Date.now() } // so long there has been a newer one than this
  // It was loaded anew, and this is still the old one. Chrome switches off an extension that goes on trying.
  if (update.tried?.version === found.version && Date.now() - update.tried.t < 36e5) return
  // While the box is open somewhere it waits, but not for days: that can be a window that he has forgotten.
  const open = (await Promise.all((await papers()).map(tab => inside(tab, button, 'MAIN')))).includes('open')
  const now = !open || Date.now() - update.seen > 12 * 36e5
  await chrome.storage.local.set({ update: now ? { ...update, tried: { version: found.version, t: Date.now() } } : update })
  if (now) chrome.runtime.reload()
}

const papers = () => chrome.tabs.query({ url: PAPERS })
/** Runs this in the page of a tab. null: nothing runs there now; Chrome puts pages to sleep, for instance. */
const inside = (tab, func, world = 'ISOLATED') => Promise.race([chrome.scripting.executeScript({ target: { tabId: tab.id }, world, func }).then(r => r[0].result, () => null), wait(3000, null)])

/** This version comes into every paper that is open and does not have it yet. Where that cannot be now: the next time. */
async function place () {
  await Promise.all((await papers()).map(async tab => {
    if (await inside(tab, () => !!globalThis.ASK) !== false || await inside(tab, button, 'MAIN') !== '') return
    for (const { js, world } of is.content_scripts) await chrome.scripting.executeScript({ target: { tabId: tab.id }, world, files: js })
  }).map(p => p.catch(() => {})))
}

/**
 * Runs in the page: is there a button that has to stay for now? 'open': its box is open. 'old': it is of version 1.3 or
 * before, and does not know how to make room; it stays until Overleaf is loaded again.
 */
function button () {
  return new Promise(resolve => {
    const heard = e => { const a = JSON.parse(e.detail); if (a.id === 'leaves') done(a.error ? 'old' : a.result ? '' : 'open') }
    const done = x => { document.removeEventListener('ask-claude:done', heard); resolve(x) }
    document.addEventListener('ask-claude:done', heard)
    document.dispatchEvent(new CustomEvent('ask-claude:do', { detail: JSON.stringify({ id: 'leaves', what: 'leaves' }) }))
    setTimeout(done, 500, '')
  })
}

let turn = Promise.resolve()
const inTurn = f => () => { turn = turn.then(f).catch(() => {}) }
chrome.runtime.onInstalled.addListener(inTurn(place))
chrome.runtime.onStartup.addListener(inTurn(look)) // Chrome was started anew: it may have forgotten the alarm below
chrome.alarms.onAlarm.addListener(inTurn(look))
chrome.alarms.get('look').then(a => { if (a?.periodInMinutes !== EVERY) chrome.alarms.create('look', { periodInMinutes: EVERY }) })
