// The extension for his browser, "Ask AI in Overleaf": the files in extension/ with the address and the key of this program.
// Whoever has the key can ask in his name and read the answers: it is only for his own computers. Without a key the button
// shows a number the first time, and gets it when he has said that number to his AI (pairing.js): that one can stand on GitHub.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const from = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'extension')

/** The version that is given out now. A change in extension/ needs a new number, or nobody hears of it. */
export const version = JSON.parse(fs.readFileSync(path.join(from, 'manifest.json'), 'utf8')).version

/** All its files, for the zip file or for a folder. updates: newer ones come into the same folder (bg.js takes them). */
export function extension ({ address, key, updates }) {
  const files = fs.readdirSync(from).filter(f => !f.startsWith('.') && f !== 'config.js').sort().map(name => ({ name, data: fs.readFileSync(path.join(from, name)) }))
  return [...files, { name: 'config.js', data: Buffer.from(`globalThis.ASK = ${JSON.stringify({ server: address, key, updates })}\n`) }]
}
