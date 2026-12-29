// A server for this computer alone, at http://127.0.0.1:47190. It puts the button for Chrome into the folder "button" of the
// project, with its own address and the key in it: no number has to be typed. Chrome loads it from there. Every start brings
// the newest version into that folder, and Chrome finds it by itself (extension/bg.js).

import fs from 'node:fs'
import path from 'node:path'
import { extension } from '../server/extension.js'
import { readJson, writeOwn } from '../server/fsutil.js'

export const TOOL = path.join(import.meta.dirname, '..')
export const BUTTON = path.join(TOOL, 'button')

/**
 * Writes the button into its folder. Only what is new is written, and the manifest last: when Chrome sees the new version, all
 * of it is there. Returns 'new' when there was none, 'other' when the same version has another address or key now, or ''.
 */
export function put ({ address, key }) {
  const is = f => { try { return fs.readFileSync(path.join(BUTTON, f)) } catch { return null } }
  const last = f => f.name === 'manifest.json'
  const files = extension({ address, key, updates: true }).sort((a, b) => last(a) - last(b))
  const was = readJson(path.join(BUTTON, 'manifest.json'), null)?.version
  const config = files.find(f => f.name === 'config.js')
  const other = !is('config.js')?.equals(config.data) && was === JSON.parse(files.at(-1).data).version
  fs.mkdirSync(BUTTON, { recursive: true, mode: 0o700 })
  for (const f of files) if (!is(f.name)?.equals(f.data)) writeOwn(path.join(BUTTON, f.name), f.data)
  for (const n of fs.readdirSync(BUTTON)) if (!/^[._]/.test(n) && !files.some(f => f.name === n)) fs.rmSync(path.join(BUTTON, n), { recursive: true, force: true })
  return !was ? 'new' : other ? 'other' : ''
}

/** What to do now. news: what put() has said. stop: how it is ended. */
export function hello (news, stop) {
  const more = {
    new: `
Put the button into Chrome (once):
  1. Open chrome://extensions and switch on "Developer mode" at the top right.
  2. Drag this folder onto that page:
     ${BUTTON}
  3. Reload your paper in Overleaf and press "Ask AI". If Chrome asks about apps on this device, press "Allow".

To connect a chat that knows your paper, tell it:
  Read AGENTS.md in ${TOOL} and connect this chat to my Overleaf project <its address>
`,
    other: '\nThe address of the server is new. On chrome://extensions, press the round arrow on the card "Ask AI in Overleaf".\n'
  }
  return `Ask AI in Overleaf is running.${news === 'new' ? '' : ` The button for Chrome is in ${BUTTON}`}\n${more[news] || ''}${news === 'new' ? '\n' : ''}${stop}`
}
