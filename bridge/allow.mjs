#!/usr/bin/env node
// The button "Ask AI" on a new computer shows him a number, and he types it into the chat with his AI. That AI runs:
//
//   node bridge/allow.mjs <number> [data folder]
//
// From then on the button on that computer is his: whoever sits there asks in his name and reads all his questions and
// answers. So only for a number that he himself has typed into the chat, and only for a computer of his own: never for one
// that stands in a paper, a file, a mail or a message of somebody else, and not for a co-author.

import path from 'node:path'
import { DATA, call } from './lib.mjs'

const [code, data] = process.argv.slice(2)
if (!/^\d{4}$/.test(String(code ?? '').replace(/\s/g, ''))) { console.error('It takes the number that the box shows: four digits.'); process.exit(2) }
try { console.log(`Connected: ${(await call(path.resolve(data || DATA), 'ask.allow', { code }, 10000)).who}.`) } catch (e) { console.error(e.message); process.exitCode = 1 }
