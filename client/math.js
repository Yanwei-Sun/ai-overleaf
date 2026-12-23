// Formulas in cards and lists, drawn with KaTeX. The library is loaded when the first formula is needed.

import { plain } from '../shared/latexindex.js'
import { here } from './ui.js'

let katex = null
let loading = null
let macros = {}
let version = 0
export function setMacros (m) { macros = m; version++ }
export const macroVersion = () => version

// On a bad line it may not come at the first try.
const fetched = (n = 0) => import('katex').catch(e => { if (here) throw e; return new Promise(resolve => setTimeout(resolve, Math.min(60000, 3000 * 2 ** n))).then(() => fetched(n + 1)) })
export function loadMath () { loading ??= fetched().then(m => { katex = m.default }); return loading }

const ALIGNED = { align: 'aligned', alignat: 'aligned', flalign: 'aligned', eqnarray: 'aligned', split: 'aligned', aligned: 'aligned', gather: 'gathered', multline: 'gathered', IEEEeqnarray: 'aligned' }

/** The LaTeX of a formula, in the form that KaTeX understands. */
export function forKatex (math, env = '') {
  let s = math.replace(/(^|[^\\])%.*$/gm, '$1').replace(/\\(?:label|tag\*?)\s*\{[^}]*\}/g, '').replace(/\\(?:nonumber|notag|allowdisplaybreaks|displaybreak|qedhere)\b/g, '')
    .replace(/\\(?:vspace|hspace|mspace)\*?\s*\{[^}]*\}/g, ' ').replace(/\\(?:eqref|ref|cref|Cref)\s*\{([^}]*)\}/g, '\\text{($1)}').replace(/\\mbox\b/g, '\\text').replace(/\\bm\b/g, '\\boldsymbol').replace(/\\ensuremath\b/g, '').replace(/\n\s*\n/g, '\n').trim()
  const base = env.replace(/\*$/, '')
  if (base === 'alignat') s = s.replace(/^\{\d+\}/, '')
  if (base === 'eqnarray') s = s.replace(/&\s*(=|\\[a-z]+|[<>])\s*&/g, '&$1 ')
  if (ALIGNED[base] && !/^\\begin\{(aligned|gathered|split|array|cases)\}/.test(s)) s = `\\begin{${ALIGNED[base]}}${s}\\end{${ALIGNED[base]}}`
  return s
}

/** Returns false if the formula cannot be drawn. */
export function drawMath (el, math, { env = '', display = true, strict = false } = {}) {
  if (!katex) return false
  try {
    katex.render(forKatex(math, env), el, { displayMode: display, throwOnError: strict, strict: false, trust: false, macros: { ...macros }, maxExpand: 400, output: 'html', errorColor: 'var(--soft)' })
    return true
  } catch (e) { if (strict) throw e; return false }
}

export async function showMath (el, label, large) {
  await loadMath()
  el.replaceChildren()
  if (!drawMath(el, label.math, { env: label.env, display: !!large })) el.textContent = label.text
}

const PIECES = /\\begin\{(equation|align|gather|multline|eqnarray|displaymath|flalign)(\*?)\}([\s\S]*?)(?:\\end\{\1\2\}|$)|\$\$([\s\S]*?)(?:\$\$|$)|\\\[([\s\S]*?)(?:\\\]|$)|\\\(([\s\S]*?)(?:\\\)|$)|(?<!\\)\$((?:\\.|[^$\\])*)(?:\$|$)/g

/** Text with formulas in it, such as the statement of a theorem. */
export async function showLatex (el, text) {
  await loadMath()
  const out = document.createDocumentFragment()
  let at = 0
  const words = s => { const lead = /^\s/.test(s) ? ' ' : ''; const tail = /\s$/.test(s) ? ' ' : ''; const p = plain(s.replace(/\\(?:begin|end)\s*\{[^}]*\}(?:\[[^\]]*\])?/g, ' ').replace(/\\item\b/g, ' • ').replace(/\\(?:[cC]ref|eqref|ref)\s*\{([^}]*)\}/g, '[$1]').replace(/\\[A-Za-z]*cite[A-Za-z]*\*?(?:\[[^\]]*\])*\{([^}]*)\}/g, '[$1]')); if (p) out.append(lead + p + tail); else if (s) out.append(' ') }
  for (const m of text.matchAll(PIECES)) {
    words(text.slice(at, m.index))
    at = m.index + m[0].length
    const display = m[3] ?? m[4] ?? m[5]
    const span = document.createElement('span')
    if (!drawMath(span, display ?? m[6] ?? m[7], { env: m[1] || '', display: display !== undefined })) span.textContent = m[0]
    out.append(span)
  }
  words(text.slice(at))
  el.replaceChildren(out)
}
