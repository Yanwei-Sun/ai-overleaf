#!/usr/bin/env node
// The projects of Overleaf in which he has used the button "Ask AI", and the sessions that answer there:
//
//   node bridge/projects.mjs [data folder]
//   node bridge/projects.mjs --free <address or name> [--ai gpt] [data folder]
//   node bridge/projects.mjs --connect <address or name> [--ai gpt] --codex <number of the thread> [--take] [data folder]
//   node bridge/projects.mjs --twins <address or name> <folder> <folder> | none
//
// "-" means: nobody answers there, he chooses first; "new": a new AI answers each time. He can choose there which of his AIs he asks, and each of them can have a
// session: the first one stands in the line of the project, others below it. A session takes a project itself, with listen.mjs
// --overleaf. A thread of the Codex app need not listen: --connect, and LaTeX Live puts each question into it. --take: also if
// another session has the project. --free gives it back to new ones, with the questions that are still open; with two sessions
// there, --ai says which.
//
// --twins: these two folders of the project are two versions of one paper. A change that goes into a file of one goes into the
// same file of the other as well, if the same words stand there; if not, the session that is connected hears of it.

import path from 'node:path'
import { DATA, WHO, call } from './lib.mjs'
import { ofThread } from './model.mjs'

const args = process.argv.slice(2)
const option = name => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1] ?? '' }
const i = args.indexOf('--twins')
const twins = i < 0 ? null : args.splice(i, args[i + 2] === 'none' ? 3 : 4).slice(1)
const take = args.includes('--take') && !!args.splice(args.indexOf('--take'), 1)
const [free, connect, codex, ai, says] = ['--free', '--connect', '--codex', '--ai', '--model'].map(option)
const data = path.resolve(args[0] || DATA)
const word = s => String(s ?? '').replace(/[\0-\x1f\x7f-\x9f\u2028\u2029]+/g, ' ').trim()
const session = p => p.session ? word(p.session) + (p.on ? '' : ' (away)') : p.none ? '-' : 'new'
try {
  if (twins) {
    const [project, ...folders] = twins
    if (folders.join() !== 'none' && folders.length !== 2) throw new Error('--twins <project> <folder> <folder>, or: --twins <project> none')
    const p = await call(data, 'agent.twins', { project, folders: folders.length === 2 ? folders : [] }, 10000)
    console.log(`"${word(p.name) || p.id}": ${p.twins.length ? p.twins.map(t => t.map(word).join(' and ')).join(', ') + ' are two versions of one paper.' : 'no two versions.'}`)
  } else if (connect !== undefined) {
    if (!codex) throw new Error('Which thread of the Codex app? --codex <its number>. (A session that can wait for his questions takes a project itself: listen.mjs --overleaf.)')
    const model = says ?? ofThread(codex.trim().toLowerCase())
    if (model === null) throw new Error(`Codex has no thread with the number ${word(codex)} on this computer.`)
    const { projects: [p] } = await call(data, 'agent.connect', { projects: [connect], codex, model, take, home: process.env.CODEX_HOME || '', ...(ai ? { ai } : {}) }, 10000)
    if (p.with) throw new Error(`"${word(p.name) || p.id}" belongs to another session, "${word(p.with)}". With --take this thread gets it.`)
    console.log(`What he asks ${word(model) || 'Codex'} in "${word(p.name) || p.id}" goes into this Codex thread${p.fresh ? ' from now on' : ' already'}.`)
  } else if (free !== undefined) {
    const p = await call(data, 'agent.free', { project: free, who: WHO, ...(ai ? { ai } : {}) }, 10000)
    console.log(p.none ? `Nobody answers in "${word(p.name) || p.id}" now, until he connects a chat there or takes a new one.` : `A new ${word(p.other) || 'AI'} answers in "${word(p.name) || p.id}" from now on.`)
  } else {
    for (const p of await call(data, 'agent.projects', {}, 10000)) {
      console.log(`${p.id}  ${session(p)}  ${word(p.name)}${p.version ? `  (button ${word(p.version)})` : ''}${(p.twins || []).map(t => `  (${t.map(word).join(' = ')})`).join('')}`)
      for (const x of p.others || []) console.log(`${' '.repeat(24)}  ${session(x)}  ${word(x.model) || word(x.ai)}`)
    }
  }
} catch (e) { console.error(e.message); process.exitCode = 1 }
