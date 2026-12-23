// Compiling a paper in which other people write. TeX can read any file that its user can read (\input{/Users/…}), and the
// result would be in the PDF that they see. So the compiler runs in a sandbox of macOS: of his disks it sees only
// the paper, its own output and its packages, it writes only into the last two, and it starts no other programs. The network
// is there only for the one run that fetches a package that is missing.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const JAIL = '/usr/bin/sandbox-exec'
export const canJail = fs.existsSync(JAIL)

const real = p => { try { return fs.realpathSync.native(p) } catch { return p } }
const quote = p => '"' + p.replace(/[\\"]/g, '\\$&') + '"'
const above = p => { const out = []; for (let d = path.dirname(p); ; d = path.dirname(d)) { out.push(d); if (d === '/') return out } }

/** @returns {[string, string[]]} the command that runs `cmd` with `args` in the sandbox */
export function jail (cmd, args, { read = [], write = [], net = false }) {
  const ours = write.flatMap(p => [p, real(p)])
  // Fonts and libraries of the system. "/System/Volumes/Data" is another name for his whole disk.
  const system = ['/usr/lib', '/usr/share', '/System/Library', '/System/iOSSupport', '/System/Volumes/Preboot', '/System/Cryptexes', '/Library/Fonts', '/Library/Apple', '/Library/Preferences/Logging', '/private/var/db/dyld', '/private/var/db/timezone', '/private/etc/ssl', path.join(os.homedir(), 'Library', 'Fonts')]
  const folders = [...system, ...read.flatMap(p => [p, real(p)]), ...ours]
  const files = ['/', '/dev/null', '/dev/zero', '/dev/random', '/dev/urandom', '/dev/dtracehelper', '/private/etc/hosts', '/private/etc/resolv.conf', '/private/etc/localtime', '/private/var/run/resolv.conf', cmd, real(cmd)]
  const list = (kind, ps) => [...new Set(ps)].map(p => `(${kind} ${quote(p)})`).join(' ')
  const profile = `(version 1)
(allow default)
(deny file-read*)
(allow file-read* ${list('subpath', folders)} ${list('literal', files)})
(allow file-read-metadata ${list('literal', [...folders, ...files].flatMap(above).concat(['/etc', '/var', '/tmp', '/private/etc', '/private/var', '/private/tmp']))})
(deny file-write*)
(allow file-write* ${list('subpath', ours)} ${list('literal', ['/dev/null', '/dev/zero', '/dev/dtracehelper'])})
(deny process-exec*)
(allow process-exec* ${list('literal', [cmd, real(cmd)])})
(deny appleevent-send)${net ? '' : '\n(deny network*)'}
(deny signal (target others))`
  return [JAIL, ['-p', profile, cmd, ...args]]
}
