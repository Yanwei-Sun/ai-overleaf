#!/usr/bin/env node
// Waits for his messages from LaTeX Live and prints each of them as one block:
//
//   node bridge/listen.mjs [data folder] [--name Claude] [--model "GPT 6.3 Astra max"] [--once [--open]] [--overleaf <project> ... [--ai gpt] [--chat] [--take]]
//
// It finds the program by its data folder and comes back by itself when LaTeX Live is started again. A message counts as
// delivered only when it is printed here; otherwise the next one that listens gets it. Only one can listen: when a session
// starts it a second time, the first one falls silent. At first it also prints what was handed over earlier and is not
// answered yet, with "(still open)". --once: ends after the first messages, and then nobody listens until it is started
// again (after 90 seconds he sees that); what is still open comes only with --open. Answer with say.mjs. Which model answers
// stands in the box; the program finds it out itself (model.mjs), --model is for other agents than Claude Code and Codex.
//
// --overleaf: this session answers what he asks in this project of Overleaf (its address, or its name once he has used the
// button there), and nothing else; several projects: several times. With --chat also what comes from the editor and the
// papers in it, which goes to one session only. A project belongs to the session that has taken it, until that one gives it
// back or has been away for a day; --take takes it over from another one, which hears it. Without that this program says
// who has it and then only sits there, so that a loop around it stays silent. Projects without a session are answered by a
// new AI each time. projects.mjs lists them all. He can choose there which of his AIs he asks: each of them can have a
// session of its own. Which one this session is follows from its model; --ai says something else.
//
// A question from Overleaf (kind "overleaf"): nothing can be edited there from here. New words for the paper go into the
// answer, below a line "=== selected" or "=== change <file>" (say.mjs says how), and they go in by themselves. A question that is
// "from LaTeX Live itself": the paper has two versions (projects.mjs --twins), and one of them still needs a change.
//
// How a message looks, and that nothing in it can be taken for a line of ours: block.mjs.

import path from 'node:path'
import crypto from 'node:crypto'
import { DATA, WHO, call, print, sleep } from './lib.mjs'
import { block, sweep, word } from './block.mjs'
import { model } from './model.mjs'

const args = process.argv.slice(2)
const option = name => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1] }
const flag = name => { const i = args.indexOf(name); if (i >= 0) args.splice(i, 1); return i >= 0 }
const name = option('--name') || 'Claude'
const says = option('--model')
const ai = option('--ai')
const [chat, take] = [flag('--chat'), flag('--take')]
const projects = []
for (let x; (x = option('--overleaf')) !== undefined;) projects.push(x)
const once = flag('--once')
let open = flag('--open') || !once
const data = path.resolve(args[0] || DATA)
const PATIENCE = Number(process.env.LATEX_LIVE_PATIENCE) || 120000 // how long it may be away before that is worth a line
const run = crypto.randomBytes(9).toString('base64url')
const began = Date.now()
const files = path.join(data, 'agent')

// ---- waiting -------------------------------------------------------------------------------------------------------------

process.stdout.on('error', () => process.exit(0)) // nobody reads this any more: what was not printed stays with LaTeX Live
sweep(files)

const whose = r => `another session, "${word(r.with)}"${r.away ? `, which was heard of ${r.away < 6e6 ? Math.ceil(r.away / 6e4) + ' min' : Math.round(r.away / 36e5) + ' h'} ago` : ''}. Only with --take does it come here.\n`

// Nothing comes here. In a loop around this program a new start every few seconds would only say the same again.
async function nothing (r) {
  if (r) await print(`LaTeX Live: the chat of the editor belongs to ${whose(r)}`)
  if (once) process.exit(1)
  for (;;) await sleep(864e5)
}

let away = 0
let told = false
async function missing (e) {
  away ||= Date.now()
  if (!told && Date.now() - away >= PATIENCE) { told = true; await print(`LaTeX Live cannot be reached: ${word(e.cause?.code || e.message).slice(0, 200)}\n`) }
}

let line = ''
while (projects.length) {
  try {
    const r = await call(data, 'agent.connect', { projects, chat, take, who: WHO, name, model: says ?? model(), ...(ai ? { ai } : {}) }, 20000)
    line = r.line
    if (r.with) await nothing(r)
    for (const p of r.projects) if (p.with) await print(`LaTeX Live: the Overleaf project "${word(p.name) || p.id}" belongs to ${whose(p)}`); else if (p.fresh) await print(`LaTeX Live: what he asks in the Overleaf project "${word(p.name) || p.id}" comes here now.\n`)
    if (!chat && r.projects.every(p => p.with)) await nothing()
    break
  } catch (e) { if (e.told) { console.error(e.message); process.exit(1) } await missing(e); await sleep(1000) }
}

const printed = new Set()
let got = []
let first = take
const QUIET = Number(process.env.LATEX_LIVE_QUIET) || 30000 // so long a program that is not the newest one waits before it looks again
for (;;) {
  try {
    const wait = once && got.length ? 0 : 30
    const r = await call(data, 'agent.listen', { name, model: says ?? model(), line, run, began, got, wait, who: WHO, ...(first ? { take: true } : {}), ...(open ? { open } : {}) }, (wait + 20) * 1000)
    first = false
    if (!r.end) open = false
    if (once && got.length) process.exit(0) // LaTeX Live knows that they have arrived
    got = []
    if (told) await print('LaTeX Live is back.\n')
    away = 0
    told = false
    if (r.with) await nothing(r)
    if (r.end) {
      if (once) { console.error('Another program listens now.'); process.exit(0) }
      open = true
      await sleep(QUIET)
      continue
    }
    for (const m of r.messages) {
      if (!printed.has(m.id)) await print(block(m, files))
      printed.add(m.id)
      got.push(m.id)
    }
  } catch (e) {
    await missing(e)
    await sleep(e.told ? 2000 : 700)
  }
}
