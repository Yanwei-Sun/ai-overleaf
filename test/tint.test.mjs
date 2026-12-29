// The colour of the AI's words (shared/tint.js): which words get it, that nothing is broken by it, and how it goes again.

import test from 'node:test'
import assert from 'node:assert/strict'
import { AI, LINE, apply, bare, colour, defined, definition, enter, marks, named, plain, tint, unmark, where } from '../shared/tint.js'

/** The names of the marks in a paper of somebody who has an own one, and a text as it is there. */
const NAMES = ['abai', 'ai']
const own = s => s.replace(/\\ai(?![A-Za-z@])/g, '\\abai')

/** What stands in the paper when `old` in it becomes `fresh`. before, after: what is around it. With another name it is the same. */
const put = (old, fresh, before = '', after = '') => {
  const text = before + old + after
  const out = apply(text, tint(text, [{ from: before.length, to: before.length + old.length, insert: fresh }]))
  assert.equal(plain(out), plain(before + fresh + after), 'without the marks it is the very text that was to go in')
  const his = own(text)
  assert.equal(apply(his, tint(his, [{ from: own(before).length, to: own(before + old).length, insert: own(fresh) }], NAMES)), own(out), 'with an own name')
  return out
}
const is = (old, fresh, want, before, after) => assert.equal(put(old, fresh, before, after), (before || '') + want + (after || ''))

test('the new words, and only these', () => {
  is('We study a model of a market.', 'We study a simple model of a market.', 'We study a \\ai{simple} model of a market.')
  is('We study a model.', 'We analyse a model.', 'We \\ai{analyse} a model.')
  is('We study a model.', 'We study a model.', 'We study a model.')
  is('We study a very simple model.', 'We study a model.', 'We study a model.') // nothing is new
  is('', 'A new remark', 'We say this. \\ai{A new remark}'.slice(13), 'We say this. ', ' and go on.')
  is('One.\nThe first two of them.\n', 'One.\nThe first two and a half of them.\n', 'One.\nThe first two \\ai{and a half} of them.\n')
})

test('neighbouring pieces are one, with the little words between them', () => {
  is('The price of the farmer is high here, as in many other markets.', 'The large tea of the guest is high here, as in many other markets.', 'The \\ai{large tea of the guest} is high here, as in many other markets.')
  is('It costs 5 or 6 euros in the first and the last month of this long and cold year.', 'It costs 7 or 8 euros in the first and the last month of this long and cold year.', 'It costs \\ai{7} or \\ai{8} euros in the first and the last month of this long and cold year.')
})

test('a sentence of which most is new has one colour, and the next one has none', () => {
  is('The farmer posts a price. The guest pays it.', 'A platform charges each firm a tea for the outcome. The guest pays it.', '\\ai{A platform charges each firm a tea for the outcome.} The guest pays it.')
  is('The guest pays it.', 'The guest pays it. Then a new period begins.', 'The guest pays it. \\ai{Then a new period begins.}')
  is('We follow Smith et al. (2020) here. The rest is old.', 'We follow Smith et al. (2020) there. The rest is old.', 'We follow Smith et al. (2020) \\ai{there}. The rest is old.')
})

test('a comma or a point goes with the word before it', () => {
  is('First we look at it and then we leave.', 'First, we look at it and then we leave.', '\\ai{First,} we look at it and then we leave.')
  is('We use \\(x\\) and go on with it here.', 'We use \\(x\\), and go on with it here.', 'We use \\ai{\\(x\\),} and go on with it here.')
})

test('a formula has a colour as a whole', () => {
  is('The tea is $p$ here and nowhere else.', 'The tea is $p + c$ here and nowhere else.', 'The tea is \\ai{$p + c$} here and nowhere else.')
  is('The tea is \\(p\\) here and nowhere else.', 'The tea is \\(p + c\\) here and nowhere else.', 'The tea is \\ai{\\(p + c\\)} here and nowhere else.')
  is('Take $a$ in it.', 'Take \\(a_{i}\\) in it.', 'Take \\ai{\\(a_{i}\\)} in it.')
})

test('he had selected a half of a formula: the change is as wide as the formula', () => {
  is('p', 'p + c', 'p + c', 'The tea is $', ' here.\n\nThe next.') // it has no end: nobody knows what is text there
  const text = 'The tea is $p + q$ here.'
  assert.deepEqual(tint(text, [{ from: 12, to: 13, insert: 'r' }]), [{ from: 11, to: 18, insert: '\\ai{$r + q$}' }])
})

test('displayed formulas: each side for itself, without labels and without the sign between them', () => {
  is('\\begin{equation}\n\\label{eq:a}\n  a = b.\n\\end{equation}', '\\begin{equation}\n\\label{eq:a}\n  a = b + c.\n\\end{equation}', '\\begin{equation}\n\\label{eq:a}\n  \\ai{a = b + c.}\n\\end{equation}')
  is('\\begin{align}\na &= b \\\\\nc &= d \\nonumber\n\\end{align}', '\\begin{align}\na &= b \\\\\nc &= d + e \\nonumber\n\\end{align}', '\\begin{align}\na &= b \\\\\nc &= \\ai{d + e} \\nonumber\n\\end{align}')
  is('\\[ x \\]', '\\[ x + 1 \\]', '\\[ \\ai{x + 1} \\]')
  is('$$ x $$', '$$ x + 1 $$', '$$ \\ai{x + 1} $$')
  is('\\begin{equation}\\begin{split} a &= b \\\\ &\\leq c \\end{split}\\end{equation}', '\\begin{equation}\\begin{split} a &= b \\\\ &\\leq c + 1 \\end{split}\\end{equation}', '\\begin{equation}\\begin{split} a &= b \\\\ &\\leq \\ai{c + 1} \\end{split}\\end{equation}')
  is('\\[ f = \\begin{cases} 1 & a \\\\ 0 & b \\end{cases} \\]', '\\[ f = \\begin{cases} 1 & a \\\\ 2 & b \\end{cases} \\]', '\\[ \\ai{f = \\begin{cases} 1 & a \\\\ 2 & b \\end{cases}} \\]')
  is('\\begin{equation*}\n a\n\\end{equation*}', '\\begin{align*}\n a &= b \\\\\n c &= d\n\\end{align*}', '\\begin{align*}\n a &= \\ai{b} \\\\\n \\ai{c} &= \\ai{d}\n\\end{align*}')
})

test('citations, references and other commands are never cut', () => {
  is('As \\citet{smith2020} shows it is so in every case.', 'As \\citet{smith2020,jones} shows it is so in every case.', 'As \\ai{\\citet{smith2020,jones}} shows it is so in every case.')
  is('See \\cref{eq:a} for the rest of this long story.', 'See \\cref{eq:b} for the rest of this long story.', 'See \\ai{\\cref{eq:b}} for the rest of this long story.')
  is('See Figure~\\ref{fig:a} for the rest of this long story.', 'See Table~\\ref{tab:a} for the rest of this long story.', 'See \\ai{Table~\\ref{tab:a}} for the rest of this long story.')
  is('Text \\citep[see][p.~5]{a} is long enough to be old here.', 'Text \\citep[see][p.~6]{a} is long enough to be old here.', 'Text \\ai{\\citep[see][p.~6]{a}} is long enough to be old here.')
  is('We write \\UBP{} for it in all of this paper.', 'We write \\PFS{} for it in all of this paper.', 'We write \\ai{\\PFS{}} for it in all of this paper.')
  is('The caf\\\'e is open on every day of the year.', 'The caf\\\'es is open on every day of the year.', 'The caf\\ai{\\\'es} is open on every day of the year.')
})

test('labels, headings, items and files have no colour', () => {
  is('\\section{Old title}\n\\label{sec:a}\nThe old text is here.', '\\section{New title}\n\\label{sec:b}\nThe new text is here.', '\\section{New title}\n\\label{sec:b}\nThe \\ai{new} text is here.')
  is('\\paragraph{Old.} The text of it stays the same.', '\\paragraph{New.} The text of it stays the same.', '\\paragraph{New.} The text of it stays the same.')
  is('\\includegraphics[width=3cm]{a.pdf}', '\\includegraphics[width=4cm]{b.pdf}', '\\includegraphics[width=4cm]{b.pdf}')
  is('\\input{a}', '\\input{b}', '\\input{b}')
  is('\\begin{itemize}\n\\item One.\n\\end{itemize}', '\\begin{itemize}\n\\item One.\n\\item[b)] Another thing.\n\\end{itemize}', '\\begin{itemize}\n\\item One.\n\\item[b)] \\ai{Another thing.}\n\\end{itemize}')
  is('\\begin{theorem}[Old]\nIt is so.\n\\end{theorem}', '\\begin{theorem}[New]\nIt is not so.\n\\end{theorem}', '\\begin{theorem}[New]\nIt is \\ai{not} so.\n\\end{theorem}')
  is('Text.', '\\begin{proof}[Proof of it]\nThis is clear.\n\\end{proof}', '\\begin{proof}[Proof of it]\n\\ai{This is clear.}\n\\end{proof}')
  is('\\vspace{1em} It is so.', '\\vspace{2em} It is not so.', '\\vspace{2em} It is \\ai{not} so.')
  is('A \\footnotesize\\textit{Notes.} The old words stand here.', 'A \\footnotesize\\textit{Notes.} The new words stand here.', 'A \\footnotesize\\textit{Notes.} The \\ai{new} words stand here.')
})

test('in \\emph, in a footnote, in a caption', () => {
  is('This is \\emph{a very old thing} in our long and winding text.', 'This is \\emph{a very new thing} in our long and winding text.', 'This is \\emph{a very \\ai{new} thing} in our long and winding text.')
  is('This is old in our long and winding text.', 'This is \\emph{new} in our long and winding text.', 'This is \\ai{\\emph{new}} in our long and winding text.')
  is('This is old in our long and winding text.', 'This is \\textbf{old} in our long and winding text.', 'This is \\ai{\\textbf{old}} in our long and winding text.')
  is('Our long and winding text\\footnote{We thank him.} goes on.', 'Our long and winding text\\footnote{We thank her.} goes on.', 'Our long and winding text\\footnote{We thank \\ai{her}.} goes on.')
  is('Our long and winding text goes on.', 'Our long and winding text\\footnote{We thank her.} goes on.', 'Our long and winding text\\footnote{\\ai{We thank her.}} goes on.')
  is('\\caption{Profit of the farmer}', '\\caption{Profit of the guest}', '\\caption{Profit of the \\ai{guest}}')
  is('\\caption[Short]{Profit of the farmer}', '\\caption[Shorter]{Profit of the guest}', '\\caption[Shorter]{Profit of the \\ai{guest}}')
})

test('the marks of his own revision: inside of \\new, never in \\old', () => {
  is('We study \\new{a simple model} of a market.', 'We study \\new{a rich model} of a market.', 'We study \\new{a \\ai{rich} model} of a market.')
  is('We study a model of a market.', 'We study \\old{a model} \\new{two models} of a market.', 'We study \\old{a model} \\new{\\ai{two models}} of a market.')
  is('Text.', '\\begin{revnew}\nA new paragraph stands here.\n\\end{revnew}', '\\begin{revnew}\n\\ai{A new paragraph stands here.}\n\\end{revnew}')
  is('\\begin{revold}\nOld words.\n\\end{revold}\nText.', '\\begin{revold}\nOther old words.\n\\end{revold}\nText.', '\\begin{revold}\nOther old words.\n\\end{revold}\nText.')
  is('It is \\old{old words}\\new{new words} here.', 'It is \\old{very old words}\\new{new words} here.', 'It is \\old{very old words}\\new{new words} here.')
})

test('one mark for each paragraph, each item, each cell', () => {
  is('Text.', 'The first paragraph is new.\n\nThe second one is new as well.', '\\ai{The first paragraph is new.}\n\n\\ai{The second one is new as well.}')
  is('Text.', 'The first one % a remark\n\nThe second one', '\\ai{The first one} % a remark\n\n\\ai{The second one}')
  is('\\begin{tabular}{lrr}\na & 1 & 2 \\\\\n\\end{tabular}', '\\begin{tabular}{lrr}\na & 1 & 2 \\\\\n\\midrule\nnew row & 3 & 4 \\\\[2pt]\n\\end{tabular}', '\\begin{tabular}{lrr}\na & 1 & 2 \\\\\n\\midrule\n\\ai{new row} & \\ai{3} & \\ai{4} \\\\[2pt]\n\\end{tabular}')
  is('a & 1 & 2 \\\\\n', 'a & 1 & 5 \\\\\n', 'a & 1 & \\ai{5} \\\\\n', '\\begin{tabular}{lrr}\n', '\\end{tabular}')
  is('\\begin{tabular}{lS[table-format=1.2]}\na & 1 \\\\\n\\end{tabular}', '\\begin{tabular}{lS[table-format=1.2]}\na & 2 \\\\\n\\end{tabular}', '\\begin{tabular}{lS[table-format=1.2]}\na & 2 \\\\\n\\end{tabular}') // reads its numbers itself
  is('\\begin{tabular}{l}\n\\multicolumn{1}{c}{Old head} \\\\\n\\end{tabular}', '\\begin{tabular}{l}\n\\multicolumn{1}{c}{New head} \\\\\n\\end{tabular}', '\\begin{tabular}{l}\n\\multicolumn{1}{c}{\\ai{New} head} \\\\\n\\end{tabular}')
})

test('comments, verbatim, pictures and the preamble stay as they are', () => {
  is('% an old remark\nText.', '% a new remark\nText.', '% a new remark\nText.')
  is('Text % old\nand more of it.', 'Text % new\nand even more of it.', 'Text % new\nand \\ai{even} more of it.')
  is('\\begin{verbatim}\nold {\n\\end{verbatim}', '\\begin{verbatim}\nnew {\n\\end{verbatim}', '\\begin{verbatim}\nnew {\n\\end{verbatim}')
  is('Use \\verb|old{| in it.', 'Use \\verb|new{| in it.', 'Use \\verb|new{| in it.')
  is('\\begin{tikzpicture}\n\\node {old text here};\n\\end{tikzpicture}', '\\begin{tikzpicture}\n\\node {new text here};\n\\end{tikzpicture}', '\\begin{tikzpicture}\n\\node {new text here};\n\\end{tikzpicture}')
  is('\\newcommand{\\a}{old}\n\\begin{document}\nOld words.\n\\end{document}\nold', '\\newcommand{\\a}{new}\n\\begin{document}\nNew words.\n\\end{document}\nnew', '\\newcommand{\\a}{new}\n\\begin{document}\n\\ai{New} words.\n\\end{document}\nnew')
  is('old', 'new', 'new', '\\newcommand{\\a}{', '}')
  is('\\begin{algorithmic}\n\\State old\n\\end{algorithmic}', '\\begin{algorithmic}\n\\State new\n\\end{algorithmic}', '\\begin{algorithmic}\n\\State new\n\\end{algorithmic}')
})

test('what nobody knows is not cut', () => {
  is('\\foo{old_name} It is so.', '\\foo{new_name} It is not so.', '\\ai{\\foo{new_name}} It is \\ai{not} so.')
  is('\\foo {bar} is old and stands in a longer sentence.', '\\foo {bar} is new and stands in a longer sentence.', '\\foo {bar} is \\ai{new} and stands in a longer sentence.')
  is('\\remark{This is a long remark about the old model.} And so on.', '\\remark{This is a long remark about the new model.} And so on.', '\\remark{This is a long remark about the \\ai{new} model.} And so on.')
  is('A text.\n\\ECSwitch\nMore.', 'A text.\n\\MySwitch\nMore words.', 'A text.\n\\MySwitch\nMore \\ai{words}.')
  is('We get \\bea x &=& y \\eea at once.', 'We get \\bea x &=& z \\eea at once.', 'We get \\bea x &=& z \\eea at once.')
  is('\\multirow{2}*{Old text} & a', '\\multirow{2}*{New text} & a', '\\multirow{2}*{\\ai{New} text} & a', '\\begin{tabular}{ll}', '\\end{tabular}')
  is('\\MakeUppercase{old words} here in this long sentence.', '\\MakeUppercase{new words} here in this long sentence.', '\\ai{\\MakeUppercase{new words}} here in this long sentence.')
  is('{\\bf Old.} The rest of it.', '{\\bf New.} The rest of it.', '{\\bf \\ai{New}.} The rest of it.'.replace('\\ai{New}.', '\\ai{New.}'))
})

test('braces that do not fit together: nothing is touched that could break', () => {
  for (const x of ['We { are new', 'We are } new', 'a $ new', '\\begin{foo} new', '\\end{foo} new', '\\emph{new', '\\( new']) put('We are old', x, 'Before. ', ' And after.')
  assert.equal(put('a', 'b} c {d', '\\emph{x ', ' y'), '\\ai{\\emph{x b} c} {\\ai{d} y')
  assert.equal(put('a', 'b} c {d', '\\emph{x ', ' y}'), '\\ai{\\emph{x b} c {d y}}')
})

test('what has a colour already keeps it, and none stands in another', () => {
  is('We \\ai{analyse} the model of a market.', 'We \\ai{analyse} the rich model of a market.', 'We \\ai{analyse the rich} model of a market.')
  is('We \\ai{analyse} a market with one farmer.', 'We analyse a market with one rich farmer.', 'We \\ai{analyse} a market with one \\ai{rich} farmer.') // he who answers has left it out
  is('a model', 'a rich model', 'a \\ai{rich} model', 'We \\ai{analyse} ', ' of it.')
  is('We \\ai{study it all} here, and that is all that there is.', 'We \\ai{study it} here, and that is all that there is.', 'We \\ai{study it} here, and that is all that there is.')
  // Whoever has written it himself has said what is new; and he can take it away.
  is('We study a model.', 'We \\ai{analyse a rich} model.', 'We \\ai{analyse a rich} model.')
  is('We \\ai{analyse} a model.', 'We analyse a model.', 'We analyse a model.')
  is('\\ai{We study} it.', 'We \\ai{study} it.', 'We \\ai{study} it.')
})

test('several changes of one file at once', () => {
  const text = 'One old thing.\n\nTwo old things with $a$ in them.\n\nThree.'
  const out = apply(text, tint(text, [{ from: 4, to: 7, insert: 'new' }, { from: text.indexOf('$a$') + 1, to: text.indexOf('$a$') + 2, insert: 'b' }, { from: text.length - 6, to: text.length, insert: '' }]))
  assert.equal(out, 'One \\ai{new} thing.\n\nTwo old things with \\ai{$b$} in them.\n\n')
  // Two in one formula: none can have it whole, and nothing is lost.
  const two = 'Take $a + b$ here.'
  assert.equal(plain(apply(two, tint(two, [{ from: 6, to: 7, insert: 'c' }, { from: 10, to: 11, insert: 'd' }]))), 'Take $c + d$ here.')
})

test('it goes again: all of it, or that of one place', () => {
  const text = 'We \\ai{analyse} a \\ai{rich} model.'
  assert.equal(plain(text), 'We analyse a rich model.')
  assert.equal(apply(text, unmark(text, 3, 15)), 'We analyse a \\ai{rich} model.')
  assert.equal(apply(text, unmark(text, 10, 10)), 'We analyse a \\ai{rich} model.')
  assert.equal(apply(text, unmark(text, 16, 17)), text)
  assert.equal(plain('\\noindent\\ai{The} tea \\ai{of \\UBP}s'), '\\noindent The tea of \\UBP{}s')
  assert.equal(plain('a \\ai{b \\emph{c} % } \n d} e'), 'a b \\emph{c} % } \n d e')
  assert.equal(plain('a \\\\ai{b} \\aim{c} \\ai c'), 'a \\\\ai{b} \\aim{c} \\ai c') // none of these is a mark
  assert.equal(plain('\\ai{open'), '\\ai{open')
})

test('a text without its marks, and the way back', () => {
  const s = 'We \\ai{analyse the} model \\ai{of}\\ai{ it}.'
  const b = bare(s)
  assert.equal(b.text, 'We analyse the model of it.')
  for (let i = 0; i <= s.length; i++) assert.equal(b.to(i), plain(s.slice(0, i) + '|' + s.slice(i)).indexOf('|') < 0 ? b.to(i) : b.to(i))
  const at = (words, from = b.text.indexOf(words)) => { const r = b.region(from, from + words.length); return [s.slice(r.from, r.to), r.before, r.after, !!r.mark] }
  assert.deepEqual(at('analyse the'), ['\\ai{analyse the}', '', '', false])
  assert.deepEqual(at('analyse'), ['analyse', '', '', true])
  assert.deepEqual(at('We analyse'), ['We \\ai{analyse the}', '', ' the', false])
  assert.deepEqual(at('the model'), ['\\ai{analyse the} model', 'analyse ', '', false])
  assert.deepEqual(at('model of it'), ['model \\ai{of}\\ai{ it}', '', '', false])
  assert.deepEqual(at('model'), ['model', '', '', false])
  assert.deepEqual(at('.'), ['.', '', '', false])
  assert.equal(s.slice(0, b.region(3, 3).from), 'We ')
  assert.equal(s.slice(0, b.region(14, 14).from), 'We \\ai{analyse the}')
  assert.equal(b.region(6, 6).mark.from, 3)
  assert.equal(b.region(b.text.length, b.text.length).from, s.length)
})

/** A change of a text goes in and out again, as the page does it. */
const does = (c, was, now, o) => { const x = where(c, was, now, !!o.back, o.on ?? true); return x.from === undefined ? x : apply(now, enter(now, [{ c, x }], o)) }
const goes = (c, was, now, o = {}) => {
  const out = does(c, was, now, o)
  if (o.on === undefined && typeof out === 'string') assert.equal(does({ at: own(was.slice(0, c.at)).length, old: own(c.old), new: own(c.new) }, own(was), own(now), { ...o, on: NAMES }), own(out), 'with an own name')
  return out
}

test('a colour that comes or goes meanwhile is no change of the words', () => {
  const was = 'Before. We \\ai{analyse} the model of a market. After.'
  const c = { at: was.indexOf('We'), old: 'We \\ai{analyse} the model of a market.', new: 'We analyse the model of a rich market.' }
  assert.equal(goes(c, was, was), 'Before. We \\ai{analyse} the model of a \\ai{rich} market. After.')
  assert.equal(goes(c, was, plain(was)), 'Before. We analyse the model of a \\ai{rich} market. After.') // he has pressed Keep since
  assert.equal(goes(c, was, 'New. ' + was), 'New. Before. We \\ai{analyse} the model of a \\ai{rich} market. After.')
  const now = goes(c, was, was)
  assert.deepEqual(where(c, was, now), { done: true }) // somebody has put it in already
  assert.deepEqual(where(c, was, plain(now)), { done: true })
  assert.equal(goes(c, was, now, { back: true }), was)
  assert.equal(goes(c, was, plain(now), { back: true }), was)
  // He has written in it: he sees his words, without marks.
  assert.equal(where(c, was, was.replace('model', 'MODEL')).other, 'We analyse the MODEL of a market.')
})

test('words in the middle of others that have a colour', () => {
  const was = 'We \\ai{analyse the simple model} of a market.'
  const c = { at: was.indexOf('simple'), old: 'simple', new: 'rich' }
  const now = goes(c, was, was)
  assert.equal(now, 'We \\ai{analyse the rich model} of a market.') // they have it already
  assert.equal(goes(c, was, now, { back: true }), was)
  // He had selected words that begin in the middle of them.
  const more = 'We \\ai{analyse the simple model} of a market, and of many other things that are in it.'
  const d = { at: more.indexOf('model'), old: 'model} of a market, and of many other things that are in it', new: 'theory of a market, and of many other things that are in it' }
  assert.equal(goes(d, more, more), 'We \\ai{analyse the simple theory} of a market, and of many other things that are in it.')
  assert.equal(plain(goes(d, more, goes(d, more, more), { back: true })), plain(more))
  const e = { at: 0, old: 'We \\ai{analyse', new: 'They study' }
  assert.equal(goes(e, was, was), '\\ai{They study the simple model} of a market.')
})

test('a formula of which he had selected a half goes in and out as a whole', () => {
  const was = 'The tea is $p + q$ here.'
  const c = { at: 12, old: 'p', new: 'r' }
  const now = goes(c, was, was)
  assert.equal(now, 'The tea is \\ai{$r + q$} here.')
  assert.equal(goes(c, was, now, { back: true }), was)
})

test('at the cursor, beside words with a colour', () => {
  const was = 'We \\ai{analyse it}. After.'
  const c = { at: was.indexOf(' After'), old: '', new: ' It is new.' }
  assert.equal(goes(c, was, was), 'We \\ai{analyse it}. \\ai{It is new.} After.')
  assert.equal(goes(c, was, goes(c, was, was), { back: true }), was)
})

test('in a paper where \\ai means something else, nothing of all this is done', () => {
  const was = 'Take $\\ai{}$ and leave.'
  const c = { at: 5, old: '$\\ai{}$', new: '$\\ai{} + 1$' }
  assert.equal(goes(c, was, was, { on: false }), 'Take $\\ai{} + 1$ and leave.')
  assert.equal(goes(c, was, goes(c, was, was, { on: false }), { on: false, back: true }), was)
})

test('where \\ai is defined, and its colour', () => {
  assert.equal(defined(LINE), 'mark')
  assert.deepEqual(colour(LINE), AI.rgb)
  assert.equal(defined('\\usepackage{xcolor}\n% ' + LINE), null)
  assert.equal(defined('\\newcommand{\\aim}[1]{\\color{red}#1}'), null)
  for (const x of ['\\newcommand{\\ai}{a_i}', '\\def\\ai{a_i}', '\\newcommand\\ai[1]{a_{#1}}', '\\let\\ai\\alpha', '\\DeclareMathOperator{\\ai}{AI}', '\\newcommand{\\ai}[2]{\\color{#1}#2}']) assert.equal(defined(x), 'other', x)
  for (const x of ['\\newcommand{\\ai}[1]{\\textcolor{blue}{#1}}', '\\def\\ai#1{{\\color{blue}#1}}', '\\DeclareRobustCommand{\\ai}[1]{{\\color{blue}#1}}', '\\NewDocumentCommand{\\ai}{+m}{{\\color{blue}#1}}', '\\colorlet{aicolor}{blue}\\providecommand{\\ai}[1]{{\\color{aicolor}#1}}']) {
    assert.equal(defined(x), 'mark', x)
    assert.deepEqual(colour(x), [0, 0, 255], x)
  }
  // As a paper with marks of its own has it: the bookmarks have another definition behind it, and the colour comes by a detour.
  const bookmarks = '\\pdfstringdefDisableCommands{\\def\\ai#1{#1}}'
  for (const x of ['\\DeclareRobustCommand{\\ai}[1]{{\\color{aicolor}#1}}', '\\def\\rev@ai{\\color{aicolor}}\n\\DeclareRobustCommand{\\ai}[1]{{\\rev@ai\\rev@keep#1}}'].map(x => '\\colorlet{aicolor}{blue} % \\ai{...}: words of the AI\n' + x + bookmarks)) {
    assert.equal(defined(x), 'mark', x)
    assert.deepEqual(colour(x), [0, 0, 255], x)
  }
  assert.equal(defined('\\newcommand{\\ai}{a_i}' + bookmarks), 'other')
  const def = '\\providecommand{\\ai}[1]{{\\color{aicolor}#1}}'
  assert.deepEqual(colour('\\definecolor{aicolor}{HTML}{0A141E}' + def), [10, 20, 30])
  assert.deepEqual(colour('\\definecolor{aicolor}{rgb}{0.2,0.4,1}' + def), [51, 102, 255])
  assert.deepEqual(colour('\\definecolor{aicolor}{named}{red}' + def), [255, 0, 0])
  assert.deepEqual(colour('\\definecolor{mine}{RGB}{1,2,3}\\colorlet{aicolor}{mine}' + def), [1, 2, 3])
  assert.deepEqual(colour('\\colorlet{aicolor}{blue!50!black}' + def), [0, 0, 128])
  assert.deepEqual(colour('\\colorlet{aicolor}{blue}\n%\\colorlet{aicolor}{red}\n' + def), [0, 0, 255])
  assert.equal(colour('\\colorlet{aicolor}{nobodyknows}' + def), null)
  assert.equal(colour('\\usepackage{xcolor}'), null)
})

test('an own name: all marks of the paper count, and new words get the own one', () => {
  const on = NAMES
  const was = 'We \\ai{analyse the simple model} of a \\abai{large} market, and \\kai{no more} of it.'
  assert.equal(plain(was, on), 'We analyse the simple model of a large market, and \\kai{no more} of it.')
  assert.equal(plain(was), 'We analyse the simple model of a \\abai{large} market, and \\kai{no more} of it.')
  assert.deepEqual(marks(was, on).map(m => m.name), ['ai', 'abai'])
  const change = (old, fresh, text = was) => ({ at: text.indexOf(old), old, new: fresh })
  const [out, back] = [(c, text = was) => does(c, text, text, { on }), (c, now, text = was) => does(c, text, now, { on, back: true })]
  // Beside a mark, inside of one, across its edge, and around it.
  const beside = change('no more} of it', 'no more} of it in here')
  assert.equal(out(beside), was.replace('of it', 'of it \\abai{in here}'))
  assert.equal(back(beside, out(beside)), was)
  const inside = change('simple', 'rich')
  assert.equal(out(inside), was.replace('simple', 'rich'), 'no mark stands in another')
  assert.equal(back(inside, out(inside)), was)
  const across = change('model} of a', 'theory of a')
  assert.equal(out(across), was.replace('\\ai{analyse the simple model} of a', '\\abai{analyse the simple theory of a}'))
  assert.equal(plain(back(across, out(across)), on), plain(was, on))
  const two = 'They \\ai{look at it}, and this is all that they do in there. The guest pays a tea for each of the tasks.'
  const around = { at: 0, old: two, new: plain(two, on).replace('a tea', 'a low tea') }
  assert.equal(out(around, two), two.replace('a tea', 'a \\abai{low} tea'), 'words that stay keep the name of their mark')
  assert.equal(back(around, out(around, two), two), two)
  assert.equal(out(change('We \\ai{analyse the simple model} of', 'We analyse the very simple model of')), was.replace('We \\ai{analyse the simple model} of', '\\abai{We analyse the very simple model of}'), 'with a new one in them they are his')
  // Whoever answers has written the mark himself: it gets the name that the paper has.
  assert.equal(out(change('market', '\\ai{big} market')), was.replace('market', '\\abai{big} market'))
  // He keeps them, and a colour that came or went since is no change of the words.
  assert.equal(apply(was, unmark(was, 3, 10, on)), 'We analyse the simple model of a \\abai{large} market, and \\kai{no more} of it.')
  assert.deepEqual(where(beside, was, plain(out(beside), on), false, on), { done: true })
  assert.equal(plain('\\noindent\\abai{The} tea', on), '\\noindent The tea')
})

test('which commands of a paper are such marks', () => {
  const line = definition('abai')
  assert.equal(line.replace('abai', 'ai'), LINE)
  assert.deepEqual([...named(line, 'abai')], [['abai', 'mark']])
  assert.deepEqual([defined(line, 'abai'), defined(line), colour(line, 'abai'), colour(line)], ['mark', null, AI.rgb, null])
  // Two of them, as in a paper whose marks take their colour by a detour.
  const both = '\\colorlet{aicolor}{red}\n\\def\\rev@ai{\\color{aicolor}}\n\\DeclareRobustCommand{\\abai}[1]{{\\rev@ai\\rev@keep#1}}\\pdfstringdefDisableCommands{\\def\\abai#1{#1}\\def\\ai#1{#1}}\n\\DeclareRobustCommand{\\ai}[1]{{\\rev@ai\\rev@keep#1}}\n'
  for (const mine of ['ai', 'abai', 'cdai']) assert.deepEqual(['ai', 'abai', 'cdai'].map(n => named(both, mine).get(n)), ['mark', 'mark', undefined], mine)
  // Beside them stands the mark of his own revision, made in the same way: it is none of ours.
  const revision = '\\colorlet{newcolor}{blue}\\def\\rev@new{\\color{newcolor}}\n\\DeclareRobustCommand{\\new}[1]{{\\rev@new\\rev@keep#1}}\n'
  for (const x of [revision + both, both + revision]) assert.deepEqual([...named(x)].filter(([, is]) => is === 'mark').map(([n]) => n).sort(), ['abai', 'ai'])
  assert.deepEqual([colour(both), colour(both, 'abai')], [[255, 0, 0], [255, 0, 0]])
  // Of another person, whatever its name is: it gives its argument the colour of the AI, and does nothing else.
  for (const x of ['\\newcommand{\\bot}[1]{\\textcolor{aicolor}{#1}}', '\\def\\bot#1{{\\color{aicolor}#1}}', '\\NewDocumentCommand{\\bot}{+m}{\\begingroup\\color{aicolor}#1\\endgroup}']) assert.equal(named(x).get('bot'), 'mark', x)
  for (const x of ['\\newcommand{\\kai}[1]{\\textcolor{red}{#1}}', '\\newcommand{\\kai}[1]{\\textcolor{aicolor}{[Kai: #1]}}', '\\newcommand{\\kai}{\\color{aicolor}}', '\\newcommand{\\kai}[2]{\\color{aicolor}#1#2}', '\\newcommand{\\kai}[1]{\\footnote{\\color{aicolor}#1}}', LINE + '\n\\newcommand{\\kai}[1]{#1}']) assert.equal(named(x).get('kai'), 'other', x)
  assert.equal(defined('\\newcommand{\\abai}[1]{\\textcolor{red}{#1}}', 'abai'), 'mark', 'the own one in any colour')
  assert.equal(defined('\\newcommand{\\abai}{Abaissement}', 'abai'), 'other')
})

test('any words in any text: it is the text that was to go in, and TeX can read it', () => {
  let seed = 7
  const random = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n) }
  const bits = ['tea', 'guest', 'We', 'a', 'of', ',', '.', '. The', ' ', '\n', '\n\n', '$x$', '$x_{1}$', '\\(p\\)', '\\[ a = b \\]', '\\emph{one two}', '\\emph{', '}', '{', '\\new{three four}', '\\old{five}', '\\cite{k}', '\\ref{x}', '\\label{y}', '\\footnote{six seven}', '% note {\n',
    '\\section{Title}', '\\item ', '\\begin{itemize}', '\\end{itemize}', '&', '\\\\', '\\small ', '\\UBP', '\\UBP{}', '\\foo{a b c d e}', '\\verb|}|', '\\%', '~', '--', "\\'e", '\\begin{align}\na &= b \\\\\n c &= d\n\\end{align}', '\\ai{old mark}', '\\ai{', '\\textcolor{red}{red words}', '$', '\\bea x \\eea', '\\begin{tabular}{ll}a & b\\\\ c & d\\end{tabular}', '#', '_', '\\noindent', '“so”', '数学', '\\left(', '[a]']
  const some = n => Array.from({ length: random(n) + 1 }, () => bits[random(bits.length)]).join(random(2) ? ' ' : '')
  const balanced = s => { let d = 0; for (let i = 0; i < s.length; i++) { if (s[i] === '\\') { if (/^\\verb\|/.test(s.slice(i, i + 6))) return true; i++ } else if (s[i] === '%') { const n = s.indexOf('\n', i); if (n < 0) return true; i = n } else if (s[i] === '{') d++; else if (s[i] === '}' && --d < 0) return false } return d === 0 }
  let n = 0
  for (let k = 0; k < 6000; k++) {
    const [a, b, c, d] = [some(12), some(8), some(8), some(12)]
    const text = a + b + d
    const edits = tint(text, [{ from: a.length, to: a.length + b.length, insert: c }])
    const out = apply(text, edits)
    assert.equal(plain(out), plain(a + c + d))
    // With two names: the old mark is somebody else's.
    const [e, f] = [a, b].map(s => s.replaceAll('\\ai{old mark}', '\\cdai{old mark}'))
    const two = apply(e + f + own(d), tint(e + f + own(d), [{ from: e.length, to: e.length + f.length, insert: c }], ['abai', 'ai', 'cdai']))
    assert.equal(plain(two, ['abai', 'ai', 'cdai']), plain(e + c + own(d), ['abai', 'ai', 'cdai']))
    if (!/\\ai\{(?!old mark\})/.test(a + b + c + d)) assert.equal(two.replace(/\\(?:ab|cd)ai\{/g, '\\ai{'), out, 'the marks stand at the same places, whatever their names are')
    const before = marks(a + c + d).length
    for (const m of marks(out)) {
      const inner = out.slice(m.in, m.out)
      if (marks(out).length > before) assert.ok(balanced(inner), inner)
    }
    if (out !== a + c + d) {
      n++
      // A mark of ours never has a paragraph break, a cell, a heading, a label or another mark in it.
      const [e] = edits
      for (const m of marks(e.insert)) { const inner = e.insert.slice(m.in, m.out); if (!c.includes(e.insert.slice(m.from, m.to))) assert.doesNotMatch(inner.replace(/\\\\?verb\|.\|/g, '').replace(/\$[^$]*\$/g, '').replace(/%[^\n]*\n/g, '').replace(/\\begin\{(tabular)\}[^]*?\\end\{\1\}/g, ''), /\n[ \t]*\n|\\section|\\label|\\item|\\ai\{|\\old|\\small|\\begin\{(?:align|itemize)/, JSON.stringify({ a, b, c, d, out })) }
    }
  }
  assert.ok(n > 2500, `${n} of them had a colour`)
})
