// What goes over the line between the address (worker.js) and the computer with the server (line.mjs). One message: a byte that says what
// it is, four with the number of the request, then the rest.

export const ASK = 1 // to the Mac: a request begins, { method, path, headers, body, up }
export const ANSWER = 1 // from the Mac: { status, headers, protocol }
export const DATA = 2 // a piece of the body
export const END = 3 // that was all of it
export const GONE = 4 // it ends in the middle
export const TEXT = 5 // of a WebSocket
export const BYTES = 6
export const CLOSE = 7 // { code, reason }
export const ROOM = 8 // so many bytes have arrived where they belong

export const PIECE = 64 * 1024
// So much of one body may be on its way. Whoever sends more waits, so that a slow browser fills no memory.
export const WINDOW = 2 * 1024 * 1024

const enc = new TextEncoder()
const dec = new TextDecoder()
export const words = d => dec.decode(d)

export function pack (type, id, data = '') {
  const d = typeof data === 'string' ? enc.encode(data) : data instanceof ArrayBuffer ? new Uint8Array(data) : data
  const b = new Uint8Array(5 + d.length)
  b[0] = type
  new DataView(b.buffer).setUint32(1, id)
  b.set(d, 5)
  return b
}

export function unpack (data) {
  const b = data instanceof ArrayBuffer ? new Uint8Array(data) : data
  return { type: b[0], id: new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(1), data: b.subarray(5) }
}

// Belongs to one connection, not to the request.
export const HOP = /^(connection|keep-alive|transfer-encoding|upgrade|te|trailer|proxy-.*)$/i
/** A code with which a WebSocket may be closed. */
export const code = c => (c >= 1000 && c < 5000 && ![1004, 1005, 1006, 1015].includes(c) ? c : c === 1005 ? 1000 : 1011)
