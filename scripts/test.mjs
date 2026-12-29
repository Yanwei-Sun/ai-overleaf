// Runs the test files one after another: node scripts/test.mjs [--no-browser] [part of a file name …]
// Every file starts and closes its own servers and browsers, and works on copies in sandbox/.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'test')
const wanted = process.argv.slice(2).filter(a => !a.startsWith('--'))
const quiet = process.argv.includes('--no-browser') // without those that need one, and what sets up the computer
const files = fs.readdirSync(dir).filter(f => f.endsWith('.test.mjs') && (!wanted.length || wanted.some(w => f.includes(w))) && !(quiet && /page|look|fresh|autostart/.test(f))).sort()
const rows = []
for (const f of files) {
  const t = Date.now()
  // Force: a helper of the test browser sometimes stays, and the file would never end.
  const r = spawnSync(process.execPath, ['--test', '--test-force-exit', '--test-reporter=tap', path.join(dir, f)], { encoding: 'utf8', maxBuffer: 1 << 28 })
  const count = what => Number(new RegExp(`^# ${what} (\\d+)`, 'm').exec(r.stdout)?.[1] || 0)
  rows.push({ file: f, passed: count('pass'), failed: count('fail') + count('cancelled') + (r.status && !count('fail') && !count('cancelled') ? 1 : 0), seconds: Math.round((Date.now() - t) / 1000) })
  console.log(`${rows.at(-1).failed ? 'FAILED' : 'ok    '} ${f}: ${rows.at(-1).passed} passed, ${rows.at(-1).failed} failed, ${rows.at(-1).seconds} s`)
  // What failed, and what the tests say about themselves.
  let more = 0
  for (const l of r.stdout.split('\n')) {
    const text = /^\s+error: \|-/.test(l)
    if (/^\s*not ok|^\s+(error|message|location): |^# (?!Subtest|tests|suites|pass|fail|cancelled|skipped|todo|duration|warning: in the working copy)/.test(l) || more > 0) console.log('       ' + l.trim().slice(0, 300))
    more = text ? 8 : more - 1
  }
  if (r.stderr.trim()) console.log(r.stderr.trim().slice(0, 2000))
}
const failed = rows.reduce((n, r) => n + r.failed, 0)
console.log(`\n${rows.reduce((n, r) => n + r.passed, 0)} passed, ${failed} failed, in ${rows.length} files`)
process.exit(failed ? 1 : 0)
