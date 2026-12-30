// One message from LaTeX Live as a block of lines, as a session reads it: listen.mjs prints it, and the server puts it into a
// thread of the Codex app (server/codexline.js).
//
// Nothing of a message is ever a part of a command. In a block, every line that he or somebody else wrote begins with
// "| " (his message) or "> " (words of the paper, and what was said before), so that no text can look like a line of ours.

import fs from 'node:fs'
import path from 'node:path'

// One line for one line: no other signs that end a line or move the cursor.
const clean = s => String(s ?? '').replace(/\r\n?|[\u2028\u2029\u0085\v\f]/g, '\n').replace(/[\0-\x08\x0e-\x1f\x7f-\x9f]/g, '')
export const word = s => clean(s).replace(/\s+/g, ' ').trim()

/** Texts that were too long for a block, from more than a week ago, go. */
export function sweep (files) {
  try { for (const f of fs.readdirSync(files)) { const p = path.join(files, f); if (Date.now() - fs.statSync(p).mtimeMs > 7 * 864e5) fs.rmSync(p) } } catch {}
}

// The first `max` signs; if there are more, the whole text is in a file.
function part (files, m, what, text, mark, max) {
  text = clean(text).replace(/\s+$/, '')
  let shown = text
  let more = ''
  if (text.length > max) {
    const f = path.join(files, `${m.id.replace(/[^\w-]/g, '')}-${what}.txt`)
    try {
      fs.mkdirSync(files, { recursive: true, mode: 0o700 })
      fs.writeFileSync(f, text + '\n', { mode: 0o600 })
      more = `[cut: all ${text.length} characters are in ${f}]\n`
    } catch (e) { max = Infinity } // no place for a file: everything here
    if (max < Infinity) shown = [...text.slice(0, max + 1)].slice(0, -1).join('').trimEnd()
  }
  return shown.split('\n').map(l => mark + l + '\n').join('') + more
}

// Who said what stays clear: later lines are set in, so that nobody can write a line that looks like the words of another.
const said = x => `${word(x.from)}${x.guest && !/\(guest\)$/.test(x.from) ? ' (guest)' : ''}: ${clean(x.text).trim().replace(/\n/g, '\n    ')}`

/** files: the folder for what is too long for a block. */
export function block (m, files) {
  if (m.why === 'trouble') return `LaTeX Live: the button in Overleaf needs a repair, in ${word(m.project.name)}: ${word(m.text)}\n`
  if (m.why === 'failed') return `LaTeX Live: the new words for message ${m.of} could not go into the paper in Overleaf: ${word(m.text)}\n`
  if (m.why === 'waits') return `LaTeX Live: your new words for message ${m.of} are not in the paper yet, in "${word(m.file).replace(/"/g, "'")}": ${word(m.text)} They wait for his click. If the words there have changed since, read the file as it is now and answer the message once more.\n`
  if (m.why === 'taken') return `LaTeX Live: another session, "${word(m.text)}", has taken the Overleaf project "${word(m.project.name) || m.project.id}". Its questions do not come here any more.\n`
  if (m.why === 'freed') return `LaTeX Live: the Overleaf project "${word(m.project.name) || m.project.id}" was given back: a new AI answers there now. End this listener, or start it without this project; else it takes it again with its next start.\n`
  if (m.kind === 'gone') return `LaTeX Live: ${m.why === 'other' ? 'another AI has answered' : 'he has taken back'} message ${m.of}. Nothing to do for it.\n`
  const name = s => m.kind === 'overleaf' ? `"${word(s).replace(/"/g, "'")}"` : word(s) // in Overleaf a co-author can give the paper and its files a name that looks like more words of ours
  let s = `LaTeX Live ${m.kind} message ${m.id} from ${word(m.from)}${m.again ? ' (still open)' : ''}\npaper: ${name(m.project.name)} in ${word(m.project.root)}\n`
  const where = [m.file && name(m.file), m.line && `line ${m.line}`].filter(Boolean).join(', ')
  if (where) s += `at: ${where}\n`
  if (m.where === 'page' && m.page) s += `PDF page: ${Number(m.page)}\n`
  if (m.where === 'page' && m.guess?.file) s += `probably: ${name(m.guess.file)}${m.guess.line ? `, line ${m.guess.line}` : ''}\n`
  if (m.copy) s += `the whole file, as it was then: ${word(m.copy)}\n`
  if (m.folder) s += `the whole paper, as it was then: ${word(m.folder)}\n`
  if (m.twin) s += `the other version: ${name(m.twin.file)}${m.twin.same === false ? ', with other words at this place' : ''}. A change goes there too, by itself, if its old words stand there once; if not, give that one as well. Only here: a line "=== one version" at the end.\n`
  if (m.new !== undefined) s += `old words:\n${part(files, m, 'selection', m.selection || '(none)', '> ', 1500)}new words:\n${part(files, m, 'new', m.new || '(none)', '> ', 1500)}`
  else if (m.selection) {
    s += `${m.kind === 'comment' ? 'comment on' : m.where === 'page' ? 'selected in the PDF or on the screen' : 'selected'}:\n${part(files, m, 'selection', m.selection, '> ', 600)}`
    if (m.where === 'page' && (m.near?.before || m.near?.after)) s += `context in the PDF (selected between « »):\n${part(files, m, 'context', `${m.near.before || ''}«${m.selection}»${m.near.after || ''}`, '> ', 800)}`
  }
  const before = m.comment?.thread || m.thread
  if (before?.length) s += `thread so far:\n${part(files, m, 'thread', before.map(said).join('\n'), '> ', 3000)}`
  return s + `message:\n${part(files, m, 'message', m.text, '| ', 4000)}`
}
