// A window of a terminal: somebody types a command there, reads what it says, and presses Ctrl+C.
import { spawn, spawnSync } from 'node:child_process'

const WINDOWS = process.platform === 'win32'
const CTRL_C = `Add-Type -Namespace Win -Name Console -MemberDefinition '
[DllImport("kernel32.dll")] public static extern bool FreeConsole();
[DllImport("kernel32.dll")] public static extern bool AttachConsole(uint id);
[DllImport("kernel32.dll")] public static extern bool SetConsoleCtrlHandler(IntPtr handler, bool add);
[DllImport("kernel32.dll")] public static extern bool GenerateConsoleCtrlEvent(uint what, uint group);'
[void][Win.Console]::FreeConsole()
if (-not [Win.Console]::AttachConsole([uint32]$env:CONSOLE)) { exit 3 }
[void][Win.Console]::SetConsoleCtrlHandler([IntPtr]::Zero, $true)
[void][Win.Console]::GenerateConsoleCtrlEvent(0, 0)
Start-Sleep -Milliseconds 500`

/** Is this process still there? */
export const lives = pid => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }

/** Types this command there. out: all that has come. */
export function type (command, { cwd, env }) {
  const p = spawn(command, { cwd, env, shell: true, detached: !WINDOWS, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const kill = () => { try { WINDOWS ? spawnSync('taskkill', ['/pid', p.pid, '/t', '/f']) : process.kill(-p.pid, 'SIGKILL') } catch {} }
  process.once('exit', kill) // a test that breaks off leaves nothing behind
  const t = { out: '', pid: p.pid }
  for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', d => { t.out += d })
  t.ended = new Promise(resolve => p.on('close', (code, signal) => { process.removeListener('exit', kill); resolve(signal || code) }))
  /** Every program that runs in the window gets it. */
  t.interrupt = () => {
    if (!WINDOWS) { process.kill(-p.pid, 'SIGINT'); return }
    const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', CTRL_C], { env: { ...process.env, CONSOLE: String(p.pid) }, encoding: 'utf8', windowsHide: true })
    if (r.status) throw new Error(`Ctrl+C: ${r.status} ${r.stderr}`)
  }
  return t
}
