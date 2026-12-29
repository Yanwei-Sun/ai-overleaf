// "npm run autostart": the server in the background, now and at every login. It is set up for real, so this runs only on a
// machine that is there for tests (GitHub Actions). The commands that SETUP.md names for this are tried as well.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { TOOL, sleep, until } from './lib/harness.mjs'
import { standIn } from './lib/bridge.mjs'

const [LINUX, MAC, WINDOWS] = ['linux', 'darwin', 'win32'].map(x => process.platform === x)
const ADDRESS = 'http://127.0.0.1:47190'
const run = (cmd, ...a) => { const r = spawnSync(cmd, a, { encoding: 'utf8' }); return `${r.stdout || ''}${r.stderr || ''}${r.error?.message || ''}`.trim() }
const powershell = s => run('powershell', '-NoProfile', '-Command', s)
const shells = WINDOWS ? { cmd: s => spawnSync(s, { shell: true, encoding: 'utf8' }).stdout.trim(), powershell, bash: s => run('C:\\Program Files\\Git\\bin\\bash.exe', '-c', s) } : { sh: s => run('/bin/sh', '-c', s) }
const answers = async () => { try { return (await fetch(ADDRESS + '/ask', { signal: AbortSignal.timeout(2000) })).status === 200 } catch { return false } }

test('the server starts by itself: set up, asked, after a new login, renewed, and away again', { skip: !process.env.GITHUB_ACTIONS && 'only on a machine for tests' }, async t => {
  // A folder with signs that mean something in a file of launchd, of systemd or on a command line.
  const dir = path.join(os.homedir(), "Zoë's $HOME 100%h & papers")
  const folder = path.join(dir, 'ai-overleaf')
  fs.cpSync(TOOL, folder, { recursive: true, filter: f => !['.git', 'sandbox', 'data', 'button'].includes(path.relative(TOOL, f)) })
  const setup = fs.readFileSync(path.join(folder, 'SETUP.md'), 'utf8')
  const says = (re, s = setup) => { const x = re.exec(s); assert.ok(x, `${re} in SETUP.md`); return x[1] }
  // Where Claude Code puts itself.
  const command = standIn(path.join(os.homedir(), '.local', 'bin'))
  command.answer('From the background.')

  /** In a shell; on Windows as most people have it: in PowerShell, without the rights of an administrator, and no scripts are allowed. */
  const autostart = async (...a) => {
    const line = ['run autostart', ...a].join(' ')
    if (!WINDOWS) { const r = spawnSync('npm ' + line, { cwd: folder, shell: true, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr } }
    const [file, out, end] = ['autostart.cmd', 'autostart.txt', 'autostart-end.txt'].map(n => path.join(fs.realpathSync.native(os.tmpdir()), n))
    for (const f of [out, end]) fs.rmSync(f, { force: true })
    fs.writeFileSync(file, ['@chcp 65001 > nul', `@cd /d "${folder.replaceAll('%', '%%')}"`, `@whoami /groups > "${out}.who"`, `@powershell -NoProfile -ExecutionPolicy Restricted -Command "npm.cmd ${line}; exit $LASTEXITCODE" > "${out}" 2>&1`, `@echo %errorlevel% > "${end}"`].join('\r\n') + '\r\n')
    const said = run('runas', '/trustlevel:0x20000', `cmd /c ${file}`)
    await until(() => fs.existsSync(end) && fs.readFileSync(end, 'utf8').trim(), 'the command has ended', 120000).catch(e => { throw new Error(`${e.message}\n${said}`) })
    assert.match(fs.readFileSync(out + '.who', 'utf8'), /S-1-5-32-544.*deny/i)
    return { code: Number(fs.readFileSync(end, 'utf8')), out: fs.readFileSync(out, 'utf8').replaceAll('\r', '') }
  }
  const pid = () => JSON.parse(fs.readFileSync(path.join(folder, 'data', 'running.json'), 'utf8')).pid
  const log = () => { try { return fs.readFileSync(path.join(folder, 'data', 'server.log'), 'utf8') } catch { return 'no log' } }
  const state = () => (WINDOWS ? shells.cmd : shells.sh)(says({ linux: /`(systemctl --user status [^`]+)`/, darwin: /`(launchctl print [^`]+)`/, win32: /`(schtasks [^`]+)`/ }[process.platform]))
  let other
  const runs = LINUX ? /Active: active \(running\)/ : MAC ? /state = running/ : /\bRunning\b/
  try {
    const t0 = Date.now()
    const r = await autostart()
    t.diagnostic(`set up and answering after ${((Date.now() - t0) / 1000).toFixed(1)} s`)
    assert.equal(r.code, 0, r.out)
    assert.ok(r.out.includes(`2. Drag this folder onto that page:\n     ${path.join(folder, 'button')}\n`), r.out)
    assert.ok(r.out.endsWith('\n\nIt starts by itself when you log in. To end that: npm run autostart off\n'), r.out)
    assert.ok(await answers())
    assert.match(state(), runs)
    if (WINDOWS) assert.equal(powershell("$t = (Get-ScheduledTask -TaskName 'Ask AI in Overleaf').Triggers; $t.CimClass.CimClassName + ' ' + ($t.UserId -like \"*$env:USERNAME\")"), 'MSFT_TaskLogonTrigger True')
    for (const [name, shell] of Object.entries(shells)) assert.equal(shell(says(/^(node -e .+)$/m)), '200', name)

    // It finds the program that answers.
    const config = fs.readFileSync(path.join(folder, 'button', 'config.js'), 'utf8')
    const { key } = JSON.parse(config.slice(config.indexOf('{')))
    const project = { id: '0123456789abcdef01234533', name: 'A paper' }
    const ask = async (method, o) => { const x = await (await fetch(`${ADDRESS}/ask/${method}`, { method: 'POST', headers: { Authorization: 'Bearer ' + key, Origin: ADDRESS }, body: JSON.stringify({ project, ...o }) })).json(); if (x.error) throw new Error(x.error); return x.result }
    await ask('wait', { wait: 0 })
    await ask('choose', { ai: 'opus', solo: true })
    await ask('send', { text: 'Hello?' })
    const last = async () => (await ask('wait', { wait: 0 })).threads[0].messages.at(-1)
    await until(async () => (await last()).role === 'ai', 'an answer', 30000).catch(async e => { throw new Error(`${e.message}: ${JSON.stringify(await last())}`) })
    assert.equal((await last()).text, 'From the background.')

    // A login: on Linux all that belongs to the user starts anew. On a Mac the file is read once more, as a login does it.
    const first = pid()
    if (LINUX) assert.equal(run('sudo', 'systemctl', 'restart', `user@${process.getuid()}`), '')
    if (MAC) {
      const at = `gui/${process.getuid()}`
      run('launchctl', 'bootout', `${at}/ai-overleaf.server`)
      await until(async () => !await answers(), 'it has ended', 20000)
      await until(() => !run('launchctl', 'bootstrap', at, path.join(os.homedir(), 'Library/LaunchAgents/ai-overleaf.server.plist')), 'it is loaded', 20000)
    }
    if (!WINDOWS) { await until(async () => await answers() && pid() !== first, 'it is there again', 30000); await sleep(500) }

    // Once more, as after an update: it starts anew, and says it in one line.
    const second = pid()
    const again = await autostart()
    assert.equal(again.code, 0, again.out)
    assert.ok(again.out.endsWith(`\nAsk AI in Overleaf is running. The button for Chrome is in ${path.join(folder, 'button')}\nIt starts by itself when you log in. To end that: npm run autostart off\n`), again.out)
    assert.notEqual(pid(), second)
    assert.ok(await answers())
    assert.match(state(), runs)
    if (WINDOWS) assert.equal(powershell('(Get-Process node, conhost -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Measure-Object).Count'), '0', 'no window')

    const off = async () => {
      const r = await autostart('off')
      assert.deepEqual([r.code, r.out.trim().split('\n').at(-1)], [0, 'Ask AI in Overleaf has stopped, and does not start by itself any more.'])
      assert.ok(!fs.existsSync(path.join(folder, 'data', 'running.json')), 'it had the time to put everything away')
      assert.doesNotMatch(state(), runs)
    }
    await off()
    assert.ok(!await answers())
    assert.doesNotMatch(log(), /error|not found/i)

    // Something else has this address: it says what to type, and that works.
    other = spawn(process.execPath, ['-e', "require('http').createServer((q, r) => r.writeHead(404).end()).listen(47190, '127.0.0.1', () => console.log('on'))"], { stdio: ['ignore', 'pipe', 'inherit'] })
    await new Promise(resolve => other.stdout.once('data', resolve))
    const taken = await autostart()
    assert.deepEqual([taken.code, taken.out.trim().split('\n').at(-1)], [1, 'Another program uses http://127.0.0.1:47190. Start with another number: npm run autostart -- http://127.0.0.1:47290'])
    const elsewhere = await autostart('--', 'http://127.0.0.1:47290')
    assert.equal(elsewhere.code, 0, elsewhere.out)
    assert.ok(elsewhere.out.includes('\nThe address of the server is new. On chrome://extensions, press the round arrow on the card "Ask AI in Overleaf".\n'), elsewhere.out)
    assert.equal((await fetch('http://127.0.0.1:47290/ask')).status, 200)
    await off()
  } catch (e) {
    t.diagnostic(`${state()}\n${log()}`)
    throw e
  } finally {
    other?.kill()
    await autostart('off').catch(() => {})
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }
})
