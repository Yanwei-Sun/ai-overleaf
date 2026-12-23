// For test/r3-*.test.mjs: the program with the button in Overleaf switched on, as in test/overleaf.test.mjs, and what the
// page in the box does with new words (client/overleaf.js: use()).
import assert from 'node:assert/strict'
import path from 'node:path'
import { free, listener, standIn, wait } from './bridge.mjs'
import { project, start } from './harness.mjs'
import { plan } from '../../shared/place.js'

export const P = { id: '0123456789abcdef01234533', name: 'A paper & notes' }
export const Q = { id: 'a'.repeat(24), name: 'Music' }
export const FILE = { id: '0123456789abcdef01234556', name: 'main.tex', path: 'main.tex' }
export const TEXT = 'The guest pays a tea. We compare two formats.\n\nThe guest pays a tea. The end is near.\n'
const HERE = 'http://papers.test'

/** times: LATEX_LIVE_AGENT: heard of, lost, gone (ms). before(data): what is in the data folder already. */
export async function desk (name, { times = '90000,180000', more = {}, before } = {}) {
  const port = await free()
  const root = project(name, { 'main.tex': 'x\n' })
  before?.(path.join(path.dirname(root), 'data'))
  const command = standIn(path.join(path.dirname(root), 'my programs'))
  const env = { LATEX_LIVE_OUTSIDE: String(port), LATEX_LIVE_AGENT: times, ...more }
  const s = await start(root, { settings: { name: 'Morgan', aiCommand: command.command, aiNew: true }, env })
  await s.api('online.set', { on: true, address: HERE })
  const { key } = await s.api('ask.key')
  const f = {
    s, command, port, key,
    /** A request of the page in the box. */
    ask: async (method, o = {}) => {
      const r = await fetch(`http://127.0.0.1:${port}/ask/${method}`, { method: 'POST', headers: { Authorization: 'Bearer ' + key, Origin: HERE }, body: JSON.stringify({ project: P, ...o }) })
      const x = await r.json()
      if (x.error) throw Object.assign(new Error(x.error), { status: r.status, code: x.code })
      return x.result
    },
    send: (text, o = {}) => f.ask('send', { text, file: FILE, line: 1, selection: 'We compare two formats.', at: 22, whole: TEXT, ...o }),
    /** He asks about these words of the text. */
    about: (whole, words, o = {}) => f.send('Can you improve this?', { whole, selection: words, at: whole.indexOf(words), ...o }),
    now: (o = {}) => f.ask('wait', { wait: 0, ...o }),
    threads: async o => (await f.now(o)).threads,
    message: async (id, o) => (await f.threads(o)).flatMap(t => t.messages).find(m => m.id === id),
    /** The new words in the last answer of a conversation. */
    change: async thread => (await f.threads()).find(t => t.id === thread).messages.at(-1).changes[0],
    /** He presses Replace: the text afterwards, or what the box says instead. */
    press: async (text, c, { back = false, anyway = false } = {}) => {
      const x = plan(c, c.base ? await f.ask('was', { base: c.base }) : null, text, back)
      if (x.done) return text
      if (x.gone) return 'the box says: this passage has changed too much since'
      if (x.other !== undefined && !anyway) return 'the box says: these words have changed since'
      return text.slice(0, x.from) + (back ? c.old : c.new) + text.slice(x.to)
    },
    listen: (who, args = ['--overleaf', P.id], env = {}) => listener(f.s.data, ['--name', who, ...args], { LATEX_LIVE_WHO: who, ...env }),
    /** A session that has the project and prints what he asks. */
    session: async (who = 'Claude', args) => { const l = f.listen(who, args); await wait(async () => (await f.now()).agent.on, 'connected'); return l },
    got: (l, id) => wait(() => l.out.includes(`message ${id} from`), 'printed: ' + id),
    delivered: id => wait(async () => (await f.message(id)).state !== 'sent', 'delivered'),
    answer: (id, text, o = {}) => f.s.api('agent.answer', { id, text, ...o }),
    /** The program is killed and started again. */
    again: async () => { await f.s.stop('SIGKILL'); f.s = await start(root, { data: s.data, env }) },
    stop: () => f.s.stop()
  }
  return f
}

/** Not a letter is different. */
export const same = (is, should, why) => assert.deepStrictEqual(is, should, why)
