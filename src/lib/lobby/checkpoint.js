import { normalizeLobbyCode } from './contract.js'
import { isId, ROOM_TTL_MS } from './protocol.js'

function sessionStorage() {
  try { return globalThis.sessionStorage } catch { return null }
}

// Per-tab storage avoids handing host credentials to every same-origin guest tab.
export function createCheckpointStore({
  storage = sessionStorage(),
  origin = globalThis.location?.origin ?? 'local',
  base = import.meta.env?.BASE_URL ?? '/',
  spectatorStore = false,
  now = Date.now,
} = {}) {
  const namespace = spectatorStore ? 'gamescorer.lobby.v1.spectator' : 'gamescorer.lobby.v1'
  const prefix = [namespace, origin, base].map(encodeURIComponent).join(':')
  const memory = new Map()
  function key(code, ...parts) {
    return [prefix, normalizeLobbyCode(code), ...parts.map(encodeURIComponent)].join(':')
  }
  function write(id, value) {
    const raw = JSON.stringify({ value, expiresAt: now() + ROOM_TTL_MS })
    memory.set(id, raw)
    try { storage?.setItem(id, raw) } catch { /* Keep working when storage is full or blocked. */ }
  }
  function remove(id) {
    memory.delete(id)
    try { storage?.removeItem(id) } catch { /* Best effort. */ }
  }
  function read(id) {
    let raw = memory.get(id)
    if (!raw) {
      try { raw = storage?.getItem(id) } catch { return null }
    }
    if (!raw) return null
    try {
      const record = JSON.parse(raw)
      if (record.expiresAt > now()) return record.value
    } catch { /* Remove corrupt checkpoints rather than retrying indefinitely. */ }
    remove(id)
    return null
  }
  const draftKey = ({ code, roomId, memberId, matchId, roundId, seatId }) =>
    key(code, roomId, 'draft', memberId, matchId, roundId, seatId)

  return {
    saveResume(handle) {
      const code = normalizeLobbyCode(handle.code)
      if (!code || !isId(handle.roomId) || !isId(handle.memberId)) return
      write(key(code, handle.roomId, 'resume'), { ...handle, code })
      write(key(code, 'last'), handle.roomId)
    },
    loadResume(code, roomId = read(key(code, 'last'))) {
      const handle = roomId && read(key(code, roomId, 'resume'))
      return handle?.code === normalizeLobbyCode(code) && handle.roomId === roomId && isId(handle.memberId)
        ? handle : null
    },
    saveCheckpoint(checkpoint) {
      const { room } = checkpoint.state
      write(key(room.code, room.roomId, 'host'), checkpoint)
    },
    loadCheckpoint(code, roomId) {
      const checkpoint = read(key(code, roomId, 'host'))
      const room = checkpoint?.state?.room
      return room && room.roomId === roomId && room.code === normalizeLobbyCode(code) ? checkpoint : null
    },
    clearCheckpoint(code, roomId) { remove(key(code, roomId, 'host')) },
    clearResume(code, roomId) {
      if (read(key(code, 'last')) === roomId) remove(key(code, 'last'))
      remove(key(code, roomId, 'resume'))
      remove(key(code, roomId, 'host'))
    },
    saveDraft(scope, entry) { write(draftKey(scope), entry) },
    loadDraft(scope) { return read(draftKey(scope)) },
    clearDraft(scope) { remove(draftKey(scope)) },
  }
}
