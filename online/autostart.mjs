// The server in the background, now and at every login, with what the system has for that:
//
//   npm run autostart [-- <address>]    once more: it starts anew, for instance after an update
//   npm run autostart off               it ends, and does not come back
//
// macOS: a LaunchAgent. Linux: a service of systemd for this user. Windows: a task of the Task Scheduler. What it has to say
// stands in data/server.log.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { call, sleep } from '../bridge/lib.mjs'
import { BUTTON, TOOL, hello } from './here.mjs'
import { find, withFolders } from '../server/program.js'

const NAME = 'ai-overleaf.server'
const DATA = path.join(TOOL, 'data')
const args = process.argv.slice(2)
const off = args.includes('off')
const more = args.filter(a => a !== 'off')
const home = os.homedir()

/** Node under a name that stays when Homebrew or snap brings a newer one. */
const node = [process.execPath.replace(/\/Cellar\/([^/]+)\/[^/]+\//, '/opt/$1/').replace(/^\/snap\/([^/]+)\/\d+\//, '/snap/$1/current/'), process.execPath].find(f => fs.existsSync(f))
const command = [node, path.join(TOOL, 'online', 'keep.mjs'), '--background', ...more]
/** Where its programs are: a server that starts at login has not read the settings of a terminal. */
const folders = () => {
  const env = withFolders(process.env)
  return [...new Set(['claude', 'codex', 'git'].map(p => find(p, env)).filter(Boolean).map(f => path.dirname(f)).concat(path.dirname(node), '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'))].join(':')
}

function run (cmd, args, o = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, ...o })
  return { ok: r.status === 0, said: `${r.stderr || ''}${r.stdout || ''}${r.error?.message || ''}`.trim() }
}
const must = r => { if (!r.ok) throw new Error(r.said); return r }
const xml = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')

const systems = {
  darwin: {
    get file () { return path.join(home, 'Library', 'LaunchAgents', NAME + '.plist') },
    get domain () { return `gui/${process.getuid()}` },
    async end () {
      run('/bin/launchctl', ['bootout', `${this.domain}/${NAME}`])
      for (let n = 0; n < 100 && run('/bin/launchctl', ['print', `${this.domain}/${NAME}`]).ok; n++) await sleep(200) // it puts everything away first
    },
    async begin () {
      const x = s => `<string>${xml(s)}</string>`
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.writeFileSync(this.file, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>${x(NAME)}
	<key>ProgramArguments</key>
	<array>${command.map(x).join('')}</array>
	<key>EnvironmentVariables</key>
	<dict><key>PATH</key>${x(folders())}</dict>
	<key>RunAtLoad</key><true/>
	<key>KeepAlive</key>
	<dict><key>SuccessfulExit</key><false/></dict>
</dict>
</plist>
`)
      run('/bin/launchctl', ['enable', `${this.domain}/${NAME}`])
      let r
      for (let n = 0; n < 10 && !(r = run('/bin/launchctl', ['bootstrap', this.domain, this.file])).ok; n++) await sleep(500)
      must(r)
    },
    async away () { await this.end(); fs.rmSync(this.file, { force: true }) }
  },

  linux: {
    get file () { return path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'systemd', 'user', 'ai-overleaf.service') },
    ctl: (...a) => run('systemctl', ['--user', ...a]),
    async end () { this.ctl('stop', 'ai-overleaf') },
    async begin () {
      const there = this.ctl('show-environment')
      if (!there.ok) throw new Error(`systemd does not run for this user here (${there.said.split('\n')[0]}). Start the server with "npm start" instead.`)
      const x = s => `"${s.replace(/[\\"]/g, '\\$&').replace(/%/g, '%%')}"`
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.writeFileSync(this.file, `[Unit]
Description=Ask AI in Overleaf

[Service]
ExecStart=${command.map(s => x(s).replace(/\$/g, '$$$$')).join(' ')}
Environment=${x('PATH=' + folders())}
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
`)
      must(this.ctl('daemon-reload'))
      must(this.ctl('enable', 'ai-overleaf'))
      must(this.ctl('restart', 'ai-overleaf'))
    },
    async away () { this.ctl('disable', '--now', 'ai-overleaf'); fs.rmSync(this.file, { force: true }); this.ctl('daemon-reload') }
  },

  win32: {
    name: 'Ask AI in Overleaf',
    // With its folder: in Git Bash another `whoami` comes first.
    ctl: (program, ...a) => run(path.join(process.env.SystemRoot, 'System32', program), a),
    async end () { this.ctl('schtasks.exe', '/end', '/tn', this.name) }, // keep.mjs notices it
    async begin () {
      const me = /S-1-[\d-]+/.exec(must(this.ctl('whoami.exe', '/user', '/fo', 'csv', '/nh')).said)[0]
      const file = path.join(os.tmpdir(), `${NAME}-${process.pid}.xml`)
      // conhost --headless: a program for a terminal, without a window.
      fs.writeFileSync(file, `\ufeff<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <Triggers><LogonTrigger><UserId>${me}</UserId></LogonTrigger></Triggers>
  <Principals><Principal id="Author"><UserId>${me}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <RestartOnFailure><Interval>PT1M</Interval><Count>3</Count></RestartOnFailure>
  </Settings>
  <Actions Context="Author"><Exec><Command>${xml(path.join(process.env.SystemRoot, 'System32', 'conhost.exe'))}</Command><Arguments>--headless ${command.map(s => xml(`"${s}"`)).join(' ')}</Arguments></Exec></Actions>
</Task>
`, 'utf16le')
      const made = this.ctl('schtasks.exe', '/create', '/f', '/tn', this.name, '/xml', file)
      fs.rmSync(file, { force: true })
      must(made)
      must(this.ctl('schtasks.exe', '/run', '/tn', this.name))
    },
    async away () { await this.end(); this.ctl('schtasks.exe', '/delete', '/f', '/tn', this.name) }
  }
}

const read = f => { try { return fs.readFileSync(f, 'utf8') } catch { return '' } }
const [CONFIG, LOG] = [path.join(BUTTON, 'config.js'), path.join(DATA, 'server.log')]
const running = async () => { try { return (await call(DATA, 'ping', {}, 3000)).pid } catch { return null } }
const until = async (f, ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await f()) return true; return false }

const system = systems[process.platform]
try {
  if (!system) throw new Error('This system has no way for that here. Start the server with "npm start".')
  const before = await running()
  if (off) {
    await system.away()
    await until(async () => !await running(), 20000)
    console.log(await running() ? 'It does not start by itself any more. One that was started with "npm start" still runs.' : 'Ask AI in Overleaf has stopped, and does not start by itself any more.')
  } else {
    await system.end()
    if (before && !await until(async () => await running() !== before, 20000)) throw new Error('It runs in a window already. Stop it there with Ctrl+C, then try again.')
    const [config, log] = [CONFIG, LOG].map(read)
    await system.begin()
    const answers = async () => { try { const { address } = await call(DATA, 'ask.key', {}, 3000); return address && (!address.startsWith('http:') || read(CONFIG).includes(`"${address}"`)) && (await fetch(address + '/ask', { signal: AbortSignal.timeout(5000) })).ok } catch { return false } }
    const says = () => { const s = read(LOG); return s.startsWith(log) ? s.slice(log.length) : s }
    let ok
    await until(async () => (ok = await answers()) || /Another program uses/.test(says()), 60000)
    if (!ok) throw new Error(/Another program uses.*/.exec(says())?.[0] ?? `It was started, but does not answer yet. What it says (${LOG}):\n${says().trim().split('\n').slice(-5).join('\n')}`)
    console.log(hello(!config ? 'new' : config !== read(CONFIG) ? 'other' : '', 'It starts by itself when you log in. To end that: npm run autostart off'))
  }
} catch (e) { console.error(e.message); process.exitCode = 1 }
