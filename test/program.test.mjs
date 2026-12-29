// The programs that the server starts (server/program.js): found by their name, started with every sign of their arguments as
// it is, and ended with all that they have started. On Windows also those that are .cmd files. And the server itself: never two
// of them on one data folder.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { WINDOWS, find, folders, named, run, stop, takesLines, withFolders } from '../server/program.js'
import { TOOL, until } from './lib/harness.mjs'
import { free } from './lib/bridge.mjs'

const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'programs é & more ')))
process.once('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch {} })
const file = (rel, text, mode = 0o755) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text, { mode }); return f }
/** It prints its arguments and what comes from its input. */
const ECHO = `let s = ''; process.stdin.on('data', d => { s += d }).on('end', () => process.stdout.write(JSON.stringify([process.argv.slice(2), s])))`
const env = { ...process.env }
for (const k of Object.keys(env)) if (k.toUpperCase() === 'PATH') delete env[k]
const at = folder => ({ ...env, PATH: [path.join(dir, folder), process.env.PATH].join(path.delimiter) })
const answer = (cmd, args, input, env) => new Promise((resolve, reject) => {
  const p = run(cmd, args, { env, stdio: ['pipe', 'pipe', 'pipe'], alone: true })
  let out = ''
  let err = ''
  p.stdout.setEncoding('utf8').on('data', d => { out += d })
  p.stderr.setEncoding('utf8').on('data', d => { err += d })
  p.on('error', reject).on('close', code => { try { resolve(JSON.parse(out)) } catch { reject(new Error(`${code}: ${out}${err}`)) } })
  p.stdin.end(input)
})
const ODD = ['plain', '', 'two words', 'a "quoted" word', 'ends with \\', '\\\\server\\a b\\', '100%', '%PATH%', '^', 'a & b | c > d < e', '(x)', '!y!', "it's", '$HOME `id`', 'é 数 “”', '*.tex', '--flag=a b']

test('a program by its name: started with its arguments as they are, and its question from the input', async () => {
  if (WINDOWS) {
    // What npm makes for a package: the program itself is in the package.
    file('npm/node_modules/@x/claude/cli.js', ECHO)
    file('npm/claude.cmd', '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@x\\claude\\cli.js" %*\r\n')
  } else file('npm/claude', `#!${process.execPath}\n${ECHO}`)
  const env = at('npm')
  assert.ok(find('claude', env).startsWith(path.join(dir, 'npm')))
  assert.equal(takesLines('claude', env), true)
  assert.deepEqual(await answer('claude', [...ODD, 'two\nlines'], 'What does\n"this" mean? %PATH% & é', env), [[...ODD, 'two\nlines'], 'What does\n"this" mean? %PATH% & é'])
})

test('a .cmd file that somebody has written: through the shell of Windows, and still every sign as it is', { skip: !WINDOWS }, async () => {
  file('own/echo.mjs', ECHO)
  file('own/claude.cmd', `@"${process.execPath}" "%~dp0\\echo.mjs" %* \r\n@rem\r\n`)
  file('own/codex.cmd', `@echo off\r\ncall "${process.execPath}" "%~dp0echo.mjs" exec %*\r\n`)
  const env = at('own')
  assert.deepEqual(await answer('claude', ODD, 'x', env), [ODD, 'x'])
  assert.equal(takesLines('codex', env), false)
  const some = ODD.filter(a => !/[%^]/.test(a)) // "call" reads these two once more
  assert.deepEqual(await answer('codex', some, 'x', env), [['exec', ...some], 'x'])
  assert.throws(() => run('codex', ['two\nlines'], { env }), /cannot take several lines/)
})

test('names, folders, and a program that is not there', () => {
  assert.equal(named(path.join(dir, WINDOWS ? 'Claude.EXE' : 'claude')), 'claude')
  assert.equal(find('no-such-program', at('npm')), null)
  assert.equal(find('', at('npm')), null)
  const all = folders(withFolders({ PATH: ['a', 'b'].join(path.delimiter) }))
  assert.deepEqual(all.slice(0, 2), ['a', 'b'])
  assert.ok(all.includes(path.join(os.homedir(), '.local', 'bin')) && all.includes(path.dirname(process.execPath)))
  if (WINDOWS) {
    const e = withFolders({ Path: 'C:\\a', APPDATA: 'C:\\me\\Roaming' })
    assert.ok(e.Path.startsWith('C:\\a;') && e.Path.includes('C:\\me\\Roaming\\npm') && !('PATH' in e))
    assert.throws(() => run('no-such-program', []), { code: 'ENOENT' })
  }
})

test('it is ended with all that it has started', async () => {
  const f = file('tree.mjs', `import { spawn } from 'node:child_process'\nconst c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })\nconsole.log(c.pid)\nsetInterval(() => {}, 1000)`)
  const p = run(process.execPath, [f], { stdio: ['ignore', 'pipe', 'inherit'], alone: true })
  const child = await new Promise(resolve => p.stdout.once('data', d => resolve(Number(d))))
  const lives = pid => { try { process.kill(pid, 0); return true } catch { return false } }
  assert.ok(lives(child))
  const ended = new Promise(resolve => p.on('close', resolve))
  stop(p)
  await ended
  await until(() => !lives(child), 'the other one is gone')
})

test('the server: of several that start at the same moment on one data folder only one stays; after a hard end the next one can start', async () => {
  const data = path.join(dir, 'data')
  const env = { ...process.env, LATEX_LIVE_DATA: data, LATEX_LIVE_PORTS: [await free(), await free(), await free()].join() }
  const start = () => {
    const p = spawn(process.execPath, [path.join(TOOL, 'server', 'main.js'), '--no-open'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    p.out = ''
    for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', d => { p.out += d })
    p.ended = new Promise(resolve => p.on('close', resolve))
    return p
  }
  const pid = () => JSON.parse(fs.readFileSync(path.join(data, 'running.json'), 'utf8')).pid
  const all = [start(), start(), start()]
  try {
    const left = () => all.filter(p => p.exitCode === null && p.signalCode === null)
    await until(() => left().length === 1 && pid() === left()[0].pid, 'only one is left', 30000)
    const [one] = left()
    for (const p of all) if (p !== one) { await p.ended; assert.equal(p.exitCode, 0, p.out); assert.match(p.out, /was running already/) }
    one.kill('SIGKILL')
    await one.ended
    all.push(start())
    await until(() => pid() === all.at(-1).pid, 'the next one runs', 30000)
    assert.equal(all.at(-1).exitCode, null)
  } finally { for (const p of all) p.kill('SIGKILL'); await Promise.all(all.map(p => p.ended)) }
})
