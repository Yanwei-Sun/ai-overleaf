// The picture of the README, with invented words: sandbox/test tmp & more/pictures/readme.png. (scripts/publish.mjs takes the
// one in github/pictures/: copy it there when the box looks different.)
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { picture } from './page-lib.mjs'
import { LINE } from '../shared/tint.js'
import { listener } from './lib/bridge.mjs'
import { desk, until } from './lib/overleaf-desk.mjs'

const WORDS = 'It is worth noting that, in the vast majority of the flights that we have looked at, a paper clip at the nose made the flight longer.'
const NEW = 'In most flights, a paper clip at the nose made the flight longer.'
const FILES = {
  'figures/flights.tex': '\\begin{tabular}{lr}\nfolds & metres\n\\end{tabular}\n',
  'sections/planes.tex': '\\section{Planes}\nEvery plane was folded from one sheet.\n',
  'colour.tex': LINE + '\n',
  'main.tex': `\\documentclass{article}
\\input{colour}
\\begin{document}
\\section{Introduction}
Paper planes fly farther when the nose is heavy. We fold two hundred planes and measure how far each of them flies in a long corridor without wind.

${WORDS} Five folds are enough.

\\input{sections/planes}
\\end{document}
`
}

const PROJECT = '0123456789abcdef01234533'

test('the picture of the README', async () => {
  await desk('readme', async h => {
    // The program has read the paper already, and knows that the colour is defined there.
    const copy = path.join(h.data, 'overleaf', PROJECT)
    fs.mkdirSync(copy, { recursive: true })
    for (const name of ['main.tex', 'colour.tex']) fs.writeFileSync(path.join(copy, name), FILES[name])
    h.l = listener(h.data, ['--overleaf', PROJECT, '--model', 'Opus 5.6 max'])
    await h.p.evaluate(() => { document.querySelector('header').firstChild.data = 'How paper planes fly'; document.querySelector('#pdf .page').innerHTML = '<h2 style="text-align:center;margin:0 0 26px">How paper planes fly</h2><h3>1 Introduction</h3><p>Paper planes fly farther when the nose is heavy. We fold two hundred planes and measure how far each of them flies in a long corridor without wind.</p><p>It is worth noting that, in the vast majority of the flights that we have looked at, a paper clip at the nose made the flight longer. Five folds are enough.</p>' })
    await h.drag(WORDS)
    await h.press('beside')
    await h.sees('Opus 5.6 max')
    await h.asks('This is wordy. Can you say it in one short sentence?')
    const { id } = await h.asked(1)
    await h.say([id, '--model', 'Opus 5.6 max'], 'The same claim in half the words:\n=== selected\n' + NEW + '\n')
    await h.sees('Keep')
    // Overleaf has compiled it.
    await until(async () => (await h.raw()).includes(NEW.replace('In most', '\\ai{In most}')), 'the new words, with their colour')
    await h.p.evaluate((old, now) => { const p = document.querySelector('#pdf .page p:last-child'); p.innerHTML = p.innerHTML.replace(old, now) }, WORDS, NEW.replace('In most', '<span style="color:rgb(0,0,255)">In most</span>'))
    await until(() => h.box(() => document.fonts.ready.then(() => true)), 'the letters')
    await h.p.mouse.move(3, 300)
    await new Promise(resolve => setTimeout(resolve, 700))
    await h.p.screenshot({ path: picture('readme') })
  // Without these the frame has a process of its own, and at scale 2 it is not sharp.
  }, { files: FILES, listen: false, gpt: true, direct: true, scale: 2, width: 1240, height: 560, at: { args: ['--disable-site-isolation-trials', '--disable-features=IsolateOrigins,site-per-process'] } })
})
