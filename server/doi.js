// "Add reference" by DOI. This is the only place that asks a server on the internet for data, and only when
// he presses the button. Nothing but the DOI is sent.

const BASE = process.env.LATEX_LIVE_DOI || 'https://doi.org/'
// Where doi.org sends a request for BibTeX. Nobody else is asked: a DOI can lead anywhere, also to another program on this computer.
const AGENCIES = /(^|\.)(doi\.org|crossref\.org|datacite\.org|crosscite\.org|medra\.org)$/

export function cleanDoi (s) {
  const m = /(10\.\d{4,9}\/[^\s"<>]+)/.exec(String(s || '').trim())
  return m ? m[1].replace(/[.,;)\]}]+$/, x => (x.startsWith(')') && m[1].includes('(') ? ')' : '')) : null
}

async function ask (url) {
  const signal = AbortSignal.timeout(20000)
  const { origin } = url
  for (let n = 0; n < 6; n++) {
    const r = await fetch(url, { headers: { Accept: 'application/x-bibtex; charset=utf-8', 'User-Agent': 'LaTeX-editor/1.0' }, signal, redirect: 'manual' })
    const to = r.status >= 300 && r.status < 400 && r.headers.get('location')
    if (!to) return r
    url = new URL(to, url)
    if (url.origin === origin) continue
    if (!AGENCIES.test(url.hostname) || url.port) return null
    url.protocol = 'https:'
  }
  return null
}

export async function lookupDoi (s) {
  const doi = cleanDoi(s)
  if (!doi) throw new Error('This is not a DOI. A DOI looks like 10.1287/mnsc.2023.4871.')
  let r
  try {
    r = await ask(new URL(BASE + doi.split('/').map(encodeURIComponent).join('/')))
  } catch (e) { throw new Error(e.name === 'TimeoutError' ? 'doi.org did not answer in 20 seconds.' : 'doi.org cannot be reached. Is the computer online?') }
  if (!r) throw new Error('doi.org has no BibTeX entry for this DOI.')
  if (r.status === 404) throw new Error('doi.org does not know this DOI.')
  if (!r.ok) throw new Error(`doi.org answered with an error (${r.status}).`)
  const text = (await r.text()).trim()
  if (!/^@\w+\s*\{/.test(text)) throw new Error('doi.org has no BibTeX entry for this DOI.')
  return { doi, bibtex: tidy(text) }
}

/** doi.org sends everything in one line, with a key like "Mussa_1978": one line per field, key like mussa1978monopoly. */
export function tidy (text) {
  const m = /^@(\w+)\s*\{\s*([^,]*),([\s\S]*)\}\s*$/.exec(text)
  if (!m) return text
  const fields = []
  let depth = 0
  let from = 0
  const s = m[3]
  for (let i = 0; i <= s.length; i++) {
    const c = s[i]
    if (c === '\\') { i++; continue }
    if (c === '{') depth++
    else if (c === '}') depth--
    else if (i === s.length || (c === ',' && depth === 0)) { const f = s.slice(from, i).trim(); if (f) fields.push(f); from = i + 1 }
  }
  const get = name => { const f = fields.find(f => new RegExp(`^${name}\\s*=`, 'i').test(f)); return f ? f.slice(f.indexOf('=') + 1).trim().replace(/^[{"]|[}"]$/g, '') : '' }
  const plain = x => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z]/g, '').toLowerCase()
  const author = get('author').split(/\s+and\s+/)[0]
  const last = plain(author.includes(',') ? author.split(',')[0] : author.split(/\s+/).pop() || '')
  const word = plain(get('title').split(/\s+/).find(w => plain(w).length > 3 && !/^(the|and|for|with|from|into|when|what|does|that|this)$/i.test(plain(w))) || '')
  const key = last && get('year') ? last + get('year') + word : m[2].trim()
  const line = f => { const i = f.indexOf('='); return `  ${f.slice(0, i).trim().toLowerCase()} = ${f.slice(i + 1).trim()}` }
  return `@${m[1].toLowerCase()}{${key},\n${fields.filter(f => f.includes('=')).map(line).join(',\n')}\n}`
}
