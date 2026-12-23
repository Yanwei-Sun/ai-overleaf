// Review 3: who has a project. Each test says what should happen.
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { P, desk } from './lib/r3-desk.mjs'
import { wait } from './lib/bridge.mjs'
import { TOOL, sleep } from './lib/harness.mjs'

const HAS = /comes here now|belongs to another session/
const free = (f, who) => new Promise((resolve, reject) => execFile(process.execPath, [path.join(TOOL, 'bridge', 'projects.mjs'), '--free', P.id, f.s.data], { env: { ...process.env, LATEX_LIVE_WHO: who } }, (e, out) => e ? reject(e) : resolve(out)))

test('a listener from before (without `who`) that does not get the line is told to end; it must not ask without a pause', async () => {
  const f = await desk('r3 before')
  const l = await f.session('main', ['--chat', '--overleaf', P.id])
  // One request of the listener of 07b976c. It knows `end`; `with` it does not know, and then it asks again at once.
  const t = Date.now()
  const r = await f.s.api('agent.listen', { name: 'Claude', line: '', run: 'from before', got: [], wait: 3 })
  assert.ok(r.end || Date.now() - t > 2000, `an answer after ${Date.now() - t} ms, without "end": ${JSON.stringify(r)}`)
  await l.kill(); await f.stop()
})

test('a session gets its project back: it does not hear that another one has it', async () => {
  const f = await desk('r3 back again')
  await (await f.session('Claude (music)')).kill()
  const other = f.listen('Codex', ['--overleaf', P.id, '--take'])
  await wait(() => HAS.test(other.out), 'taken')
  await sleep(300)
  const l = f.listen('Claude (music)', ['--overleaf', P.id, '--take'])
  await wait(() => HAS.test(l.out), 'taken back')
  await sleep(1000)
  assert.doesNotMatch(l.out, /has taken the Overleaf project/, 'the guide says: "If you read this, end your listener"; then nobody listens for the project')
  await other.kill(); await l.kill(); await f.stop()
})

test('another session gives the project back to new Claudes: the one that has it hears it, and does not take it again by itself', async () => {
  const f = await desk('r3 given back')
  const l = await f.session('Claude (music)')
  await free(f, 'another session')
  await sleep(1000)
  const heard = l.out.split('\n').slice(1).join('\n')
  await l.kill()
  const next = f.listen('Claude (music)') // the loop of the guide starts it again after 30 minutes
  await sleep(1500)
  assert.ok(heard.trim() || !/comes here now/.test(next.out), 'the session has heard nothing, and with its next start it has the project again')
  await next.kill(); await f.stop()
})
