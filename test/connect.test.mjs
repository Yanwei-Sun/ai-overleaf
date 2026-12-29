// The button from GitHub has no key in it. How a new computer gets it: it shows a number, he says it to his AI on the Mac.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { Pairing, browser } from '../server/pairing.js'
import { TOOL, project, start } from './lib/harness.mjs'
import { free, standIn } from './lib/bridge.mjs'

const HERE = 'http://papers.test'
const alive = setInterval(() => {}, 1000) // whoever waits for a number does not keep the program running
after(() => clearInterval(alive))
const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36'

test('a number counts for 15 minutes, for one browser, and there are never two of the same', async () => {
  let t = 0
  const p = new Pairing({ now: () => t })
  const a = p.begin('A')
  const b = p.begin('B')
  assert.match(a.code, /^\d{4}$/)
  assert.notEqual(a.code, b.code)
  assert.deepEqual(await p.wait(a.id, 5), {})
  const waits = p.wait(a.id, 5000)
  assert.throws(() => p.allow('', 'K'), /No computer shows/)
  assert.throws(() => p.allow('99999', 'K'), /No computer shows/)
  assert.deepEqual(p.allow(` ${a.code.slice(0, 2)} ${a.code.slice(2)} `, 'K'), { who: 'A' })
  assert.deepEqual(await waits, { key: 'K' })
  assert.deepEqual(await p.wait(a.id, 5), { key: 'K' }) // the line broke before it had arrived: once more
  assert.deepEqual(await p.wait(b.id, 5), {})
  assert.deepEqual(await p.wait(b.code, 5), { over: true }) // the number is not what it waits with
  for (const x of ['', 'x', '__proto__', undefined]) assert.deepEqual(await p.wait(x, 5), { over: true })
  t += 15 * 60e3 + 1
  assert.deepEqual(await p.wait(b.id, 5), { over: true })
  assert.throws(() => p.allow(b.code, 'K'), /No computer shows/)
  // Somebody asks for numbers without end: the oldest ones go, and nothing piles up.
  const first = p.begin('first')
  const hears = p.wait(first.id, 5000)
  const all = Array.from({ length: 500 }, (_, i) => p.begin('n' + i))
  assert.deepEqual(await hears, { over: true })
  assert.equal(p.open.size, 40)
  const now = all.slice(-40).map(x => x.code)
  assert.equal(new Set(now).size, 40)
  // A number that had to make room is never given to another browser while he may still read it on his screen.
  assert.equal(new Set([first, ...all].map(x => x.code)).size, 501)
  assert.throws(() => p.allow(first.code, 'K'), /No computer shows/)
  // Pages that wait again and again with the same one do not pile up either.
  const many = Array.from({ length: 50 }, () => p.wait(all.at(-1).id, 5000))
  assert.ok(p.open.get(all.at(-1).id).waits.size <= 4)
  p.allow(all.at(-1).code, 'Z')
  assert.equal((await Promise.all(many)).filter(x => x.key === 'Z').length, 4)
  // Without end there are none at all for a while, and half an hour later there are again.
  assert.throws(() => { for (;;) p.begin('flood') }, /Too many computers/)
  assert.ok(p.given.size <= 3000)
  assert.throws(() => p.begin('he'), /Too many computers/)
  t += 30 * 60e3 + 1
  assert.match(p.begin('he').code, /^\d{4}$/)
  assert.equal(p.given.size, 1)
})

test('which browser it is', () => {
  assert.equal(browser(CHROME), 'Chrome on a Mac')
  assert.equal(browser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0'), 'Edge on Windows')
  assert.equal(browser('Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36'), 'Chrome on a Chromebook')
  assert.equal(browser('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:150.0) Gecko/20100101 Firefox/150.0'), 'Firefox on a Mac')
  for (const x of [undefined, '', '<b>\n[2K']) assert.equal(browser(x), 'A browser')
})

test('a new computer gets the key only when he has said its number on the Mac', async () => {
  const port = await free()
  const root = project('connect', { 'main.tex': 'x\n' })
  const command = standIn(path.join(path.dirname(root), 'my programs'))
  const s = await start(root, { settings: { name: 'Morgan', aiCommand: command.command, aiNew: true }, env: { LATEX_LIVE_OUTSIDE: String(port) } })
  await s.api('online.set', { on: true, address: HERE })
  const { key } = await s.api('ask.key')
  const post = (where, o = {}, headers = {}) => fetch(`http://127.0.0.1:${port}${where}`, { method: 'POST', redirect: 'manual', headers: { Origin: HERE, 'User-Agent': CHROME, ...headers }, body: JSON.stringify(o) })
  const ask = async (method, o) => (await (await post('/ask/' + method, o)).json()).result
  const allow = (...a) => execFileSync(process.execPath, [path.join(TOOL, 'bridge', 'allow.mjs'), ...a], { encoding: 'utf8', stdio: 'pipe' })

  const text = await (await post('/ask/connect')).text()
  assert.ok(!text.includes(key))
  const { id, code, ai } = JSON.parse(text).result
  assert.match(code, /^\d{4}$/)
  assert.ok(id.length >= 32)
  assert.equal(ai, 'Claude')
  const other = await ask('connect')
  const waits = ask('connected', { id })
  // Neither the number nor what it waits with opens anything.
  for (const k of [id, code]) assert.equal((await post('/ask/wait', {}, { Authorization: 'Bearer ' + k })).status, 403)
  // From outside nobody can say it: not a stranger, not a browser with the key, not a co-author, not another page.
  assert.ok([403, 404].includes((await post('/api/ask.allow', { code })).status))
  assert.equal((await post('/ask/allow', { code }, { Authorization: 'Bearer ' + key })).status, 404)
  assert.equal((await fetch(`${s.base}/api/ask.allow`, { method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: JSON.stringify({ code }) })).status, 403)
  assert.equal((await post('/ask/connect', {}, { Origin: 'https://www.overleaf.com' })).status, 403)
  assert.equal((await fetch(`http://127.0.0.1:${port}/ask/connect`)).status, 404)
  assert.equal(await post('/ask/connected', { id: 'x'.repeat(9000) }).then(r => r.ok, () => false), false) // too long: it hangs up
  assert.deepEqual(await ask('connected', { id: 'x' }), { over: true })
  assert.deepEqual(await ask('connected', { id: { toString: 1 } }), { over: true })
  // A wrong number, and none.
  const wrong = String(1000 + (Number(code) - 999) % 9000)
  if (wrong !== other.code) assert.throws(() => allow(wrong, s.data), /No computer shows this number now/)
  assert.throws(() => allow('hello', s.data), /four digits/)
  // He says it.
  assert.equal(allow(code, s.data), 'Connected: Chrome on a Mac.\n')
  assert.deepEqual(await waits, { key })
  assert.equal((await post('/ask/wait', { project: { id: '0123456789abcdef01234533', name: 'A paper' }, wait: 0 }, { Authorization: 'Bearer ' + (await ask('connected', { id })).key })).status, 200)
  assert.match(fs.readFileSync(path.join(s.data, 'visits.log'), 'utf8'), /button \| Chrome on a Mac/)
  // The other one has heard nothing.
  assert.equal([...(await Promise.race([ask('connected', { id: other.id }), new Promise(resolve => setTimeout(resolve, 300, []))]))].length, 0)

  // The pack for GitHub: the address, and nothing that opens anything.
  const out = path.join(path.dirname(root), 'packed', 'Ask-AI-in-Overleaf.zip')
  fs.mkdirSync(path.dirname(out), { recursive: true })
  execFileSync(process.execPath, [path.join(TOOL, 'scripts', 'extension.mjs'), '--data', s.data, '--out', out, '--no-key'])
  const folder = out.replace(/\.zip$/, '')
  assert.equal(fs.readFileSync(path.join(folder, 'config.js'), 'utf8'), `globalThis.ASK = ${JSON.stringify({ server: HERE })}\n`)
  const secrets = [key, fs.readFileSync(path.join(s.data, 'token'), 'utf8').trim()]
  for (const f of [out, ...fs.readdirSync(folder).map(n => path.join(folder, n))]) for (const x of secrets) assert.ok(!fs.readFileSync(f).includes(x), f)
  await s.stop()
  assert.equal(s.err, '')
})
