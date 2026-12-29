// A thread of the Codex app as the session that answers in a project of Overleaf. No program of it waits here, as for the other
// sessions (Line in ai.js): the server puts each question into the thread with `codex queue`, and that wakes it. It answers
// with bridge/say.mjs like everybody else. It counts as connected as long as that command works.

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { GONE, LOST, Line, around } from './ai.js'
import { ais, program } from './ais.js'
import { isCodex, queue, title } from './codex.js'
import { WINDOWS } from './program.js'
import { block, sweep } from '../bridge/block.mjs'

const SAY = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bridge', 'say.mjs')
const AGAIN = Number(process.env.LATEX_LIVE_AGAIN) || 5000 // so long after the command has failed it is tried once more, then less often
const THREAD = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

export class CodexLine extends Line {
  /** The key of the line to this thread; its number stands in it. */
  static key (thread) {
    thread = String(thread).trim().toLowerCase()
    if (!THREAD.test(thread)) throw new Error('This is not the number of a Codex thread. One looks like 0199a213-81c0-7800-8aa1-bbab2a035a53.')
    return 'c-' + thread
  }

  get thread () { return this.key.slice(2) }

  /** Under the name that the thread has in his app. */
  state () { return { ...super.state(), name: title(this.thread, this.home) || this.name } }

  get on () { return !this.failed }
  /** It has the question and was not heard of for long. That can be: nobody sees from here whether it still works on it. */
  get lost () { return !this.on || Date.now() - this.sign >= LOST }
  get gone () { return !!this.failed && Date.now() - this.failed > GONE }

  /** It answers here from now on. open: what an earlier session has had and not answered: nobody asks for that, so it goes out again. */
  begin (name, model, open, home = '') {
    this.home = home
    this.failed = this.tries = this.saved = 0
    for (const id of open) this.sent?.delete(id)
    this._heard(true, name || 'Codex', model)
    this.ring()
  }

  /** That it has lost a project is nothing for which it is woken. left: what it must still hear about questions that it has. */
  lose (note, left = []) { this.taken.push(...left.map(n => ({ ...n, kind: 'gone' }))); this.ring() }

  ring () {
    if (this.sending || this.app.overleaf?.ended || !this._next()) return
    clearTimeout(this.again)
    this.sending = this._send().catch(e => console.error('codex queue', e.message)).finally(() => { this.sending = null })
  }

  _next () { return this._waiting().find(m => !this.sent?.has(m.id)) }

  // One after the other, as he has asked them. What has arrived never goes out again; when the command fails, the same is tried
  // again after a while, or at once when there is something new.
  async _send () {
    this.sent ||= new Set()
    for (let m; !this.app.overleaf.ended && (m = this._next());) {
      const wrong = await queue({ cmd: ais(this.app).map(program).find(isCodex) || 'codex', env: { ...around(), ...(this.home && { CODEX_HOME: this.home }) }, thread: this.thread, text: this._text(m) })
      if (wrong) {
        if (!this.failed) console.error('codex queue', wrong.slice(0, 300))
        this.failed ||= Date.now()
        this.tries = (this.tries || 0) + 1
        this.again = setTimeout(() => this.ring(), Math.min(600000, AGAIN * 1.5 ** (this.tries - 1)))
        this.again.unref()
        this._check()
        return
      }
      this.failed = this.tries = 0
      this.sent.add(m.id)
      this.taken = this.taken.filter(n => n.id !== m.id)
      this._heard(true)
      for (const a of this._ais()) a.got([m.id])
    }
  }

  // The same block that listen.mjs prints, and below it how to answer.
  _text (m) {
    const files = path.join(this.app.data, 'agent')
    sweep(files)
    const quoted = s => `'${s.replace(/'/g, WINDOWS ? "''" : `'\\''`)}'`
    const say = `${WINDOWS ? '& ' : ''}${quoted(process.execPath)} ${quoted(SAY)} --data ${quoted(this.app.data)} ${m.id}`
    const how = '(new words for the paper below a line "=== selected" or "=== change <file>", as the top of say.mjs shows)'
    return block(m, files) + (m.kind === 'gone' ? '' : `To answer: ${WINDOWS ? `write the answer into a file ${how}, then: ${say} --file <that file>` : `${say} <<'END' ${how}`}. If it takes longer than half a minute, first: ${say} --working "what you do"\n`)
  }
}
Line.kinds['c-'] = CodexLine
