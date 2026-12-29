// Builds the page into dist/. Everything comes from node_modules; nothing is loaded from the internet.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { rename } from '../server/fsutil.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const out = path.join(root, 'dist.new')
const from = (...p) => path.join(root, ...p)
const gone = f => fs.rmSync(f, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
gone(out)
fs.mkdirSync(out, { recursive: true })

const dev = process.argv.includes('--dev')
// The project on GitHub (scripts/publish.mjs) has only the page for Overleaf, without the editor.
const editor = fs.existsSync(from('client', 'main.js'))
const result = await build({
  absWorkingDir: root,
  entryPoints: { ...(editor ? { app: 'client/main.js', 'spell.worker': 'client/spell.worker.js', style: 'client/app.css' } : {}), overleaf: 'client/overleaf.js', overleafstyle: 'client/overleaf.css' },
  outdir: out,
  bundle: true,
  format: 'esm',
  splitting: true,
  chunkNames: 'chunk-[hash]',
  assetNames: 'files/[name]-[hash]',
  minify: !dev,
  sourcemap: dev ? 'inline' : false,
  target: ['safari17', 'chrome120', 'firefox121'],
  loader: { '.svg': 'text', '.woff2': 'file', '.woff': 'empty', '.ttf': 'empty', '.gif': 'file', '.png': 'file' },
  publicPath: '/assets',
  legalComments: 'linked',
  logLevel: 'warning',
  metafile: true,
  plugins: [{
    // Icons of the page are text; pictures inside style sheets are files.
    name: 'pictures',
    setup (b) { b.onLoad({ filter: /pdfjs-dist.*\.svg$/ }, a => ({ contents: fs.readFileSync(a.path), loader: 'file' })) }
  }]
})
rename(path.join(out, 'overleafstyle.css'), path.join(out, 'overleaf.css'))
if (editor) {
  rename(path.join(out, 'style.css'), path.join(out, 'app.css'))
  const pdf = from('node_modules', 'pdfjs-dist')
  fs.copyFileSync(path.join(pdf, 'legacy', 'build', 'pdf.worker.min.mjs'), path.join(out, 'pdf.worker.mjs')) // the same version as in client/pdflib.js
  for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) if (fs.existsSync(path.join(pdf, d))) fs.cpSync(path.join(pdf, d), path.join(out, 'pdfjs', d), { recursive: true })
  fs.mkdirSync(path.join(out, 'dict'))
  for (const [pack, name] of [['dictionary-en', 'en-US'], ['dictionary-en-gb', 'en-GB']]) for (const x of ['aff', 'dic']) fs.copyFileSync(from('node_modules', pack, `index.${x}`), path.join(out, 'dict', `${name}.${x}`))
}
fs.copyFileSync(from('client', 'icon.svg'), path.join(out, 'icon.svg'))
// By this a window that stays open sees that the program has a newer page (_updated in client/main.js, renew in client/overleaf.js).
for (const [html, ...files] of [...(editor ? [['index.html', 'app.js', 'app.css']] : []), ['overleaf.html', 'overleaf.js', 'overleaf.css']]) {
  const made = crypto.createHash('sha256')
  for (const f of files) made.update(fs.readFileSync(path.join(out, f)))
  fs.writeFileSync(path.join(out, html), fs.readFileSync(from('client', html), 'utf8').replace('<title>', `<meta name="build" content="${made.digest('hex').slice(0, 12)}">\n<title>`))
}

gone(from('dist'))
rename(out, from('dist'))
const bytes = Object.entries(result.metafile.outputs).map(([f, o]) => [path.basename(f), o.bytes]).filter(([f]) => /\.(js|css)$/.test(f)).sort((a, b) => b[1] - a[1]).slice(0, 6)
console.log('built', bytes.map(([f, n]) => `${f} ${Math.round(n / 1024)} KB`).join(', '))
