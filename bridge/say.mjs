#!/usr/bin/env node
// Answers a message from LaTeX Live, or says that somebody works on it:
//
//   node bridge/say.mjs <id> "The answer"            or the answer on stdin (best with <<'END')
//   node bridge/say.mjs <id> --file answer.txt       the answer stands in this file: for PowerShell, which has no <<'END'
//   node bridge/say.mjs <id> --working "shortening the second paragraph"
//
// To a question from Overleaf the answer can carry new words for the paper; they go in by themselves:
//
//   node bridge/say.mjs <id> <<'END'
//   One sentence, if he must know something.
//   === selected
//   the new text for exactly the words that he had selected
//   === change sections/model.tex
//   <<<<<<<
//   words as they are in that file now (only once in it; without a name: the file that he had open)
//   =======
//   the new ones
//   >>>>>>>
//   === one version                 only if the paper has two versions (projects.mjs --twins) and he wants it in this one alone
//   END
//
//   node bridge/say.mjs --overleaf <project> <<'END'      the same without a question: it waits for him in Overleaf, and the
//                                                         new words for his click; with --direct they go in by themselves
//
// They have a colour in the PDF until he keeps them. Do not write the mark for that (\ai{...}, or with another name) yourself.
//
// Answering again replaces the answer, unless he has put new words of it into the paper already: then it stands below it, and
// "=== selected" means what stands there now. An answer that cannot be used is refused with the reason. --data: another data folder. --name, --model: another name, or model, than that of the one who listens.
// If LaTeX Live is just being started again, it waits for up to a minute.

import fs from 'node:fs'
import path from 'node:path'
import { DATA, WHO, call, sleep } from './lib.mjs'
import { model } from './model.mjs'

const fail = (text, code = 1) => { console.error(text); process.exit(code) }
// PowerShell writes files in UTF-16, or with a mark before the text.
const read = b => b[0] === 0xff && b[1] === 0xfe ? b.toString('utf16le', 2) : b.toString('utf8').replace(/^\ufeff/, '')
const words = []
const o = {}
const args = process.argv.slice(2)
for (let i = 0; i < args.length; i++) {
  const a = args[i]
  if (a === '--') { words.push(...args.slice(i + 1)); break }
  if (a === '--working') { o.done = false; if (args[i + 1] !== undefined && !args[i + 1].startsWith('--')) o.doing = args[++i] } else if (a === '--data') o.data = args[++i]
  else if (a === '--file') o.file = args[++i]
  else if (a === '--name') o.name = args[++i]
  else if (a === '--model') o.model = args[++i]
  else if (a === '--overleaf') o.overleaf = args[++i]
  else if (a === '--direct') o.direct = true
  else words.push(a)
}
const id = o.overleaf || words.shift()
if (!id || (!o.overleaf && !/^\w+$/.test(id))) fail('node bridge/say.mjs <id> [--working "what"] [answer, or the answer on stdin]', 2)
let text = words.join(' ')
if (o.file !== undefined) { try { text = read(fs.readFileSync(o.file)) } catch (e) { fail(`The file with the answer cannot be read: ${e.message}`, 2) } } else if (text === '-' || (!text && o.done !== false)) {
  if (process.stdin.isTTY) fail('There is no answer.', 2)
  // A shell that leaves its own input open must not keep us for ever.
  const parts = []
  const timer = setTimeout(() => { if (!parts.length) fail('There is no answer: nothing came on stdin.', 2) }, 15000)
  for await (const d of process.stdin) parts.push(d)
  clearTimeout(timer)
  text = read(Buffer.concat(parts))
}
if (!text.trim() && o.done !== false) fail('There is no answer.', 2)

for (const start = Date.now(); ;) {
  try {
    if (o.overleaf) { await call(path.resolve(o.data || DATA), 'agent.offer', { project: id, who: WHO, text, model: o.model ?? model(), ...(o.name ? { name: o.name } : {}), ...(o.direct ? { direct: true } : {}) }, 20000); console.log(o.direct ? 'It goes into the paper as soon as he has it open.' : 'It waits for him in Overleaf.'); break }
    const r = await call(path.resolve(o.data || DATA), 'agent.answer', { id, who: WHO, model: o.model ?? model(), done: o.done !== false, ...(o.doing ? { doing: o.doing } : {}), ...(o.name ? { name: o.name } : {}), ...(text.trim() ? { text } : {}) }, 20000)
    console.log((o.done === false ? 'He sees that you work on it.' : 'He has the answer.') + (r.other ? ' He had asked another AI in the meantime.' : '') + (r.earlier ? ` It also closes what he wrote before in this conversation (${r.earlier.join(', ')}). If that needs an answer of its own, send it too.` : ''))
    break
  } catch (e) {
    if (e.told) fail(e.message)
    if (Date.now() - start > (Number(process.env.LATEX_LIVE_PATIENCE) || 60000)) fail('LaTeX Live cannot be reached: ' + (e.cause?.code || e.message))
    await sleep(500)
  }
}
