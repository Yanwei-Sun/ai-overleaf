// For the tests of the connection to the Claude session: the two programs of the session as they are, and a stand-in for
// the command of the settings. The real `claude` is never started.
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { TOOL, later, until, project, start } from './harness.mjs'
import { Window } from './window.mjs'

export const LISTEN = path.join(TOOL, 'bridge', 'listen.mjs')
export const SAY = path.join(TOOL, 'bridge', 'say.mjs')

/** A port that nobody uses: other tests run at the same time. */
export const free = () => new Promise(resolve => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)) }) })

/** Waiting for a state; long, because other work on this Mac can slow everything down. */
export const wait = (f, what, ms = 60000) => until(f, what, ms)

/** His window; on a busy Mac the first try can take too long. */
export async function window (s) {
  for (let i = 0; ; i++) { try { return await Window.open(s) } catch (e) { if (i > 5 || !/waited/.test(e.message)) throw e } }
}

/** The program that waits for messages, as the session runs it. */
export function listener (data, args = [], env = {}) {
  const p = spawn(process.execPath, [LISTEN, data, ...args], { env: { ...process.env, LATEX_LIVE_MODEL: '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  const forget = later(() => p.kill('SIGKILL'))
  const l = { process: p, out: '', err: '' }
  p.stdout.setEncoding('utf8').on('data', d => { l.out += d })
  p.stderr.setEncoding('utf8').on('data', d => { l.err += d })
  l.ended = new Promise(resolve => p.on('close', (code, signal) => { forget(); resolve(signal || code) }))
  /** What it has printed, one text for every message. */
  l.blocks = () => l.out.split(/^(?=LaTeX Live )/m).filter(Boolean)
  l.ids = () => l.blocks().map(b => /^LaTeX Live (?:chat|comment) message (\w+) from /.exec(b)?.[1]).filter(Boolean)
  /** Those that an earlier program had and nobody has answered. */
  l.open = () => l.blocks().map(b => /^LaTeX Live (?:chat|comment) message (\w+) from .* \(still open\)\n/.exec(b)?.[1]).filter(Boolean)
  l.until = (n, ms) => wait(() => l.ids().length >= n, `${n} messages`, ms).then(() => l.ids(), e => { throw new Error(`${e.message}, printed so far:\n${l.out}${l.err}`) })
  l.kill = async (signal = 'SIGKILL') => { p.kill(signal); return l.ended }
  return l
}

/** say.mjs with these words; `input`: what comes on stdin. Resolves with { code, out, err }. */
export function say (data, args, input, env = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [SAY, '--data', data, ...args], { env: { ...process.env, LATEX_LIVE_MODEL: '', ...env }, stdio: ['pipe', 'pipe', 'pipe'] })
    const r = { out: '', err: '' }
    p.stdout.setEncoding('utf8').on('data', d => { r.out += d })
    p.stderr.setEncoding('utf8').on('data', d => { r.err += d })
    p.on('error', reject)
    p.on('close', code => resolve({ code, ...r }))
    p.stdin.on('error', () => {})
    p.stdin.end(input ?? '')
  })
}

/** A session that looks for messages for a moment and says that it has them. open: also those from before. */
export async function look (f, run, open = false) {
  const { messages } = await f.s.api('agent.listen', { run, wait: 0, open })
  if (messages.length) await f.s.api('agent.listen', { run, wait: 0, got: messages.map(m => m.id) })
  return messages
}

/** A program in this folder that Node runs. Windows starts it with a .cmd file, as npm makes them. Returns its path without that end. */
function script (folder, name, text) {
  fs.mkdirSync(folder, { recursive: true })
  const f = path.join(folder, name)
  if (process.platform === 'win32') { fs.writeFileSync(f + '.mjs', text); fs.writeFileSync(f + '.cmd', `@"${process.execPath}" "%~dp0\\${name}.mjs" %*\r\n`) } else fs.writeFileSync(f, `#!${process.execPath}\n${text}`, { mode: 0o755 })
  return f
}

/** A small program in place of `claude`: it notes what it was asked and answers with what is in the file `answer`. */
export function standIn (folder) {
  const f = script(folder, 'claude', `
import fs from 'node:fs'
const dir = import.meta.dirname
const mine = dir + '/running ' + process.pid
fs.writeFileSync(mine, '')
process.on('exit', () => fs.rmSync(mine, { force: true }))
let input = ''
process.stdin.on('data', d => { input += d }).on('end', async () => {
  fs.appendFileSync(dir + '/calls.jsonl', JSON.stringify({ args: process.argv.slice(2), input, cwd: process.cwd() }) + '\\n')
  const say = x => process.stdout.write(JSON.stringify(x) + '\\n')
  const answer = fs.existsSync(dir + '/answer') ? fs.readFileSync(dir + '/answer', 'utf8') : 'An answer of the command.'
  const session_id = 'session-1'
  const his = input.trim().split('\\n').at(-1) // what he typed last
  say({ type: 'system', subtype: 'init', session_id })
  await new Promise(resolve => setTimeout(resolve, his.includes('[slow]') ? 1500 : 30))
  if (his.includes('[limit]')) { say({ type: 'result', subtype: 'success', is_error: true, result: 'You have reached your limit.', session_id }); process.exit(1) }
  say({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: answer } }, session_id })
  say({ type: 'result', subtype: 'success', is_error: false, result: answer, session_id })
})
`)
  return {
    command: `"${f}"`,
    answer: text => fs.writeFileSync(path.join(folder, 'answer'), text),
    calls: () => { try { return fs.readFileSync(path.join(folder, 'calls.jsonl'), 'utf8').trim().split('\n').map(x => JSON.parse(x)) } catch { return [] } },
    /** How many of it work now. */
    running: () => fs.readdirSync(folder).filter(n => n.startsWith('running ')).length
  }
}

/**
 * And one in place of `codex`. `codex queue` notes what is put into a thread, as long as there is no file `broken`; `codex exec`
 * notes what it was asked and answers in the words of `--json`. thread(id): the record of a thread, as the app keeps it.
 */
export function codexIn (folder) {
  const f = script(folder, 'codex', `
import fs from 'node:fs'
const dir = import.meta.dirname
const args = process.argv.slice(2)
const note = (file, x) => fs.appendFileSync(dir + '/' + file, JSON.stringify(x) + '\\n')
if (args[0] === 'queue') {
  if (fs.existsSync(dir + '/slow')) await new Promise(resolve => setTimeout(resolve, 700))
  if (fs.existsSync(dir + '/broken')) { note('refused.jsonl', args); console.error('Something before.\\nError: the thread cannot be reached'); process.exit(1) }
  note('queue.jsonl', { args, id: process.env.CODEX_THREAD_ID ?? null, home: process.env.CODEX_HOME ?? null })
  console.log(fs.existsSync(dir + '/says') ? fs.readFileSync(dir + '/says', 'utf8') : 'Queued.')
} else {
  let input = ''
  process.stdin.on('data', d => { input += d }).on('end', async () => {
    note('exec.jsonl', { args, input, cwd: process.cwd() })
    const say = x => process.stdout.write(JSON.stringify(x) + '\\n')
    const his = input.trim().split('\\n').at(-1)
    console.error('2026-12-22T00:00:00Z WARN something that nobody needs')
    say({ type: 'thread.started', thread_id: '0199a213-81c0-7800-8aa1-bbab2a035a53' })
    say({ type: 'turn.started' })
    await new Promise(resolve => setTimeout(resolve, his.includes('[slow]') ? 1500 : 30))
    if (his.includes('[limit]')) { say({ type: 'error', message: 'Reconnecting... 1/5' }); say({ type: 'turn.failed', error: { message: 'You have reached your limit.' } }); process.exit(1) }
    say({ type: 'item.completed', item: { id: 'item_0', type: 'reasoning', text: '**Reading the paper**' } })
    say({ type: 'item.completed', item: { id: 'item_1', type: 'agent_message', text: 'I read the model first.', phase: 'commentary' } })
    say({ type: 'item.completed', item: { id: 'item_2', type: 'command_execution', command: 'cat main.tex', aggregated_output: '=== selected\\nnot this', exit_code: 0, status: 'completed' } })
    say({ type: 'item.completed', item: { id: 'item_3', type: 'agent_message', text: fs.existsSync(dir + '/gpt') ? fs.readFileSync(dir + '/gpt', 'utf8') : 'An answer of GPT.', phase: 'final_answer' } })
    say({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5 } })
  })
}
`)
  const lines = file => { try { return fs.readFileSync(path.join(folder, file), 'utf8').trim().split('\n').map(x => JSON.parse(x)) } catch { return [] } }
  const home = path.join(folder, 'codex home')
  return {
    command: `"${f}"`,
    home,
    /** For the settings: he can choose this one, too. */
    ai: { id: 'gpt', command: `"${f}" exec`, model: 'gpt-6.3-astra', effort: 'max', quick: 'low' },
    answer: text => fs.writeFileSync(path.join(folder, 'gpt'), text),
    /** What a new one was asked. */
    calls: () => lines('exec.jsonl'),
    /** What was put into threads: [thread, text]. */
    queued: () => lines('queue.jsonl').map(({ args }) => [args[args.indexOf('--thread') + 1], args[args.indexOf('--message') + 1]]),
    raw: () => lines('queue.jsonl'),
    refused: () => lines('refused.jsonl').length,
    /** What `codex queue` prints. */
    says: s => fs.writeFileSync(path.join(folder, 'says'), s),
    is: (state, on) => { const x = path.join(folder, state); if (on) fs.writeFileSync(x, ''); else fs.rmSync(x, { force: true }) },
    thread (id, model = 'gpt-6.3-astra', effort = 'max') {
      const d = path.join(home, 'sessions', '2026', '12', '22')
      fs.mkdirSync(d, { recursive: true })
      fs.writeFileSync(path.join(d, `rollout-2026-12-22T10-00-00-${id}.jsonl`), JSON.stringify({ type: 'turn_context', payload: { model, effort } }) + '\n')
      return id
    }
  }
}

/** projects.mjs with these words. */
export function projects (data, args, env = {}) {
  const r = spawnSync(process.execPath, [path.join(TOOL, 'bridge', 'projects.mjs'), ...args, data], { encoding: 'utf8', env: { ...process.env, ...env } })
  return { code: r.status, out: r.stdout, err: r.stderr }
}

/** A paper open in LaTeX Live, his window, and a stand-in for the command. times: when the session counts as gone. */
export async function desk (name, { text, times = '90000,180000', env = {}, settings = {} }) {
  const root = project(name, { 'main.tex': text, 'ref.bib': '@article{a, title={A}}\n' })
  const command = standIn(path.join(path.dirname(root), 'my programs & more'))
  const s = await start(root, { settings: { name: 'Morgan', aiCommand: command.command, aiNew: true, ...settings }, env: { LATEX_LIVE_AGENT: times, ...env } })
  const w = await window(s)
  const last = (ev, kind) => f.w.events.filter(e => e.ev === ev && (!kind || e.d.kind === kind)).at(-1)?.d
  const f = {
    s, w, command,
    /** Everything that is in the chat now. */
    chat: () => last('chat') ?? f.w.joined.ai.messages,
    agent: () => last('ai', 'agent')?.agent ?? f.w.joined.ai.agent,
    /** The threads that go to Claude, and all comments. */
    asks: () => last('ai', 'asks')?.asks ?? f.w.joined.ai.asks,
    comments: () => last('comments') ?? f.w.joined.comments,
    thread: id => { const c = f.comments().find(c => c.id === id); return c && [c, ...c.replies].map(x => [x.author.name, x.author.kind, x.text]) },
    connected: () => wait(() => f.agent().on, 'connected'),
    /** Printed and confirmed: from now on a message does not come again. */
    delivered: () => wait(() => f.onDisk().messages.concat(f.onDisk().asks || []).every(m => m.state !== 'sent'), 'delivered'),
    /** The command writes nothing any more. */
    idle: () => wait(() => { const last = new Map(f.w.joined.ai.jobs.map(j => [j.id, j.state])); for (const e of f.w.events) if (e.ev === 'ai' && e.d.id) last.set(e.d.id, e.d.state); return ![...last.values()].includes('running') }, 'the command has ended'),
    onDisk: () => JSON.parse(fs.readFileSync(path.join(s.data, 'projects', s.id, 'chat.json'), 'utf8')),
    /** LaTeX Live is killed and started again. */
    async restart (signal = 'SIGKILL') { f.w.close({ crash: true }); await f.s.stop(signal); f.s = await start(root, { data: s.data, env: { LATEX_LIVE_AGENT: times, ...env } }); f.w = await window(f.s) },
    async stop () { f.w.close(); await f.s.stop(); if (f.s.err) throw new Error('The program reported: ' + f.s.err) }
  }
  return f
}
