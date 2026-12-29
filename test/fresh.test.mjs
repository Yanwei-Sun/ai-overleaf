// What somebody new does, on every system: the project in an empty folder, "npm install", "npm start", the folder "button"
// in Chrome, and a question in Overleaf. All of it is real, except for Overleaf's page and the AIs: small programs answer in
// the place of `claude` and `codex`. LL_CHROME: the program of Google Chrome for Testing.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { TOOL, chrome, picture, wait as pause } from './page-lib.mjs'
import { FILES, LONG, MAIN, developer, hands, installed, look, until, words } from './lib/overleaf-desk.mjs'
import { free, standIn } from './lib/bridge.mjs'
import { ID, overleaf } from './lib/overleaf-page.mjs'
import { lives, type } from './lib/terminal.mjs'

const WINDOWS = process.platform === 'win32'
const SHORT = 'The second is better in many cases.'
const PAPER = `https://www.overleaf.com/project/${ID}`

/** The project as it comes from GitHub. In the work copy it is made first. */
function get (folder) {
  const publish = fileURLToPath(new URL('../scripts/publish.mjs', import.meta.url))
  const git = (...a) => execFileSync('git', ['-C', folder, '-c', 'user.name=x', '-c', 'user.email=x@x', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', stdio: 'pipe' })
  if (fs.existsSync(publish)) execFileSync(process.execPath, [publish, '--to', folder], { stdio: 'pipe' })
  else {
    for (const f of execFileSync('git', ['-C', TOOL, 'ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(f => f && fs.existsSync(path.join(TOOL, f)))) fs.cpSync(path.join(TOOL, f), path.join(folder, f))
    git('init', '-q')
  }
  git('add', '-A')
  git('commit', '-q', '-m', 'All')
  return git
}

/** An empty home folder, and first of all our programs. */
function around (home, programs) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(?:path|home|userprofile|home(?:drive|path)|(?:local)?appdata|xdg_\w+|(?:claude|codex|latex_live|npm|node|ll)_.*|claudecode)$/i.test(k)))
  const more = { PATH: [programs, path.dirname(process.execPath), WINDOWS ? process.env.PATH : '/usr/bin:/bin:/usr/sbin:/sbin'].join(path.delimiter) }
  for (const k of WINDOWS ? ['USERPROFILE', 'APPDATA', 'LOCALAPPDATA'] : ['HOME']) { more[k] = k.endsWith('DATA') ? path.join(home, k) : home; fs.mkdirSync(more[k], { recursive: true }) }
  return { ...env, ...more }
}

test('somebody new: npm install, npm start, the folder in Chrome, a question', async t => {
  // A folder with blanks, a "&" and a letter that is not in ASCII.
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'Zoë & papers ')))
  const folder = path.join(dir, 'ai-overleaf')
  const button = path.join(folder, 'button')
  const programs = path.join(dir, 'programs')
  const command = standIn(programs)
  const env = around(path.join(dir, 'home'), programs)
  // On the machines that are there for tests exactly as it is typed; elsewhere this address may be in use.
  const usual = !!process.env.GITHUB_ACTIONS
  const address = usual ? 'http://127.0.0.1:47190' : `http://127.0.0.1:${await free()}`
  const start = usual ? 'npm start' : `npm start -- ${address}`
  if (!usual) env.LATEX_LIVE_PORTS = String(await free())
  const answers = async () => { try { return (await fetch(address + '/ask', { signal: AbortSignal.timeout(2000) })).status === 200 } catch { return false } }
  const bridge = (name, args, input) => new Promise(resolve => {
    const p = spawn(process.execPath, [path.join('bridge', name), ...args], { cwd: folder, env, stdio: ['pipe', 'pipe', 'pipe'] })
    const r = { out: '' }
    for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', d => { r.out += d })
    p.on('close', code => resolve({ ...r, code }))
    p.stdin.end(input ?? '')
  })
  let git, server, b, o, listener, said
  const h = {}
  const problems = []
  let stopped = false // then the page cannot reach the server, and that is no problem
  const step = async (name, f) => { let bad; await t.test(name, async () => { try { await f() } catch (e) { bad = e; throw e } }); if (bad) throw new Error(`"${name}" failed`) }

  try {
    await step('npm install builds it by itself', () => {
      git = get(folder)
      const r = spawnSync('npm install', { cwd: folder, shell: true, encoding: 'utf8' })
      assert.equal(r.status, 0, r.stdout + r.stderr)
      assert.doesNotMatch(r.stdout + r.stderr, /warn|error/i)
      assert.ok(fs.existsSync(path.join(folder, 'dist', 'overleaf.html')))
      assert.equal(git('status', '--porcelain'), '', 'nothing that belongs to the project has changed')
    })

    await step('npm start: a moment later it answers, and it says what to do', async () => {
      const t0 = Date.now()
      server = type(start, { cwd: folder, env })
      await until(answers, 'an answer', 30000).catch(e => { throw new Error(e.message + '\n' + server.out) })
      const s = (Date.now() - t0) / 1000
      t.diagnostic(`it answers after ${s.toFixed(1)} s`)
      await until(() => server.out.includes('Ctrl+C'), 'what to do')
      assert.equal(server.out.slice(server.out.indexOf('Ask AI')).replaceAll('\r', '').trim(), `Ask AI in Overleaf is running.

Put the button into Chrome (once):
  1. Open chrome://extensions and switch on "Developer mode" at the top right.
  2. Drag this folder onto that page:
     ${button}
  3. Reload your paper in Overleaf and press "Ask AI". If Chrome asks about apps on this device, press "Allow".

To connect a chat that knows your paper, tell it:
  Read AGENTS.md in ${folder} and connect this chat to my Overleaf project <its address>

Leave this window open while you use it. Ctrl+C stops it.`)
      const config = fs.readFileSync(path.join(button, 'config.js'), 'utf8')
      const ASK = JSON.parse(config.slice(config.indexOf('{')))
      assert.deepEqual([ASK.server, ASK.updates, ASK.key.length > 30], [address, true, true])
      assert.ok(!server.out.includes(ASK.key), 'no key in what it says')
      if (!WINDOWS) for (const f of ['', ...fs.readdirSync(button)]) assert.equal(fs.statSync(path.join(button, f)).mode & 0o77, 0, 'for this user alone: ' + f)
      assert.equal(git('status', '--porcelain'), '')
    })

    await step('the folder in Chrome: a new AI answers, and its words stand in the paper', async () => {
      o = await overleaf(FILES)
      b = await chrome({ width: 1380, height: 860, extension: button, args: [`--host-resolver-rules=MAP www.overleaf.com:443 127.0.0.1:${o.port}`, '--ignore-certificate-errors'] })
      const p = await b.newPage()
      p.on('pageerror', e => problems.push(String(e.stack || e)))
      const problem = s => { if (!/ERR_ABORTED/.test(s) && !(stopped && /net::ERR_/.test(s))) problems.push(s) }
      p.on('console', m => { if (['error', 'warn'].includes(m.type())) problem(m.text()) })
      p.on('requestfailed', r => problem(r.url() + ' ' + r.failure()?.errorText))
      Object.assign(h, hands(p, 'fresh'), { b })
      // A click elsewhere: words that are still selected would move with the mouse.
      h.away = async () => { await p.keyboard.press('Escape'); await until(async () => !await h.shown(), 'the box is closed'); const r = await p.evaluate(() => window.view.coordsAtPos(0)); await p.mouse.click(r.left + 1, r.top + 5); await pause(200) }
      h.field = ms => until(() => h.box(() => document.activeElement?.tagName === 'TEXTAREA'), 'the field', ms)
      await developer(h)
      await p.goto(PAPER)
      await until(() => h.button('corner'), 'the button in the corner', 45000)
      command.answer(`Shorter.\n=== selected\n${SHORT}\n`)
      await h.drag(LONG)
      await h.press('beside')
      await h.sees('Connect a chat')
      // Whoever sets it up for him sees that the button has reached the server.
      assert.match((await bridge('projects.mjs', [])).out, new RegExp(`^${ID}  -  A paper  \\(button [\\d.]+\\)$`, 'm'))
      // Nobody answers here yet: a new AI shall do it.
      const fresh = () => h.box(() => [...document.querySelectorAll('button')].map(x => x.textContent.trim()).find(x => x.startsWith('New chat')))
      await until(fresh, 'the choice')
      // Chrome takes no clicks for a frame that has just come up; on a slow machine that is longer.
      await until(async () => { const x = await fresh(); if (x) await h.click(x); return h.field(3000) }, 'the field', 30000)
      await h.asks('shorter, please')
      await h.sees('Shorter.', 60000)
      await until(async () => await h.text() === MAIN.replace(LONG, SHORT), 'the new words in the paper')
      await until(() => words(o.files()['main.tex']) === MAIN.replace(LONG, SHORT), 'the new words in Overleaf')
      const [call] = command.calls()
      assert.ok(JSON.stringify(call).includes('shorter, please'), JSON.stringify(call))
      await h.shot('fresh-new-chat')
      await h.click('Keep')
      await until(async () => !(await h.raw()).includes('\\ai{'), 'they are words like all others now')
      await h.away()
    })

    await step('a chat connects, gets a question and answers', async () => {
      listener = spawn(process.execPath, [path.join('bridge', 'listen.mjs'), '--name', 'my paper', '--model', 'Test 1', '--overleaf', PAPER], { cwd: folder, env, stdio: ['ignore', 'pipe', 'pipe'] })
      listener.out = ''
      for (const s of [listener.stdout, listener.stderr]) s.setEncoding('utf8').on('data', d => { listener.out += d })
      await until(() => /comes here now/.test(listener.out), 'the chat is connected').catch(e => { throw new Error(e.message + '\n' + listener.out) })
      const asked = n => until(() => listener.out.split(/^(?=LaTeX Live )/m).filter(x => / overleaf message /.test(x))[n - 1], `question ${n}`).catch(e => { throw new Error(e.message + '\n' + listener.out) })
      said = async (n, words, text, answer, how) => {
        await h.p.bringToFront()
        await h.drag(words)
        await h.press('beside')
        await h.sees('my paper')
        await h.field()
        await h.asks(text)
        const block = await asked(n)
        assert.ok(block.includes(`selected:\n> ${words}\nmessage:\n| ${text}\n`), block)
        const id = / message (\w+) from /.exec(block)[1]
        let r
        if (how === 'file') { const f = path.join(dir, 'answer é.txt'); fs.writeFileSync(f, answer); r = await bridge('say.mjs', [id, '--file', f]) } else r = await bridge('say.mjs', [id], answer)
        assert.equal(r.code, 0, r.out)
      }
      await said(1, 'We compare two formats', 'is it two or three?', 'Two of them: “naïve” and ½.\n')
      await h.sees('Two of them: “naïve” and ½.')
      await h.shot('fresh-connected')
      await h.away()
      await said(2, 'We compare two formats', 'three, please', '=== selected\nWe compare three formats\n', 'file')
      await until(async () => (await h.text()).includes('. We compare three formats: the '), 'the new words')
      await h.away()
    })

    const pid = () => JSON.parse(fs.readFileSync(path.join(folder, 'data', 'running.json'))).pid
    await step('started once more while it runs: it says so, and the first one goes on', async () => {
      const first = pid()
      const again = type('npm start', { cwd: folder, env })
      assert.equal(await again.ended, 0, again.out)
      assert.match(again.out, /Ask AI in Overleaf is running already\. The button for Chrome is in .+button\r?\n/)
      assert.ok(await answers())
      assert.equal(pid(), first)
    })

    await step('Ctrl+C stops it, and nothing of it is left', async () => {
      const first = pid()
      stopped = true
      server.interrupt()
      await Promise.race([server.ended, pause(20000)])
      await until(() => !lives(first), 'the server is gone')
      assert.match(server.out, /Ask AI in Overleaf has stopped\./)
      assert.ok(!await answers())
      assert.ok(!fs.existsSync(path.join(folder, 'data', 'running.json')), 'it had the time to put everything away')
    })

    await step('a newer version, as "git pull" brings it: after the next start Chrome has it by itself', async () => {
      const change = (f, g) => fs.writeFileSync(path.join(folder, 'extension', f), g(fs.readFileSync(path.join(folder, 'extension', f), 'utf8')))
      change('manifest.json', s => JSON.stringify({ ...JSON.parse(s), version: '7.1' }))
      change('box.js', s => { const x = "host.id = 'ask-claude'\n"; assert.ok(s.includes(x)); return s.replace(x, x + "  host.dataset.v = '7.1'\n") })
      server = type(start, { cwd: folder, env })
      await until(answers, 'an answer', 30000)
      await until(() => server.out.includes('Ctrl+C'), 'its line')
      stopped = false
      assert.equal(server.out.slice(server.out.indexOf('Ask AI')).replaceAll('\r', '').trim(), `Ask AI in Overleaf is running. The button for Chrome is in ${button}\nLeave this window open while you use it. Ctrl+C stops it.`)
      await h.p.evaluate(() => { window.same = true })
      await look(h)
      await until(() => h.p.evaluate(() => [...document.querySelectorAll('#ask-claude')].map(x => x.dataset.v).join() === '7.1'), 'the newer version in the paper')
      assert.equal(await installed(h), '7.1')
      assert.ok(await h.p.evaluate(() => window.same), 'Overleaf was not loaded again')
      // The chat has come back by itself as well. Now it changes a file that is not open.
      await said(3, 'Farmers price each task', 'the same in the model', 'There too.\n=== change sections/model.tex\n<<<<<<<\nA farmer offers\n=======\nEach farmer offers\n>>>>>>>\n')
      await h.sees('There too.')
      await until(() => words(o.files()['sections/model.tex']).includes('\nEach farmer offers a menu'), 'the change in the other file')
    })
    assert.deepEqual(problems, [])
  } catch (e) {
    if (h.p) { const f = picture('failed-fresh'); await h.p.screenshot({ path: f }).catch(() => {}); t.diagnostic(`Picture: ${f}\nIn the box: ${await h.seen().catch(e => e.message)}`) }
    t.diagnostic([server?.out, ...problems].join('\n'))
    throw e
  } finally {
    listener?.kill('SIGKILL')
    await b?.end()
    await o?.close()
    if (server) { try { server.interrupt() } catch {} await Promise.race([server.ended, pause(15000)]) }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }
})
