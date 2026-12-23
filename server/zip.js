// A small writer for zip files.
import fs from 'node:fs'
import zlib from 'node:zlib'

export function zip (list) {
  const parts = []
  const dir = []
  let at = 0
  const push = b => { parts.push(b); at += b.length }
  for (const { name, file, data } of list) {
    const raw = data ?? fs.readFileSync(file)
    const t = file ? fs.statSync(file).mtime : new Date()
    const time = (t.getHours() << 11) | (t.getMinutes() << 5) | (t.getSeconds() >> 1)
    const date = (Math.max(0, t.getFullYear() - 1980) << 9) | ((t.getMonth() + 1) << 5) | t.getDate()
    const packed = zlib.deflateRawSync(raw)
    const store = packed.length >= raw.length
    const body = store ? raw : packed
    const n = Buffer.from(name.normalize('NFC'), 'utf8')
    const common = Buffer.alloc(26)
    common.writeUInt16LE(20, 0)
    common.writeUInt16LE(0x0800, 2) // names in UTF-8
    common.writeUInt16LE(store ? 0 : 8, 4)
    common.writeUInt16LE(time, 6)
    common.writeUInt16LE(date, 8)
    common.writeUInt32LE(zlib.crc32(raw), 10)
    common.writeUInt32LE(body.length, 14)
    common.writeUInt32LE(raw.length, 18)
    common.writeUInt16LE(n.length, 22)
    const start = at
    push(Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), common, n]))
    push(body)
    const tail = Buffer.alloc(14)
    tail.writeUInt32LE((0o100644 << 16) >>> 0, 6) // a file that its owner may read and write
    tail.writeUInt32LE(start, 10)
    dir.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x03', 'latin1'), common, tail, n]))
  }
  const start = at
  for (const d of dir) push(d)
  const end = Buffer.alloc(22)
  end.write('PK\x05\x06', 0, 'latin1')
  end.writeUInt16LE(dir.length, 8)
  end.writeUInt16LE(dir.length, 10)
  end.writeUInt32LE(at - start, 12)
  end.writeUInt32LE(start, 16)
  push(end)
  return Buffer.concat(parts)
}
