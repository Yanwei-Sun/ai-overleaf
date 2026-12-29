// The words that an AI has changed stand in \ai{...} until he has kept them, so that he sees them in the PDF.
//
// The new words come without it. Which of them are new says a comparison with the old ones; where \ai{...} can stand says
// the structure of the text around them. A mark never cuts through anything: it stands inside of one paragraph, one cell,
// one group, around whole formulas and whole commands, never around a heading, a label, an \item, or a command that goes on
// working after it (\small). What would need that stays without a colour. After it a check compares: without the marks the
// text must be the very one that was to go in, and each mark must be closed where it was meant to be.
//
// A mark can have another name than \ai: each person can have an own one (\abai), so that co-authors can tell them apart. The
// names that count in a paper are given to all functions here (on): that of new words comes first; true: \ai alone; false: none.

import { diffHunks } from './textdiff.js'
import { plan } from './place.js'

const words = s => s.trim().split(/\s+/)
const listed = on => on === true ? ['ai'] : on || []
/** Is there one of these commands in it? */
const has = (s, names) => names.some(n => s.includes('\\' + n)) && new RegExp(`\\\\(?:${names.join('|')})(?![A-Za-z@])`).test(s)

// ---- what TeX does with a command ---------------------------------------------------------------------------------------------

/** Which of its arguments is text (0: the first). The whole command can stand in a mark as well. */
const TEXT = { textcolor: 1, colorbox: 1 }
for (const x of words('emph textbf textit textsl textsc textsf texttt textrm textmd textup textnormal underline mbox text enquote textsuperscript textsubscript')) TEXT[x] = 0
/** The same, but no mark goes around them: a footnote and a caption are set somewhere else, and \new has a colour of its own. */
const INSIDE = { captionof: 1, parbox: 1, multicolumn: 2, multirow: 2, href: 1 }
for (const x of words('new added newrow footnote footnotetext caption marginpar marginnote sidenote ABSTRACT abstract makecell thead')) INSIDE[x] = 0
/** One thing: it is set letter by letter, or what stands in it is a name. */
const WHOLE = new Set(words('hl ul st so caps uline uuline uwave sout xout dashuline dotuline uppercase lowercase MakeUppercase MakeLowercase MakeTextUppercase ensuremath SI si num unit qty ang gls Gls glspl Glspl acrshort acrlong acrfull ac acs acl acp'))
/** Nothing of these gets a colour. The number says how many arguments they have. */
const NEVER = {}
for (const [n, names] of [
  [0, `newpage clearpage cleardoublepage bigskip medskip smallskip vfill hfill noindent indent par centering raggedright raggedleft flushleft flushright
    appendix maketitle tableofcontents listoffigures listoftables printbibliography small footnotesize scriptsize tiny normalsize large Large LARGE huge Huge
    bf it rm sc sf tt sl em bfseries itshape rmfamily sffamily ttfamily scshape slshape upshape mdseries normalfont selectfont boldmath unboldmath
    singlespacing doublespacing onehalfspacing hline toprule midrule bottomrule begingroup endgroup bgroup egroup allowdisplaybreaks sloppy fussy
    makeatletter makeatother phantomsection protect relax qed qedhere else or fi endinput null nopagebreak pagebreak linebreak nolinebreak newline break nobreak
    nonumber notag displaystyle textstyle leavevmode ignorespaces unskip strut frontmatter mainmatter backmatter pause FloatBarrier tightlist
    looseness parindent parskip baselineskip hangindent hangafter tolerance emergencystretch clubpenalty widowpenalty penalty itemsep topsep parsep tabcolsep arraystretch`],
  [1, `label input include includeonly includegraphics includesvg includepdf subfile part chapter section subsection subsubsection paragraph subparagraph minisec title author date
    thanks affil address email institute subtitle keywords TITLE RUNTITLE RUNAUTHOR ARTICLEAUTHORS AUTHOR AFF EMAIL KEYWORDS HISTORY SUBJECTCLASS AREAOFREVIEW ECHead ECSwitch
    bibliography bibliographystyle addbibresource nocite bibitem vspace hspace vskip hskip kern color pagecolor pagestyle thispagestyle setstretch linespread tag index
    frametitle framesubtitle old deleted ai url path nolinkurl burl graphicspath geometry hypersetup usetikzlibrary captionsetup theoremstyle numberwithin cline footnotemark
    todo phantom vphantom hphantom markright pgfplotsset tikzset lstset sisetup pgfplotstableread DeclareCaptionFont bstctlcite`],
  [2, 'setlength addtolength setcounter addtocounter rule import subimport markboth colorlet pdfbookmark fontsize resizebox scalebox rotatebox raisebox'],
  [3, 'definecolor providecolor addcontentsline ifthenelse crefname Crefname crefformat']
]) for (const x of words(names)) NEVER[x] = n
/** What defines something: all that follows belongs to it. */
const DEFINES = new Set(words(`documentclass usepackage RequirePackage newcommand renewcommand providecommand DeclareRobustCommand DeclareMathOperator NewDocumentCommand RenewDocumentCommand
  ProvideDocumentCommand DeclareDocumentCommand newenvironment renewenvironment NewDocumentEnvironment newtheorem newcounter newlength newsavebox def gdef edef xdef let long AtBeginDocument
  AtEndDocument crefalias newif newcolumntype DeclarePairedDelimiter declaretheorem excludecomment includecomment newtcolorbox tikz`))
/** Citations and references. */
const REFERENCE = /cite|^(?:eq|auto|page|name|full|sub|labelc|c|C|v|V|f|F|t|theorem|)ref(?:range)?$/
const ACCENT = new Set(words('c v H u k r d b t'))

const MATH = new Set(words('equation align gather multline eqnarray alignat flalign xalignat displaymath math dmath IEEEeqnarray'))
const TABLE = new Set(words('tabular tabularx tabulary longtable tblr supertabular xltabular'))
/** Nothing inside of these is touched. */
const RAW = new Set(words('verbatim Verbatim BVerbatim LVerbatim lstlisting minted comment filecontents alltt'))
const CLOSED = env => RAW.has(env) || env === 'revold' || env === 'tabbing' || env === 'thebibliography' || env === 'array' || env === 'axis' || /tikz|pgf|pict|diagram|circuit|forest|algo|listing|code|verb|chart|pspicture|asy/i.test(env)
const starless = env => env.replace(/\*$/, '')
/** With this in it, it is the text between two formulas. */
const NOFORMULA = /\\(?:item|par|label|caption|footnote|cite\w*|(?:sub)*section|paragraph|begin\s*\{(?!\w*(?:matrix|array|cases|aligned|gathered|split|smallmatrix|subarray|tikz\w*|pgf\w*|minipage)\b))/

// ---- the structure of a text ----------------------------------------------------------------------------------------------------

const NAME = /\\([A-Za-z]+)(\*?)/y
const at = (re, s, i) => { re.lastIndex = i; return re.exec(s) }
const lineEnd = (s, i) => { const n = s.indexOf('\n', i); return n < 0 ? s.length : n + 1 }

/** Where the brace that opens at i is closed, without a look at what stands in it. -1: nowhere. */
function bracket (s, i) {
  let deep = 0
  for (let k = i; k < s.length; k++) {
    if (s[k] === '\\') k++
    else if (s[k] === '{') deep++
    else if (s[k] === '}' && --deep === 0) return k
  }
  return -1
}

function verb (s, i) {
  const m = at(/\\(?:verb|lstinline)\*?/y, s, i)
  const from = i + m[0].length
  if (s[from] === '{') { const z = bracket(s, from); return z < 0 ? from : z + 1 }
  const z = s.indexOf(s[from], from + 1)
  return z < 0 || s.slice(from, z).includes('\n') ? from : z + 1
}

// Which brace and which \begin belong together. brace: { -> its }; env: \begin -> [where \end stands, where it is over];
// doc: from \begin{document} to its end.
function pairs (s) {
  const brace = new Map()
  const env = new Map()
  let doc = null
  const open = [] // { i, name } name: that of an environment
  const last = f => { for (let k = open.length - 1; k >= 0; k--) if (f(open[k])) return k; return -1 }
  for (let i = 0; i < s.length;) {
    const c = s[i]
    if (c === '%') { i = lineEnd(s, i); continue }
    if (c === '{') open.push({ i })
    else if (c === '}') { const k = last(x => !x.name); if (k >= 0) { brace.set(open[k].i, i); open.length = k } }
    if (c !== '\\') { i++; continue }
    const m = at(NAME, s, i)
    if (!m) { i += 2; continue }
    const to = i + 1 + m[1].length
    if (m[1] === 'verb' || m[1] === 'lstinline') { i = Math.max(to, verb(s, i)); continue }
    if (/^(?:url|path|nolinkurl|burl|href)$/.test(m[1])) { // a % in an address is no comment
      const from = to + at(/\s*/y, s, to)[0].length
      const z = s[from] === '{' ? bracket(s, from) : -1
      if (z >= 0) { brace.set(from, z); i = z + 1 } else i = to
      continue
    }
    const e = (m[1] === 'begin' || m[1] === 'end') && at(/\s*\{([^{}\n]+)\}/y, s, to)
    if (!e) { i = to; continue }
    const past = to + e[0].length
    if (m[1] === 'begin') {
      if (e[1] === 'document' && !doc) doc = [past, s.length]
      if (RAW.has(starless(e[1]))) {
        const z = s.indexOf(`\\end{${e[1]}}`, past)
        if (z >= 0) { env.set(i, [z, z + e[1].length + 6]); i = z + e[1].length + 6; continue }
      }
      open.push({ i, name: e[1] })
    } else {
      if (e[1] === 'document' && doc) doc[1] = i
      const k = last(x => x.name === e[1])
      if (k >= 0) { env.set(open[k].i, [i, past]); open.length = k }
    }
    i = past
  }
  return { brace, env, doc }
}

/** The end of a formula that begins at i; close: what ends it. -1: it has none in this paragraph, or it is no formula. */
function formula (s, i, close, end) {
  let deep = 0
  for (let k = i; k < end;) {
    if (deep === 0 && s.startsWith(close, k)) return k + close.length <= end && !NOFORMULA.test(s.slice(i, k)) ? k + close.length : -1
    const c = s[k]
    if (c === '%') { k = lineEnd(s, k); continue }
    if (c === '\n' && at(/\n[ \t]*\n/y, s, k)) return -1
    if (c === '{') deep++
    if (c === '}' && --deep < 0) return -1
    k += c === '\\' ? 2 : 1
  }
  return -1
}

/**
 * The nodes of a text, in the order in which they stand there: { k, from, to, lists }.
 *   text   words, with all that is between them
 *   atom   one thing: a formula, a citation, an unknown command with its arguments
 *   in     \emph{...}: a mark can go around it or into it
 *   bar    no mark goes around it or across it; lists: the texts in it, each for itself
 *   note   a comment
 */
export function read (s, on = true) {
  const { brace, env, doc } = pairs(s)
  const names = ['ai', ...listed(on)]
  const blank = i => i + at(/[ \t]*(?:\n[ \t]*(?!\n))?/y, s, i)[0].length
  const over = i => i + (at(/<[-\d,+.|@a-z: ]{1,20}>/y, s, i)?.[0].length || 0) // \item<2->
  const optional = (i, end) => { // the end of [...] at i, or i
    if (s[i] !== '[') return i
    let deep = 0
    for (let k = i + 1; k < end; k++) {
      if (s[k] === '\\') k++
      else if (s[k] === '{') deep++
      else if (s[k] === '}') { if (--deep < 0) return i } else if (s[k] === ']' && !deep) return k + 1
      else if (s[k] === '\n' && at(/\n[ \t]*\n/y, s, k)) return i
    }
    return i
  }
  /** The arguments that follow at i: { to, all: [[from, to] of what stands in the braces] }. */
  const args = (i, end, { most = 9, defines = false } = {}) => {
    const all = []
    let to = over(i)
    while (to < end) {
      const k = blank(to)
      const o = optional(k, end)
      if (o > k && (k === to || all.length < most)) { to = o; continue }
      if (s[k] === '{' && all.length < most) {
        const z = brace.get(k)
        if (z === undefined || z >= end) break
        all.push([k + 1, z])
        to = z + 1
        continue
      }
      const m = defines && at(/\\[A-Za-z@]+\*?|\\.|#\d?|=|\*/y, s, k)
      if (!m || k + m[0].length > end) break
      to = k + m[0].length
    }
    return { to: Math.min(to, end), all }
  }

  // A formula without an end: nobody knows what is text in this paragraph.
  const paragraph = (i, end) => { const n = s.slice(i, end).search(/\n[ \t]*\n/); return n < 0 ? end : i + n }

  function list (i, end) {
    const out = []
    let start = i // of the words that are being read
    let held = -1 // behind a command that can have the next {...} for its argument
    const put = (k, to, lists) => {
      if (i > start) out.push({ k: 'text', from: start, to: i })
      // With a mark in it already, or with anything that no mark can hold, nothing goes around it.
      if (k === 'in' && lists.some(l => l.some(x => x.k === 'bar'))) k = 'bar'
      if (k === 'atom' && has(s.slice(i, to), names)) k = 'bar'
      out.push({ k, from: i, to, ...(lists ? { lists } : {}) })
      i = start = to
    }
    while (i < end) {
      const c = s[i]
      if (c === '%') { put('note', Math.min(end, lineEnd(s, i))); const m = at(/[ \t]*\n\s*/y, s, i); if (m && i + m[0].length <= end) put('bar', i + m[0].length); continue }
      if (c === '\n') { const m = at(/\n[ \t]*\n\s*/y, s, i); if (m && i + m[0].length <= end) put('bar', i + m[0].length); else i++; continue }
      if (c === '{') {
        const z = brace.get(i)
        if (z === undefined || z >= end) put('bar', i + 1)
        else if (held >= 0 && !s.slice(held, i).replace('*', '').trim()) { put('bar', z + 1); held = i } else put('in', z + 1, [list(i + 1, z)])
        continue
      }
      if (c === '}' || c === '&' || c === '#' || c === '^' || c === '_') { put('bar', i + 1); continue }
      if (c === '$') {
        const two = s[i + 1] === '$'
        const z = formula(s, i + (two ? 2 : 1), two ? '$$' : '$', end)
        if (z < 0) put('bar', paragraph(i, end)); else if (two) put('bar', z, cells(i + 2, z - 2)); else put('atom', z)
        continue
      }
      if (c !== '\\') { i++; continue }
      const m = at(NAME, s, i)
      if (!m) { sign(i, end, put, n => { i += n }); continue }
      if (i + 1 + m[1].length > end) { i = end; break }
      command(m, i, end, put)
      held = known(m[1]) ? -1 : i
    }
    if (end > start) out.push({ k: 'text', from: start, to: end })
    return alone(out)
  }

  const known = name => names.includes(name) || name in NEVER || name in TEXT || name in INSIDE || REFERENCE.test(name) || /^(?:item|begin|end)$/.test(name)

  // A backslash and a sign that is no letter.
  function sign (i, end, put, go) {
    const x = s[i + 1]
    if (x === '\\') { let k = i + 2; if (s[k] === '*') k++; put('bar', Math.min(end, optional(k, end))); return }
    if (x === '(' || x === '[') {
      const z = formula(s, i + 2, x === '(' ? '\\)' : '\\]', end)
      if (z < 0) put('bar', paragraph(i, end)); else if (x === '(') put('atom', z); else put('bar', z, cells(i + 2, z - 2))
      return
    }
    if (x === ')' || x === ']' || x === undefined || i + 2 > end) { put('bar', Math.min(end, i + 2)); return }
    if ('\'`^"~=.'.includes(x)) { // an accent, and the letter that it stands on
      const k = i + 2 + at(/[ \t]*/y, s, i + 2)[0].length
      const z = s[k] === '{' ? (brace.get(k) ?? k) + 1 : s[k] === '\\' ? k + (at(NAME, s, k)?.[0].length ?? 2) : k + (s.codePointAt(k) > 0xffff ? 2 : 1)
      if (z <= end && !/\s/.test(s[k])) put('atom', z); else put('bar', Math.min(end, i + 2))
      return
    }
    go(2)
  }

  function command (m, i, end, put) {
    const [, name, star] = m
    let to = i + 1 + name.length
    if (star && (s[to + 1] === '{' || s[to + 1] === '[' || name in NEVER || DEFINES.has(name) || REFERENCE.test(name))) to++
    if (name === 'begin') return environment(i, end, put)
    if (name === 'verb' || name === 'lstinline') return put('bar', Math.min(end, Math.max(to, verb(s, i))))
    if (name === 'item') { to = over(to); const k = blank(to); const o = optional(k, end); return put('bar', o > k ? o : to) }
    if (name === 'cmidrule') { const x = at(/(?:\[[^\]]*\])?(?:\([^)]*\))?\s*\{[^{}]*\}/y, s, to); return put('bar', x ? to + x[0].length : to) }
    if (names.includes(name)) return put('bar', args(to, end, { most: 1 }).to)
    if (DEFINES.has(name)) return put('bar', args(to, end, { defines: true }).to)
    if (/^if[a-zA-Z]*$/.test(name) && name !== 'iff' && !(name in NEVER)) return put('bar', to)
    if (name in NEVER) {
      const x = NEVER[name] ? null : at(/\s*=?\s*-?(?:\d+\.?\d*|\.\d+)\s*(?:pt|em|ex|mm|cm|in|bp|pc|sp|\\[A-Za-z]+)?(?:\s+plus\s*[\d.]+[a-z]{2})?(?:\s+minus\s*[\d.]+[a-z]{2})?/y, s, to)
      if (x && /^(?:looseness|\w*indent|\w*skip|hangafter|tolerance|emergencystretch|\w*penalty|\w*sep|arraystretch)$/.test(name)) return put('bar', Math.min(end, to + x[0].length))
      return put('bar', NEVER[name] ? args(to, end, { most: NEVER[name] }).to : Math.min(end, over(to)))
    }
    if (name in INSIDE || name in TEXT) {
      const n = INSIDE[name] ?? TEXT[name]
      if (name === 'multirow') { const x = at(/(?:\[[^\]]*\])?\{[^{}]*\}(?:\[[^\]]*\])?\*(?:\[[^\]]*\])?(?=\{)/y, s, to); if (x) { const z = brace.get(to + x[0].length); if (z < end) return put('bar', z + 1, [list(to + x[0].length + 1, z)]) } }
      const a = args(to, end, { most: n + 1 })
      if (a.all.length <= n) return put('bar', a.to)
      return put(name in TEXT ? 'in' : 'bar', a.to, [list(...a.all[n])])
    }
    if (ACCENT.has(name)) { const x = at(/\s*(?:\{[^{}]*\}|[A-Za-z])/y, s, to); if (x && to + x[0].length <= end) return put('atom', to + x[0].length) }
    const pair = /^b([a-z]{1,5})$/.test(name) && !/^b(?:m|f|ar|ig\w*|eta|oldsymbol|inom|mod|ot|ullet)$/.test(name) && shortcut(name.slice(1), to, end)
    if (pair) return put('bar', /\\item(?![A-Za-z])/.test(s.slice(to, pair)) ? to : pair)
    const a = args(to, end, { most: REFERENCE.test(name) ? (/range$/.test(name) ? 2 : 1) : 9 })
    if (REFERENCE.test(name) || WHOLE.has(name) || !a.all.length) return put('atom', a.to)
    // Unknown: it is about text if there is some in it. With a few words that can be a name.
    const lists = a.all.map(x => list(...x))
    const odd = x => /^[_^#&}]/.test(s.slice(x.from, x.to))
    const text = lists.filter(l => !l.some(x => x.k === 'bar' && odd(x)) && (l.filter(x => x.k === 'text').map(x => s.slice(x.from, x.to)).join(' ').match(/[A-Za-z]{2,}/g) || []).length > 3)
    if (text.length) return put('in', a.to, text)
    return put(lists.some(l => l.some(x => x.k === 'bar' && !odd(x))) ? 'bar' : 'atom', a.to)
  }

  /** \bea ... \eea: many write \begin and \end so. The end of it, or 0. */
  function shortcut (rest, i, end) {
    const m = new RegExp(`\\\\e${rest}(?![A-Za-z])`).exec(s.slice(i, Math.min(end, i + 6000)))
    return m ? i + m.index + m[0].length : 0
  }

  function environment (i, end, put) {
    const x = at(/\\begin\s*\{([^{}\n]+)\}/y, s, i)
    const e = env.get(i)
    if (!x || !e || e[1] > end) { put('bar', Math.min(end, i + (x ? x[0].length : 6))); return }
    const name = starless(x[1])
    const from = i + x[0].length
    if (MATH.has(name)) { put('bar', e[1], cells(/alignat|IEEE/.test(name) ? args(from, e[0]).to : from, e[0])); return }
    if (CLOSED(name)) { put('bar', e[1]); return }
    const a = args(from, e[0])
    if (TABLE.has(name)) { // columns that read numbers letter by letter
      let columns = a.all.map(([p, q]) => s.slice(p, q)).find(x => !/^\s*(?:[\d.]*\\\w+|[\d.]+\w\w)\s*$/.test(x)) || ''
      for (let was; was !== columns;) { was = columns; columns = columns.replace(/\{[^{}]*\}/g, '') }
      if (/[SsDdNnV]/.test(columns)) { put('bar', e[1]); return }
    }
    put('bar', e[1], [list(a.to, e[0])])
  }

  // The parts of a displayed formula that can have a colour: what stands between & and \\, without labels and without the
  // sign of a relation at the beginning, which would lose its space.
  function cells (from, end) {
    const out = []
    let start = from
    let deep = 0
    const cell = to => {
      let [a, z] = [start, to]
      const skip = /\s+|%[^\n]*\n?|\\(?:nonumber|notag|displaystyle|quad|qquad)(?![A-Za-z])|\\[,;:! ]|[=<>+]|:=|-|\\(?:leq?|geq?|leqslant|geqslant|equiv|approx|sim|simeq|cong|in|to|iff|implies|coloneqq|triangleq|propto|cdot|times|pm|neq?|ll|gg|subseteq|subset|Rightarrow|Longrightarrow|Leftrightarrow|Longleftrightarrow|rightarrow|longrightarrow|mapsto|quad)(?![A-Za-z])/y
      for (let m; a < z && (m = at(skip, s, a));) a += m[0].length
      while (z > a && /\s/.test(s[z - 1])) z--
      const x = s.slice(a, z)
      if (a < z && /[A-Za-z0-9]/.test(x.replace(/%[^\n]*/g, '')) && !/(^|[^\\])%[^\n]*$/.test(x) && !has(x, names)) out.push([{ k: 'atom', from: a, to: z }])
    }
    for (let k = from; k < end;) {
      const c = s[k]
      if (c === '%') { k = lineEnd(s, k); continue }
      if (c === '{') { const z = brace.get(k); k = z === undefined ? k + 1 : z + 1; continue }
      if (c === '&' && !deep) { cell(k); start = ++k; continue }
      if (c !== '\\') { k++; continue }
      const m = at(NAME, s, k)
      if (!m) { if (s[k + 1] === '\\' && !deep) { cell(k); k = optional(s[k + 2] === '*' ? k + 3 : k + 2, end); start = k } else k += 2; continue }
      const to = k + 1 + m[1].length
      if (m[1] === 'begin') {
        const e = env.get(k)
        const x = at(/\\begin\s*\{([^{}\n]+)\}/y, s, k)
        if (e && x && e[1] <= end && x[1] === 'split' && !s.slice(start, k).trim()) { out.push(...cells(k + x[0].length, e[0])); k = start = e[1]; continue }
        k = e ? e[1] : to
        continue
      }
      if (m[1] === 'left') deep++
      if (m[1] === 'right') deep = Math.max(0, deep - 1)
      if (!deep && (names.includes(m[1]) || /^(?:label|tag|intertext|shortintertext|nonumber|notag|eqno|hline|displaybreak|old|allowdisplaybreaks)$/.test(m[1]))) {
        cell(k)
        k = /^(?:nonumber|notag|hline|allowdisplaybreaks)$/.test(m[1]) ? to : args(m[1] === 'tag' && m[2] ? to + 1 : to, end, { most: 1 }).to
        start = k
        continue
      }
      k = to
    }
    cell(end)
    return out
  }

  // An unknown command that has a line for itself is no part of a sentence: nobody knows what it does.
  function alone (nodes) {
    for (const x of nodes) {
      const name = x.k === 'atom' && at(NAME, s, x.from)?.[1]
      if (!name || REFERENCE.test(name)) continue
      const before = s.slice(s.lastIndexOf('\n', x.from - 1) + 1, x.from)
      const behind = s.slice(x.to, lineEnd(s, x.to))
      if (!before.trim() && !behind.replace(/%.*/, '').trim()) x.k = 'bar'
    }
    return nodes
  }

  // Before \begin{document} and after \end{document} there is no text.
  return doc ? list(...doc) : list(0, s.length)
}

// ---- the marks -------------------------------------------------------------------------------------------------------------------

/** The closing brace of the one at i, as TeX sees it. -1: there is none. */
export function closing (s, i) {
  let deep = 0
  for (let k = i; k < s.length; k++) {
    const c = s[k]
    if (c === '\\') k++
    else if (c === '%') k = lineEnd(s, k) - 1
    else if (c === '{') deep++
    else if (c === '}' && --deep === 0) return k
  }
  return -1
}

/** All \ai{...} of a text: { from, in, out, to, name }; the words stand from `in` to `out`. */
export function marks (s, on = true) {
  const out = []
  const names = listed(on)
  if (!names.some(n => s.includes('\\' + n))) return out
  const re = new RegExp(`(\\\\+)(${names.join('|')})(?![A-Za-z@])[ \\t]*\\{`, 'g')
  for (let m; (m = re.exec(s));) {
    if (m[1].length % 2 === 0) continue // a line break, and then these letters
    const open = m.index + m[0].length - 1
    const z = closing(s, open)
    if (z >= 0) out.push({ from: m.index + m[1].length - 1, in: open + 1, out: z, to: z + 1, name: m[2] })
  }
  return out
}

/** The changes that take away the marks which have something of from..to in them, or lie in it. Nothing else changes. */
export function unmark (s, from = 0, to = s.length, on = true) {
  const out = []
  for (const m of marks(s, on)) {
    if (from === to ? m.from > from || m.to < from : m.from >= to || m.to <= from) continue
    // \noindent\ai{The} is not \noindentThe
    const glued = /\\[A-Za-z@]+$/.test(s.slice(Math.max(0, m.from - 40), m.from)) && /[A-Za-z]/.test(s[m.in] || '')
    const tail = /\\[A-Za-z@]+$/.test(s.slice(Math.max(m.in, m.out - 40), m.out)) && /[A-Za-z]/.test(s[m.to] || '')
    out.push({ from: m.from, to: m.in, insert: glued ? ' ' : '' }, { from: m.out, to: m.to, insert: tail ? '{}' : '' })
  }
  return out.sort((a, b) => a.from - b.from)
}

export const apply = (s, edits) => { let out = ''; let i = 0; for (const e of edits) { out += s.slice(i, e.from) + e.insert; i = e.to } return out + s.slice(i) }

/** The text without any marks. */
export const plain = (s, on = true) => apply(s, unmark(s, 0, s.length, on))

// What had a colour in a text, in the letters of the text without marks, and the name of its mark.
function coloured (s, on) {
  const out = []
  let gone = 0
  for (const x of unmark(s, 0, s.length, on)) {
    const n = x.from - gone
    const name = /^\\([A-Za-z]+)/.exec(s.slice(x.from, x.to))?.[1]
    if (name) out.push([n + x.insert.length, -1, name]); else out.findLast(w => w[1] < 0)?.splice(1, 1, n)
    gone += x.to - x.from - x.insert.length
  }
  return out.filter(w => w[1] > w[0])
}

// Which words of `fresh` are new: ranges in it. was: what had a colour in `old`, and keeps it; these have the name of their mark.
function news (old, fresh, was) {
  const hunks = diffHunks(old, fresh)
  const out = hunks.filter(h => h.toB > h.fromB).map(h => [h.fromB, h.toB])
  let [a, b] = [0, 0]
  const same = [...hunks.map(h => { const x = [a, h.fromA, b - a]; a = h.toA; b = h.toB; return x }), [a, old.length, b - a]]
  for (const [p, q, name] of was) for (const [from, to, by] of same) if (Math.max(p, from) < Math.min(q, to)) out.push([Math.max(p, from) + by, Math.min(q, to) + by, name])
  return out.sort((x, y) => x[0] - y[0])
}

const SHORT = /(?:^|[\s(~])(?:e\.g|i\.e|cf|vs|al|resp|approx|Figs?|Eqs?|Secs?|Thm|Prop|Cor|Def|Dr|Prof|Mr|Mrs|Ms|St|No|[A-Z])$/
/** Where the sentences of a text begin and end. */
function sentences (mask) {
  const out = []
  let from = 0
  for (const m of mask.matchAll(/[.!?]["')\]}’”]*\s+(?=[^a-z\s])/g)) {
    if (SHORT.test(mask.slice(Math.max(0, m.index - 8), m.index))) continue
    out.push([from, m.index + m[0].length])
    from = m.index + m[0].length
  }
  out.push([from, mask.length])
  return out
}
/** So many letters; a thing counts as a short word, however long its command is. */
const size = s => s.replace(/[\s\0]+/g, '').length
const thing = n => 'XXXX'.slice(0, n).padEnd(n, '\0')

/**
 * Changes of a text, { from, to, insert } in the order of their places, with the new words in \ai{...}. One of them can come
 * back wider: a formula of which a half was to change is replaced as a whole. What cannot have a colour comes back as it was.
 */
export function tint (text, edits, on = true) {
  const plan = edits.map(e => {
    const old = text.slice(e.from, e.to)
    const [was, fresh] = [plain(old, on), plain(e.insert, on)]
    // Whoever wrote the marks has said what is new. So has he who has changed nothing but the marks.
    const own = (fresh !== e.insert && was === old) || fresh === was
    return { ...e, own, fresh: own ? e.insert : fresh, news: own ? [] : news(was, fresh, coloured(old, on)) }
  })
  if (!plan.some(e => e.news.length)) return edits

  // The text as it will be. There each change has a place (a, z), and so have its new words.
  let s = ''
  let i = 0
  for (const e of plan) { s += text.slice(i, e.from); e.a = s.length; s += e.fresh; e.z = s.length; i = e.to }
  s += text.slice(i)
  for (const e of plan) { e.pieces = e.news.map(([a, z, name]) => [e.a + a, e.a + z, name]); e.wraps = [] }

  const level = nodes => {
    let run = []
    const end = () => { if (run.length) for (const e of plan) if (e.pieces.some(([a, z]) => a < run.at(-1).to && z > run[0].from)) colour(run, e); run = [] }
    for (const x of nodes) if (x.k === 'bar') { end(); for (const l of x.lists || []) level(l) } else run.push(x)
    end()
  }

  // Is the change in the text of this command, and not all of it? Then the mark goes into the command, else around it.
  const within = (x, a, z) => (x.lists || []).some(l => {
    if (!l.length || a < l[0].from || z > l.at(-1).to) return false
    const inner = s.slice(l[0].from, l.at(-1).to)
    return a > l[0].from + /^\s*/.exec(inner)[0].length || z < l.at(-1).to - /\s*$/.exec(inner)[0].length
  })

  /** One run of words and things between which nothing separates them, for one change. */
  const colour = (run, e) => {
    const [from, to] = [run[0].from, run.at(-1).to]
    // The run as signs: a comment is blank.
    const mask = run.map(x => { const t = s.slice(x.from, x.to); return x.k === 'text' ? t.replace(/\\[^]/g, 'xx') : x.k === 'note' ? t.replace(/[^\n]/g, ' ') : thing(t.length) }).join('')
    const part = (a, z) => mask.slice(a - from, z - from)
    let got = []
    const inner = new Set()
    for (const [p, q] of e.pieces) for (const x of run) {
      const [a, z] = [Math.max(p, x.from), Math.min(q, x.to)]
      if (a >= z || x.k === 'note' || !s.slice(a, z).trim()) continue
      if (x.k === 'text') got.push([a, z])
      else if (x.k === 'atom' || !within(x, p, q)) got.push([x.from, x.to])
      else inner.add(x)
    }
    for (const x of [...inner]) if (got.some(([a, z]) => a <= x.from && z >= x.to)) inner.delete(x)
    const holds = (a, z) => [...inner].some(x => x.from < z && x.to > a)
    const join = () => {
      got.sort((x, y) => x[0] - y[0])
      const out = []
      for (const r of got) {
        const p = out.at(-1)
        if (p && r[0] <= p[1]) { p[1] = Math.max(p[1], r[1]); continue }
        if (p && !holds(p[1], r[0])) {
          const gap = part(p[1], r[0]).trim()
          const n = size(gap)
          if (!n || (n <= 12 && gap.split(/\s+/).length <= 2 && n <= size(part(...p)) && n <= size(part(...r)))) { p[1] = r[1]; continue }
        }
        out.push([...r])
      }
      got = out
    }
    join()
    // A sentence of which most is new has one colour.
    for (const [x, y] of sentences(mask)) {
      const [a, z] = [Math.max(from + x, e.a), Math.min(from + y, e.z)]
      if (a >= z) continue
      let n = 0
      for (const [p, q] of got) if (p < z && q > a) n += size(part(Math.max(p, a), Math.min(q, z)))
      for (const b of inner) if (b.from >= a && b.to <= z) for (const [p, q] of e.pieces) if (p < b.to && q > b.from) n += size(s.slice(Math.max(p, b.from), Math.min(q, b.to)))
      if (n * 2 <= size(part(a, z))) continue
      // Not through the middle of a thing that begins or ends outside.
      if (run.some(b => b.k !== 'text' && ((b.from < a && b.to > a) || (b.from < z && b.to > z)))) continue
      got.push([a, z])
      for (const b of [...inner]) if (b.from >= a && b.to <= z) inner.delete(b)
    }
    join()
    for (let [a, z] of got) {
      while (a < z && /\s/.test(part(a, a + 1))) a++
      while (a < z && /\s/.test(part(z - 1, z))) z--
      if (!/[\p{L}\p{N}]/u.test(part(a, z))) { // a comma alone: with the word that it stands behind
        let k = a
        while (k > Math.max(from, e.a) && !/\s/.test(part(k - 1, k))) k--
        if (!run.some(b => b.k !== 'text' && b.from < k && b.to > k) && !holds(k, a)) a = k
      }
      if (a < z) e.wraps.push([a, z])
    }
    for (const x of inner) for (const l of x.lists) level(l)
  }
  try { level(read(s, on)) } catch { return edits }

  // A mark that begins or ends outside of its change makes the change wider, unless another one is there.
  for (const e of plan) {
    e.wraps.sort((x, y) => x[0] - y[0])
    e.wraps = e.wraps.filter(([a, z], k) => (!k || a >= e.wraps[k - 1][1]) && !plan.some(o => o !== e && a < o.z && z > o.a))
    e.A = Math.min(e.a, ...e.wraps.map(w => w[0]))
    e.Z = Math.max(e.z, ...e.wraps.map(w => w[1]))
  }
  if (plan.some((e, k) => k && e.A < plan[k - 1].Z)) for (const e of plan) { e.wraps = e.wraps.filter(([a, z]) => a >= e.a && z <= e.z); e.A = e.a; e.Z = e.z }
  const done = plan.map((e, k) => {
    if (!e.wraps.length) return edits[k]
    let insert = ''
    let i = e.A
    e.meant = []
    for (const [a, z] of e.wraps) {
      // Words of which none is new keep the name that their mark had.
      const all = e.pieces.filter(p => p[0] < z && p[1] > a)
      const name = all.length && all.every(p => p[2]) ? all[0][2] : listed(on)[0]
      insert += s.slice(i, a)
      e.meant.push([insert.length, insert.length + z - a + name.length + 3])
      insert += `\\${name}{${s.slice(a, z)}}`
      i = z
    }
    return { from: e.from - (e.a - e.A), to: e.to + (e.Z - e.z), insert: insert + s.slice(i, e.Z) }
  })
  return sound(text, edits, plan, done, on) ? done : edits
}

// Without the marks it is the text that was to go in, each mark is closed where it was meant to be, and none stands in another.
function sound (text, edits, plan, done, on) {
  const is = apply(text, done)
  if (plain(is, on) !== plain(apply(text, edits), on)) return false
  const all = marks(is, on)
  let shift = 0
  for (const [k, e] of plan.entries()) {
    const d = done[k]
    for (const [a, z] of e.meant || []) {
      const [from, to] = [d.from + shift + a, d.from + shift + z]
      if (!all.some(m => m.from === from && m.to === to) || all.some(m => (m.from < from && m.to > from) || (m.from > from && m.from < to))) return false
    }
    shift += d.insert.length - (d.to - d.from)
  }
  return true
}

// ---- where words belong, as if no mark were there ----------------------------------------------------------------------------------

/** Words with a mark around them, but not around the blanks at their ends. As they are, if their braces do not fit. */
const wrap = (s, name) => s.trim() && closing('{' + s + '}', 0) === s.length + 1 ? s.replace(/^(\s*)([^]*?)(\s*)$/, (_, a, x, z) => `${a}\\${name}{${x}}${z}`) : s

/**
 * A text without its marks. to(i): the place there of place i of the text itself. region(a, z): where the words from a to z
 * stand in the text itself, with the marks that lie in them. If they begin or end in the middle of a mark, it is as wide as
 * that mark, and `before` and `after` are the words that came along (names: of their marks); raw: without these. mark: the one
 * around all of it. words(a, z): these words with the colour that they have there.
 */
export function bare (s, on = true) {
  const list = marks(s, on)
  if (!list.length) return { text: s, to: i => i, region: (from, to) => ({ from, to, before: '', after: '', raw: { from, to }, mark: null }), words: (a, z) => s.slice(a, z) }
  const cuts = unmark(s, 0, s.length, on)
  const parts = [] // what stays: [from, to] in the text itself, and where it begins in the new one
  let i = 0
  let n = 0
  for (const c of [...cuts, { from: s.length, to: s.length, insert: '' }]) { parts.push([i, c.from, n]); n += c.from - i + c.insert.length; i = c.to }
  const text = apply(s, cuts)
  const to = i => { const [from, end, n] = parts.findLast(p => p[0] <= i); return n + Math.min(i, end) - from }
  const start = i => { const p = parts.find(([from, end, n]) => i < n + end - from); return p ? p[0] + Math.max(0, i - p[2]) : s.length }
  const end = i => { const p = parts.findLast(([from, end, n]) => end > from && i > n); return p ? p[0] + Math.min(p[1] - p[0], i - p[2]) : 0 }
  const all = list.map(m => ({ ...m, a: to(m.in), z: to(m.out) }))
  const region = (a, z) => {
    if (a === z) { // between two letters: outside of the marks that begin or end there
      const mark = all.find(m => m.a < a && a < m.z) || null
      const x = mark ? start(a) : all.findLast(m => m.z === a)?.to ?? all.find(m => m.a === a)?.from ?? start(a)
      return { from: x, to: x, before: '', after: '', raw: { from: x, to: x }, mark }
    }
    const whole = all.filter(m => m.a >= a && m.z <= z)
    const raw = { from: Math.min(start(a), ...whole.map(m => m.from)), to: Math.max(end(z), ...whole.map(m => m.to)) }
    const mark = all.find(m => m.a <= a && m.z >= z && !whole.includes(m)) || null
    const left = all.find(m => m.a < a && a < m.z && m.z < z)
    const right = all.find(m => a < m.a && m.a < z && z < m.z)
    return { from: left ? left.from : raw.from, to: right ? right.to : raw.to, before: left ? text.slice(left.a, a) : '', after: right ? text.slice(z, right.z) : '', names: [left?.name, right?.name], raw, mark }
  }
  const words = (a, z) => {
    let out = ''
    for (const m of all) if (m.a < z && m.z > a && m.a < m.z) { out += text.slice(a, Math.max(a, m.a)) + wrap(text.slice(Math.max(a, m.a), Math.min(z, m.z)), m.name); a = Math.min(z, m.z) }
    return out + text.slice(a, z)
  }
  return { text, to, region, words }
}

/**
 * What to do for a change { at, old, new } of the text `was`, now that the text is `now`: see plan() in place.js. All is
 * looked for as if no mark were there: a colour that came or went since is no change of the words. from, to: as wide as
 * region() says; old: the old words with the colour that they had. other: the words that somebody has written there, without
 * marks. on: the names of the marks in this paper.
 */
export function where (c, was, now, back = false, on = true) {
  const n = bare(now, on)
  const w = typeof was === 'string' ? bare(was, on) : null
  const d = { at: null, old: plain(c.old, on), new: plain(c.new, on) }
  if (w && Number.isInteger(c.at)) { d.at = w.to(c.at); d.old = w.text.slice(d.at, Math.max(d.at, w.to(c.at + c.old.length))) }
  const x = plan(d, w && w.text, n.text, back)
  if (x.from === undefined) return x
  const then = w && d.at !== null
  return { ...x, ...n.region(x.from, x.to), old: then ? w.words(d.at, d.at + d.old.length) : c.old, marked: !!then && !!w.region(d.at, d.at + d.old.length).mark }
}

// Whoever answers has written a mark himself, where there was none: it gets the name that new words have here.
const renamed = (c, on) => marks(c.old, on).length ? c.new : apply(c.new, marks(c.new, on).map(m => ({ from: m.from + 1, to: m.from + 1 + m.name.length, insert: on[0] })))

/**
 * The changes of one file as edits of its text of now: list = [{ c, x }], x is what where() has said, in the order of their
 * places. back: the old words come back. on: the names of the marks in this paper; the new words get the first one.
 */
export function enter (now, list, { back = false, on = true } = {}) {
  if (!back) {
    const edits = list.map(({ c, x }) => ({ from: x.from, to: x.to, insert: x.before + (on ? renamed(c, listed(on)) : c.new) + x.after }))
    return on ? tint(now, edits, on) : edits
  }
  return list.flatMap(({ x }) => {
    const [left, right] = x.names || []
    const edit = { from: x.from, to: x.to, insert: wrap(x.before, left) + (x.mark && x.marked ? plain(x.old, on) : x.old) + wrap(x.after, right) }
    // The mark around it was made for the new words (a whole formula, of which he had selected a half): it goes as well.
    if (!x.mark || x.marked) return [edit]
    const m = x.mark
    return [{ from: m.from, to: m.to, insert: now.slice(m.in, x.from) + edit.insert + now.slice(x.to, m.out) }]
  })
}

// ---- where \ai is defined, and its colour -------------------------------------------------------------------------------------------

/**
 * The colour of the AI's words, as long as a paper does not say another one: the one place for it. (Orange: 205, 85, 0.) In a
 * paper that has it already, it is changed there: \definecolor{aicolor}. Overleaf's source and the box take it from the paper.
 */
export const AI = { name: 'blue', rgb: [0, 0, 255] }
/** This stands directly before \begin{document} of a paper that does not know such a mark. */
export const definition = name => `\\usepackage{xcolor}\\definecolor{aicolor}{RGB}{${AI.rgb}}\\providecommand{\\${name}}[1]{{\\color{aicolor}#1}} % AI changes that are not checked yet: ${AI.name}`
export const LINE = definition('ai')

export const uncommented = s => s.replace(/(^|[^\\])((?:\\\\)*)%[^\n]*/g, '$1$2')

/** Where the text of a paper begins (\begin{document}), or -1: this file has none. */
export function begins (s) {
  for (const m of s.matchAll(/\\begin\s*\{document\}/g)) if (!/(?:^|[^\\])(?:\\\\)*%/.test(s.slice(s.lastIndexOf('\n', m.index - 1) + 1, m.index))) return m.index
  return -1
}

/** Without what counts only in the bookmarks of the PDF: \pdfstringdefDisableCommands{\def\ai#1{#1}}. */
function printed (s) {
  for (let i; (i = s.search(/\\pdfstringdefDisableCommands\s*\{/)) >= 0;) {
    const z = bracket(s, s.indexOf('{', i))
    if (z < 0) break
    s = s.slice(0, i) + s.slice(z + 1)
  }
  return s
}
/** Has this text a colour of the name that LINE gives it? Then \ai is ours, however it takes that colour. */
const OURS = /\\(?:colorlet|definecolor|providecolor)\s*\{\s*aicolor\s*\}/

/** Does it nothing but give its argument a colour? */
const alone = body => body.replace(/\\(?:text)?color\s*(?:\[\w+\]\s*)?\{[^{}]*\}|\\(?:new|leavevmode|begingroup|endgroup|protect|relax|ignorespaces|unskip)(?![A-Za-z@])|\\[A-Za-z]*@[A-Za-z@]*|[{}\s]/g, '') === '#1'

/**
 * The commands that this text defines: name -> 'mark' (it gives its argument a colour) or 'other'. \ai and the own name (own)
 * are ours in any colour, any other command only if all that it does is to give its argument the one that is called aicolor,
 * itself or by a command that is that colour (\def\x@ai{\color{aicolor}}). A paper has other marks of this kind: \new.
 */
export function named (s, own = 'ai') {
  s = printed(uncommented(s))
  const ours = OURS.test(s)
  const detours = [...s.matchAll(/\\def\s*(\\[A-Za-z]*@[A-Za-z@]*)\s*\{\s*\\color\s*\{\s*aicolor\s*\}\s*\}/g)].map(m => m[1])
  const out = new Map()
  const re = /\\(?:(?:re)?newcommand|providecommand|DeclareRobustCommand|(?:New|Renew|Provide|Declare)DocumentCommand|def|gdef|let|newrobustcmd|DeclareMathOperator)\s*\*?\s*(?:\{\s*\\([A-Za-z]+)\s*\}|\\([A-Za-z]+)(?![A-Za-z@]))\s*/g
  for (let m; (m = re.exec(s));) {
    const name = m[1] || m[2]
    const rest = s.slice(m.index + m[0].length)
    const one = /^(?:\[1\]\s*|#1\s*|\{\s*\+?m\s*\}\s*)\{/.exec(rest)
    const z = one ? bracket(rest, one[0].length - 1) : -1
    const body = z < 0 ? '' : rest.slice(one[0].length, z)
    if (/\\providecommand|\\Provide/.test(m[0]) && out.has(name)) continue
    const is = name === 'ai' || name === own
      ? /#1/.test(body) && (ours || /\\(?:text)?color\b/.test(body) || /^\s*\{?\s*\\new\s*\{\s*#1/.test(body))
      : alone(body) && (/\\(?:text)?color\s*\{\s*aicolor\s*\}/.test(body) || (body.match(/\\[A-Za-z]*@[A-Za-z@]*/g) || []).some(x => detours.includes(x)))
    out.set(name, is ? 'mark' : 'other')
  }
  return out
}
/** What \ai, or the mark of this name, is in this text: null, 'mark', or 'other'. */
export const defined = (s, name = 'ai') => named(s, name).get(name) || null

const NAMED = { black: '000000', white: 'ffffff', red: 'ff0000', green: '00ff00', blue: '0000ff', cyan: '00ffff', magenta: 'ff00ff', yellow: 'ffff00', gray: '808080', darkgray: '404040', lightgray: 'bfbfbf', brown: 'bf8040', lime: 'bfff00', olive: '808000', orange: 'ff8000', pink: 'ffbfbf', purple: 'bf0040', teal: '008080', violet: '800080', Red: 'ed1b23', Blue: '2d2f92', Green: '00a64f', Orange: 'f58137', Purple: '99479b', Magenta: 'ec008c', Cyan: '00aeef', Brown: '792500', BrickRed: 'b6321c', BurntOrange: 'f7921d', RedOrange: 'f26035', Bittersweet: 'c04f17', Maroon: 'af3235', NavyBlue: '006eb8', RoyalBlue: '0071bc', MidnightBlue: '006795', Cerulean: '00a2e3', ProcessBlue: '00b0f0', Violet: '58429b', Plum: '92268f', Teal: '008080', TealBlue: '00aeb3', ForestGreen: '009b55', OliveGreen: '3c8031', PineGreen: '008b72', SeaGreen: '3fbc9d', DarkOrange: 'ff8c00', DarkBlue: '00008b', DarkRed: '8b0000', DarkGreen: '006400', Crimson: 'dc143c' }
const hex = x => [0, 2, 4].map(i => parseInt(x.slice(i, i + 2), 16))

/** The colour of \ai in this paper, or of the mark of this name, as the PDF has it: [r, g, b], or null if nobody can tell. */
export function colour (s, name = 'ai') {
  s = uncommented(s)
  const body = new RegExp(`\\\\${name}\\s*\\}?\\s*(?:\\[1\\]|#1|\\{\\s*\\+?m\\s*\\})\\s*\\{([^\\n]*)`).exec(s)?.[1]
  if (body === undefined) return null
  const value = (model, x) => {
    const n = x.split(',').map(Number)
    if (model === 'HTML' && /^[0-9a-f]{6}$/i.test(x.trim())) return hex(x.trim())
    if (n.some(v => !Number.isFinite(v))) return null
    if (model === 'RGB' && n.length === 3) return n
    if (model === 'rgb' && n.length === 3) return n.map(v => Math.round(255 * v))
    if (model === 'gray' && n.length === 1) return Array(3).fill(Math.round(255 * n[0]))
    if (model === 'cmyk' && n.length === 4) return n.slice(0, 3).map(v => Math.round(255 * (1 - Math.min(1, v + n[3]))))
    return null
  }
  const named = (name, deep = 0) => {
    name = name.trim()
    if (deep > 5) return null
    if (name.includes('!')) { // blue!70!black
      const [first, ...rest] = name.split('!')
      let c = named(first, deep + 1)
      for (let i = 0; c && i < rest.length; i += 2) {
        const share = Number(rest[i]) / 100
        const other = rest[i + 1] === undefined ? [255, 255, 255] : named(rest[i + 1], deep + 1)
        c = other && Number.isFinite(share) ? c.map((v, k) => Math.round(v * share + other[k] * (1 - share))) : null
      }
      return c
    }
    let c = null
    const q = name.replace(/[^\w-]/g, x => '\\' + x)
    for (const m of s.matchAll(new RegExp(`\\\\(define|provide)color\\s*\\{${q}\\}\\s*\\{(\\w+)\\}\\s*\\{([^{}]*)\\}|\\\\colorlet\\s*\\{${q}\\}\\s*\\{([^{}]*)\\}`, 'g'))) {
      if (m[1] === 'provide' && (c || Object.hasOwn(NAMED, name))) continue
      c = m[4] !== undefined ? named(m[4], deep + 1) : m[2] === 'named' ? named(m[3], deep + 1) : value(m[2], m[3])
    }
    return c || (Object.hasOwn(NAMED, name) ? hex(NAMED[name]) : null)
  }
  const x = /\\(?:text)?color\s*(?:\[(\w+)\]\s*)?\{([^{}]*)\}/.exec(body)
  if (!x) return OURS.test(s) ? named('aicolor') : /\\new\s*\{/.test(body) ? named('blue') : null
  const c = x[1] && x[1] !== 'named' ? value(x[1], x[2]) : named(x[2])
  return c && c.every(v => v >= 0 && v <= 255) ? c : null
}
