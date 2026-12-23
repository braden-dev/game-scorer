import { LOBBY_PROTOCOL_VERSION } from './contract.js'
import { randomId } from './codes.js'

export const MAX_MEMBERS = 48
export const MAX_COMMAND_BYTES = 32 * 1024
export const MAX_ROOM_BYTES = 512 * 1024
export const AUTO_LOCK_MS = 4000
export const ROOM_TTL_MS = 24 * 60 * 60 * 1000
export const HOST_GRACE_MS = 45 * 1000

const ROUND_ACTIONS = new Set([
  'setEditing', 'submitEntry', 'withdrawEntry', 'commitRound', 'lockRound',
  'cancelAutoLock', 'broadcastTurn', 'call', 'nudge',
])
const PUBLIC_ACTIONS = new Set([
  ...ROUND_ACTIONS, 'claimSeat', 'addAndClaimSeat', 'releaseSeat', 'setReady', 'reorderSeats',
  'setScoringMode', 'setHideUntilLock', 'setQuiet', 'setVirtualDice', 'setPiggyback',
  'updateSettings', 'start', 'correctRound', 'finishGame', 'rematch', 'transferHost',
  'react', 'setPublication', 'leave',
  'vfRoll', 'vfPiggyback', 'vfToggleDie', 'vfSelectDice', 'vfKeepAndRoll', 'vfBank', 'vfContinueFarkle',
])
const EPHEMERAL_ACTIONS = new Set(['broadcastTurn', 'call', 'react', 'nudge'])

export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function isId(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value)
    && !Object.hasOwn(Object.prototype, value) && value !== 'prototype'
}

export function requireValid(condition, message, code = 'invalid') {
  if (!condition) throw Object.assign(new Error(message), { code })
}

export function errorResult(error) {
  return { ok: false, code: error?.code ?? 'invalid', error: error?.message ?? 'Invalid lobby request.' }
}

export function byteSize(value) {
  return new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value)).length
}

// The actor is always taken from the authenticated transport, never from this envelope.
export function makeCommand(view, type, payload = {}, id = randomId('cmd')) {
  const { room, round } = view
  return {
    v: LOBBY_PROTOCOL_VERSION, id, type, payload,
    roomId: room.roomId, matchId: room.matchId, term: room.term,
    roundId: round?.roundId ?? null, rev: room.rev,
    entryRev: round?.drafts?.[payload.seatId]?.entryRev ?? 0,
  }
}

export function validateCommand(state, command) {
  requireValid(isRecord(command) && command.v === LOBBY_PROTOCOL_VERSION
    && isId(command.id) && PUBLIC_ACTIONS.has(command.type) && isRecord(command.payload),
  'Malformed lobby command.', 'protocol')
  requireValid(byteSize(command) <= MAX_COMMAND_BYTES, 'That request is too large.')
  const { room, round } = state
  requireValid(command.roomId === room.roomId && command.matchId === room.matchId && command.term === room.term,
    'The room, match or host changed. Refresh this table.', 'stale')
  if (ROUND_ACTIONS.has(command.type)) {
    requireValid(round && round.roundId === command.roundId, 'That round is no longer open.', 'stale')
  }
  if (command.type === 'submitEntry' || command.type === 'withdrawEntry') {
    const current = round.drafts[command.payload.seatId]?.entryRev ?? 0
    requireValid(current === command.entryRev, 'This entry changed on another device.', 'stale')
  }
  if (command.type === 'correctRound' || command.type === 'setPublication') {
    requireValid(room.rev === command.rev, 'The game changed. Review the latest scores.', 'stale')
  }
}

export function ephemeralAction(type) {
  return EPHEMERAL_ACTIONS.has(type)
}

export function isNewerOrEqual(current, incoming) {
  return !current || (current.roomId === incoming.roomId && (incoming.term > current.term
    || (incoming.term === current.term && incoming.rev >= current.rev)))
}

/**
 * @typedef {Object} LobbyTransport
 * @property {(params: Object) => Promise<Object>} connect Creates or joins and resolves after the first snapshot.
 * @property {(command: Object) => Promise<Object>} send Resolves with the authority's acknowledgement.
 * @property {() => Promise<void>} close Disconnects without implicitly releasing a seat.
 *
 * connect receives { mode, code, options, resume, checkpoint, onSnapshot, onStatus,
 * onEvent, onResume, onCheckpoint }. onSnapshot is always a member-specific view.
 */

export function createAcknowledgements(timeoutMs = 8000) {
  const pending = new Map()
  function settle(id, result) {
    const request = pending.get(id)
    if (!request) return
    clearTimeout(request.timer)
    pending.delete(id)
    request.resolve(result)
  }
  return {
    wait(id, send) {
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          settle(id, { ok: false, code: 'timeout', error: 'No response from the table. Reconnect and check the scores.' })
        }, timeoutMs)
        pending.set(id, { resolve, timer })
        Promise.resolve().then(send).catch((error) => settle(id, errorResult(error)))
      })
    },
    settle,
    clear() {
      for (const id of pending.keys()) settle(id, { ok: false, code: 'closed', error: 'The table disconnected.' })
    },
  }
}

export function acknowledgement(command, result) {
  return result.ok
    ? { id: command.id, ok: true, rev: result.state.room.rev }
    : { id: command.id, ok: false, code: result.code, error: result.error }
}
