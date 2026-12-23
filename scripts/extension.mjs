#!/usr/bin/env node
// Packs the extension for his browser, "Ask AI in Overleaf", with the address and the key of the LaTeX Live that runs:
//
//   node scripts/extension.mjs [--data folder] [--out file.zip] [--fresh | --no-key]
//
// Next to the zip file stands the same as a folder. He drags the zip file onto chrome://extensions (developer mode on).
// Whoever has this file can ask his AI in his name and read the answers: it is only for his own computers. --fresh makes
// a new key; an extension with the old one stops working. A newer one takes the place of the one that he has.
// --no-key: for GitHub. Nothing in it is a secret; on each computer it shows a number the first time (bridge/allow.mjs).

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DATA, call } from '../bridge/lib.mjs'
import { zip } from '../server/zip.js'
import { extension } from '../server/extension.js'

const args = process.argv.slice(2)
const option = (name, or) => { const i = args.indexOf(name); return i < 0 ? or : args[i + 1] }
const data = path.resolve(option('--data', DATA))
const out = path.resolve(option('--out', path.join(data, 'Ask AI in Overleaf.zip')))

if (!/\.zip$/i.test(out)) { console.error('--out needs the name of a .zip file.'); process.exit(2) }
const folder = out.replace(/\.zip$/i, '')
// Beside it stands a folder of the same name. If one is there that is not from here, nothing of it is touched.
const ours = new Set([...fs.readdirSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'extension')), 'config.js', '.DS_Store'])
const there = fs.existsSync(folder) ? fs.readdirSync(folder) : []
const strange = there.find(n => !ours.has(n))
if (strange !== undefined) { console.error(`There is something else in ${folder}: ${strange}. Choose another name.`); process.exit(2) }

const { key, address } = await call(data, 'ask.key', { fresh: args.includes('--fresh') }, 20000)
if (!address) { console.error('LaTeX Live has no address: it is not online.'); process.exit(1) }
const files = extension(args.includes('--no-key') ? { address } : { address, key })
for (const n of there) fs.rmSync(path.join(folder, n))
fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
for (const f of files) fs.writeFileSync(path.join(folder, f.name), f.data, { mode: 0o600 })
fs.writeFileSync(out, zip(files), { mode: 0o600 })
console.log(out)
