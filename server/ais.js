// The AIs that he can choose between in Overleaf. They stand in the settings, `ais`:
//
//   { id: 'opus' }                                                       the command that is set for the editor (aiCommand ...)
//   { id: 'gpt', command: 'codex exec', model: ..., effort: ..., quick: ... }    one with a command of its own
//
// Here each of them is { id, settings }: the settings with its own command in the place of the usual one. So everything that
// takes `app` for the command (another, usesClaude and start in ai.js) takes it for that one.

import fs from 'node:fs'
import path from 'node:path'
import { another, around, split, usesClaude } from './ai.js'
import { isCodex } from './codex.js'
import { MAIN } from '../shared/model.js'

export function ais (app) {
  const { ais: list, ...settings } = app.settings
  const all = []
  for (const a of Array.isArray(list) ? list : []) {
    if (!/^[\w-]{1,20}$/.test(a?.id || '') || all.some(x => x.id === a.id)) continue
    const of = k => typeof a[k] === 'string' ? a[k] : ''
    all.push({ id: a.id, settings: of('command') ? { ...settings, aiCommand: of('command'), aiModel: of('model'), aiEffort: of('effort'), aiQuick: of('quick') } : settings })
  }
  return all.some(a => a.id === MAIN) ? all : [{ id: MAIN, settings }, ...all]
}

export const program = ai => split(ai?.settings.aiCommand || '')[0] || ''
const is = ai => usesClaude(ai) ? 'claude' : isCodex(program(ai)) ? 'gpt' : ''

/** Is its program on this Mac? */
export function there (ai) {
  const cmd = program(ai)
  const can = f => { try { fs.accessSync(f, fs.constants.X_OK); return fs.statSync(f).isFile() } catch { return false } }
  return !!cmd && (cmd.includes('/') ? can(cmd) : around().PATH.split(':').some(d => d && can(path.join(d, cmd))))
}

/** The AI that is meant: by its id, or by a word of its name ("astra"). */
export function named (app, word) {
  const all = ais(app)
  const has = s => String(s ?? '').toLowerCase()
  const hit = all.filter(a => a.id === word)
  if (!hit.length && word) hit.push(...all.filter(a => `${a.id} ${has(another(a))}`.split(' ').includes(has(word))))
  if (hit.length === 1) return hit[0].id
  throw new Error(`Which AI? There are: ${all.map(a => `${a.id} (${another(a)})`).join(', ')}.`)
}

/** The AI that a session is, by its model and its number. One of a maker that none of them has counts as the first. */
export function kindOf (app, { model = '', codex = false } = {}) {
  const kind = codex || /\bgpt\b|codex/i.test(model) ? 'gpt' : 'claude'
  return ais(app).find(a => is(a) === kind)?.id ?? MAIN
}
