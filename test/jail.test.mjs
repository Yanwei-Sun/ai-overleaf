// What the sandbox of macOS lets the compiler do while other people write in a paper (server/jail.js): with small programs of
// the system in place of tectonic, and with tectonic itself.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { jail, canJail } from '../server/jail.js'
import { project, start } from './lib/harness.mjs'

test('the compiler sees the paper and nothing else, writes only its own things, and has no network', { skip: !canJail }, async () => {
  const root = project('jail', { 'main.tex': 'x\n' })
  const top = path.dirname(root)
  const out = path.join(top, 'out')
  const secret = path.join(top, 'secret.txt')
  fs.mkdirSync(out, { recursive: true })
  fs.writeFileSync(secret, 'nobody reads this')
  const run = (cmd, args, more = {}) => { const [c, a] = jail(cmd, args, { read: [root], write: [out], ...more }); return spawnSync(c, a, { encoding: 'utf8', timeout: 15000 }) }

  assert.equal(run('/bin/cat', [path.join(root, 'main.tex')]).stdout, 'x\n')
  for (const f of [secret, path.join(root, '..', 'secret.txt'), '/etc/passwd', path.join(process.env.HOME, '.zshrc')]) {
    const r = run('/bin/cat', [f])
    assert.notEqual(r.status, 0, f)
    assert.equal(r.stdout, '', f)
    assert.notEqual(run('/bin/ls', [f]).status, 0, f) // not even whether it is there
  }
  assert.equal(run('/usr/bin/touch', [path.join(out, 'mine.txt')]).status, 0)
  for (const f of [path.join(top, 'escape.txt'), path.join(root, 'escape.tex')]) {
    run('/usr/bin/touch', [f])
    assert.equal(fs.existsSync(f), false, f)
  }
  assert.notEqual(run('/usr/bin/env', ['/bin/echo', 'another program']).status, 0)

  // A place in the network that answers; it has to be another program than this one, which waits for its results.
  const server = spawn(process.execPath, ['-e', 'const s = require("http").createServer((q, r) => r.end("answer")).listen(0, "127.0.0.1", () => console.log(s.address().port))'], { stdio: ['ignore', 'pipe', 'inherit'] })
  try {
    const port = await new Promise(resolve => server.stdout.once('data', d => resolve(String(d).trim())))
    const ask = more => run('/usr/bin/curl', ['-s', '-m', '8', `http://127.0.0.1:${port}/`], more)
    assert.equal(ask({ net: true }).stdout, 'answer') // only for the run that fetches a missing package
    const r = ask()
    assert.equal(r.stdout, '')
    assert.equal(r.status, 7) // refused at once, not a line that is slow
  } finally { server.kill() }
})

test('a paper with a link for co-authors compiles in the sandbox, without the network', { skip: !canJail }, async t => {
  const root = project('jail and tectonic', { 'main.tex': '\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\nA sentence, and $x^2$.\n\\immediate\\write18{touch written-by-tex.txt}\n\\end{document}\n' })
  const s = await start(root)
  assert.equal((await s.api('compile')).ok, true) // fetches what may be missing on this Mac
  await s.api('share.set', { kind: 'edit', on: true })
  const r = await s.api('compile')
  assert.equal(r.ok, true, r.failed)
  assert.equal(r.pages, 1)
  assert.equal(fs.existsSync(path.join(root, 'written-by-tex.txt')), false)
  t.diagnostic(`${r.seconds} s`)
  await s.stop()
  assert.equal(s.err, '')
})
