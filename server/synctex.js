// SyncTeX: which line of which file made which place in the PDF, and back. Reads the .synctex file that
// tectonic writes. Positions in the PDF are in points (1/72 inch) from the top left corner of the page.

import path from 'node:path'

const SP = 65536 * 72.27 / 72 // scaled points of TeX in one PDF point

export class SyncTex {
  /** @param {string} text the unpacked file  @param {(p: string) => string|null} toProject absolute path -> project path */
  constructor (text, toProject) {
    this.files = new Map() // tag -> project path
    this.tags = new Map() // project path -> tags
    this.pages = [] // page number -> { boxes, points }
    let unit = 1
    let mag = 1000
    let dx = 0
    let dy = 0
    let page = null
    let stack = []
    let i = 0
    const n = text.length
    while (i < n) {
      let e = text.indexOf('\n', i)
      if (e < 0) e = n
      const c = text.charCodeAt(i)
      switch (c) {
        case 73: { // I(nput:)
          const m = /^Input:(\d+):(.*)$/.exec(text.slice(i, e))
          if (m && m[2]) {
            const f = toProject(path.normalize(m[2]))
            if (f) { this.files.set(Number(m[1]), f); if (!this.tags.has(f)) this.tags.set(f, []); this.tags.get(f).push(Number(m[1])) }
          }
          break
        }
        case 85: unit = Number(text.slice(i + 5, e)) || 1; break // Unit:
        case 77: if (text.startsWith('Magnification:', i)) mag = Number(text.slice(i + 14, e)) || 1000; break
        case 88: if (text.startsWith('X Offset:', i)) dx = Number(text.slice(i + 9, e)) || 0; break
        case 89: if (text.startsWith('Y Offset:', i)) dy = Number(text.slice(i + 9, e)) || 0; break
        case 123: page = { boxes: [], points: [] }; this.pages[Number(text.slice(i + 1, e))] = page; stack = []; break // {
        case 125: page = null; break // }
        case 41: case 93: stack.pop(); break // ) ]
        case 40: case 91: case 104: case 118: case 120: case 107: case 103: case 36: case 114: { // ( [ h v x k g $ r
          if (!page) break
          // tag,line[,column]:h,v[:W,H,D]
          const p = this._numbers(text, i + 1, e)
          if (!p) break
          const box = c === 40 || c === 91 || c === 104 || c === 118
          if (box) {
            const b = { tag: p.tag, line: p.line, h: p.h, v: p.v, w: p.a, up: p.b, down: p.c, row: c === 40 || c === 104, in: stack.length ? stack[stack.length - 1] : -1 }
            page.boxes.push(b)
            if (c === 40 || c === 91) stack.push(page.boxes.length - 1)
          } else page.points.push({ tag: p.tag, line: p.line, h: p.h, v: p.v, w: c === 107 || c === 114 ? p.a : 0, in: stack.length ? stack[stack.length - 1] : -1 })
          break
        }
      }
      i = e + 1
    }
    this.scale = unit * mag / 1000 / SP
    this.dx = dx
    this.dy = dy
  }

  _numbers (s, i, e) {
    const out = [0, 0, 0, 0, 0, 0, 0]
    let k = 0
    let v = 0
    let neg = false
    let any = false
    let col = 0
    let part = 0 // 0: tag,line  1: h,v  2: W,H,D
    let inPart = 0
    const put = () => {
      const x = neg ? -v : v
      if (part === 0) { if (inPart < 2) out[inPart] = x; else col = x } else if (part === 1) { if (inPart < 2) out[2 + inPart] = x } else if (inPart < 3) out[4 + inPart] = x
      inPart++
      v = 0; neg = false; any = false; k++
    }
    for (; i <= e; i++) {
      const c = i < e ? s.charCodeAt(i) : 58
      if (c >= 48 && c <= 57) { v = v * 10 + c - 48; any = true } else if (c === 45) neg = true
      else if (c === 44) put()
      else if (c === 58) { if (any) put(); part++; inPart = 0 } else if (c === 61) { // "=": the same v as before
        v = this.lastV; any = true
      } else return null
    }
    if (k < 4) return null
    this.lastV = out[3]
    return { tag: out[0], line: out[1], col, h: out[2], v: out[3], a: out[4], b: out[5], c: out[6] }
  }

  _rect (b) {
    const w = b.w < 0 ? -b.w : b.w
    const x = b.w < 0 ? b.h + b.w : b.h
    return { x: (x + this.dx) * this.scale, y: (b.v - b.up + this.dy) * this.scale, w: w * this.scale, h: (b.up + b.down) * this.scale }
  }

  /** The rows in the PDF that a source line made: [{ page, x, y, w, h }]. Without any: the nearest line that made some. */
  forward (file, line) {
    const tags = new Set(this.tags.get(file) || [])
    if (!tags.size) return []
    // The nearest line with output, the following ones first.
    let best = Infinity
    let found = null
    this.pages.forEach(p => {
      if (!p) return
      for (const list of [p.points, p.boxes]) {
        for (const x of list) {
          if (!tags.has(x.tag) || (list === p.boxes && !x.row)) continue
          const d = x.line >= line ? (x.line - line) * 2 : (line - x.line) * 2 + 1
          if (d < best) { best = d; found = x.line }
        }
      }
    })
    if (found === null || best > 60) return []
    const out = []
    this.pages.forEach((p, page) => {
      if (!p) return
      const rows = new Set()
      const row = i => { while (i >= 0 && !p.boxes[i].row) i = p.boxes[i].in; return i }
      for (const x of p.points) if (tags.has(x.tag) && x.line === found) { const r = row(x.in); if (r >= 0) rows.add(r) }
      if (!rows.size) p.boxes.forEach((b, i) => { if (b.row && tags.has(b.tag) && b.line === found) rows.add(i) })
      // Only the outermost of nested rows (a formula inside a line of text).
      for (const r of rows) {
        let inner = false
        for (let i = p.boxes[r].in; i >= 0; i = p.boxes[i].in) if (rows.has(i)) { inner = true; break }
        const rect = this._rect(p.boxes[r])
        if (!inner && rect.w > 1) out.push({ page, ...rect })
      }
    })
    return out.sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x)
  }

  /** The source of a place in the PDF: { file, line } or null. */
  inverse (page, x, y) {
    const p = this.pages[page]
    if (!p) return null
    const h = x / this.scale - this.dx
    const v = y / this.scale - this.dy
    const dist = b => {
      const l = b.w < 0 ? b.h + b.w : b.h
      const r = l + Math.abs(b.w)
      const ox = h < l ? l - h : h > r ? h - r : 0
      const t = b.v - b.up
      const o = b.v + b.down
      const oy = v < t ? t - v : v > o ? v - o : 0
      return ox + 3 * oy
    }
    // The rows nearest to the point, small ones first; the first that has something of the project in it.
    const rows = []
    p.boxes.forEach((b, i) => { if (b.row && b.w) rows.push({ i, d: dist(b), size: Math.abs(b.w) * (b.up + b.down + 1) }) })
    rows.sort((a, b) => a.d - b.d || a.size - b.size)
    const inside = new Map()
    for (const q of p.points) { if (!inside.has(q.in)) inside.set(q.in, []); inside.get(q.in).push(q) }
    for (const r of rows.slice(0, 40)) {
      let best = null
      let bd = Infinity
      for (const q of inside.get(r.i) || []) {
        if (!this.files.has(q.tag)) continue
        const d = Math.abs(q.h - h)
        if (d < bd) { bd = d; best = q }
      }
      const b = p.boxes[r.i]
      if (!best && this.files.has(b.tag)) best = b
      if (best) return { file: this.files.get(best.tag), line: Math.max(1, best.line) }
    }
    return null
  }
}
