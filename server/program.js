// The programs that the server starts, such as `claude` and `codex`: where they are, and how they are started and ended, on
// macOS, Linux and Windows.
//
// On Windows a program can be an .exe file, or a .cmd file, which is a list of commands for the shell of Windows. The one that
// npm makes only says which file of the package is the program: that one is started then. Any other .cmd file goes through the
// shell, with every sign of the arguments quoted. What somebody has asked, or a text of a paper, never goes that way.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'

export const WINDOWS = process.platform === 'win32'

/** The name of a program, without its folder; on Windows also without its end: "claude" for C:\...\claude.exe. */
export const named = cmd => WINDOWS ? path.basename(cmd || '').toLowerCase().replace(/\.(?:exe|com|cmd|bat)$/, '') : path.basename(cmd || '')

/** Under which name the folders with programs stand in these surroundings: on Windows it can be "Path". */
const key = env => (WINDOWS && Object.keys(env).find(k => k.toUpperCase() === 'PATH')) || 'PATH'
export const folders = env => (env[key(env)] || '').split(path.delimiter).filter(Boolean)

/** Adds the folders into which Claude Code, Codex and npm put their programs. A server that was started at login may not know them. */
export function withFolders (env) {
  const at = (...p) => p[0] ? path.join(...p) : ''
  const home = os.homedir()
  const more = WINDOWS
    ? [at(home, '.local', 'bin'), at(env.APPDATA, 'npm'), at(env.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin'), at(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links')]
    : [at(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', at(home, '.npm-global', 'bin'), '/home/linuxbrew/.linuxbrew/bin']
  return { ...env, [key(env)]: [...folders(env), ...more, path.dirname(process.execPath)].filter(Boolean).join(path.delimiter) }
}

/** The file of a program, or null: the one that is named, or the first one with this name in the folders. */
export function find (cmd, env = process.env) {
  if (!cmd) return null
  const can = f => { try { fs.accessSync(f, fs.constants.X_OK); return fs.statSync(f).isFile() } catch { return false } }
  const ends = WINDOWS && !/\.(?:exe|com|cmd|bat)$/i.test(cmd) ? ['.exe', '.com', '.cmd', '.bat'] : ['']
  for (const d of (WINDOWS ? /[\\/]/ : /\//).test(cmd) ? [''] : folders(env)) for (const e of ends) { const f = path.join(d, cmd + e); if (can(f)) return f }
  return null
}

/** What a .cmd file of npm starts: [program, ...arguments], or null. In it stands "%dp0%\node_modules\...\cli.js" %* */
function behind (file) {
  try {
    const at = [...fs.readFileSync(file, 'utf8').matchAll(/"%(?:~dp0|dp0%)\\?([^"%]+)"\s*%\*/gi)].at(-1)?.[1]
    const f = at && path.join(path.dirname(file), at)
    if (!f || !fs.statSync(f).isFile()) return null
    return /\.(?:exe|com)$/i.test(f) ? [f] : /\.[cm]?js$/i.test(f) || /^#!.*\bnode\b/.test(fs.readFileSync(f, 'utf8').slice(0, 200)) ? [process.execPath, f] : null
  } catch { return null }
}

/** What is started for this program on Windows: { file, args, shell }. */
function real (cmd, env) {
  const file = find(cmd, env)
  if (!file) throw Object.assign(new Error(`The program "${cmd}" was not found.`), { code: 'ENOENT' })
  if (!/\.(?:cmd|bat)$/i.test(file)) return { file, args: [] }
  const [f, ...args] = behind(file) || []
  return f ? { file: f, args } : { file, args: [], shell: true }
}

/** Can an argument of this program have several lines? The shell of Windows ends its command at the first one. */
export function takesLines (cmd, env = process.env) { try { return !WINDOWS || !real(cmd, env).shell } catch { return true } }

// For the shell of Windows: first as a program reads its arguments, then every sign that means something to the shell gets a ^,
// twice, because a .cmd file hands its arguments on through the shell once more.
const signs = s => s.replace(/[()[\]%!^"`<>&|;, *?]/g, '^$&')
const quoted = s => signs(signs(`"${s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`))

/** Starts a program, as `spawn` of Node does it. alone: with all that it starts it can be ended by stop(). */
export function run (cmd, args, { alone = false, ...o } = {}) {
  if (!WINDOWS) return spawn(cmd, args, { ...o, detached: alone })
  const x = real(cmd, o.env || process.env)
  if (!x.shell) return spawn(x.file, [...x.args, ...args], { ...o, windowsHide: true })
  if (args.some(a => /[\r\n\0]/.test(a))) throw new Error(`"${cmd}" is a .cmd file, which cannot take several lines.`)
  return spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${[signs(x.file), ...args.map(quoted)].join(' ')}"`], { ...o, windowsHide: true, windowsVerbatimArguments: true })
}

/** Ends a program that was started alone, with all that it has started. now: without letting it finish. Windows knows only that. */
export function stop (p, now = false) {
  if (!p || p.exitCode !== null || p.signalCode !== null) return
  if (WINDOWS) { execFile('taskkill', ['/pid', String(p.pid), '/t', '/f'], { windowsHide: true }, () => {}); return }
  const signal = now ? 'SIGKILL' : 'SIGTERM'
  try { process.kill(-p.pid, signal) } catch { try { p.kill(signal) } catch {} }
}
