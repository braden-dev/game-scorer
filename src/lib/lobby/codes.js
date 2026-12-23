import {
  LOBBY_CODE_ALPHABET, LOBBY_PREFIX_LOCAL, LOBBY_PREFIX_SUPABASE, LOBBY_PREFIX_WORKER,
} from './contract.js'

const prefixes = {
  local: LOBBY_PREFIX_LOCAL,
  supabase: LOBBY_PREFIX_SUPABASE,
  worker: LOBBY_PREFIX_WORKER,
}

export function generateLobbyCode(kind, random = globalThis.crypto) {
  if (!Object.hasOwn(prefixes, kind)) throw new Error('Unknown lobby transport.')
  const bytes = new Uint8Array(8)
  let code = ''
  while (code.length < 6) {
    random.getRandomValues(bytes)
    for (const byte of bytes) {
      const alphabet = code ? LOBBY_CODE_ALPHABET : prefixes[kind]
      // The worker partition has 14 symbols. Discard the incomplete last bucket.
      if (byte >= 256 - (256 % alphabet.length)) continue
      code += alphabet[byte % alphabet.length]
      if (code.length === 6) break
    }
  }
  return code
}

export function randomId(prefix) {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return prefix + '_' + Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export { formatLobbyCode, normalizeLobbyCode, transportKindForCode } from './contract.js'
