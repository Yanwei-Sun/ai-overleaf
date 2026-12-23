// What a model is called: claude-opus-5-6 -> "Opus 5.6", gpt-6.3-astra -> "GPT 6.3 Astra"; with the effort behind it, "Opus 5.6 max".

/** Of the AIs that he can choose between, the one that was there before he could: a question that names none was for it. */
export const MAIN = 'opus'

const Big = s => s.split(/[-_ ]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ')

export function modelName (id, effort = '') {
  id = String(id || '').trim()
  if (!id) return ''
  const plain = id.replace(/\[[^\]]*\]$/, '').replace(/^(?:[\w-]+[./])*(?=claude-|gpt-)/, '').replace(/[-@]\d{8}(?:-v\d.*)?$/, '')
  let m
  let name = id
  if ((m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?$/.exec(plain))) name = `${Big(m[1])} ${m[2]}${m[3] ? '.' + m[3] : ''}`
  else if ((m = /^gpt-?(\d[\d.]*)-?(.*)$/i.exec(plain))) name = `GPT ${m[1]} ${Big(m[2])}`.trim()
  else if (/^[a-z][a-z-]*$/.test(plain)) name = Big(plain) // opus, sonnet
  return `${name}${effort ? ' ' + String(effort).trim() : ''}`.slice(0, 60)
}
