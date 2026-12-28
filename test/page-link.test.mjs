// A link can name the file that Overleaf shall show: .../project/<id>#file=sections/model.tex. Overleaf itself has no such
// link, so paper.js opens the file, as a click in the list of files would. In a real Chrome, with the stand-in for Overleaf.
import test from 'node:test'
import assert from 'node:assert/strict'
import { FILES, MAIN, desk, until } from './lib/overleaf-desk.mjs'

const shows = (w, file) => until(async () => await w.raw() === (file ? FILES[file] : MAIN), 'the text of ' + (file || 'the main file'))
const link = w => w.p.evaluate(() => location.hash)

test('a link with #file= opens that file, and only once', async () => {
  await desk('link', async h => {
    await shows(h)
    // A new tab with such a link, as from the page of a project: a file in a folder that is closed in the list.
    const w = await h.again('tab', h.b, '#file=appendix/proofs/lemma.tex')
    await shows(w, 'appendix/proofs/lemma.tex')
    assert.equal(await link(w), '') // loading the page again later leaves him where he is
    // The same tab gets another link.
    await w.p.evaluate(() => { location.hash = '#file=sections/model.tex' })
    await shows(w, 'sections/model.tex')
    assert.equal(await link(w), '')
    // A file that is not there, and something else behind the address: nothing happens.
    await w.p.evaluate(() => { location.hash = '#file=nowhere/else.tex' })
    await until(async () => await link(w) === '', 'the link is taken')
    await w.p.evaluate(() => { location.hash = '#section-2' })
    await new Promise(resolve => setTimeout(resolve, 3500))
    await shows(w, 'sections/model.tex')
    assert.equal(await link(w), '#section-2')
    // The first tab had no link: it is where it was.
    await shows(h)
  })
})
