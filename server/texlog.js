// Turns what tectonic and LaTeX say into a list: [{ level: 'error' | 'warning' | 'box', file, line, text, near }].
// `near` is the piece of the source line that TeX had read when it stopped; his paragraphs are one long line each,
// so the line number alone does not say where the mistake is.

const WIDTH = 79 // LaTeX breaks the lines of its log here

function unwrap (log) {
  const out = []
  let open = false
  for (const line of log.split('\n')) {
    if (open) out[out.length - 1] += line
    else out.push(line)
    // Lines with bytes that are not one letter each are a little shorter or longer than they seem.
    open = line.length >= WIDTH && line.length <= WIDTH + 1
  }
  return out
}

const tidy = s => s.replace(/^(! )+/, '').replace(/^LaTeX Error: /, '').replace(/\.\.$/, '.').replace(/([^.])$/, '$1')

/** @param {{exists: (rel: string) => boolean, conf: {main: string}}} project */
export function readMessages (console, log, project) {
  const main = project.conf.main || ''
  const dir = main.includes('/') ? main.slice(0, main.lastIndexOf('/') + 1) : ''
  const find = name => {
    if (!name) return null
    name = name.replace(/^"|"$/g, '').replace(/^\.\//, '')
    if (project.root && name.startsWith(project.root + '/')) name = name.slice(project.root.length + 1)
    for (const base of [dir, '']) for (const ext of ['', '.tex', '.bib']) if (project.exists(base + name + ext)) return base + name + ext
    return null
  }
  const list = []
  const seen = new Set()
  const add = m => {
    m.text = m.text.replace(/\s+/g, ' ').trim()
    const key = `${m.level}|${m.file}|${m.line}|${m.text}|${m.near || ''}`
    if (m.text && !seen.has(key)) { seen.add(key); list.push(m) }
  }

  // The console names the file of every error, the log shows the words. Both list the errors in the same order.
  // A run has several passes; the log is about the last one.
  const passes = console.split(/^note: (?:Running TeX|Rerunning TeX)[^\n]*$/m)
  const told = []
  for (const m of passes[passes.length - 1].matchAll(/^error: (.+?):(\d+): (.*)$/gm)) told.push({ file: m[1], line: Number(m[2]), text: tidy(m[3]) })
  const place = text => {
    const same = s => s.replace(/\.$/, '').slice(0, 40)
    const k = told.findIndex(x => same(x.text) === same(text))
    return k < 0 || k > 8 ? null : told.splice(0, k + 1).pop()
  }

  const lines = unwrap(log)
  const stack = [] // the files that are open at this point of the log
  const here = () => { for (let i = stack.length - 1; i >= 0; i--) if (stack[i]) return stack[i]; return find(main) }
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i]
    let m
    // main.tex:5: Undefined control sequence.      or      ! Undefined control sequence.
    if ((m = /^(.+?):(\d+): (.+)$/.exec(s)) && !/^(LaTeX|Package|Class)\b/.test(s) && (find(m[1]) || /\.\w{2,4}$/.test(m[1]))) m = { file: find(m[1]), other: find(m[1]) ? null : m[1], line: Number(m[2]), text: m[3] }
    else if ((m = /^! (.+)$/.exec(s))) {
      const at = place(tidy(m[1]))
      const f = at && find(at.file)
      m = { file: f || (at ? null : here()), other: at && !f ? at.file : null, line: at ? at.line : null, text: m[1] }
    }
    if (m) {
      const e = { level: 'error', file: m.file, line: m.line, text: tidy(m.text) }
      // After a missing file LaTeX asks for another one, gets no answer, and reports that again and again.
      if (/^File `\.?' not found/.test(e.text)) continue
      if (/^Undefined control sequence/.test(e.text) && /\\@missingfile|\\reserved@a/.test(lines.slice(i + 1, i + 3).join(''))) continue
      if (/^==> Fatal error|^Emergency stop|^That makes 100 errors/.test(e.text) && list.some(x => x.level === 'error')) continue
      // More lines of the message, until TeX shows where it stopped: "l.5 Hello \undefined".
      for (let k = i + 1; k < Math.min(lines.length, i + 25); k++) {
        const l = /^l\.(\d+)( ?)(.*)$/.exec(lines[k])
        if (l) { e.line ??= Number(l[1]); if (!m.other) e.near = l[3].replace(/^\.\.\./, '').slice(-80); break }
        if (/^(.+?):(\d+): |^! /.test(lines[k])) break
        const c = /^\((\S+)\)\s+(.*)$/.exec(lines[k])
        if (c) e.text += ' ' + c[2]
        else if (k === i + 1 && /^\s*(LaTeX|Package|Class)?\s*$/.test(lines[k]) === false && !/^(See the|Type|<|\\|\.\.\.)/.test(lines[k]) && /[a-z]/.test(lines[k]) && !/[.!?]$/.test(e.text)) e.text += ' ' + lines[k]
      }
      if (m.other) e.text += ` (in ${m.other}, line ${m.line})`
      if (m.other) { e.file = here(); e.line = null }
      const last = list[list.length - 1]
      if (/^Undefined control sequence|^The package \S* ?failed to load/.test(e.text) && last?.missing && last.file === e.file && last.line === e.line) continue
      const name = /(\\(?:[A-Za-z@]+|.))$/.exec(e.near || '')
      if (/^Undefined control sequence/.test(e.text) && name) e.text = `Undefined control sequence ${name[1]}`
      const missing = /^File `([^']+)' not found/.exec(e.text)
      if (missing) e.missing = missing[1]
      add(e)
      continue
    }
    if ((m = /^(?:LaTeX|Package|Class|Module)(?: (\S+))? (?:Font )?Warning: (.*)$/.exec(s)) || (m = /^(?:LaTeX) (Font) Warning: (.*)$/.exec(s))) {
      let text = m[2]
      let k = i + 1
      while (k < lines.length && lines[k].trim() && (/^\(\S+\)\s{2,}/.test(lines[k]) || (/^\s{6,}\S/.test(lines[k])))) { text += ' ' + lines[k].replace(/^\(\S+\)\s+/, '').trim(); k++ }
      if (k === i + 1 && !/\.\s*$/.test(text) && lines[k]?.trim() && !/^[([\\]/.test(lines[k])) { text += lines[k]; k++ }
      i = k - 1
      const at = /\s*on input line (\d+)\.?/.exec(text)
      if (/^(There were undefined|There were multiply|Label\(s\) may have changed|inputenc package ignored)/.test(text) || /^Rerun to get/.test(text)) continue
      const w = { level: 'warning', file: here(), line: at ? Number(at[1]) : null, text: text.replace(/\s*on input line \d+\.?/, '').replace(/ on page \d+/, '') }
      if (m[1] && !/^(Reference|Citation|Label)/.test(w.text)) w.text = `${m[1]}: ${w.text}`
      const u = /^(?:Reference|Citation|Label) [`'"]([^'"`]+)['"]/.exec(w.text)
      if (u) w.near = u[1]
      add(w)
      continue
    }
    if ((m = /^(Over|Under)full \\([hv])box \(([^)]*)\) (?:in (?:paragraph|alignment) at lines (\d+)--(\d+)|detected at line (\d+)|has occurred.*)/.exec(s))) {
      const line = m[4] || m[6]
      const pt = /([\d.]+)pt/.exec(m[3])
      const wide = m[1] === 'Over'
      const shown = main && stack[stack.length - 1] === undefined ? here() : stack[stack.length - 1] ?? null
      // The words at the place, to find it in a long paragraph.
      let words = ''
      for (let k = i + 1; k < Math.min(lines.length, i + 8) && lines[k].trim() && !/^\s*\[\]\s*$/.test(lines[k]); k++) words += lines[k]
      const near = words.replace(/\$[^$]*\$?/g, '\n').replace(/\\[A-Z0-9]+\/[^ ]+ /g, '').replace(/\[\]/g, ' ').split('\n').map(x => x.trim()).filter(x => x.length > 12).pop()
      add({ level: 'box', file: shown, line: line ? Number(line) : null, ...(m[5] ? { to: Number(m[5]) } : {}), text: wide ? `${m[2] === 'h' ? 'Line' : 'Page'} is ${pt ? Math.round(Number(pt[1]) * 10) / 10 + ' pt' : ''} too ${m[2] === 'h' ? 'wide' : 'high'} (overfull)` : `${m[2] === 'h' ? 'Line' : 'Page'} is stretched (underfull)`, ...(near ? { near: near.slice(-60) } : {}) })
      while (i + 1 < lines.length && lines[i + 1].trim() && !/^\s*\[\]\s*$/.test(lines[i + 1])) i++
      continue
    }
    // Which files are open: "(sections/one" opens one, ")" closes it.
    for (let k = 0; k < s.length; k++) {
      if (s[k] === ')') stack.pop()
      else if (s[k] === '(') {
        const name = /^"([^"]+)"|^([^\s()[\]{}<>]+)/.exec(s.slice(k + 1))
        let f = null
        if (name) {
          f = name[1] || name[2]
          k += name[0].length
          // A name with blanks in it, as far as it is a file of the project.
          if (!name[1] && !find(f)) for (const more of s.slice(k + 1).matchAll(/ [^\s()[\]{}<>]+/g)) { if (find(f + s.slice(k + 1, k + 1 + more.index + more[0].length))) { f += s.slice(k + 1, k + 1 + more.index + more[0].length); k += more.index + more[0].length; break } if (more.index > 80) break }
        }
        // null: a file outside the paper (a package, the bibliography)
        stack.push(f && /[./]/.test(f) || (f && find(f)) ? find(f) : stack.length ? stack[stack.length - 1] : undefined)
      }
    }
  }

  // Errors that never reached the log: a missing file, a missing package, no connection.
  for (const s of console.split('\n')) {
    const m = /^error: (?:(.+?):(\d+): )?(.*)$/.exec(s)
    if (!m || !m[3]) continue
    if (m[1] && list.some(x => x.level === 'error')) continue
    if (/^(halted|the \w+ engine had|something bad happened|TeX engine reported|!)/i.test(m[3]) && list.some(x => x.level === 'error')) continue
    add({ level: 'error', file: m[1] ? find(m[1]) : null, line: m[2] ? Number(m[2]) : null, text: tidy(m[3]) })
  }
  const rank = { error: 0, warning: 1, box: 2 }
  return list.sort((a, b) => rank[a.level] - rank[b.level]).slice(0, 500)
}

/** Messages of BibTeX. */
export function readBib (blg, find) {
  const out = []
  const lines = blg.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i]
    let m
    if ((m = /^Warning--(.*)$/.exec(s))) {
      if (/^I didn't find a database entry/.test(m[1])) continue // LaTeX says it with its place
      const at = /^--line (\d+) of file (.+)$/.exec(lines[i + 1] || '')
      const key = / in (\S+)$/.exec(m[1])
      out.push({ level: 'warning', file: at ? find(at[2]) : null, line: at ? Number(at[1]) : null, text: 'Bibliography: ' + m[1], ...(key ? { key: key[1] } : {}) })
    } else if ((m = /^(.*?)---line (\d+) of file (.+)$/.exec(s))) out.push({ level: 'error', file: find(m[3]), line: Number(m[2]), text: 'Bibliography: ' + m[1] })
    else if (/^I couldn't open (database|style) file/.test(s)) out.push({ level: 'error', file: null, line: null, text: 'Bibliography: ' + s })
  }
  return out
}
