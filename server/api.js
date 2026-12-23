// What pages and agents can ask for. Every function gets (ctx, params); ctx: { app, project, conn, author }.
// `author` is him for a page and the agent for a program that connects with the token.

import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { execFile } from 'node:child_process'
import { syncAnswer } from './http.js'
import { VERSION } from './app.js'
import { Line } from './ai.js'
import { lookupDoi } from './doi.js'
import { isTextFile } from './fsutil.js'
import { diffHunks } from '../shared/textdiff.js'
import { acceptChanges, rejectChanges, locateAll, describe } from '../shared/review.js'
import { GUEST_SETS, guestName, may } from './access.js'

export const api = Object.create(null)
const add = (name, f) => { f.project = true; api[name] = f }
const lineOf = (text, i) => text.slice(0, i).split('\n').length

// ---- the program -------------------------------------------------------------------------------------------

api.ping = ({ app, server }) => ({ version: VERSION, pid: process.pid, shown: server.shown, projects: [...app.projects.values()].map(p => ({ id: p.id, root: p.root, windows: [...server.conns].filter(c => c.project === p).length })) })
api.home = ({ app, conn }) => {
  const all = app.recents()
  if (!conn?.outside) return { recent: all, right: 'local', settings: app.publicSettings() }
  // From outside: only the papers of his links, and no folders of this Mac.
  return { recent: all.filter(r => conn.rightFor(r.id)).map(({ path, ...r }) => r), right: conn.best(), settings: app.publicSettings(conn.best()) }
}
api['project.open'] = ({ app }, { path: p }) => { const x = app.open(p); return { id: x.id, name: x.name, root: x.root } }
api['project.forget'] = ({ app }, { path: p }) => { app.forget(p) }
api['settings.set'] = ({ app, conn }, o) => {
  // Which programs run on this Mac is decided on this Mac.
  if (conn?.outside) { const { aiCommand, ais, tectonic, ...x } = o; o = x }
  app.setSettings(o)
  return app.publicSettings(conn ? conn.best() : 'local')
}

// ---- the outside door: its address, and the links ---------------------------------------------------------------------

/** For the program that keeps the tunnel: where the world finds the outside door. */
api['online.get'] = ({ app, server }) => ({ ...app.online, open: !!server.outPort })
api['online.set'] = async ({ app, server }, { on, address, also }) => {
  app.setOnline({ ...(on === undefined ? {} : { on }), ...(address === undefined ? {} : { address }), ...(also === undefined ? {} : { also }) })
  await server.door()
  for (const p of app.projects.values()) server.tell(p, 'share', null)
  return { ...app.online, port: server.outPort || null }
}

const share = (app, project) => {
  const address = app.online.on ? app.online.address : null
  const one = kind => { const l = app.links.get(kind, project.id); return { on: !!l?.on, url: l?.on && address ? `${address}/s/${l.key}` : null } }
  return { online: { on: app.online.on, address }, edit: one('edit'), view: one('view'), me: one('me') }
}
export { share }

/** The Mac's own dialog for choosing a folder. */
api['project.choose'] = ({ app }) => new Promise((resolve, reject) => {
  const start = app.settings.recent[0] ? path.dirname(app.settings.recent[0].path) : os.homedir()
  const script = `on run argv\nactivate\nset f to choose folder with prompt "Folder of the paper" default location (POSIX file (item 1 of argv))\nreturn POSIX path of f\nend run`
  execFile('/usr/bin/osascript', ['-e', script, fs.existsSync(start) ? start : os.homedir()], { timeout: 600000 }, (e, out) => {
    if (e) { if (/-128/.test(e.message)) resolve(null); else reject(new Error('The folder dialog did not open.')); return }
    try { const x = app.open(out.trim()); resolve({ id: x.id, name: x.name }) } catch (err) { reject(err) }
  })
})

/** A page starts to show a project: everything it needs at the beginning. */
api['project.join'] = async ({ app, conn, server }, { id, name, window }) => {
  const right = conn.rightFor(id)
  if (!right) throw Object.assign(new Error('This link does not work any more.'), { code: 'RIGHT' })
  // The same window with a new connection (its laptop has changed the network): the old one is dead, even if nobody has noticed that yet.
  // window: a secret of the page, new whenever it is loaded. Only a connection that came in the same way can be the old one.
  if (typeof window === 'string' && window.length >= 32) {
    const same = c => c.outside === conn.outside && (!c.outside || c.keys.some(k => conn.keys.includes(k)))
    for (const c of server.conns) if (c !== conn && c.window === window && same(c)) c.ws.terminate()
    conn.window = window
  }
  const p = app.project(id)
  const guest = !may(right, 'me')
  const called = guest ? guestName(name, [p.owner.name]) : p.owner.name
  if (!called && right === 'edit') throw Object.assign(new Error('Please say who you are.'), { code: 'NAME' })
  conn.enter(p, right, guest ? { name: called || 'Reader', kind: 'user', guest: true } : null)
  p.used = Date.now()
  await p.ready
  // Asked first, because it takes a moment. The rest is read together, right before the answer leaves: a window does not know what to do with news that comes earlier.
  const git = guest ? null : await p.git.brief()
  return {
    id: p.id,
    name: p.name,
    who: { conn: conn.id, right, name: conn.author.name },
    people: server.people(p),
    root: guest ? null : p.root,
    conf: p.publicConf(),
    settings: app.publicSettings(right, called),
    tree: p.tree(),
    index: p.index,
    aux: p.aux,
    pending: p.pending(),
    comments: p.commentList(),
    compile: p.compiler.state(),
    git,
    ai: guest ? null : p.ai.state(),
    problems: Object.fromEntries([...p.docs].filter(([, d]) => d.problem || d.missing).map(([f, d]) => [f, { text: d.problem, missing: d.missing }]))
  }
}

add('project.set', ({ project, author }, o) => project.set(author?.guest ? Object.fromEntries(Object.entries(o).filter(([k]) => GUEST_SETS.includes(k))) : o))
add('share.get', ({ app, project }) => share(app, project))
add('share.set', ({ app, server, project, conn }, { kind, on, fresh }) => {
  // From outside he would lock himself out, and so could somebody who has found his link.
  if (kind === 'me' && conn?.outside) throw Object.assign(new Error('Your own link can be changed only on the Mac itself.'), { code: 'RIGHT' })
  if (!['me', 'edit', 'view'].includes(kind)) throw new Error('This kind of link does not exist.')
  app.links.set(kind, project.id, { on, fresh })
  project.compiler.prepare()
  server.recheck()
  for (const p of kind === 'me' ? app.projects.values() : [project]) server.tell(p, 'share', null)
  return share(app, project)
})
add('project.reveal', ({ project }, { file }) => { execFile('/usr/bin/open', ['-R', file ? project.abs(file) : project.root], () => {}) })
add('project.words', ({ project }) => project.wordCount())

// ---- documents -------------------------------------------------------------------------------------------------

add('doc.open', ({ project, conn }, { file, docId, vector, numbers }) => {
  const d = project.doc(file)
  const n = conn.openChannel(d, numbers)
  const same = docId && docId === d.docId
  return { ch: n, file: d.rel, docId: d.docId, ...syncAnswer(d, same && vector ? Buffer.from(vector, 'base64') : null), other: !!docId && !same, missing: d.missing, problem: d.problem }
})
add('doc.close', ({ conn }, { ch }) => conn.closeChannel(ch))
add('doc.restore', ({ project }, { file }) => project.doc(file).restore(project.me))
// A page has text that belongs to another copy of this document (its diary was lost): bring in what he typed. A page
// that he had only just opened does not know the base.
add('doc.rescue', ({ project }, { file, base, text }) => { const d = project.doc(file); d.mergeKnown(base || d.live.nearest(text), text, { author: project.me, ...(project.me.guest ? {} : { track: false }) }) })
add('doc.flush', ({ project }) => project.flushAll())
add('selection', ({ project, conn, server, author }, s) => {
  const at = n => Math.max(0, Math.floor(Number(n)) || 0)
  const here = s && typeof s.file === 'string' && project.exists(s.file) ? { file: s.file, from: at(s.from), to: at(s.to) } : null
  // `at`: the same place as the page of the other one finds it again while both type.
  if (conn) { conn.here = here && { ...here, at: typeof s.at === 'string' && s.at.length <= 500 ? s.at : null }; server.peopleSoon(project) }
  if (!author?.guest) project.selection = here ? { ...here, t: Date.now() } : null
})

/** Accept or reject changes: the ones given by id, or all of a file, of an author, or of the whole project. */
add('review.act', ({ project }, { action, file, author, ids }) => {
  let n = 0
  for (const [rel, d] of project.docs) {
    if (file && rel !== file) continue
    d._snapshotTyped()
    const some = [...locateAll(d.live.ydoc)].filter(([id, l]) => (!author || l.rec.author.name === author) && (!ids || ids.includes(id))).map(([id]) => id)
    if (!some.length) continue
    d.log.batch(() => { (action === 'accept' ? acceptChanges : rejectChanges)(d.live.ydoc, some, { author: project.me, track: false }); d.live._settle() })
    n += some.length
    d._snapshot(project.me)
  }
  return n
})
/** Every open change, for the overview. */
add('review.list', ({ project }) => [...project.docs].filter(([, d]) => d.live.records.size && !d.missing).map(([file, d]) => {
  const text = d.text
  return { file, changes: [...locateAll(d.live.ydoc)].map(([id, l]) => { const x = describe(l, text); return { id, author: l.rec.author, t: l.rec.t, from: l.from, suggestion: x.suggestion, added: x.added.slice(0, 400), deleted: x.deleted.slice(0, 400) } }) }
}).filter(f => f.changes.length))

// ---- files --------------------------------------------------------------------------------------------------------

add('file.create', ({ project }, { file, text }) => project.createFile(file, text || ''))
add('file.folder', ({ project }, { file }) => project.createFolder(file))
add('file.rename', ({ project }, { from, to }) => project.rename(from, to))
add('file.delete', ({ project }, { file }) => project.remove(file))
add('trash.list', ({ project }) => project.trash())
add('trash.restore', ({ project }, { id }) => project.restoreTrash(id))
add('search', ({ project }, o) => project.search(o))
add('search.replace', ({ project }, { replacement, only, ...o }) => project.replaceAll(o, replacement ?? '', only))

// ---- comments --------------------------------------------------------------------------------------------------------

add('comment.add', ({ project, author }, o) => project.addComment(o, author))
add('comment.reply', ({ project, author }, { id, text }) => project.replyComment(id, text, author))
add('comment.resolve', ({ project, author }, { id, on }) => project.resolveComment(id, on !== false, author))
add('comment.edit', ({ project }, { id, reply, text }) => project.editComment(id, reply, text))
add('comment.delete', ({ project }, { id, reply }) => project.deleteComment(id, reply))
add('comment.list', ({ project }) => project.commentList())

// ---- history ----------------------------------------------------------------------------------------------------------

add('history.list', ({ project }, o) => { for (const d of project.docs.values()) d._snapshotTyped(); return { entries: project.history.list(o), files: Object.fromEntries(project.history.last) } })
add('history.compare', ({ project }, { a, b }) => {
  const x = a ? project.history.text(a) : ''
  const y = b ? project.history.text(b) : ''
  return { a: x, b: y, hunks: diffHunks(x, y, { join: true }) }
})
add('history.label', ({ project }, { id, label }) => { if (id) project.history.setLabel(id, label); else project._label(label); project.say('history', {}) })
add('history.restoreFile', ({ project }, { file, hash }) => project.restoreFile(file, hash))
add('history.restoreProject', ({ project }, { id }) => project.restoreProject(id))

// ---- compile ------------------------------------------------------------------------------------------------------------

add('compile', ({ project }, o) => project.compiler.run(o))
add('compile.stop', ({ project }) => project.compiler.stop())
add('compile.clear', ({ project }) => project.compiler.clear())
add('compile.state', ({ project }) => project.compiler.state())
add('compile.log', ({ project }) => project.compiler.log())
add('sync.forward', ({ project }, { file, line }) => project.compiler.forward(file, line))
add('sync.inverse', ({ project }, { page, x, y }) => project.compiler.inverse(page, x, y))

// ---- references ------------------------------------------------------------------------------------------------------------

add('doi', (ctx, { doi }) => lookupDoi(doi))
add('bib.add', ({ project }, { file, text }) => project.addReference(file, text))

// ---- AI --------------------------------------------------------------------------------------------------------------------------

// Only he has AI, on this Mac or with his own link.
const his = f => ({ project, conn }, o) => {
  if (conn && !may(conn.right, 'me')) throw Object.assign(new Error('Your link does not allow this.'), { code: 'RIGHT' })
  return f(project.ai, o)
}
add('ai.edit', his((ai, o) => ai.edit(o)))
add('ai.chat', his((ai, o) => ai.chat(o)))
add('ai.back', his((ai, { id }) => ai.back(id)))
add('ai.fresh', his((ai, o) => ai.fresh(o)))
add('ai.comment', his((ai, o) => ai.comment(o)))
add('ai.reply', his((ai, o) => ai.reply(o)))
add('ai.stop', his((ai, { id }) => ai.stop(id)))
add('ai.clear', his(ai => ai.clear()))

// ---- Overleaf (git) -----------------------------------------------------------------------------------------------------------------

add('git.brief', ({ project }) => project.git.brief())
add('git.fetch', ({ project }) => project.git.fetch())
add('git.merge', ({ project }, o) => project.git.merge(o))
add('git.outgoing', ({ project }) => project.git.outgoing())
add('git.send', ({ project, conn }, o) => { if (!conn) throw new Error('Only he can send to Overleaf, in the window.'); return project.git.send(o) })

// ---- the Claude session that knows the paper (bridge/listen.mjs, bridge/say.mjs) -------------------------------------------------------

const program = f => ({ app, conn, author, closed }, o) => {
  if (conn || author?.kind !== 'agent') throw Object.assign(new Error('Only programs on this Mac can do this.'), { code: 'RIGHT' })
  return f(Line.of(app), o, closed)
}
api['agent.listen'] = program((line, { line: key, ...o }, closed) => (key ? Line.of(line.app, String(key)) : line).listen(o, closed))
// An answer goes to where the question came from, whichever session it is from.
api['agent.answer'] = program(async (line, o) => { await line.app.overleaf.settled(String(o.id)); return (line.app.overleaf.lineFor(String(o.id)) || line).answer(o) })
// Projects of Overleaf whose questions a session wants to have; and all that are known, with the session that each one has.
api['agent.connect'] = program((line, o) => line.app.overleaf.connect(o))
api['agent.free'] = program((line, o) => line.app.overleaf.free(o))
api['agent.projects'] = program(line => line.app.overleaf.list())
api['agent.twins'] = program((line, o) => line.app.overleaf.twins(o))
api['agent.offer'] = program((line, o) => line.app.overleaf.offer(o))
// He has said the number that the button on a new computer shows (bridge/allow.mjs).
api['ask.allow'] = program((line, { code }) => line.app.allow(code))
// For scripts/extension.mjs, which packs the extension for his browser.
api['ask.key'] = program((line, { fresh }) => ({ key: line.app.links.set('ask', null, { on: true, fresh: !!fresh }).key, address: line.app.online.address }))

// ---- agents (the MCP server uses these) ---------------------------------------------------------------------------------------------

add('agent.files', ({ project }) => ({ root: project.root, main: project.conf.main, files: [...project.files].filter(([, f]) => f.type === 'file').map(([p]) => p).sort() }))
add('agent.read', ({ project }, { file, from, to }) => {
  const abs = project.abs(file)
  if (!isTextFile(abs)) throw new Error('This is not a text file.')
  if (project.docs.get(file)?.missing) throw new Error('This file does not exist any more.')
  const text = project.text(file)
  if (!from && !to) return { text }
  return { text: text.split('\n').slice(Math.max(0, (from || 1) - 1), to || undefined).join('\n') }
})
add('agent.edit', ({ project, author }, { file, old_text: a, new_text: b, replace_all: all }) => {
  if (typeof b !== 'string') throw new Error('new_text is missing.')
  if (typeof a === 'string') a = a.replace(/\r\n?/g, '\n')
  b = b.replace(/\r\n?/g, '\n')
  const exists = fs.existsSync(project.abs(file))
  if (!exists) {
    if (a) throw new Error('This file does not exist. To create it, leave old_text empty.')
    project.createFile(file, b, author)
    return { created: true }
  }
  const d = project.doc(file)
  const text = d.text
  if (typeof a !== 'string' || (!a && text.trim())) throw new Error('old_text is empty, but the file is not. Give the exact text to replace.')
  const at = []
  if (!a) at.push(0)
  else for (let i = text.indexOf(a); i >= 0; i = text.indexOf(a, i + a.length)) at.push(i)
  if (!at.length) throw new Error('old_text was not found in the file. It may have been changed since: read the file again.')
  if (at.length > 1 && !all) throw new Error(`old_text occurs ${at.length} times. Give more of the text around it, or set replace_all.`)
  const edits = []
  for (const i of at) for (const h of diffHunks(a, b)) edits.push({ from: i + h.fromA, to: i + h.toA, insert: b.slice(h.fromB, h.toB) })
  d._snapshotTyped()
  d.edit(edits, { author, external: true })
  d._snapshot(author)
  d.flush()
  return { replaced: at.length }
})
add('agent.selection', ({ project }) => {
  const s = project.selection
  if (!s) return null
  const text = project.text(s.file)
  const line = i => lineOf(text, i)
  const from = Math.min(s.from, text.length)
  const to = Math.min(s.to, text.length)
  return { file: s.file, from_line: line(from), to_line: line(to), text: text.slice(from, to), before: text.slice(Math.max(0, from - 300), from), after: text.slice(to, to + 300) }
})
add('agent.comment', ({ project, author }, { file, text: quote, comment }) => {
  const text = project.text(file)
  const i = quote ? text.indexOf(quote) : 0
  if (i < 0) throw new Error('The text to comment on was not found in the file.')
  return project.addComment({ file, from: i, to: i + (quote || '').length, text: comment }, author)
})
add('agent.comments', ({ project }, { all }) => project.commentList().filter(c => all || !c.resolved).map(c => ({ id: c.id, file: c.file, line: project.exists(c.file) ? lineOf(project.text(c.file), c.from) : null, on: c.quote, author: c.author.name, text: c.text, replies: c.replies.map(r => ({ author: r.author.name, text: r.text })), resolved: !!c.resolved })))
add('agent.changes', ({ project }) => [...project.docs].filter(([, d]) => !d.missing).flatMap(([file, d]) => [...locateAll(d.live.ydoc).values()].map(l => ({ file, line: lineOf(d.text, l.from), author: l.rec.author.name, ...describe(l, d.text) }))))
add('agent.compile', async ({ project }) => {
  const r = await project.compiler.run({ wait: true })
  return { ok: r.ok, failed: r.failed, pages: r.pages, seconds: r.seconds, errors: r.messages.filter(m => m.level === 'error').slice(0, 20), warnings: r.messages.filter(m => m.level === 'warning').slice(0, 20), pdf: project.compiler.pdf() }
})
