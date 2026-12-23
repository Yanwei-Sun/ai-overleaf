// How an answer of the AI looks: used by the chat and by the page inside Overleaf (overleaf.js).

import { h } from './ui.js'
import { drawMath, loadMath } from './math.js'

/** Text of an answer: paragraphs, lists, code, bold, formulas. */
export function answerText (text) {
  const out = []
  const inline = s => {
    const parts = []
    let at = 0
    for (const m of s.matchAll(/`([^`]+)`|\*\*([^*]+)\*\*|\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$([^$\n]+)\$/g)) {
      parts.push(s.slice(at, m.index))
      at = m.index + m[0].length
      if (m[1] !== undefined) parts.push(h('code', m[1]))
      else if (m[2] !== undefined) parts.push(h('b', m[2]))
      else { const el = h('span'); const tex = m[3] ?? m[4] ?? m[5] ?? m[6]; if (!drawMath(el, tex, { display: m[3] !== undefined || m[4] !== undefined })) { el.textContent = m[0]; loadMath().then(() => drawMath(el, tex, { display: m[3] !== undefined || m[4] !== undefined })) } parts.push(el) }
    }
    parts.push(s.slice(at))
    return parts
  }
  text.split(/(```[\s\S]*?(?:```|$))/).forEach(p => {
    if (p.startsWith('```')) { out.push(h('pre', p.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, ''))); return }
    let list = null
    for (const block of p.split(/\n/)) {
      const li = /^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/.exec(block)
      if (li) { if (!list) { list = li[1] ? h('ol', { start: Number(li[1]) }) : h('ul'); out.push(list) } list.append(h('li', inline(li[2]))); continue }
      list = null
      const head = /^#{1,4}\s+(.*)$/.exec(block)
      if (head) out.push(h('p', h('b', inline(head[1]))))
      else if (block.trim()) out.push(h('p', inline(block)))
    }
  })
  return out
}
