// The pictures of the README, with an invented paper. They are drawn into sandbox/test tmp & more/pictures/readme/; with
// README=1 the two that the README shows (SHOWN) go straight into github/pictures/, from where scripts/publish.mjs takes them. When the box looks different, or the button:
//
//   README=1 node --test test/look-readme.test.mjs
//
// The box, the button and all that happens are the real ones. The page around them is the stand-in for Overleaf of the other
// tests; here it gets the bars and the letters that people know (dress).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { TOOL, chrome, picture, wait as pause } from './page-lib.mjs'
import { LINE } from '../shared/tint.js'
import { listener } from './lib/bridge.mjs'
import { desk, until } from './lib/overleaf-desk.mjs'

const FFMPEG = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg'].find(f => fs.existsSync(f))
const SHOWN = ['ask.png', 'projects.png']
const OUT = picture('readme').slice(0, -4)
fs.mkdirSync(OUT, { recursive: true })
const out = name => process.env.README && SHOWN.includes(name) ? path.join(TOOL, 'github', 'pictures', name) : path.join(OUT, name)

// ---- the paper ------------------------------------------------------------------------------------------------------------------------

const PROJECT = '0123456789abcdef01234533'
const OPEN = 'sections/intro.tex'
const ABOUT = 'We fold two hundred planes and measure how far each of them flies in a corridor without wind.'
const WORDS = 'It is worth noting that, in the vast majority of the flights that we have looked at, a paper clip at the nose made the flight longer.'
const NEW = 'In most flights, a paper clip at the nose made the flight longer.'
const HELPS = 'A heavy nose helps.'
const REASON = ', because it moves the center of mass forward'
const intro = (...parts) => `\\section{Introduction}\n${parts.join('\n\n')}\n`
const paper = text => ({
  'figures/flights.tex': '\\begin{tabular}{lr}\nfolds & metres\n\\end{tabular}\n',
  [OPEN]: text,
  'sections/planes.tex': `\\section{Planes}
Every plane is folded from one sheet of paper, and all sheets have the same size. Half of the planes carry a paper clip at the nose, the other half carry none.

We fold the wings in three ways. The first one is the plane that everybody knows.
`,
  'macros.tex': LINE + '\n',
  'main.tex': `\\documentclass{article}
\\input{macros}
\\title{How paper planes fly}
\\begin{document}
\\maketitle
\\input{sections/intro}
\\input{sections/planes}
\\end{document}
`
})

/** What stands in the PDF: as much of LaTeX as this paper needs. */
function compiled (files) {
  const all = name => files[name + '.tex'].replace(/\\input\{(.*?)\}/g, (_, x) => all(x))
  let n = 0
  return all('main').replace(/^[^]*?\\title\{(.*?)\}[^]*\\maketitle/, '<h1>$1</h1>\n\n').replace(/\\end\{document\}/, '')
    .replace(/\\section\{(.*?)\}/g, (_, x) => `\n\n<h2><span>${++n}</span>${x}</h2>\n\n`)
    .replace(/\\ai\{(.*?)\}/g, '<span class="ai">$1</span>')
    .split(/\n\s*\n/).map(s => s.trim()).filter(Boolean).map(s => s.startsWith('<h') ? s : `<p>${s}</p>`).join('')
}

// ---- the page around it -----------------------------------------------------------------------------------------------------------------

const icon = name => fs.readFileSync(path.join(TOOL, 'node_modules', 'lucide-static', 'icons', name + '.svg'), 'utf8').replace(/<!--[^]*?-->/g, '').trim()
const url = name => `url("data:image/svg+xml,${encodeURIComponent(icon(name))}")`
const letters = (file, weight) => `@font-face { font-family: CM; font-weight: ${weight}; src: url(data:font/woff2;base64,${fs.readFileSync(path.join(TOOL, 'node_modules', 'katex', 'dist', 'fonts', file)).toString('base64')}); }`
// The letters of LaTeX, for the PDF.
const CM = letters('KaTeX_Main-Regular.woff2', 400) + letters('KaTeX_Main-Bold.woff2', 700)
const SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif"

const DRESS = `${CM}
  body { grid-template: 40px 34px minmax(0, 1fr) / var(--files, 128px) minmax(0, 1fr) var(--pdf, 404px); font: 13px/1.4 ${SANS}; color: #1b222c; }
  header { grid-area: 1 / 1 / 2 / -1; position: relative; font-size: 13.5px; font-weight: 500; }
  #menu { display: none; }
  .bar { display: flex; align-items: center; box-sizing: border-box; min-width: 0; padding: 0 8px; gap: 13px; background: #fff; border-bottom: 1px solid #e4e7eb; color: #495365; white-space: nowrap; user-select: none; }
  .bar svg { display: block; flex: none; width: 15px; height: 15px; stroke-width: 1.8; }
  .bar .grow { flex: 1; }
  .bar.top { position: absolute; top: 0; height: 40px; padding: 0 16px; border: 0; background: none; color: #dde2e9; font-size: 12.5px; font-weight: 400; gap: 18px; }
  .bar.top span { display: flex; align-items: center; gap: 6px; }
  .bar.menu { left: 0; } .bar.right { right: 0; }
  .bar.files { grid-area: 2 / 1; background: #f4f5f6; padding-left: 12px; }
  .bar.source { grid-area: 2 / 2; border-right: 6px solid #e7e9ee; }
  .bar.pdf { grid-area: 2 / 3; padding: 0 12px 0 10px; }
  .kind { display: flex; margin-right: 2px; padding: 2px; border-radius: 12px; background: #eceff2; font-size: 11.5px; line-height: 18px; }
  .kind span { padding: 0 9px; border-radius: 10px; }
  .kind span:first-child { background: #fff; color: #1b222c; font-weight: 500; box-shadow: 0 1px 2px #1b222c2e; }
  .cut { width: 1px; height: 16px; background: #dfe3e8; }
  .again { display: flex; align-items: center; height: 24px; padding-left: 13px; border-radius: 12px; background: #098842; color: #fff; font-size: 12.5px; font-weight: 600; }
  .again i { width: 1px; height: 24px; margin: 0 6px 0 11px; background: #ffffff59; }
  .again svg { width: 13px; height: 13px; margin-right: 9px; stroke-width: 2.2; }
  .bar .size { display: flex; align-items: center; gap: 4px; font-size: 12px; } .size svg { width: 12px; height: 12px; }

  #tree { grid-area: 3 / 1; padding: 6px 0; overflow: hidden; }
  #tree ul { padding: 0; }
  #tree li { line-height: 26px; }
  #tree .entity { padding: 0 6px 0 8px; } #tree ul ul .entity { padding-left: 21px; }
  .file-tree-entity-details { align-items: center; gap: 4px !important; }
  .folder-expand-collapse-button { width: 11px; text-align: center; font-size: 11px; color: #677283; }
  [data-file-type=doc] > .entity-name { padding-left: 15px; }
  #tree ul ul [data-file-type=doc] > .entity-name { padding-left: 11px; }
  .item-name { display: flex; align-items: center; gap: 6px; }
  .item-name::before { content: ''; flex: none; width: 14px; height: 14px; background: currentColor; opacity: .7; -webkit-mask: ${url('file-text')} center / contain no-repeat; }
  [data-file-type=folder] .item-name::before { -webkit-mask-image: ${url('folder')}; }

  #editor { grid-area: 3 / 2; }
  #editor .cm-content { padding: 9px 0; } #editor .cm-line { padding: 0 12px 0 8px; }
  #editor .cm-gutters { background: #fff; color: #a3abb6; } #editor .cm-lineNumbers .cm-gutterElement { padding: 0 6px 0 10px; }
  #editor .cm-selectionBackground { background: #b9d3fb !important; }
  #editor .cm-cursor { border-left: 1.6px solid #1b222c; }
  ::highlight(tex) { color: #8a4b08; }

  #pdf { grid-area: 3 / 3; padding: 14px 14px 0; overflow: hidden; }
  #pdf .page { width: auto; min-height: 1000px; padding: 40px 38px; font: 14.4px/1.44 CM, 'Times New Roman', serif; text-align: justify; hyphens: auto; box-shadow: 0 1px 3px #1b222c33; }
  #pdf h1 { margin: 0 0 26px; font: 21px/1.3 CM, serif; text-align: center; }
  #pdf h2 { margin: 24px 0 9px; font: 700 17px/1.3 CM, serif; text-align: left; } #pdf h2 span { display: inline-block; width: 1.6em; }
  #pdf p { margin: 0; text-indent: 1.5em; } #pdf h2 + p { text-indent: 0; }
  #pdf .ai { color: rgb(0, 0, 255); }
  #pdf ::selection { background: #b9d3fb; }`

const BARS = {
  'top menu': `<span>${icon('menu')}Menu</span>`,
  'top right': `<span>${icon('user-plus')}Share</span><span>${icon('history')}History</span><span>${icon('columns-2')}Layout</span>`,
  files: icon('file-plus') + icon('folder-plus') + icon('upload'),
  source: `<span class="kind"><span>Code Editor</span><span>Visual Editor</span></span>${icon('undo-2')}${icon('redo-2')}<span class="cut"></span>${icon('bold')}${icon('italic')}${icon('sigma')}${icon('link')}${icon('list')}<span class="grow"></span>${icon('search')}`,
  pdf: `<span class="again">Recompile<i></i>${icon('chevron-down')}</span>${icon('scroll-text')}${icon('download')}<span class="grow"></span><span class="size">100%${icon('chevron-down')}</span>`
}

/** It is there before the editor comes. more: a style for one picture. */
const dress = more => p => p.evaluateOnNewDocument((style, bars) => {
  addEventListener('DOMContentLoaded', () => {
    if (!document.querySelector('#editor')) return
    document.documentElement.lang = 'en'
    document.querySelector('header').firstChild.data = 'How paper planes fly'
    document.head.append(Object.assign(document.createElement('style'), { textContent: style }))
    for (const [name, html] of Object.entries(bars)) (name.startsWith('top') ? document.querySelector('header') : document.body).append(Object.assign(document.createElement('div'), { className: 'bar ' + name, innerHTML: html }))
    // The commands have a colour of their own, as in any editor for LaTeX.
    const paint = () => {
      const all = []
      const walk = document.createTreeWalker(document.querySelector('#editor'), NodeFilter.SHOW_TEXT)
      for (let n; (n = walk.nextNode());) if (n.parentElement.closest('.cm-line')) for (const m of n.data.matchAll(/\\[A-Za-z]+/g)) { const r = new Range(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length); all.push(r) }
      CSS.highlights.set('tex', new Highlight(...all))
    }
    new MutationObserver(paint).observe(document.querySelector('#editor'), { childList: true, characterData: true, subtree: true })
  })
}, DRESS + (more || ''), BARS)

/** The paper in the page, a chat that answers, and the paper as the program has read it before: it knows that the colour is defined. */
async function scene (name, text, f, { width = 1000, height, scale = 2, style }) {
  const files = paper(text)
  await desk('readme ' + name, async h => {
    const copy = path.join(h.data, 'overleaf', PROJECT)
    for (const [n, s] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(copy, n)), { recursive: true }); fs.writeFileSync(path.join(copy, n), s) }
    h.l = listener(h.data, ['--overleaf', PROJECT, '--name', 'paper planes', '--model', 'Opus 5.6 max'])
    /** Overleaf has compiled it. */
    h.compiles = async () => { const html = compiled(await h.p.evaluate(() => window.FILES)); await h.p.evaluate(html => { document.querySelector('#pdf .page').innerHTML = html }, html) }
    await h.compiles()
    await h.p.evaluate(() => document.fonts.ready.then(() => true))
    await h.p.evaluate(() => window.view.requestMeasure())
    await f(h)
  // Without these the frame has a process of its own, and at a scale of its own it is not sharp.
  }, { files, listen: false, gpt: true, direct: true, scale, width, height, first: dress(style), at: { open: OPEN, args: ['--disable-site-isolation-trials', '--disable-features=IsolateOrigins,site-per-process'] } })
}

/** All letters are there, and the cursor in the box is just not to be seen. lit: new words have come, and their light has gone out. */
const calm = async (h, lit) => {
  const light = () => h.p.evaluate(() => !!document.querySelector('#ask-claude').shadowRoot.querySelector('i'))
  if (lit) { await until(light, 'the light on the new words'); await until(async () => !await light(), 'no light any more') }
  await h.box(() => { document.querySelector('textarea').style.caretColor = 'transparent'; return document.fonts.ready.then(() => true) })
  await pause(300)
}

/** He pulls the box by its head until its left upper corner is there. */
async function pull (h, x, y) {
  const r = await h.p.evaluate(() => { const r = document.querySelector('#ask-claude').shadowRoot.querySelector('iframe').getBoundingClientRect(); return { x: r.left, y: r.top } })
  await h.p.mouse.move(r.x + 60, r.y + 18)
  await h.p.mouse.down()
  await h.p.mouse.move(x + 60, y + 18, { steps: 6 })
  await h.p.mouse.up()
}

/** A page of our own as a picture: white, and as big as what stands in it. */
async function draw (b, name, html, { scale = 2, width }) {
  const p = await b.newPage()
  await p.setViewport({ width, height: 800, deviceScaleFactor: scale })
  await p.setContent(`<!doctype html><meta charset="utf-8"><style>${CM} * { box-sizing: border-box; } body { margin: 0; background: #fff; font: 13.5px/1.5 ${SANS}; color: #1b222c; }</style>${html}`)
  await p.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].map(x => x.decode())]).then(() => true))
  const height = await p.evaluate(() => Math.ceil(document.body.getBoundingClientRect().height))
  await p.screenshot({ path: out(name), clip: { x: 0, y: 0, width, height } })
  await p.close()
}
const shown = (png, width) => `<img src="data:image/png;base64,${Buffer.from(png).toString('base64')}" style="display:block;width:${width}px;border-radius:11px;box-shadow:0 0 0 1px #cfd5db">`

// ---- the pictures ----------------------------------------------------------------------------------------------------------------------------

test('text.png: words in the source, and a change', async () => {
  await scene('text', intro(ABOUT, WORDS + ' ' + HELPS), async h => {
    await h.drag(WORDS)
    await h.press('beside')
    await h.sees('Opus 5.6 max')
    await h.asks('This is wordy. Can you say it in one short sentence?')
    const { id } = await h.asked(1)
    await h.say([id, '--model', 'Opus 5.6 max'], 'The same claim in half the words:\n=== selected\n' + NEW + '\n')
    await h.sees('Keep')
    await until(async () => (await h.raw()).includes(NEW.replace('In most', '\\ai{In most}')), 'the new words, with their colour')
    await h.compiles()
    await calm(h, true)
    // Below the new words, so that both are to be seen.
    const at = await h.p.evaluate(last => { const v = window.view; return { x: document.querySelector('#editor').getBoundingClientRect().left, y: v.coordsAtPos(v.state.doc.toString().indexOf(last)).bottom } }, HELPS)
    await pull(h, at.x + 24, at.y + 14)
    await h.p.mouse.move(3, 400)
    await pause(300)
    const png = await h.p.screenshot()
    await draw(h.b, 'text.png', `<div style="padding:16px">${shown(png, 1000)}</div>`, { width: 1032 })
  }, { height: 624 })
})

// Above, the two places where words can be selected; below, the whole window after the answer.
test('ask.png: words selected in the source or in the PDF, and the change', async () => {
  const [SOURCE, PDF, TOP] = [500, 480, 286]
  const style = `body { --files: 0px; --pdf: ${PDF}px; } #tree, .bar.files { display: none; }
    #pdf .page { padding: 22px 38px; } #pdf h1 { margin-bottom: 14px; } #pdf p + h2 { margin-top: 50px; } #editor .cm-content { padding-top: 14px; }`
  await scene('ask', intro(ABOUT, NEW), async h => {
    /** The pointer on the button beside the words, and this part of the window. */
    const pointed = async clip => {
      const b = await until(() => h.button('beside'), 'the button')
      const at = { x: b.x + b.w - 17, y: b.y + b.h - 6 }
      await h.p.mouse.move(at.x, at.y, { steps: 3 })
      await h.p.evaluate(({ x, y }) => {
        const m = Object.assign(document.createElement('div'), { id: 'mouse', innerHTML: '<svg width="22" height="28" viewBox="0 0 22 28" style="display:block;filter:drop-shadow(0 1px 1.5px #0006)"><path d="M2 2v18.2l4.3-4.1 2.9 6.8 3.3-1.4-2.9-6.6h6z" fill="#111" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>' })
        m.style.cssText = `position:fixed;z-index:2000;left:${x - 2}px;top:${y - 2}px;pointer-events:none`
        document.documentElement.append(m)
      }, at)
      await pause(200)
      const png = await h.p.screenshot({ clip })
      await h.p.evaluate(() => document.querySelector('#mouse').remove())
      return png
    }

    await h.drag(NEW)
    const source = await pointed({ x: 0, y: 40, width: SOURCE, height: TOP })
    await h.p.evaluate(() => { const v = window.view; v.dispatch({ selection: { anchor: 0 } }); v.contentDOM.blur() })

    // He drags the mouse over the same sentence in the PDF.
    const [a, z] = await h.p.evaluate(words => {
      const n = [...document.querySelectorAll('#pdf .page p')].find(p => p.textContent.includes(words)).firstChild
      const r = new Range()
      r.setStart(n, n.data.indexOf(words))
      r.setEnd(n, n.data.indexOf(words) + words.length)
      const all = [...r.getClientRects()].filter(r => r.width > 1)
      return [all[0], all.at(-1)].map(r => ({ left: r.left, right: r.right, y: (r.top + r.bottom) / 2 }))
    }, NEW)
    await h.p.mouse.move(a.left + 0.5, a.y)
    await h.p.mouse.down()
    await h.p.mouse.move((a.left + z.right) / 2, z.y, { steps: 4 })
    await h.p.mouse.move(z.right - 0.5, z.y, { steps: 3 })
    await h.p.mouse.up()
    assert.equal(await h.p.evaluate(() => String(getSelection()).trim()), NEW)
    const pdf = await pointed({ x: SOURCE, y: 40, width: PDF, height: TOP })

    await h.press('beside')
    await h.sees('Opus 5.6 max')
    await h.asks('Say why, in a few words.')
    const { id } = await h.asked(1)
    await h.say([id, '--model', 'Opus 5.6 max'], `=== change ${OPEN}\n<<<<<<<\n${NEW}\n=======\n${NEW.replace(/\.$/, REASON + '.')}\n>>>>>>>\n`)
    await h.sees('Keep')
    await until(async () => (await h.raw()).includes(`\\ai{${REASON}}`), 'the new words, with their colour')
    // Overleaf compiles it again, and the new words stand in the PDF.
    await h.compiles()
    await calm(h, true)
    // The box below the words in the source, so that the new words are to be seen on both sides.
    const y = await h.p.evaluate(() => { const v = window.view; return v.coordsAtPos(v.state.doc.length - 1).bottom })
    await pull(h, 40, y + 14)
    await h.p.mouse.move(SOURCE + 3, 90)
    await pause(300)
    const end = await h.p.evaluate(() => document.querySelector('#ask-claude').shadowRoot.querySelector('iframe').getBoundingClientRect().bottom)
    const all = await h.p.screenshot({ clip: { x: 0, y: 40, width: SOURCE + PDF, height: Math.round(end + 16 - 40) } })

    const n = i => `<span class="n">${i}</span>`
    await draw(h.b, 'ask.png', `<style>
      body { font-size: 17px; font-weight: 600; }
      .all { padding: 16px; } .two { display: grid; grid-template-columns: ${SOURCE}px ${PDF}px; gap: 0 20px; margin-bottom: 26px; }
      .say { display: flex; align-items: center; gap: 10px; height: 26px; margin-bottom: 11px; }
      .n { width: 26px; height: 26px; border-radius: 50%; background: #1b222c; color: #fff; font-size: 14px; line-height: 26px; text-align: center; }
    </style><div class="all"><div class="two">
      <div><div class="say">${n(1)}Select words in the LaTeX source</div>${shown(source, SOURCE)}</div><div><div class="say">or in the PDF, and press Ask AI</div>${shown(pdf, PDF)}</div></div>
      <div class="say">${n(2)}Say what you want: the new words come into your paper, in blue</div>${shown(all, SOURCE + PDF + 20)}</div>`, { width: SOURCE + PDF + 52 })
  }, { width: SOURCE + PDF, height: 620, style })
})

// Only the source, as a card on white, and beside it two signs that say who writes where.
const [CARD, SIGNS] = [{ x: 16, y: 16, w: 520, h: 296 }, 552]
const TOGETHER = `
  body { display: block; height: auto; background: #fff; }
  header, #tree, #pdf, .bar.files, .bar.pdf { display: none; }
  .bar.source, #editor { position: fixed; left: ${CARD.x}px; width: ${CARD.w}px; box-sizing: border-box; border: 1px solid #cfd5db; }
  .bar.source { top: ${CARD.y}px; height: 36px; border-bottom-color: #e4e7eb; border-radius: 11px 11px 0 0; }
  #editor { top: ${CARD.y + 36}px; height: ${CARD.h - 36}px; border-top: 0; border-radius: 0 0 11px 11px; }
  .sign { position: fixed; z-index: 2000; left: ${SIGNS}px; height: 28px; margin-top: -14px; padding: 0 11px; border-radius: 8px; background: #1b222c; color: #fff; font: 600 12.5px/28px ${SANS}; white-space: nowrap; }
  .wire { position: fixed; z-index: 1999; height: 1px; background: #1b222c; }
  .wire::before { content: ''; position: absolute; left: -3px; top: -2px; width: 5px; height: 5px; border-radius: 50%; background: #1b222c; }`

test('together.gif and together.png: both write in the same file at the same time', async () => {
  const OLD = 'The reason may be that the weight of the clip is at the front of the plane.'
  const FRESH = 'The clip moves the center of mass forward, so the plane does not stall.'
  const HIS = 'Each plane is thrown ten times by the same hand.'
  await scene('together', intro(ABOUT, NEW + ' ' + OLD, ''), async h => {
    const film = path.join(h.dir, 'film')
    fs.mkdirSync(film)
    let n = 0
    const clip = { x: 0, y: 0, width: 720, height: CARD.h + 32 }
    const frame = async (times = 1) => { const png = await h.p.screenshot({ clip }); for (let i = 0; i < times; i++) fs.writeFileSync(path.join(film, `${String(n++).padStart(4, '0')}.png`), png); return png }
    /** The signs stand beside the lines that they are about. */
    const signs = () => h.p.evaluate((fresh, x) => {
      const v = window.view
      const sign = (name, text, at) => {
        const [s, w] = ['sign', 'wire'].map(k => document.getElementById(k + name) || document.body.appendChild(Object.assign(document.createElement('div'), { id: k + name, className: k })))
        s.textContent = text
        s.style.top = w.style.top = Math.round((at.top + at.bottom) / 2) + 'px'
        w.style.left = at.right + 8 + 'px'
        w.style.width = x - at.right - 8 + 'px'
      }
      const c = v.coordsAtPos(v.state.selection.main.head)
      sign('his', 'You are typing here', c)
      const i = v.state.doc.toString().indexOf(fresh)
      if (i < 0) return { y: c.top, there: false }
      const r = new Range()
      const [a, z] = [v.domAtPos(i), v.domAtPos(i + fresh.length)]
      r.setStart(a.node, a.offset)
      r.setEnd(z.node, z.offset)
      const all = [...r.getClientRects()].filter(r => r.width > 1)
      sign('ai', 'The AI’s new words', all.reduce((a, b) => b.right > a.right + 1 ? b : a))
      return { y: c.top, there: true }
    }, FRESH, SIGNS)

    // He asks, closes the box, and goes on writing two lines below.
    await h.drag(OLD)
    await h.press('beside')
    await h.asks('Say this more precisely.')
    const { id } = await h.asked(1)
    await h.p.keyboard.press('Escape')
    await until(async () => !await h.shown(), 'the box is closed')
    const end = await h.p.evaluate(() => { const v = window.view; const c = v.coordsAtPos(v.state.doc.length - 1); return [c.left + 40, (c.top + c.bottom) / 2] })
    await h.p.mouse.click(...end)
    await h.p.mouse.move(700, 4)
    await until(async () => (await h.button('corner')).text === 'Working', 'the corner')
    const { y } = await signs()
    await frame(5)
    let answer
    let came = null
    let still
    for (const [i, c] of [...HIS].entries()) {
      if (i === 13) answer = h.say([id, '--model', 'Opus 5.6 max'], '=== selected\n' + FRESH + '\n')
      await h.p.keyboard.type(c)
      const now = await signs()
      assert.equal(now.y, y, 'his line stays where it is')
      if (now.there) came ??= i
      const png = await frame()
      if (i === HIS.length - 9) still = png
    }
    await answer
    assert.ok(came > 13 && came < HIS.length - 12, `the new words came while he was writing: with letter ${came}`)
    assert.equal(await h.raw(), intro(ABOUT, NEW + ' \\ai{' + FRESH + '}', HIS))
    for (let i = 0; i < 22; i++) await frame()
    fs.writeFileSync(out('together.png'), still)
    if (!FFMPEG) { console.log('Without ffmpeg there is no together.gif.'); return }
    // Ten letters a second. Half as big as the pictures: each point is made of four, so the letters stay sharp.
    execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-framerate', '10', '-i', path.join(film, '%04d.png'), '-filter_complex', 'scale=900:-1:flags=area,split[a][b];[a]palettegen=max_colors=200:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle', '-loop', '0', out('together.gif')])
  }, { width: 720, height: CARD.h + 32, scale: 2.5, style: TOGETHER })
})

test('projects.png: each paper has its own AI', async () => {
  // The button as it is in the extension.
  const box = fs.readFileSync(path.join(TOOL, 'extension', 'box.js'), 'utf8')
  const [, look] = /root\.innerHTML = `<style>([^]*?)<\/style>/.exec(box)
  const [, star] = /const star = '(<svg[^]*?<\/svg>)'/.exec(box)
  const button = `<div class="ask"><template shadowrootmode="open"><style>${look} button { position: static; }</style><button type="button" class="beside" tabindex="-1">${star}Ask AI</button></template></div>`
  const rows = [
    ['How paper planes fly', 'paper planes · Opus 5.6 max', true, [130, 78, 52]],
    ['Bridges made of paper', 'bridges · GPT 6.3 Astra max', true, [96, 70, 74]],
    // As the box calls it; a pile, because each question gets a new one.
    ['A short history of kites', 'New chat · Opus 5.6 max', false, [112, 74, 40]]
  ]
  const b = await chrome({ width: 1000, height: 800, scale: 2 })
  try {
    await draw(b, 'projects.png', `<style>
      .all { position: relative; z-index: 0; display: grid; gap: 28px; padding: 16px 16px 30px; }
      .row { display: grid; grid-template-columns: 300px 1fr 360px; height: 122px; }
      .paper, .chat { border: 1px solid #cfd5db; border-radius: 11px; background: #fff; box-shadow: 0 1px 3px rgba(20,30,45,.14); }
      .paper { padding: 19px 34px 0; }
      .paper h1 { margin: 0 0 15px; font: 19px/1.2 CM, serif; text-align: center; white-space: nowrap; }
      .paper i, .talk i { display: block; height: 5px; margin-bottom: 8px; border-radius: 3px; background: #e4e7eb; }
      .line { position: relative; display: flex; align-items: center; justify-content: center; }
      .line::before { content: ''; position: absolute; left: 0; right: 0; top: calc(50% - 1px); height: 2px; background: #8cc5a2; }
      .ask { position: relative; zoom: 1.2; }
      .chat { position: relative; }
      .pile::before, .pile::after { content: ''; position: absolute; z-index: -1; left: 9px; right: 9px; bottom: -7px; height: 40px; border: 1px solid #cfd5db; border-radius: 11px; background: #fff; }
      .pile::after { z-index: -2; left: 19px; right: 19px; bottom: -13px; }
      .name { display: flex; align-items: center; gap: 9px; height: 44px; padding: 0 16px; border-bottom: 1px solid #e4e7eb; font-size: 16px; white-space: nowrap; }
      .name b { width: 9px; height: 9px; border-radius: 50%; background: #098842; }
      .talk { padding: 12px 16px; }
      .talk i:first-child { height: 17px; margin: 0 0 11px auto; border-radius: 9px; background: #e9f3ed; }
    </style><div class="all">${rows.map(([paper, chat, on, [his, ...lines]]) => `<div class="row">
      <div class="paper"><h1>${paper}</h1><i></i><i></i><i></i><i style="width:62%"></i></div>
      <div class="line">${button}</div>
      <div class="chat${on ? '' : ' pile'}"><div class="name">${on ? '<b></b>' : ''}${chat}</div><div class="talk"><i style="width:${his}px"></i>${lines.map(w => `<i style="width:${w}%"></i>`).join('')}</div></div>
    </div>`).join('')}</div>`, { width: 1000 })
  } finally { await b.end() }
})
