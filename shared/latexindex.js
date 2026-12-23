// What a LaTeX project contains: bibliography entries, labels, sections, included files, own commands, words.
// Plain text in, plain data out; used by the server and by the browser. All positions are offsets in the text.

// ---- LaTeX accents to letters (for the reference list and the outline) --------------------------------

const ACCENT = { '`': '\u0300', "'": '\u0301', '^': '\u0302', '~': '\u0303', '=': '\u0304', u: '\u0306', '.': '\u0307', '"': '\u0308', r: '\u030A', H: '\u030B', v: '\u030C', d: '\u0323', c: '\u0327', k: '\u0328', b: '\u0331' }
const LETTER = { ss: 'ß', o: 'ø', O: 'Ø', l: 'ł', L: 'Ł', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', aa: 'å', AA: 'Å', i: 'ı', j: 'ȷ', dh: 'ð', th: 'þ', S: '§', P: '¶', textendash: '–', textemdash: '—', textquoteright: '’', textquoteleft: '‘', textquotedblleft: '“', textquotedblright: '”', ldots: '…', dots: '…', textellipsis: '…', LaTeX: 'LaTeX', TeX: 'TeX' }
const GREEK = { alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', varphi: 'φ', omega: 'ω', Delta: 'Δ', Gamma: 'Γ', Omega: 'Ω', Theta: 'Θ', Lambda: 'Λ', Sigma: 'Σ', infty: '∞', times: '×', leq: '≤', le: '≤', geq: '≥', ge: '≥', cdot: '·', to: '→', in: '∈', pm: '±', neq: '≠' }

/** Readable text for a short piece of LaTeX, such as a title or a list of authors. */
export function plain (s) {
  if (!s) return ''
  s = s.replace(/(^|[^\\])%.*$/gm, '$1')
  s = s.replace(/\\(?:label|index|thanks|footnote|vspace\*?|hspace\*?)\s*\{[^{}]*\}/g, '')
  s = s.replace(/\\(["'`^~=.])\s*(?:\{\s*\\?([A-Za-z])\s*\}|\\?([A-Za-z]))/g, (m, a, x, y) => ((x || y) + ACCENT[a]).normalize('NFC'))
  s = s.replace(/\\([uvHcdbkr])\s*\{\s*\\?([A-Za-z])\s*\}/g, (m, a, x) => (x + ACCENT[a]).normalize('NFC'))
  s = s.replace(/\\([uvHcdbkr])\s+([A-Za-z])/g, (m, a, x) => (x + ACCENT[a]).normalize('NFC'))
  s = s.replace(/\\([A-Za-z]+)(?:\s+|\{\}|(?![A-Za-z]))/g, (m, w) => LETTER[w] ?? GREEK[w] ?? m)
  for (let i = 0; i < 4; i++) s = s.replace(/\\[A-Za-z]+\*?\s*(?:\[[^\]]*\])?\s*\{([^{}]*)\}/g, '$1')
  return s.replace(/\\([&%$#_{}])/g, '\u0001$1').replace(/\\[A-Za-z]+\*?\s?/g, '').replace(/\\[,;:!> ]/g, ' ')
    .replace(/~/g, ' ').replace(/---/g, '—').replace(/--/g, '–').replace(/``|''/g, '"').replace(/(^|[^\u0001])[{}$]/g, '$1').replace(/[{}$](?<!\u0001[{}$])/g, '')
    .replace(/\\\\/g, ' ').replace(/\u0001/g, '').replace(/\s+/g, ' ').trim()
}

// ---- BibTeX ---------------------------------------------------------------------------------------------

const MONTHS = { jan: 'January', feb: 'February', mar: 'March', apr: 'April', may: 'May', jun: 'June', jul: 'July', aug: 'August', sep: 'September', oct: 'October', nov: 'November', dec: 'December' }

/** All entries of a .bib file: { key, type, from, to, keyFrom, fields, author, year, title, venue }. */
export function parseBib (text) {
  const entries = []
  const strings = { ...MONTHS }
  const n = text.length
  let i = 0
  const space = () => { while (i < n) { const c = text[i]; if (/\s/.test(c)) i++; else if (c === '%') { while (i < n && text[i] !== '\n') i++ } else break } }
  const braced = () => { // at '{': returns the content, moves behind '}'
    const start = ++i
    let depth = 1
    while (i < n) {
      const c = text[i]
      if (c === '\\') { i += 2; continue }
      if (c === '{') depth++
      else if (c === '}' && --depth === 0) return text.slice(start, i++)
      i++
    }
    return text.slice(start)
  }
  const quoted = () => {
    const start = ++i
    let depth = 0
    while (i < n) {
      const c = text[i]
      if (c === '\\') { i += 2; continue }
      if (c === '{') depth++
      else if (c === '}') depth--
      else if (c === '"' && depth <= 0) return text.slice(start, i++)
      i++
    }
    return text.slice(start)
  }
  const value = () => {
    let out = ''
    for (;;) {
      space()
      if (text[i] === '{') out += braced()
      else if (text[i] === '"') out += quoted()
      else {
        const m = /[^\s,#}{"]+/y
        m.lastIndex = i
        const w = m.exec(text)
        if (!w) return out
        i += w[0].length
        out += /^\d+$/.test(w[0]) ? w[0] : strings[w[0].toLowerCase()] ?? w[0]
      }
      space()
      if (text[i] !== '#') return out
      i++
    }
  }
  while (i < n) {
    const at = text.indexOf('@', i)
    if (at < 0) break
    // An @ inside a comment line does not start an entry.
    const bol = text.lastIndexOf('\n', at - 1) + 1
    if (/^\s*%/.test(text.slice(bol, at))) { i = at + 1; continue }
    const head = /@\s*([A-Za-z]+)\s*([({])/y
    head.lastIndex = at
    const h = head.exec(text)
    if (!h) { i = at + 1; continue }
    const type = h[1].toLowerCase()
    i = at + h[0].length
    if (type === 'comment' || type === 'preamble') { i--; if (text[i] === '{') braced(); continue }
    if (type === 'string') {
      space()
      const m = /([^\s=]+)\s*=/y
      m.lastIndex = i
      const w = m.exec(text)
      if (w) { i += w[0].length; strings[w[1].toLowerCase()] = value() }
      const end = text.indexOf('}', i)
      i = end < 0 ? n : end + 1
      continue
    }
    space()
    const keyFrom = i
    const m = /[^\s,}]*/y
    m.lastIndex = i
    const key = m.exec(text)[0]
    i += key.length
    const fields = {}
    for (;;) {
      space()
      if (text[i] === ',') { i++; continue }
      if (i >= n || text[i] === '}' || text[i] === ')') { i++; break }
      const f = /([A-Za-z][\w:.+-]*)\s*=/y
      f.lastIndex = i
      const w = f.exec(text)
      if (!w) {
        // Something odd: go on at the next line, but stay inside this entry.
        const nl = text.indexOf('\n', i)
        if (nl < 0 || /^\s*@/.test(text.slice(nl + 1, nl + 40))) { i = nl < 0 ? n : nl + 1; break }
        i = nl + 1
        continue
      }
      i += w[0].length
      fields[w[1].toLowerCase()] = value()
    }
    if (!key) continue
    const people = fields.author || fields.editor || fields.organization || ''
    entries.push({
      key,
      type,
      from: at,
      to: Math.min(i, n),
      keyFrom,
      author: shortAuthors(people),
      authors: allAuthors(people),
      year: (/\d{4}/.exec(fields.year || fields.date || '') || [plain(fields.year)])[0] || '',
      title: plain(fields.title || ''),
      venue: plain(fields.journal || fields.journaltitle || fields.booktitle || fields.publisher || fields.school || fields.institution || fields.howpublished || fields.note || ''),
      volume: plain(fields.volume || ''),
      number: plain(fields.number || ''),
      pages: plain(fields.pages || ''),
      doi: (fields.doi || '').trim(),
      url: (fields.url || '').trim()
    })
  }
  return entries
}

function splitNames (s) {
  const out = []
  let depth = 0
  let start = 0
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '{') depth++
    else if (s[i] === '}') depth--
    else if (!depth && /\s/.test(s[i]) && /^\s+and\s/i.test(s.slice(i, i + 12))) { out.push(s.slice(start, i)); i += /^\s+and/i.exec(s.slice(i))[0].length; start = i }
  }
  out.push(s.slice(start))
  return out.map(x => x.trim()).filter(Boolean)
}
function surname (name) {
  if (/^\{.*\}$/.test(name)) return plain(name)
  const c = name.indexOf(',')
  if (c > 0) return plain(name.slice(0, c))
  const p = plain(name).split(' ')
  let i = p.length - 1
  while (i > 1 && /^(jr|sr|ii|iii|iv)\.?$/i.test(p[i])) i--
  let from = i
  while (from > 1 && /^(van|von|der|den|de|la|le|di|da|del|dos|ten|ter|bin|al)$/.test(p[from - 1])) from--
  return p.slice(from, i + 1).join(' ')
}
function fullName (name) {
  const p = plain(name).split(/\s*,\s*/)
  return /^\{/.test(name) || p.length === 1 ? p.join(', ') : p.length === 2 ? `${p[1]} ${p[0]}` : `${p[2]} ${p[0]} ${p[1]}`
}
function shortAuthors (s) {
  const names = splitNames(s)
  const others = names.some(n => /^others$/i.test(n))
  const list = names.filter(n => !/^others$/i.test(n)).map(surname)
  if (!list.length) return ''
  if (list.length > 3 || (others && list.length)) return `${list[0]} et al.`
  return list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')} & ${list[list.length - 1]}`
}
function allAuthors (s) { return splitNames(s).map(n => /^others$/i.test(n) ? 'others' : fullName(n)).join(', ') }

// ---- TeX ------------------------------------------------------------------------------------------------

/** The text with comments and verbatim passages blanked out; every position stays the same. */
export function maskComments (text) {
  const blank = s => s.replace(/[^\n]/g, ' ')
  let out = text.replace(/(\\*)(%[^\n]*)/g, (m, b, c) => b.length % 2 ? m : b + blank(c))
  if (/\\begin\s*\{(?:verbatim|lstlisting|minted|comment|Verbatim)/.test(out)) {
    out = out.replace(/(\\begin\s*\{(verbatim\*?|Verbatim|lstlisting|minted|comment)\})([\s\S]*?)(\\end\s*\{\2\})/g, (m, a, e, body, z) => a + blank(body) + z)
  }
  if (out.includes('\\iffalse')) out = out.replace(/\\iffalse\b[\s\S]*?(?:\\fi\b|$)/g, blank)
  const end = out.indexOf('\\end{document}')
  if (end >= 0) out = out.slice(0, end + 14) + blank(out.slice(end + 14))
  return out
}

/** The end of the group that opens at `at` ('{' or '['); -1 if it is not closed. */
export function groupEnd (s, at, limit = 20000) {
  const open = s[at]
  const close = open === '{' ? '}' : ']'
  let depth = 0
  for (let i = at, end = Math.min(s.length, at + limit); i < end; i++) {
    const c = s[i]
    if (c === '\\') { i++; continue }
    if (c === '{') depth++
    else if (c === '}') { depth--; if (depth < 0) return -1; if (!depth && close === '}') return i + 1 } else if (close === ']' && c === ']' && depth === 0) return i + 1
  }
  return -1
}

const LEVEL = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5, subparagraph: 6 }
export const CITE = /\\((?:[A-Za-z]*cite[A-Za-z]*|nocite|bibentry)\*?)\s*((?:\[[^\]]*\]\s*){0,2})\{/g
export const REF = /\\((?:eq|auto|page|name|v|vpage|C|c|cpage|Cpage|cref|Cref|namec|labelc|sub|f|hyper|th|zc)?ref|[cC]refrange|labelcref|nameref|ref\*?)\s*(?:\[[^\]]*\]\s*)?\{/g

const EQUATIONS = new Set(['equation', 'align', 'gather', 'multline', 'eqnarray', 'alignat', 'flalign', 'subequations', 'dmath', 'IEEEeqnarray', 'math', 'displaymath', 'split', 'aligned'])
const FLOATS = { figure: 'Figure', table: 'Table', algorithm: 'Algorithm', subfigure: 'Figure', wrapfigure: 'Figure', sidewaysfigure: 'Figure', sidewaystable: 'Table', longtable: 'Table', subtable: 'Table', listing: 'Listing' }
const THEOREMS = { theorem: 'Theorem', thm: 'Theorem', lemma: 'Lemma', lem: 'Lemma', proposition: 'Proposition', prop: 'Proposition', corollary: 'Corollary', cor: 'Corollary', definition: 'Definition', defn: 'Definition', assumption: 'Assumption', ass: 'Assumption', remark: 'Remark', example: 'Example', claim: 'Claim', conjecture: 'Conjecture', observation: 'Observation', fact: 'Fact', problem: 'Problem', hypothesis: 'Hypothesis', proof: 'Proof' }

/** Everything of interest in one .tex file. `theorems`: environments that other files define ({ name: title }). */
export function indexTex (text, theorems = {}) {
  const s = maskComments(text)
  const out = { sections: [], labels: [], inputs: [], bibs: [], cites: [], refs: [], commands: [], environments: [], theorems: {}, graphics: [], bibitems: [], docclass: null, begins: s.includes('\\begin{document}') }
  let m
  const each = (re, f) => { re.lastIndex = 0; while ((m = re.exec(s))) f(m) }
  const arg = at => { const e = groupEnd(s, at); return e < 0 ? null : s.slice(at + 1, e - 1) }
  // What a command stands for; the browser needs it to show formulas.
  const body = at => { while (/\s/.test(s[at] || '')) at++; const b = s[at] === '{' ? arg(at) : null; return b !== null && b.length < 400 ? { def: b } : {} }

  if ((m = /\\documentclass\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/.exec(s))) out.docclass = m[1].trim()
  each(/\\newtheorem\*?\s*\{([^}]+)\}\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g, m => { out.theorems[m[1].trim()] = plain(m[2]) || m[1] })
  each(/\\declaretheorem\s*(?:\[([^\]]*)\])?\s*\{([^}]+)\}/g, m => { out.theorems[m[2].trim()] = (/name\s*=\s*\{?([^,}\]]+)/.exec(m[1] || '') || [, m[2][0].toUpperCase() + m[2].slice(1)])[1] })
  const titles = { ...THEOREMS, ...theorems, ...out.theorems }

  // Nothing in front of \begin{document} is a heading, and nothing in a definition, as in \g@addto@macro\appendix{…}.
  const start = s.indexOf('\\begin{document}')
  const heading = at => at > start && !/\\(?:(?:(?:re)?new|provide)command|[gex]?def|let|titleformat|titlespacing|g@addto@macro|(?:app|pre)tocmd|patchcmd)\*?\s*\{?\s*$/.test(s.slice(Math.max(0, at - 24), at))
  each(/\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)(\*?)\s*(\[(?:[^\]{}]|\{[^{}]*\})*\])?\s*\{/g, m => {
    const at = m.index + m[0].length - 1
    const t = arg(at)
    if (t === null || !heading(m.index)) return
    out.sections.push({ level: LEVEL[m[1]], kind: m[1], star: !!m[2], title: plain(t) || '…', from: m.index, end: at + t.length + 2 })
  })
  each(/\\(?:begin\s*\{(abstract|appendices)\}|(appendix)\b)/g, m => {
    if (!heading(m.index)) return
    out.sections.push({ level: m[2] ? 1.5 : 2, kind: m[1] || m[2], star: true, title: m[1] === 'abstract' ? 'Abstract' : 'Appendix', from: m.index, end: m.index + m[0].length })
  })
  out.sections.sort((a, b) => a.from - b.from)

  each(/\\(input|include|subfile|subfileinclude)\s*(?:\{([^}]*)\}|([^\s{}\\]+))/g, m => { const p = (m[2] ?? m[3]).trim(); if (p && !p.includes('#')) out.inputs.push({ path: p, from: m.index, to: m.index + m[0].length }) })
  each(/\\(?:import|subimport|includefrom)\*?\s*\{([^}]*)\}\s*\{([^}]*)\}/g, m => { out.inputs.push({ path: m[1].trim().replace(/\/?$/, '/') + m[2].trim(), from: m.index, to: m.index + m[0].length }) })
  each(/\\(?:bibliography|addbibresource|addglobalbib)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g, m => { for (const p of m[1].split(',')) if (p.trim()) out.bibs.push(p.trim()) })
  each(/\\includegraphics\*?\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g, m => { out.graphics.push({ path: m[1].trim(), from: m.index }) })
  const keys = (list, re) => each(re, m => {
    const at = m.index + m[0].length - 1
    const e = s.indexOf('}', at)
    if (e < 0) return
    let i = at + 1
    for (const part of s.slice(at + 1, e).split(',')) {
      const k = part.trim()
      if (k && !/[\\#{]/.test(k)) { const from = i + part.indexOf(k); list.push({ key: k, from, to: from + k.length, cmd: m[1] }) }
      i += part.length + 1
    }
  })
  keys(out.cites, CITE)
  keys(out.refs, REF)
  each(/\\(?:newcommand|renewcommand|providecommand|DeclareRobustCommand)\*?\s*\{?\s*(\\[A-Za-z@]+)\s*\}?\s*(?:\[(\d)\])?\s*(\[[^\]]*\])?/g, m => {
    out.commands.push({ name: m[1], args: Math.max(0, Number(m[2] || 0) - (m[3] ? 1 : 0)), ...(m[3] ? {} : body(m.index + m[0].length)) })
  })
  each(/\\(?:New|Renew|Provide)DocumentCommand\s*\{?\s*(\\[A-Za-z@]+)\s*\}?\s*\{([^}]*)\}/g, m => { out.commands.push({ name: m[1], args: m[2].replace(/[^mr]/g, '').length }) })
  each(/\\(?:def|let|gdef)\s*(\\[A-Za-z@]+)((?:#\d)*)/g, m => { out.commands.push({ name: m[1], args: m[2].length / 2, ...body(m.index + m[0].length) }) })
  each(/\\DeclareMathOperator(\*?)\s*\{?\s*(\\[A-Za-z]+)\s*\}?/g, m => { const b = body(m.index + m[0].length); out.commands.push({ name: m[2], args: 0, ...(b.def ? { def: `\\operatorname${m[1]}{${b.def}}` } : {}) }) })
  each(/\\bibitem\s*(?:\[(?:[^\]{}]|\{[^{}]*\})*\])?\s*\{([^}]+)\}/g, m => { const rest = s.slice(m.index + m[0].length, m.index + m[0].length + 600).split(/\n\s*\n|\\bibitem|\\end\{/)[0]; out.bibitems.push({ key: m[1].trim(), from: m.index, text: plain(rest.replace(/\\newblock/g, '')).slice(0, 300) }) })
  each(/\\DeclarePairedDelimiter\s*\{?\s*(\\[A-Za-z]+)/g, m => { out.commands.push({ name: m[1], args: 1 }) })
  each(/\\(?:newenvironment|renewenvironment|NewDocumentEnvironment|newtcolorbox|newtcbtheorem)\*?\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g, m => { out.environments.push(m[1].trim()) })

  // Labels, with the environment around them.
  const stack = []
  let section = null
  const marks = /\\(begin|end)\s*\{([^}]*)\}|\\label\s*\{([^}]*)\}|\\(?:part|chapter|section|subsection|subsubsection|paragraph)\*?\s*(?:\[[^\]]*\])?\s*\{|\\\[|\\\]|\\caption(?:of\s*\{[^}]*\})?\s*(?:\[[^\]]*\])?\s*\{/g
  each(marks, m => {
    const t = m[0]
    if (m[1] === 'begin') { stack.push({ env: m[2].trim(), from: m.index, body: m.index + t.length }); return }
    if (m[1] === 'end') { for (let i = stack.length - 1; i >= 0; i--) if (stack[i].env === m[2].trim()) { stack.length = i; break } return }
    if (t === '\\[') { stack.push({ env: 'equation', from: m.index, body: m.index + 2 }); return }
    if (t === '\\]') { for (let i = stack.length - 1; i >= 0; i--) if (stack[i].env === 'equation') { stack.length = i; break } return }
    if (t.startsWith('\\caption')) { if (stack.length) for (const x of stack) x.caption = m.index + t.length - 1; return }
    if (m[3] === undefined) { section = { from: m.index, at: m.index + t.length - 1 }; return }
    const key = m[3].trim()
    if (!key || key.includes('#')) return
    const label = { key, from: m.index, to: m.index + t.length, kind: 'Label', text: '' }
    for (let i = stack.length - 1; i >= 0; i--) {
      const x = stack[i]
      const base = x.env.replace(/\*$/, '')
      if (EQUATIONS.has(base)) {
        const end = s.indexOf(base === 'equation' && s.startsWith('\\[', x.from) ? '\\]' : `\\end{${x.env}}`, x.body)
        label.kind = 'Equation'
        label.math = text.slice(x.body, end < 0 ? x.body + 400 : Math.min(end, x.body + 3000)).replace(/\\label\s*\{[^}]*\}/g, '').trim()
        label.env = x.env
        label.text = label.math.replace(/\s+/g, ' ').slice(0, 300)
        break
      }
      if (FLOATS[base]) { label.kind = FLOATS[base]; label.env = x.env; label.float = x.from; break }
      if (titles[base]) {
        const end = s.indexOf(`\\end{${x.env}}`, x.body)
        let b = x.body
        const opt = /^\s*\[/.exec(s.slice(b, b + 20)) ? groupEnd(s, b + s.slice(b).indexOf('['), 600) : -1
        if (opt > 0) { label.name = s.slice(s.indexOf('[', b) + 1, opt - 1).replace(/\s+/g, ' ').trim(); b = opt }
        label.kind = titles[base]
        label.env = x.env
        label.text = s.slice(b, end < 0 ? b + 600 : Math.min(end, b + 1200)).replace(/\\label\s*\{[^}]*\}/g, '').replace(/\s+/g, ' ').trim().slice(0, 500)
        break
      }
      if (/^(enumerate|itemize|description)$/.test(base) && i === stack.length - 1) label.kind = 'Item'
    }
    if (label.kind === 'Label' && section && !/\n\s*\n/.test(s.slice(groupEnd(s, section.at), m.index).trim()) && m.index - section.from < 400) {
      label.kind = 'Section'
      label.text = plain(arg(section.at) || '')
    } else if (label.kind === 'Label') {
      const line = s.slice(s.lastIndexOf('\n', m.index) + 1, m.index + 200).split('\n')[0]
      label.text = plain(line.replace(/\\label\s*\{[^}]*\}/g, '')).slice(0, 200)
    }
    if (label.kind === 'Item') label.text = plain(s.slice(m.index + t.length, m.index + 300).split(/\\item|\\end/)[0])
    out.labels.push(label)
  })
  // The caption of a figure usually comes before or after its label: look it up when the float is complete.
  for (const l of out.labels) {
    if (l.float === undefined) continue
    const end = s.indexOf(`\\end{${l.env}}`, l.float)
    const body = s.slice(l.float, end < 0 ? l.float + 4000 : end)
    const c = /\\caption(?:of\s*\{[^}]*\})?\s*(?:\[[^\]]*\])?\s*\{/.exec(body)
    if (c) { const e = groupEnd(body, c.index + c[0].length - 1); l.text = plain(body.slice(c.index + c[0].length, e < 0 ? undefined : e - 1)).slice(0, 400) }
    const g = /\\includegraphics\*?\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/.exec(body)
    if (g) l.image = g[1].trim()
    delete l.float
  }
  return out
}

/** Numbers and pages of labels, from the .aux files of the last compile: { key: { number, page } }. */
export function parseAux (text, into = {}) {
  const re = /\\newlabel\{([^}]+)\}\{/g
  let m
  while ((m = re.exec(text))) {
    if (m[1].endsWith('@cref') || m[1].startsWith('tocindent')) continue
    const e = groupEnd(text, re.lastIndex - 1)
    if (e < 0) continue
    const body = text.slice(re.lastIndex, e - 1)
    const e1 = body[0] === '{' ? groupEnd(body, 0) : -1
    if (e1 < 0) continue
    const e2 = body[e1] === '{' ? groupEnd(body, e1) : -1
    into[m[1]] = { number: plain(body.slice(1, e1 - 1)), page: e2 < 0 ? '' : plain(body.slice(e1 + 1, e2 - 1)) }
  }
  return into
}

// ---- words ------------------------------------------------------------------------------------------------

const DROP_ARGS = /\\(?:label|ref|eqref|cref|Cref|autoref|pageref|[A-Za-z]*cite[A-Za-z]*|nocite|input|include|includegraphics|bibliography|bibliographystyle|usepackage|documentclass|vspace|hspace|setlength|addtolength|setcounter|addtocounter|newcommand|renewcommand|providecommand|DeclareMathOperator|newtheorem|theoremstyle|pagestyle|thispagestyle|url|definecolor|color|hypersetup|geometry|graphicspath|pagenumbering|addcontentsline|begin|end|crefname|Crefname|includepdf|import|subimport|linespread|rule|tikzset|captionsetup|allowdisplaybreaks|numberwithin|renewenvironment|newenvironment)\*?\s*(?:\[[^\]]*\]\s*)*(?:\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}\s*(?:\[[^\]]*\]\s*)*)*/g
const WORD = /\p{Script=Han}|[\p{L}\p{N}]+(?:['’\-.][\p{L}\p{N}]+)*/gu
const countIn = s => (s.match(WORD) || []).length

/** Words in the text, in headings, in captions and notes; number of formulas. One file, without what it includes. */
export function countWords (text) {
  let s = maskComments(text)
  const out = { text: 0, headers: 0, outside: 0, inline: 0, display: 0 }
  const b = s.indexOf('\\begin{document}')
  if (b >= 0) s = s.slice(b + 16)
  s = s.replace(/\\begin\{(equation|align|gather|multline|eqnarray|alignat|flalign|displaymath|dmath)(\*?)\}[\s\S]*?\\end\{\1\2\}/g, () => { out.display++; return ' ' })
  s = s.replace(/\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]/g, () => { out.display++; return ' ' })
  s = s.replace(/\\\([\s\S]*?\\\)|(?<!\\)\$(?:\\.|[^$\\])+\$/g, () => { out.inline++; return ' ' })
  s = s.replace(/\\begin\{(tikzpicture|tabular\*?|tabularx|thebibliography|filecontents\*?|array|pgfplots|axis)\}[\s\S]*?\\end\{\1\}/g, ' ')
  const take = (re, field) => {
    for (;;) {
      const m = re.exec(s)
      if (!m) return
      const at = m.index + m[0].length - 1
      const e = groupEnd(s, at)
      if (e < 0) { s = s.slice(0, m.index) + ' ' + s.slice(at + 1); continue }
      out[field] += countIn(s.slice(at + 1, e - 1).replace(DROP_ARGS, ' ').replace(/\\[A-Za-z@]+\*?/g, ' '))
      s = s.slice(0, m.index) + ' ' + s.slice(e)
    }
  }
  take(/\\(?:part|chapter|section|subsection|subsubsection|paragraph|subparagraph|title)\*?\s*(?:\[[^\]]*\])?\s*\{/, 'headers')
  take(/\\(?:caption|footnote|footnotetext|thanks)\s*(?:\[[^\]]*\])?\s*\{/, 'outside')
  out.text = countIn(s.replace(DROP_ARGS, ' ').replace(/\\[A-Za-z@]+\*?/g, ' ').replace(/\\./g, ' '))
  return out
}

// ---- files --------------------------------------------------------------------------------------------------

/** The project path that \input{p} means, written in file `from` of a document whose main file is `main`. */
export function resolveInput (p, main, exists, exts = ['.tex', '']) {
  const dir = main.includes('/') ? main.slice(0, main.lastIndexOf('/') + 1) : ''
  const parts = []
  for (const x of (dir + p.replace(/^\.\//, '')).split('/')) { if (x === '..') parts.pop(); else if (x && x !== '.') parts.push(x) }
  const base = parts.join('/')
  for (const e of exts) if (exists(base + e)) return base + e
  return null
}

/** The .tex files of the document in reading order, starting at the main file: [{ file, at }]. */
export function documentFiles (main, index, exists) {
  const seen = new Set()
  const walk = file => {
    if (seen.has(file) || !index[file]) return
    seen.add(file)
    for (const i of index[file].inputs || []) { const f = resolveInput(i.path, main, exists); if (f) walk(f) }
  }
  walk(main)
  return [...seen]
}
