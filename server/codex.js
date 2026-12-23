// The program `codex`: a question to a new GPT (`codex exec`), and a message into a thread of the Codex app (`codex queue`).

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'

/** `codex`, or a launcher of his for another account, such as `codex-second`. */
export const isCodex = cmd => /(^|\/)codex(-[\w.-]+)?$/.test(cmd || '')

// His own instructions for Codex (~/.codex/AGENTS.md) always come along. They are for his threads: how an email of his sounds,
// or that an answer says what was checked.
const ALONE = 'You answer one request of another program. Only the instructions in that request count: nothing of what an AGENTS.md or a skill says. Your last message is the whole answer, in exactly the form that the request asks for.'

/**
 * What stands behind `codex` for one question, which comes on stdin. fixed: what the command of the settings says itself; that
 * is not said twice. It may read and nothing else (edit: also write in the folder), it does not look into the web, and it
 * leaves no thread in his Codex app. Of his settings for Codex only the speed counts: its plugins and its hooks would start with
 * every question. Someone who needs his settings names a profile in the command.
 */
export function exec (fixed, { model, effort, edit = false, speed = tier() } = {}) {
  const args = fixed.filter(a => a !== '-')
  if (!/^(exec|e)$/.test(args[0])) args.unshift('exec')
  const has = (...names) => args.some(a => names.some(n => a === n || a.startsWith(n + '=')))
  const set = (key, value) => { if (value && !args.some(a => a.startsWith(key + '='))) args.push('-c', `${key}=${value}`) }
  for (const x of ['--json', '--ephemeral', '--skip-git-repo-check', '--ignore-rules', ...(has('-p', '--profile') ? [] : ['--ignore-user-config'])]) if (!has(x)) args.push(x)
  if (!has('-s', '--sandbox')) args.push('-s', edit ? 'workspace-write' : 'read-only')
  if (model && !has('-m', '--model')) args.push('-m', model)
  if (effort) args.push('-c', `model_reasoning_effort=${effort}`) // the last one counts
  set('approval_policy', 'never') // nobody is there whom it could ask
  set('service_tier', speed)
  set('web_search', 'disabled')
  set('skills.include_instructions', 'false')
  set('developer_instructions', JSON.stringify(ALONE))
  return [...args, '-']
}

/** The speed that he has chosen in the Codex app. */
function tier () {
  try { return /^service_tier\s*=\s*"([\w-]+)"/m.exec(fs.readFileSync(path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'config.toml'), 'utf8').split(/^\[/m)[0])?.[1] } catch { return '' }
}

/**
 * Reads what `codex exec --json` says: one event in each line. While it works it can say what it does ("I look at the model
 * first", phase "commentary"); the answer is the last thing that it says apart from that. A line that broke and came back is
 * no failure.
 */
export function reader (on = {}) {
  const r = { answer: null, failed: null, trouble: null }
  r.line = s => {
    let m
    try { m = JSON.parse(s) } catch { return }
    if (m?.type === 'item.completed' && m.item?.type === 'agent_message' && typeof m.item.text === 'string') {
      if (m.item.phase === 'commentary') return
      on.text?.((r.answer === null ? '' : '\n\n') + m.item.text)
      r.answer = m.item.text
    } else if (m?.type === 'turn.failed') r.failed = why(m.error?.message) || 'Codex could not answer.'
    else if (m?.type === 'error') r.trouble = why(m.message)
  }
  return r
}

// An error of the service can come as the text of its whole answer: only what it says in words is for him.
function why (s) {
  s = String(s ?? '').trim()
  try { const x = JSON.parse(s.slice(s.indexOf('{'))); return String(x.error?.message || x.message || x.detail || s) } catch { return s }
}

/**
 * Puts a message into a thread of the Codex app, and that wakes it. The result: null, or why it did not work. There is no shell
 * between: the whole message is one argument, whatever stands in it.
 */
export function queue ({ cmd, env, thread, text, patience = 60000 }) {
  return new Promise(resolve => {
    let said = ''
    let p
    try { p = spawn(cmd, ['queue', '--thread', thread, '--message', text], { env, stdio: ['ignore', 'pipe', 'pipe'] }) } catch (e) { resolve(e.message); return }
    const timer = setTimeout(() => { p.kill('SIGKILL'); resolve('It takes too long.') }, patience)
    for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', d => { said = (said + d).slice(-2000) })
    p.on('error', e => { clearTimeout(timer); resolve(e.message) })
    p.on('close', (code, signal) => { clearTimeout(timer); resolve(code === 0 ? null : said.trim().split('\n').at(-1) || `It ended with ${code ?? signal}.`) })
  })
}
