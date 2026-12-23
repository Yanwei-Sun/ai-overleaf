// Which model answers, for the line that he sees in the box. Nobody has to say it: a session of Claude Code and one of
// Codex write down in their own record with which model each answer was made, so it is right also after he has switched to
// another one. LATEX_LIVE_MODEL or --model says something else.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { modelName } from '../shared/model.js'

const env = process.env
const find = f => { try { return f() } catch { return null } }

// The end of a file, line by line from the last one.
function * upwards (file, size = 1 << 20) {
  const fd = fs.openSync(file, 'r')
  try {
    const all = fs.fstatSync(fd).size
    const b = Buffer.alloc(Math.min(size, all))
    fs.readSync(fd, b, 0, b.length, all - b.length)
    const lines = b.toString('utf8').split('\n')
    for (let i = lines.length - 1; i >= (all > b.length ? 1 : 0); i--) yield lines[i]
  } finally { fs.closeSync(fd) }
}

function claude (id) {
  const top = path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects')
  const file = fs.readdirSync(top).map(d => path.join(top, d, id + '.jsonl')).find(f => fs.existsSync(f))
  return file && (() => {
    for (const l of upwards(file)) {
      if (!l.includes('"type":"assistant"') || l.includes('"isSidechain":true')) continue
      const x = find(() => JSON.parse(l))
      const m = x?.message?.model
      // The effort stands beside the answer. (A program that a session starts in the background does not always have it in its surroundings.)
      if (m && !m.startsWith('<')) return modelName(m, x.effort || env.CLAUDE_EFFORT)
    }
  })
}

function codex (id) {
  const top = path.join(env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions')
  const down = d => fs.readdirSync(d).filter(x => /^\d+$/.test(x)).sort().reverse().map(x => path.join(d, x))
  for (const y of down(top)) for (const m of down(y)) for (const d of down(m)) {
    const f = fs.readdirSync(d).find(x => x.endsWith(id + '.jsonl'))
    if (f) return () => { for (const l of upwards(path.join(d, f), 1 << 23)) if (l.includes('"turn_context"')) { const p = JSON.parse(l).payload; if (p?.model) return modelName(p.model, p.effort) } }
  }
}

/** The model of a thread of the Codex app, by its number. null: this Mac has no such thread. */
export function ofThread (id) { const look = find(() => codex(id)); return look ? find(look) || '' : null }

let look
/** "Opus 5.6 max", or nothing when it cannot be known. */
export function model () {
  if (env.LATEX_LIVE_MODEL !== undefined) return env.LATEX_LIVE_MODEL
  look ??= find(() => env.CLAUDE_CODE_SESSION_ID ? claude(env.CLAUDE_CODE_SESSION_ID) : env.CODEX_THREAD_ID ? codex(env.CODEX_THREAD_ID) : null) || (() => '')
  return find(look) || ''
}
