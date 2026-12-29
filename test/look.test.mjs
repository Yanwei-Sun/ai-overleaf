// Everything that the box in Overleaf can show, light and dark, as pictures for looking at. The conversations are made up:
// a small server in this file stands in for the program, so each state is there at once and stays as long as it is needed.
// The extension, the page in the box, and the page that is built like Overleaf's are the ones of the other tests.
//
//   node --test --test-name-pattern="light" test/look.test.mjs      (light, dark, small; each under a minute)
//
// The pictures: sandbox/test tmp & more/pictures/look/. LOOK=<name> puts them into look-<name>/ instead, to compare.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import https from 'node:https'
import path from 'node:path'
import { TOOL, chrome, picture, wait as pause } from './page-lib.mjs'
import { certificate } from './online-lib.mjs'
import { overleaf } from './lib/overleaf-page.mjs'
import { extension, version } from '../server/extension.js'
import { AI } from '../shared/tint.js'

const LONG = 'It is worth noting that the second one is better in many cases, but not in all of the cases.'
const THEOREM = 'Suppose that $F$ has an increasing hazard rate. Then the optimal menu consists of a mint tea $\\beta(\\theta)$ and a roasted apple $\\alpha(\\theta)$ which are offered to a guest of type $\\theta$, where the apple is increasing in the type and the mint tea is decreasing in the type, as it is shown in \\Cref{fig:menu}. In addition to this, the revenue of the farmer is strictly higher than under the best summer-time price whenever the support of $\\theta$ is not a singleton~\\citep{myerson1981optimal}.'
const MAIN = `\\documentclass{article}
\\begin{document}
\\section{Introduction}\\label{sec:intro}
Farmers price each task that an uncle completes. The guest pays a mint tea and a roasted apple. The apple is paid only if the task succeeds.

We compare two formats: the summer-time price and the cold-winter-day price. ${LONG}

\\begin{theorem}\\label{thm:menu}
${THEOREM}
\\end{theorem}
\\input{sections/model}
\\end{document}
`
const FILES = { 'appendix/proofs/lemma.tex': '\\begin{lemma}\nThe menu is optimal.\n\\end{lemma}\n', 'sections/model.tex': '\\section{Model}\nA farmer offers a menu to a guest. The farmer cannot see the type.\n', 'main.tex': MAIN }
const until = async (f, what, ms = 15000) => { const t0 = Date.now(); for (;;) { let r; try { r = await f() } catch {} if (r) return r; if (Date.now() - t0 > ms) throw new Error('waited for: ' + what); await pause(25) } }

// ---- the stand-in for the program --------------------------------------------------------------------------------------------

const HERE = { name: 'Claude', model: 'Opus 5.6 max', known: true, on: true, lost: false, other: 'Opus 5.6 max' }
const AWAY = { ...HERE, on: false, lost: true }
/** With two AIs. ai: the one that is chosen; opus, gpt: how it is with each of them. */
const TWO = (ai, { opus = {}, gpt = {} } = {}) => {
  const ais = [{ id: 'opus', ...HERE, ...opus }, { id: 'gpt', name: 'Codex', model: 'GPT 6.3 Astra max', known: true, on: true, lost: false, other: 'GPT 6.3 Astra max', ...gpt }]
  const { id, ...is } = ais.find(a => a.id === ai)
  return { ...is, ai, ais }
}
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.woff2': 'font/woff2' }

/** What the page asks for is answered from s.threads and s.agent. cut: nobody can reach it; hold: a question is on its way for ever. */
async function program () {
  const s = { v: 1, threads: [], agent: HERE, newest: version, cut: false, hold: false }
  let polls = []
  const of = (ids, f) => { for (const t of s.threads) for (const m of t.messages) for (const c of m.changes || []) if (ids.includes(c.id)) f(c); s.set({}); return null }
  const can = {
    async wait ({ v }) { while (v === s.v) await new Promise(resolve => polls.push(resolve)); return { v: s.v, all: true, threads: s.threads, removed: [], agent: s.agent, name: 'Morgan', guide: '~/.claude/skills/overleaf-ask-claude/SKILL.md', computer: 'Morgan’s Mac mini', newest: s.newest, color: AI.rgb } },
    was: () => MAIN,
    paint: () => ({ on: true, line: [] }),
    async claim ({ changes }) { while (s.hold) await pause(50); return { mine: changes, wait: 0, paint: {} } },
    choose: ({ ai }) => { s.set({ agent: TWO(ai, s.two) }); return s.v },
    async send ({ key, text, thread, where, file, line, selection, at }) {
      while (s.hold) await pause(50)
      const m = { role: 'user', id: 'm' + key, key, text, t: Date.now(), state: 'sent', where, file, line, selection, at }
      const t = s.threads.find(t => t.id === thread)
      s.set({ threads: t ? s.threads.map(x => x === t ? { ...t, messages: [...t.messages, m] } : x) : [{ id: 't' + key, t: m.t, read: m.t, messages: [m] }, ...s.threads] })
      return { thread: t?.id || 't' + key, id: m.id, base: 'was' }
    },
    used: ({ change, on, error, hold, ai }) => of([change], c => { if (hold) c.auto = false; else if (!error) Object.assign(c, on ? { used: Date.now(), kept: null, ai } : { used: null, kept: undefined, ai: undefined }) }),
    keep: ({ changes }) => of(changes, c => { c.kept = Date.now() }),
    read: ({ thread }) => { const t = s.threads.find(t => t.id === thread); if (t) { t.read = Date.now(); s.set({}) } return null }
  }
  const server = https.createServer(certificate(), async (q, r) => {
    const p = new URL(q.url, 'https://papers.test').pathname
    const file = f => { r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', ...(p === '/ask' ? { 'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:" } : {}) }); fs.createReadStream(f).pipe(r) }
    if (p === '/ask') return file(path.join(TOOL, 'dist', 'overleaf.html'))
    if (p.startsWith('/assets/')) return file(path.join(TOOL, 'dist', p.slice(8)))
    let body = ''
    for await (const d of q) body += d
    const result = await can[p.slice(5)]?.(JSON.parse(body || '{}')) ?? null
    r.writeHead(200, { 'Content-Type': 'application/json' })
    r.end(JSON.stringify({ result }))
  })
  const socks = new Set()
  server.on('connection', c => { if (s.cut) { c.destroy(); return } socks.add(c); c.on('error', () => {}); c.on('close', () => socks.delete(c)) })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return Object.assign(s, {
    address: 'https://papers.test:' + server.address().port,
    set (o) { Object.assign(s, o); s.v++; const p = polls; polls = []; for (const f of p) f() },
    away (on = true) { s.cut = on; if (on) for (const c of socks) c.destroy() },
    close: () => new Promise(resolve => { s.hold = false; server.close(resolve); server.closeAllConnections() })
  })
}

// ---- what is said ----------------------------------------------------------------------------------------------------------------

let count = 0
const file = p => ({ id: 'f' + String(Object.keys(FILES).indexOf(p)).padStart(23, '0'), name: p.split('/').at(-1), path: p })
const change = (old, fresh, { here = false, in: p = 'main.tex', used = null, ...is } = {}) => ({ id: 'c' + ++count, file: file(p), ...(here ? { here } : {}), old, new: fresh, at: FILES[p].indexOf(old), base: p === 'main.tex' ? 'was' : null, used, ...is })
/** It stands in the paper, and he has not checked it. */
const IN = { used: 1, kept: null, ai: true }
const his = (text, o = {}) => ({ role: 'user', id: 'm' + ++count, text, t: Date.now(), state: 'done', where: 'source', file: file('main.tex'), line: 6, selection: LONG, at: MAIN.indexOf(LONG), ...o })
const ai = (text, changes = [], o = {}) => ({ role: 'ai', id: 'a' + ++count, name: 'Claude', session: true, text, changes, t: Date.now(), ...o })
const talk = (id, ...messages) => ({ id, t: messages[0].t, read: Date.now(), messages })

const SHORTER = 'The second is better in many cases, but not in all.'
const THEOREM2 = 'Suppose that $F$ has an increasing hazard rate. The optimal menu then offers a guest of type $\\theta$ a mint tea $\\beta(\\theta)$ and a roasted apple $\\alpha(\\theta)$; the apple increases in the type and the mint tea decreases (\\Cref{fig:menu}). Moreover, the revenue of the farmer is strictly higher than under the best summer-time price whenever the support of $\\theta$ is not a singleton~\\citep{myerson1981optimal}.'
const EXPLAINED = `The apple shares the risk of failure. With a summer-time price the guest pays \`p\` for every try, also when the task fails; with cold-winter-day only when it succeeds.

For a guest of type $\\theta$ the revenue is
$$R(\\theta)=\\beta(\\theta)+\\alpha(\\theta)\\,q(\\theta)-c\\,\\mathbb{E}[N\\mid\\theta].$$
Three things follow from it:

- The apple $\\alpha(\\theta)$ **increases** in the type, because a task that succeeds is worth more to a high type.
- The mint tea falls by as much as the apple rises, so that nobody wants the menu entry of a neighbour.
- At $\\bar\\theta$ there is no distortion.

In the text you can write it with one macro:
\`\`\`latex
\\newcommand{\\rev}[1]{\\beta(#1)+\\alpha(#1)\\,q(#1)}
R(\\theta)=\\rev{\\theta}-c\\,\\E[N\\mid\\theta]
\`\`\`
The proof of \\Cref{thm:menu} uses only the first two.`
const WIDE = `The program of the farmer, with the constraints for all types:
$$\\max_{\\alpha(\\cdot),\\,\\beta(\\cdot)}\\;\\int_{\\underline\\theta}^{\\bar\\theta}\\Bigl(\\beta(\\theta)+\\alpha(\\theta)\\,q(\\theta)-c\\,\\mathbb{E}[N\\mid\\theta]\\Bigr)\\,dF(\\theta)\\quad\\text{s.t.}\\quad U(\\theta)\\ge U(\\hat\\theta\\mid\\theta)$$
1. The first constraint binds only for the lowest type.
2. All others follow from the monotone apple.`
const NEW = 'A menu does more than a single price. The farmer offers every guest the same list, and each entry has two parts: a tea that is due at once and a apple that is due only for a harvest. A guest who expects many failures takes an entry with a high apple and a low tea, because then most of the risk stays with the farmer. A guest who expects few failures takes the opposite. In this way the choice itself tells the farmer what no contract could ask for directly, and \\Cref{thm:menu} says how far the farmer has to bend the prices for that.'
const PARAGRAPHS = `

The farmer chooses the menu that brings the highest expected revenue:
\\begin{equation}\\label{eq:program}
  \\max_{\\alpha,\\beta}\\ \\E\\bigl[\\beta(\\theta)+\\alpha(\\theta)\\,q(\\theta)\\bigr].
\\end{equation}

Every type takes the entry that is meant for it.
`
const QUESTIONS = ['Make it shorter.', 'is this true for all distributions F, or only for those with an increasing hazard rate as in the theorem?', 'Fix the English.', 'explain the second step', '这句话是什么意思？', 'what does "singleton" mean here?', 'write one sentence about risk neutral guests', 'Explain this.', 'does this contradict the lemma in the appendix', 'Make it shorter.', 'say this without "it is worth noting"', 'Which paper shows this first?', 'Fix the English.', 'is the notation the same as in the model section?', 'turn this into a table']
const list = (n, fresh = -1) => QUESTIONS.slice(0, n).map((q, i) => { const t = Date.now() - [0.3, 7, 48, 190, 400, 600, 1500, 1800, 2900, 3100, 4400, 5900, 7300, 8800, 9900][i] * 6e4; return { id: 'q' + i, t, read: i === fresh ? t - 1 : t, messages: [his(q, { t, file: file(i % 5 === 3 ? 'appendix/proofs/lemma.tex' : 'main.tex') }), ai('Yes.', [], { t })] } })

// ---- the windows ------------------------------------------------------------------------------------------------------------------

const folder = path.join(path.dirname(picture('x')), 'look' + (process.env.LOOK ? '-' + process.env.LOOK : ''))

/**
 * Overleaf's page with the extension, and the box beside the words. only: nothing of Overleaf but the editor. A frame of
 * another address is drawn sharp at scale 2 only if it has no process of its own.
 */
async function desk (name, f, { dark = false, width = 1000, height = 860, only = false } = {}) {
  fs.mkdirSync(folder, { recursive: true })
  const s = await program()
  const o = await overleaf(FILES, { at: { dark } })
  const dir = path.join(TOOL, 'sandbox', 'test tmp & more', 'look ' + name)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  for (const x of extension({ address: s.address, key: 'made-up' })) fs.writeFileSync(path.join(dir, x.name), x.data)
  let b
  try {
    b = await chrome({ width, height, scale: 2, extension: dir, bars: true, args: ['--host-resolver-rules=MAP papers.test 127.0.0.1, MAP www.overleaf.com:443 127.0.0.1:' + o.port, '--ignore-certificate-errors', '--disable-site-isolation-trials', '--disable-features=IsolateOrigins,site-per-process'] })
    const p = await b.newPage()
    const problems = []
    const wrong = []
    p.on('pageerror', e => problems.push(String(e.stack || e)))
    const part = w => p.evaluate(w => { const x = document.querySelector('#ask-claude')?.shadowRoot.querySelector(w); if (!x || x.hidden || x.classList.contains('away')) return null; const r = x.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height, text: x.textContent } }, w)
    const h = {
      p, s, o, part, wrong,
      box: async (f, ...a) => p.frames().find(f => f.url().endsWith('/ask')).evaluate(f, ...a),
      seen: () => h.box(() => document.body.innerText),
      sees: text => until(async () => (await h.seen()).includes(text), `"${text}" in the box`).catch(async e => { throw new Error(`${e.message}\nThere is:\n${await h.seen()}`) }),
      /** Presses a button by its name. */
      click: async (text, nth = 0) => { await until(() => h.box((t, n) => { const x = [...document.querySelectorAll('button')].filter(x => (x.textContent.trim() || x.getAttribute('aria-label')) === t)[n]; x?.click(); return !!x }, text, nth), `the button "${text}"`) },
      select: words => p.evaluate(w => { const v = window.view; const i = w ? v.state.doc.toString().indexOf(w) : 0; v.focus(); v.dispatch({ selection: { anchor: i, head: i + w.length } }) }, words),
      open: async words => { await h.select(words); const which = words ? '.beside' : '.corner'; const r = await until(() => part(which), which); await p.mouse.click(r.x + r.width / 2, r.y + r.height / 2); await until(() => part('iframe'), 'the box'); await p.mouse.move(2, 2) },
      type: text => p.keyboard.type(text),
      clear: async () => { await h.box(() => document.querySelector('textarea').select()); await p.keyboard.press('Backspace') },
      /** The conversation is now this one. */
      say: (...messages) => s.set({ threads: [talk(s.threads[0]?.id || 't', ...messages), ...list(3)] }),
      /** A picture of the box with a little around it; all: of the whole window; of: of another part. */
      shot: async (name, { all = false, of = 'iframe', around = 16 } = {}) => {
        await h.box(() => document.fonts.ready.then(() => true)).catch(() => {})
        let was = null
        const r = await until(async () => { const r = await part(of); const same = JSON.stringify(r) === was; was = JSON.stringify(r); await pause(60); return same && r }, name + ' stands still')
        const x = Math.max(0, r.x - around)
        const y = Math.max(0, r.y - around)
        await p.screenshot({ captureBeyondViewport: false, path: path.join(folder, `${dark ? 'dark' : 'light'} ${name}.png`), ...(all ? {} : { clip: { x, y, width: Math.min(width, r.x + r.width + around) - x, height: Math.min(height, r.y + r.height + around) - y } }) })
        if (of === 'iframe') for (const x of await h.box(WRONG)) wrong.push(name + ': ' + x)
      }
    }
    await p.goto(o.url)
    if (only) await p.addStyleTag({ content: 'body { grid-template: 40px 1fr / 1fr !important } #tree, #pdf { display: none } #editor { border: 0 !important }' })
    await until(() => part('.corner'), 'the button in the corner')
    await until(() => h.box(() => !!document.querySelector('textarea')), 'the box')
    await f(h)
    assert.deepEqual(problems, [])
    assert.deepEqual(wrong, [], 'all pictures are there, but this can hardly be read or does not fit')
  } finally { await b?.end(); await o.close(); await s.close(); fs.rmSync(dir, { recursive: true, force: true }) }
}

// Runs in the box: what sticks out at the side, and words that can hardly be read on what lies behind them.
const WRONG = () => {
  const out = []
  if (document.documentElement.scrollWidth > innerWidth) out.push(`the box is ${document.documentElement.scrollWidth} px wide inside, and has ${innerWidth}`)
  const rgb = c => { const m = /^color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)/.exec(c); if (m) return [m[1] * 255, m[2] * 255, m[3] * 255, m[4] === undefined ? 1 : +m[4]]; const x = c.match(/[\d.]+/g).map(Number); return [x[0], x[1], x[2], x[3] ?? 1] }
  const over = ([r, g, b, a], [x, y, z]) => [r * a + x * (1 - a), g * a + y * (1 - a), b * a + z * (1 - a)]
  const light = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  for (const b of document.querySelectorAll('button')) if (b.scrollWidth > b.clientWidth + 1) out.push(`"${b.textContent}" does not fit into its button`)
  const all = []
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (texts.nextNode()) all.push([texts.currentNode.parentElement, texts.currentNode.textContent.trim()])
  const field = document.querySelector('textarea')
  if (field && !field.value) all.push([field, field.placeholder, '::placeholder'])
  for (const [el, words, part] of all) {
    if (!words || !el.getClientRects().length || el.closest('button:disabled') || getComputedStyle(el).visibility === 'hidden') continue
    const up = []
    for (let x = el; x; x = x.parentElement) up.unshift(x)
    let back = [255, 255, 255]
    let see = 1
    for (const x of up) { const s = getComputedStyle(x); back = over(rgb(s.backgroundColor), back); see *= Number(s.opacity) }
    const [r, g, b, a] = rgb(getComputedStyle(el, part).color)
    const [l, m] = [light(over([r, g, b, a * see], back)), light(back)]
    const contrast = (Math.max(l, m) + 0.05) / (Math.min(l, m) + 0.05)
    if (contrast < 4.5) out.push(`"${words.slice(0, 40)}" (${el.tagName.toLowerCase()}.${el.className}): contrast ${contrast.toFixed(2)}`)
  }
  return out
}

/** All states of one conversation after the other. */
async function all (h) {
  const { s } = h
  const text = to => h.p.evaluate(to => { const v = window.view; v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: to } }) }, to)
  /** Somebody else changes the words that it is about. */
  const others = () => h.p.evaluate(() => { const v = window.view; const i = v.state.doc.toString().indexOf('is better in many cases'); v.dispatch({ changes: { from: i, to: i + 23, insert: 'is often better' } }) })
  await h.open(LONG)
  await h.sees('Fix grammar')
  await h.shot('01 words')
  await h.type('Is this true for every distribution of the type, or only for those with an increasing hazard rate as in the theorem below? If it is only for those, say it here in half a sentence, and keep the comparison of the two formats as it is. I do not want a new claim in the introduction.')
  await h.shot('02 long question')
  await h.type(' What I want is only the condition itself, in the words of the theorem. If you think that the introduction should not say it at all, then tell me so, and tell me also where in the paper it would be better; the model section has a paragraph about the distribution of the types, and the first lemma of the appendix uses it too.')
  await h.shot('03 very long question')
  await h.clear()
  s.hold = true
  await h.type('make it shorter')
  await h.p.keyboard.press('Enter')
  await h.sees('Sending')
  await h.shot('04 sending')
  s.hold = false
  await h.sees('Sent')
  await h.shot('05 sent')
  s.set({ agent: AWAY })
  await h.sees('Your question waits')
  await h.shot('06 waits')
  s.set({ agent: HERE })
  h.say(his('make it shorter', { state: 'given', t: Date.now() - 6e4 }))
  await h.sees('The AI is busy')
  await h.shot('07 busy')
  h.say(his('make it shorter', { running: true }))
  await h.sees('Stop')
  await h.shot('08 working')
  h.say(his('is this true for every F?', { state: 'working', doing: 'reading the proof of the theorem in the appendix and the two papers that it cites' }))
  await h.sees('Working: reading')
  await h.shot('09 working, on what')
  h.say(his('make it shorter', { error: 'Stopped.' }))
  await h.sees('Stopped.')
  await h.shot('10 stopped')
  h.say(his('make it shorter', { error: 'You have reached your limit. It resets at 23:10.' }))
  await h.sees('reached your limit')
  await h.shot('11 error')

  h.say(his('is this true for every F?'), ai('No, only with an increasing hazard rate. Without it the menu has to be ironed, and some types get the same apple.'))
  await h.sees('ironed')
  await h.shot('12 short answer')
  h.say(his('Explain this.'), ai(EXPLAINED))
  await until(() => h.box(() => document.querySelectorAll('.answer .katex').length === 4), 'the formulas')
  await h.shot('13 long answer')
  h.say(his('write down the whole program of the farmer, with all constraints, and tell me which of them bind'), ai(WIDE))
  await until(() => h.box(() => document.querySelectorAll('.answer .katex').length === 1), 'the formula')
  await h.shot('14 wide formula')

  const one = change(LONG, SHORTER, { here: true })
  h.say(his('make it shorter'), ai('Shorter, with the same claim:', [one]))
  await h.sees('Replace')
  await h.shot('15 change')
  const width = name => h.box(name => [...document.querySelectorAll('.change button')].find(b => b.textContent === name)?.getBoundingClientRect().width, name)
  const copy = await width('Copy')
  await h.click('Copy')
  if (await until(() => width('Copied'), 'copied') !== copy) h.wrong.push('"Copied" makes the button wider')
  await h.click('Replace')
  await h.sees('Replaced')
  await h.shot('16 used')
  await others()
  await h.click('Undo')
  await h.sees('Undo anyway')
  await h.shot('17 undo, changed since')
  await text(MAIN)
  h.say(his('make it shorter'), ai('Shorter, with the same claim:', [change(LONG, SHORTER, { here: true })]))
  await h.sees('Copy')
  await others()
  await h.click('Replace')
  await h.sees('Replace anyway')
  await h.shot('18 changed since')
  await text(MAIN.slice(0, MAIN.indexOf('Farmers')) + 'Nothing of it is left.\n')
  await h.click('Replace anyway')
  await h.sees('This passage has changed too much since.')
  await h.shot('19 cannot be done')
  await text(MAIN)
  h.say(his('make it shorter', { selection: THEOREM, line: 9 }), ai('', [change(THEOREM, THEOREM2, { here: true })]))
  await h.sees('Moreover')
  await h.shot('20 long change')
  h.say(his('make both shorter', { selection: THEOREM, line: 9 }), ai('', [change(THEOREM + '\n\n' + THEOREM, THEOREM2 + '\n\n' + THEOREM2, { here: true })]))
  await until(async () => (await h.seen()).split('Moreover').length === 3, 'both')
  await h.shot('21 very long change')
  h.say(his('say how often'), ai('', [change(LONG, LONG.replace('is better', 'is often better'), { here: true })]))
  await h.sees('often')
  await h.shot('22 one word more')
  h.say(his('say it in other words'), ai('', [change(LONG, 'Which of them earns more depends on how much guests differ; with one type of guest they are the same.', { here: true })]))
  await h.sees('Which of them')
  await h.shot('23 all new')
  h.say(his('say this in words, without a theorem', { selection: THEOREM, line: 9 }), ai('', [change(THEOREM, NEW, { here: true })]))
  await h.sees('A menu does more')
  await h.shot('24 all new, long')
  h.say(his('add a sentence about risk', { selection: '' }), ai('', [change('', ' Both sides are risk neutral.', { here: true })]))
  await h.sees('Insert')
  await h.shot('25 insert')
  h.say(his('do we need this sentence?'), ai('No. The theorem says it exactly, two lines below.', [change(LONG, '', { here: true })]))
  await h.sees('Delete')
  await h.shot('26 delete')
  await h.click('Delete')
  await h.sees('Deleted')
  await h.shot('27 deleted')
  await text(MAIN)
  h.say(his('write the program of the farmer after it', { selection: '' }), ai('With the constraints in one line:', [change('', PARAGRAPHS, { here: true })]))
  await h.sees('Insert')
  await h.shot('28 insert paragraphs')
  const three = [change('Farmers price each task', 'Farmers price every task'), change('The apple is paid only if the task succeeds.', 'It is paid only for a harvest.'), change('The menu is optimal.', 'This menu is optimal.', { in: 'appendix/proofs/lemma.tex' })]
  h.say(his('use "every" and "this menu" everywhere'), ai('Three small changes in two files.', three))
  await h.sees('Replace all 3')
  await h.shot('29 three')
  three[0].used = Date.now()
  h.say(his('use "every" and "this menu" everywhere'), ai('Three small changes in two files.', three))
  await h.sees('Replace all 2')
  await h.shot('30 three, one used')
  h.say(his('make it shorter'), ai('Shorter, with the same claim:', [change(LONG, SHORTER, { here: true, used: Date.now() })]), his('and without "many cases"', { t: Date.now() - 2000 }), ai('', [change(SHORTER, 'The second is often better.', { here: true })], { name: 'New AI' }))
  await h.sees('New AI')
  await h.shot('31 further question')
  h.say(his('make it shorter'), ai('Shorter, with the same claim:', [change(LONG, SHORTER, { here: true })]), his('and without "many cases"', { t: Date.now() - 2000 }), ai('', [change(LONG, 'The second is often better.', { here: true })]))
  await until(async () => (await h.seen()).split('Replace').length === 3, 'two answers')
  await h.shot('32 two answers')
  // The line is cut, and he goes on asking.
  h.say(his('make it shorter'), ai('Shorter, with the same claim:', [change(LONG, SHORTER, { here: true })]))
  await until(async () => (await h.seen()).split('Replace').length === 2, 'one answer')
  await pause(200)
  s.away()
  for (const q of ['and without "many cases"', 'is the claim still true for one type of guest? I think that both prices give the same revenue then', 'put it before the theorem']) { await h.type(q); await h.p.keyboard.press('Enter') }
  await h.sees('Not sent yet')
  await h.shot('33 not sent')
  // Closed: the button in the corner.
  await h.p.keyboard.press('Escape')
  await until(async () => (await h.part('.corner')).text === 'Not sent yet', 'the corner says so')
  await pause(800)
  await h.shot('34 corner, not sent', { of: '.corner', around: 26 })
}

/** What does not belong to one conversation. */
async function rest (h) {
  const { s } = h
  const inside = async (x, y) => { const r = await h.part('iframe'); await h.p.mouse.move(r.x + (x < 0 ? r.width : 0) + x, r.y + y - 3); await h.p.mouse.move(r.x + (x < 0 ? r.width : 0) + x, r.y + y, { steps: 3 }) }
  await h.shot('35 corner', { of: '.corner', around: 26 })
  await h.select(LONG)
  await until(() => h.part('.beside'), 'the button beside the words')
  await h.shot('36 beside', { of: '.beside', around: 40 })
  await h.open('')
  await h.shot('37 nothing selected')
  s.set({ threads: list(5, 1) })
  await h.click('Earlier questions')
  await h.sees('Fix the English.')
  await h.shot('38 list')
  await inside(120, 110)
  await h.shot('39 list, the mouse on it')
  await inside(-20, 18)
  await until(() => h.box(() => !!document.querySelector('.tip')), 'the name of a button')
  await h.shot('40 name of a button')
  await h.p.mouse.move(2, 2)
  s.set({ threads: list(15, 1) })
  await h.sees('turn this into a table')
  await h.shot('41 long list')
  await h.p.keyboard.press('Escape')
  s.set({ threads: list(2), newest: '9.0' })
  await h.open(LONG)
  await h.sees('There is a newer version')
  await h.shot('42 newer')
  await h.p.keyboard.press('Escape')
  s.set({ threads: [talk('t', his('make it shorter', { running: true }))] })
  await until(async () => (await h.part('.corner')).text === 'Working', 'the corner')
  await pause(800)
  await h.shot('43 corner, working', { of: '.corner', around: 26 })
  s.set({ threads: [{ ...talk('t', his('make it shorter'), ai('', [change(LONG, SHORTER, { here: true })])), read: 1 }] })
  await until(async () => (await h.part('.corner')).text === 'New answer', 'the corner')
  await pause(800)
  await h.shot('44 corner, news', { of: '.corner', around: 26 })
  // Several new ones: he sees all of them, and goes from one to the next.
  const t0 = Date.now()
  s.set({ threads: Array.from({ length: 17 }, (_, i) => ({ ...talk('n' + i, his(QUESTIONS[i % 15], { t: t0 - (i + 2) * 6e4 }), ai(`Answer ${i + 1}: ${['the text now says this in both versions.', '', 'the apple is smaller, because the type is lower.'][i % 3]}`, i % 3 === 1 ? [change(LONG, SHORTER, IN)] : [], { t: t0 - (i + 1) * 6e4 })), read: 1 })).concat(list(6)) })
  await until(async () => (await h.part('.corner')).text === '17 new answers', 'the corner counts them')
  const c = await h.part('.corner')
  await h.p.mouse.click(c.x + c.width / 2, c.y + c.height / 2)
  await until(() => h.box(() => document.querySelectorAll('.item').length === 17), 'all of them are in the list')
  await h.shot('62 all new answers')
  const last = () => h.box(() => { const x = [...document.querySelectorAll('.item')].at(-1).getBoundingClientRect(); const l = document.querySelector('.list').getBoundingClientRect(); return x.bottom <= l.bottom + 1 })
  assert.equal(await last(), false, 'the list is longer than the box')
  await inside(120, 200)
  for (let i = 0; i < 12; i++) await h.p.mouse.wheel({ deltaY: 200 })
  await until(last, 'he can scroll to the last one')
  await h.shot('63 the last ones')
  await h.box(() => [...document.querySelectorAll('.item .open')].at(-1).click())
  await h.sees('Answer 17')
  await h.sees('Next new answer (16 left)')
  await h.shot('64 one of them')
  for (let i = 1; i < 4; i++) { await h.click(`Next new answer (${17 - i} left)`); await h.sees(`Answer ${i}`) }
  await h.click('Back')
  await until(() => h.box(() => document.querySelectorAll('.item').length === 13), 'those that he has seen are gone from it')
  await h.sees('13 new answers')
  await h.click('Mark all as read')
  await until(async () => (await h.part('.corner')).text === 'Ask AI', 'none is left')
  await h.p.keyboard.press('Escape')
  // The program cannot be reached when he opens Overleaf.
  s.away()
  await h.p.reload()
  await until(() => h.part('.corner'), 'the button in the corner')
  await h.select(LONG)
  const r = await until(() => h.part('.beside'), 'the button beside the words')
  await h.p.mouse.click(r.x + 20, r.y + 10)
  await until(() => h.part('.note'), 'the word')
  await h.shot('45 connecting', { of: '.note' })
}

/** New words that go into the paper by themselves, and those that he has not checked yet. */
async function checking (h) {
  const { s } = h
  s.hold = true
  await h.open(LONG)
  h.say(his('make it shorter'), ai('Shorter, with the same claim:', [change(LONG, SHORTER, { here: true, auto: true })]))
  await h.click('Earlier questions')
  await until(() => h.box(() => { document.querySelector('.item .open')?.click(); return document.querySelector('.change .spin')?.getClientRects().length && Number(getComputedStyle(document.querySelector('.change .spin')).opacity) > 0.7 }), 'they are on their way')
  await h.shot('54 on their way')
  s.hold = false
  await h.sees('Keep')
  await until(async () => (await h.p.evaluate(() => window.view.state.doc.toString())).includes('\\ai{'), 'the new words')
  await h.shot('55 they went in')
  await pause(1600) // the light on them goes out
  await h.shot('56 the whole window', { all: true })
  await h.click('Keep')
  await until(() => h.box(() => ![...document.querySelectorAll('button')].some(b => b.textContent === 'Keep')), 'kept')
  await h.shot('57 kept')
  const three = is => [change('Farmers price each task', 'Farmers price every task', IN), change('The apple is paid only if the task succeeds.', 'It is paid only for a harvest.', IN), change('The menu is optimal.', 'This menu is optimal.', { in: 'appendix/proofs/lemma.tex', ...is })]
  h.say(his('use "every" and "this menu" everywhere'), ai('Three small changes in two files.', three()))
  await h.sees('Keep all 2')
  await h.shot('58 one is left')
  h.say(his('use "every" and "this menu" everywhere'), ai('Three small changes in two files.', three(IN)))
  await h.sees('Keep all 3')
  await h.shot('59 all three are in')
  const t = Date.now()
  s.set({ threads: [{ ...talk('t', his('use "every" and "this menu" everywhere', { t: t - 9e4 }), ai('Three small changes in two files.', three(IN), { t: t - 6e4 })) }, talk('u', his('make it shorter', { t: t - 4e6 }), ai('', [change(LONG, SHORTER, { here: true, ...IN })], { t: t - 4e6 })), ...list(4)] })
  await h.click('Back')
  await h.click('New question')
  await h.sees('4 AI changes to check')
  await h.shot('60 what is left to check')
  await h.click('4 AI changes to check')
  await until(() => h.box(() => document.querySelectorAll('.item').length === 2), 'these two')
  await h.shot('61 the list of it')
  await h.p.keyboard.press('Escape')
  await until(async () => !(await h.part('iframe')), 'the box is closed')
  await h.open('')
  await h.sees('4 AI changes to check')
  await h.shot('62 nothing selected')
  await h.p.keyboard.press('Escape')
  s.set({ threads: [{ ...talk('t', his('make it shorter'), ai('', [change(LONG, SHORTER, { here: true, ...IN })])), read: 1 }] })
  await until(async () => (await h.part('.corner')).text === 'Revised', 'the corner')
  await pause(800)
  await h.shot('63 corner, revised', { of: '.corner', around: 26 })
}

/** Two versions of one paper: each change is made in both. */
async function versions (h) {
  const { s } = h
  const [one, two] = ['conference_27/', 'journal_version/']
  const at = (folder, p) => ({ ...file(p), path: folder + p })
  /** A change, and the same one in the other version. */
  const pair = (old, fresh, is = {}, other = is) => { const c = { ...change(old, fresh, is), file: at(one, is.in || 'main.tex') }; return [c, { ...change(old, fresh, { ...other, here: false }), twin: c.id, file: at(two, is.in || 'main.tex') }] }
  const mine = (o = {}) => his('make it shorter', { file: at(one, 'main.tex'), ...o })
  s.hold = true
  await h.open(LONG)
  h.say(mine(), ai('Shorter, with the same claim.', pair(LONG, SHORTER, { here: true, ...IN }, { auto: true })))
  await h.click('Earlier questions')
  await until(() => h.box(() => { document.querySelector('.item .open')?.click(); return document.querySelector('.change .spin')?.getClientRects().length }), 'the other version is on its way')
  await pause(900)
  await h.shot('64 the other version is on its way')
  h.say(mine(), ai('Shorter, with the same claim.', pair(LONG, SHORTER, { here: true, ...IN })))
  await until(() => h.box(() => !document.querySelector('.spin')), 'both are in')
  await h.shot('65 in both versions')
  h.say(mine(), ai('Shorter, with the same claim.', pair(LONG, SHORTER, { here: true, ...IN }, {})))
  await h.sees('Copy')
  await h.shot('66 in one version, not in the other one')
  const [c] = pair(LONG, SHORTER, { here: true, ...IN })
  const asked = { twin: c.id, file: at(two, 'main.tex'), where: 'page', selection: '', text: 'This is from LaTeX Live.' }
  h.say(mine(), ai('Shorter, with the same claim.', [c]), his('', { ...asked, state: 'given' }))
  await until(() => h.box(() => document.querySelectorAll('.where').length === 3 && !!document.querySelector('.change .spin')), 'a session does the other one')
  await pause(900)
  await h.shot('67 a session does the other version')
  h.say(mine(), ai('Shorter, with the same claim.', [c]), his('', asked), ai('', [{ ...change(LONG, SHORTER.replace(/^\w+/, x => 'Here, ' + x.toLowerCase()), IN), file: at(two, 'main.tex') }]))
  await until(() => h.box(() => document.querySelectorAll('.change').length === 2), 'it has done it')
  await h.shot('68 a session has done the other version')
  h.say(mine({ text: 'use "every" and "this menu" everywhere' }), ai('Three small changes in both versions.', [pair('Farmers price each task', 'Farmers price every task', IN), pair('The apple is paid only if the task succeeds.', 'It is paid only for a harvest.', IN), pair('The menu is optimal.', 'This menu is optimal.', { in: 'appendix/proofs/lemma.tex', ...IN })].flat()))
  await h.sees('Keep all 3')
  await h.shot('69 three changes in both')
}

/** The two AIs that he can choose between. */
const OPUS = 'Claude · Opus 5.6 max'
async function choosing (h) {
  const { s } = h
  const list = () => until(() => h.box(() => { const m = document.querySelector('.menu')?.getBoundingClientRect(); return m && m.bottom <= innerHeight }), 'the whole list')
  s.set({ agent: TWO('opus') })
  await h.open('')
  await h.sees(OPUS)
  await h.shot('46 two AIs')
  await h.click(OPUS)
  await list()
  await h.shot('47 the list')
  await h.p.keyboard.press('Escape')
  await h.p.keyboard.press('Escape')
  s.set({ two: { gpt: { known: false, on: false } } })
  s.set({ agent: TWO('opus', s.two) })
  await h.open(LONG)
  await h.click(OPUS)
  await list()
  // The mouse is on the other one.
  const at = await h.box(() => { const r = [...document.querySelectorAll('.menu-item')].at(-2).getBoundingClientRect(); return [r.left + 60, r.top + 12] })
  const r = await h.part('iframe')
  await h.p.mouse.move(r.x + at[0], r.y + at[1], { steps: 3 })
  await h.shot('48 the list, words selected')
  await h.p.mouse.click(r.x + at[0], r.y + at[1])
  await h.p.mouse.move(2, 2)
  await until(() => h.box(() => !document.querySelector('.menu') && document.querySelector('.who').textContent.trim() === 'New chat · GPT 6.3 Astra max'), 'GPT stands there')
  await h.shot('49 GPT chosen, a new one for each question')
  s.two = {}
  s.set({ agent: TWO('gpt') })
  h.say(his('make it shorter'), ai('Shorter, with the same claim:', [change(LONG, SHORTER, { here: true })], { model: 'Opus 5.6 max' }), his('and without "many cases"', { t: Date.now() - 2000, ai: 'gpt' }), ai('', [change(LONG, 'The second is often better.', { here: true })], { name: 'Codex', model: 'GPT 6.3 Astra max' }))
  await h.click('Earlier questions')
  await until(() => h.box(() => { document.querySelector('.item .open')?.click(); return document.querySelectorAll('.answer').length === 2 }), 'the conversation')
  await h.shot('50 answers of both')
  await h.click('Codex · GPT 6.3 Astra max')
  await list()
  await h.shot('51 the list over them')
  await h.p.keyboard.press('Escape')
  h.say(his('is this true for every F?', { ai: 'gpt', state: 'working', doing: 'reading the proof', t: Date.now() - 4e5 }))
  s.set({ agent: TWO('gpt', { gpt: { lost: true } }) })
  await h.sees('Ask a new AI')
  await h.shot('52 a thread of Codex works for long')
  h.say(his('is this true for every F?', { state: 'sent' }))
  s.set({ agent: TWO('gpt', { opus: { on: false, lost: true } }) })
  await h.sees('Opus 5.6 max is not connected right now.')
  await h.shot('53 a question waits for the other one')
  // A project that has no chat yet.
  const no = { known: false, on: false }
  s.threads = []
  s.two = { opus: no, gpt: no }
  s.set({ agent: { ...TWO('opus', s.two), none: true } })
  await h.p.keyboard.press('Escape')
  await h.p.keyboard.press('Escape')
  await h.select('')
  await h.open(LONG)
  await h.sees('Not connected')
  await h.shot('54 no chat yet')
  await h.click('Connect a chat')
  await h.sees('Copied')
  await h.shot('55 what he pastes')
  s.set({ agent: TWO('opus', { gpt: no }) })
  await h.sees(OPUS)
  await h.shot('56 the chat is there')
}

/** The window of Overleaf is small: only the editor is left of it. */
async function small (h, name) {
  const { s } = h
  await h.open(LONG)
  await h.shot(name + ' 1 words', { all: true })
  h.say(his('Explain this.', { t: Date.now() - 1000 }), ai(EXPLAINED))
  await h.click('Earlier questions')
  await until(() => h.box(() => { document.querySelector('.item .open')?.click(); return !!document.querySelector('.answer .katex') }), 'the formulas')
  await h.shot(name + ' 2 long', { all: true })
  h.say(his('make it shorter', { selection: THEOREM, line: 9 }), ai('', [change(THEOREM, THEOREM2, { here: true })]))
  await h.sees('Moreover')
  await h.shot(name + ' 3 change', { all: true })
  h.say(his('use "every" and "this menu" everywhere'), ai('Three small changes in two files.', [change('Farmers price each task', 'Farmers price every task'), change('The apple is paid only if the task succeeds.', 'It is paid only for a harvest.'), change('The menu is optimal.', 'This menu is optimal.', { in: 'appendix/proofs/lemma.tex' })]))
  await h.sees('Replace all 3')
  await h.shot(name + ' 4 three', { all: true })
  h.say(his('use "every" and "this menu" everywhere'), ai('Three small changes in two files.', [change('Farmers price each task', 'Farmers price every task', IN), change('The menu is optimal.', 'This menu is optimal.', { in: 'appendix/proofs/lemma.tex', ...IN })]))
  await h.sees('Keep all 2')
  await h.shot(name + ' 7 keep', { all: true })
  h.say(his('make it shorter', { running: true }))
  await h.sees('Stop')
  await h.shot(name + ' 5 working', { all: true })
  s.set({ threads: list(15) })
  await h.click('Earlier questions')
  await h.sees('Which paper')
  await h.shot(name + ' 6 list', { all: true })
}

for (const dark of [false, true]) {
  const theme = dark ? 'dark' : 'light'
  test(`${theme}: a conversation in all its states`, () => desk(theme + ' 1', all, { dark }))
  test(`${theme}: the buttons, the list, a newer version, no line`, () => desk(theme + ' 2', rest, { dark }))
  test(`${theme}: the two AIs`, () => desk(theme + ' 5', choosing, { dark }))
  test(`${theme}: new words in the paper, and what is left to check`, () => desk(theme + ' 6', checking, { dark }))
  test(`${theme}: two versions of one paper`, () => desk(theme + ' 7', versions, { dark }))
  test(`${theme}, small: a window of 420 px`, () => desk(theme + ' 3', h => small(h, 'narrow'), { dark, width: 420, height: 700, only: true }))
  test(`${theme}, small: one that is 300 px high`, () => desk(theme + ' 4', h => small(h, 'low'), { dark, width: 900, height: 300, only: true }))
}
