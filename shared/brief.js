// Requests are often short and typed fast: "grammry", "exalin this", "revise it bro". When that is all, a new AI can answer in
// seconds. Anything that says more goes to the session that knows the paper.

const FILLER = new Set('a al also and bro bit can could check do dude et etal etc for have here i idk it its just kind let like little look make me my now of ok only or pls please plz ro run some sort sth text that the there these this those to u us way we with word words you check here sentence paragraph part passage'.split(' '))
const ASKS = 'explain explanation revise revision grammar grammatical fix polish improve rephrase reword rewrite smooth smoother clearer simplify simpler shorter shorten typo typos english spelling proofread'.split(' ')

// How much of its letters two words share, whatever their order: most typos swap letters. 1: the same letters.
function alike (a, b) {
  const rest = [...b]
  let n = 0
  for (const c of a) { const i = rest.indexOf(c); if (i >= 0) { rest.splice(i, 1); n++ } }
  return 2 * n / (a.length + b.length)
}
const filler = w => FILLER.has(w) || alike(w, 'check') > 0.9
const asks = w => ASKS.some(k => w === k || (w.length > 3 && k.length > 3 && w[0] === k[0] && alike(w, k) > 0.76))

/** Is this only "explain it", "revise", "fix the grammar", in whatever spelling? */
export function brief (text) {
  const words = String(text ?? '').toLowerCase().match(/[\p{L}\p{N}$\\]+/gu) || []
  if (words.length > 9) return false
  const left = words.filter(w => !filler(w))
  return left.length > 0 && left.length < 4 && left.every(asks)
}
