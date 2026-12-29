// install.sh and uninstall.sh, with a home folder and a project on "GitHub" that are made up: a bare repository on this disk.
// launchctl, gh and open are stand-ins that write down what they are asked for: nothing of this Mac is touched.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { TOOL } from './page-lib.mjs'

const WEB = 'https://github.com/Yanwei-Sun/ai-overleaf.git'
const LABEL = 'local.ask-ai-in-overleaf'
const MAC = { skip: process.platform !== 'darwin' && 'install.sh is for a Mac' }
const own = f => [path.join(TOOL, 'github', f), path.join(TOOL, f)].find(f => fs.existsSync(f)) // in the work copy, or in the project itself

/** gh: signed in with it. */
function computer (name, { gh = false } = {}) {
  const dir = path.join(TOOL, 'sandbox', 'test tmp & more', 'install ' + name)
  fs.rmSync(dir, { recursive: true, force: true })
  const c = {
    dir, home: path.join(dir, 'home <me>'), hub: path.join(dir, 'hub.git'), work: path.join(dir, 'work'), said: path.join(dir, 'said'),
    get copy () { return path.join(c.home, 'Library/Application Support/Ask AI in Overleaf/ai-overleaf') },
    get plist () { return path.join(c.home, 'Library/LaunchAgents', LABEL + '.plist') },
    get log () { return path.join(c.home, 'Library/Logs/ask-ai-in-overleaf.log') }
  }
  const bin = path.join(dir, 'bin')
  for (const d of [c.home, c.work, bin]) fs.mkdirSync(d, { recursive: true })
  const program = (name, text) => fs.writeFileSync(path.join(bin, name), `#!/bin/zsh\nprint -r -- "${name} $*" >> ${JSON.stringify(c.said)}\n${text}\n`, { mode: 0o755 })
  // As launchd does it: what is loaded cannot be loaded again, and is still there for a moment after it was sent away.
  program('launchctl', `loaded=${JSON.stringify(path.join(dir, 'loaded'))}
case $1 in
  bootstrap) [[ ! -e $loaded ]] || { rm "$loaded"; print -u2 'Bootstrap failed: 5: Input/output error'; exit 5 }; cp "$3" "$loaded" ;;
  bootout) [[ -e $loaded ]] || { print -u2 'Boot-out failed: 3: No such process'; exit 3 } ;;
  print) [[ -e $loaded ]] || exit 113 ;;
esac`)
  program('gh', gh ? "case $2 in\n  token) print made-up ;;\n  git-credential) [[ $3 != get ]] || print 'username=me\\npassword=made-up' ;;\nesac" : 'exit 1')
  program('open', '')
  const env = { HOME: c.home, USER: 'me', PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`, GIT_CONFIG_NOSYSTEM: '1' }
  c.run = (file, ...args) => { fs.rmSync(c.said, { force: true }); const r = spawnSync(file, args, { env, cwd: dir, encoding: 'utf8' }); return { code: r.status, out: r.stdout, err: r.stderr, said: fs.existsSync(c.said) ? fs.readFileSync(c.said, 'utf8').trim().split('\n') : [] } }
  c.git = (where, ...a) => execFileSync('/usr/bin/git', ['-C', where, '-c', 'user.name=x', '-c', 'user.email=x@x', '-c', 'commit.gpgsign=false', ...a], { env, encoding: 'utf8' }).trim()
  /** The name and the password that Git would send to GitHub. */
  c.fill = where => execFileSync('/usr/bin/git', ['-C', where, 'credential', 'fill'], { env: { HOME: c.home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' }, input: 'protocol=https\nhost=github.com\npath=Yanwei-Sun/ai-overleaf.git\n\n', encoding: 'utf8' })
  /** A new version on "GitHub". */
  c.push = version => { const f = path.join(c.work, 'extension', 'manifest.json'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/"version": "[^"]+"/, `"version": "${version}"`)); c.git(c.work, 'commit', '-qam', version); c.git(c.work, 'push', '-q', c.hub, 'main') }
  c.version = (at = c.copy) => JSON.parse(fs.readFileSync(path.join(at, 'extension', 'manifest.json'), 'utf8')).version
  /** What launchd does every 15 minutes: exactly what stands in the file that it was given, and hardly anything around it. */
  c.job = () => {
    const p = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', c.plist], { encoding: 'utf8' }))
    assert.deepEqual([p.Label, p.StartInterval, p.RunAtLoad], [LABEL, 900, true])
    assert.equal(p.StandardErrorPath, c.log)
    const log = fs.openSync(p.StandardErrorPath, 'a')
    const r = spawnSync(p.ProgramArguments[0], p.ProgramArguments.slice(1), { env: { HOME: c.home, USER: 'me', PATH: '/usr/bin:/bin:/usr/sbin:/sbin', GIT_CONFIG_NOSYSTEM: '1', ...p.EnvironmentVariables }, cwd: '/', stdio: ['ignore', log, log] })
    fs.closeSync(log)
    return r.status
  }

  fs.cpSync(path.join(TOOL, 'extension'), path.join(c.work, 'extension'), { recursive: true })
  fs.writeFileSync(path.join(c.work, 'extension', 'config.js'), 'globalThis.ASK = {"server":"https://papers.test"}\n')
  for (const f of ['install.sh', 'uninstall.sh']) { fs.copyFileSync(own(f), path.join(c.work, f)); fs.chmodSync(path.join(c.work, f), 0o755) }
  execFileSync('/usr/bin/git', ['init', '-q', '--bare', '-b', 'main', c.hub], { env })
  c.git(c.work, 'init', '-q', '-b', 'main')
  c.git(c.work, 'add', '-A')
  c.git(c.work, 'commit', '-qm', 'one')
  c.push('5.0')
  return c
}
const asked = (r, word) => r.said.filter(l => l.startsWith(word))

test('the first time, again, a newer version, and away with it', MAC, () => {
  const c = computer('all')
  const first = path.join(c.dir, 'cloned & here')
  c.git(c.dir, 'clone', '-q', c.hub, first)
  const which = c.run(path.join(first, 'install.sh'))
  assert.equal(which.code, 1)
  assert.match(which.err, /^Which server shall the button ask\? /)
  assert.equal(c.run(path.join(first, 'install.sh'), 'papers.test').code, 1, 'no address')
  assert.equal(fs.existsSync(c.copy), false)
  const r = c.run(path.join(first, 'install.sh'), 'https://papers.test')
  assert.deepEqual([r.code, r.err], [0, ''])
  assert.match(r.out, /^Ask AI in Overleaf 5\.0 is in .*\/ai-overleaf and is kept up to date from now on\.\n\nIn Chrome: /)
  assert.deepEqual(asked(r, 'open'), [`open -R ${c.copy}/extension`])
  assert.deepEqual(asked(r, 'launchctl').map(l => l.split(' ')[1]), ['getenv', 'bootout', 'bootstrap', 'print'])
  assert.equal(c.git(c.copy, 'remote', 'get-url', 'origin'), c.hub)
  assert.equal(fs.readFileSync(path.join(c.dir, 'loaded'), 'utf8'), fs.readFileSync(c.plist, 'utf8'))
  assert.deepEqual(fs.readdirSync(c.home).sort(), ['Library'], 'nothing else in the home folder')

  // The folder from which it was installed is not needed any more.
  fs.rmSync(first, { recursive: true })
  c.push('5.1')
  assert.equal(c.version(), '5.0')
  assert.equal(c.job(), 0)
  assert.equal(c.version(), '5.1')
  assert.equal(c.job(), 0)
  assert.equal(fs.readFileSync(c.log, 'utf8'), '', 'nothing to say')

  // Again, from the copy itself: it is brought up to date at once, and the job is loaded anew.
  c.push('5.2')
  const again = c.run(path.join(c.copy, 'install.sh'))
  assert.deepEqual([again.code, again.err], [0, ''])
  assert.equal(again.out, `Ask AI in Overleaf 5.2 is in ${c.copy} and is kept up to date from now on.\n`)
  assert.deepEqual(asked(again, 'open'), [])
  assert.deepEqual(asked(again, 'launchctl').map(l => l.split(' ')[1]), ['getenv', 'bootout', 'bootstrap', 'bootstrap', 'print'])
  assert.equal(c.version(), '5.2')

  // GitHub cannot be reached: the log says so, and the button stays as it is.
  fs.renameSync(c.hub, c.hub + ' away')
  assert.notEqual(c.job(), 0)
  assert.match(fs.readFileSync(c.log, 'utf8'), /hub\.git/)
  fs.renameSync(c.hub + ' away', c.hub)
  assert.equal(c.job(), 0)

  const gone = c.run(path.join(c.copy, 'uninstall.sh'))
  assert.deepEqual([gone.code, gone.err], [0, ''])
  assert.deepEqual([c.copy, path.dirname(c.copy), c.plist, c.log].filter(f => fs.existsSync(f)), [])
  const [trash] = fs.readdirSync(path.join(c.home, '.Trash'))
  assert.equal(c.version(path.join(c.home, '.Trash', trash)), '5.2')
  assert.equal(c.run(path.join(c.work, 'uninstall.sh')).code, 0, 'once more: nothing is there')
})

test('with gh, as for a private project: its sign-in, which stands only in the copy', MAC, () => {
  const c = computer('gh', { gh: true })
  // What would come from GitHub comes from the made-up one.
  const settings = `[url ${JSON.stringify('file://' + c.hub)}]\n\tinsteadOf = ${WEB}\n`
  fs.writeFileSync(path.join(c.home, '.gitconfig'), settings)
  // It was cloned with a key for SSH, which the job may not have.
  c.git(c.work, 'remote', 'add', 'origin', 'git@github.com:Yanwei-Sun/ai-overleaf.git')
  for (const from of [c.work, c.copy]) {
    const r = c.run(path.join(from, 'install.sh'), ...from === c.work ? ['https://papers.test'] : [])
    assert.deepEqual([r.code, r.err], [0, ''])
    assert.equal(c.git(c.copy, 'config', 'remote.origin.url'), WEB)
    // Git asks gh, and nobody else, also where nothing but the job is.
    assert.match(c.fill(c.copy), /^username=me\npassword=made-up$/m)
    assert.equal(c.git(c.copy, 'config', '--local', '--get-all', 'credential.https://github.com.helper').split('\n').length, 1, 'only once') // the empty line before it, which sends away all others, is trimmed
  }
  assert.equal(fs.readFileSync(path.join(c.home, '.gitconfig'), 'utf8'), settings, 'the settings of his Git are as they were')
  c.push('5.1')
  assert.equal(c.job(), 0)
  assert.equal(c.version(), '5.1')
})

test('a project that this Mac may not read: a word about it, and nothing is left behind', MAC, () => {
  const c = computer('refused')
  fs.writeFileSync(path.join(c.home, '.gitconfig'), `[url "file:///nowhere/"]\n\tinsteadOf = https://github.com/\n`)
  const r = c.run(path.join(c.work, 'install.sh'), 'https://papers.test') // not a clone of anything: it takes the address that stands in it
  assert.equal(r.code, 1)
  assert.match(r.err, /https:\/\/github\.com\/Yanwei-Sun\/ai-overleaf\.git cannot be read with the sign-in of this Mac\. Sign in with "gh auth login"/)
  assert.deepEqual([c.copy, c.copy + '.new', c.plist].filter(f => fs.existsSync(f)), [])
  assert.deepEqual(asked(r, 'launchctl'), [])
})

test('a server of your own: its address stays over later versions', MAC, () => {
  const c = computer('own')
  c.git(c.work, 'remote', 'add', 'origin', c.hub)
  const r = c.run(path.join(c.work, 'install.sh'), 'http://127.0.0.1:47190/')
  assert.deepEqual([r.code, r.err], [0, ''])
  const config = () => fs.readFileSync(path.join(c.copy, 'extension', 'config.js'), 'utf8')
  assert.equal(config(), 'globalThis.ASK = {"server":"http://127.0.0.1:47190","updates":true}\n')
  c.push('5.1')
  assert.equal(c.job(), 0)
  assert.equal(c.version(), '5.1')
  assert.equal(c.run(path.join(c.copy, 'install.sh')).code, 0)
  assert.equal(config(), 'globalThis.ASK = {"server":"http://127.0.0.1:47190","updates":true}\n')
})
