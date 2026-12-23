import { randomId } from '../codes.js'
import { LOBBY_PROTOCOL_VERSION as v } from '../contract.js'

function encode(bytes) {
  let text = ''
  for (let offset = 0; offset < bytes.length; offset += 0x4000) {
    text += String.fromCharCode(...bytes.subarray(offset, offset + 0x4000))
  }
  return btoa(text)
}

function decode(value) {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0))
}

// Broadcast and Presence are shared by everyone with a room code. Keep drafts,
// resume handles and host handovers out of other observers' broadcast payloads.
// Discovery still trusts the first host at this code. Use the Worker when the
// group needs a server to authenticate the room authority.
export async function createPeerChannel(kind) {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) {
    if (kind !== 'local') throw new Error('Live tables require HTTPS or localhost.')
    // Same-origin demo tabs on a LAN development server may lack SubtleCrypto.
    const id = randomId('tab')
    return { id, pack: (to, data) => ({ v, from: id, to, data }), unpack: (frame) => frame.data }
  }
  const algorithm = { name: 'ECDH', namedCurve: 'P-256' }
  const pair = await subtle.generateKey(algorithm, false, ['deriveKey'])
  const id = encode(new Uint8Array(await subtle.exportKey('raw', pair.publicKey)))
  const keys = new Map()
  async function key(peer) {
    if (keys.has(peer)) return keys.get(peer)
    const publicKey = await subtle.importKey('raw', decode(peer), algorithm, false, [])
    const shared = await subtle.deriveKey({ name: 'ECDH', public: publicKey }, pair.privateKey,
      { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    if (keys.size >= 64) keys.delete(keys.keys().next().value)
    keys.set(peer, shared)
    return shared
  }
  return {
    id,
    async pack(to, data) {
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const bytes = new TextEncoder().encode(JSON.stringify(data))
      const ciphertext = await subtle.encrypt({ name: 'AES-GCM', iv }, await key(to), bytes)
      return { v, from: id, to, iv: encode(iv), box: encode(new Uint8Array(ciphertext)) }
    },
    async unpack({ from, iv, box }) {
      const bytes = await subtle.decrypt({ name: 'AES-GCM', iv: decode(iv) }, await key(from), decode(box))
      return JSON.parse(new TextDecoder().decode(bytes))
    },
  }
}
