// What listen.mjs and say.mjs share: finding the LaTeX Live that runs, and asking it. No dependencies.

import fs from 'node:fs'
import path from 'node:path'

export const DATA = process.env.LATEX_LIVE_DATA || path.join(import.meta.dirname, '..', 'data')
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
/** The session that this command belongs to: whoever has a project keeps it, also over a new start of the command. */
export const WHO = process.env.LATEX_LIVE_WHO ?? (process.env.CLAUDE_CODE_HOST_SESSION_ID || process.env.CLAUDE_CODE_SESSION_ID || process.env.CODEX_THREAD_ID || '')

// Node 24.20: if the program goes away just as a connection to it is made, fetch throws once more, outside of its promise.
process.on('uncaughtException', e => { if (e?.syscall !== 'setTypeOfService') { console.error(e); process.exit(1) } })

/** A request to the program that runs on this data folder. An error with `told` is its answer; any other one means that it is not there. */
export async function call (data, method, params, ms) {
  let run
  try { run = JSON.parse(fs.readFileSync(path.join(data, 'running.json'), 'utf8')) } catch { throw new Error(`it does not run (${data})`) }
  try { process.kill(run.pid, 0) } catch (e) { if (e.code !== 'EPERM') throw new Error(`it does not run (${data})`) } // a file that a crash left behind
  const token = fs.readFileSync(path.join(data, 'token'), 'utf8').trim()
  const r = await fetch(`http://127.0.0.1:${run.port}/api/${method}`, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(params), signal: AbortSignal.timeout(ms) })
  const text = await r.text()
  let x
  try { x = JSON.parse(text) } catch { throw new Error(text.slice(0, 200) || `status ${r.status}`) }
  if (x.error) throw Object.assign(new Error(x.error), { told: true, code: x.code })
  return x.result
}

/** Writes and waits until it is out; fails when nobody reads any more. */
export const print = s => new Promise((resolve, reject) => process.stdout.write(s, e => e ? reject(e) : resolve()))
