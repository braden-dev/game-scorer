/**
 * Frozen shared contract between the multiplayer lobby engine (`src/lib/lobby/*`)
 * and the Live Table UI (`src/live/*`).
 *
 * Both Astra (engine / transports / Cloudflare Worker) and Opus (Live Table UI)
 * build against these exact constants, shapes, and event names so both lanes
 * integrate without friction.
 */

export const LOBBY_PROTOCOL_VERSION = 1

/** Unambiguous 32-char code alphabet (5 bits per symbol, no 0/O/1/I). */
export const LOBBY_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** First-character backend routing partition (pinned across client versions). */
export const LOBBY_PREFIX_SUPABASE = 'ABCDEFGHJKLMNPQR' // 16 symbols
export const LOBBY_PREFIX_WORKER = 'STUVWXYZ234567'     // 14 symbols
export const LOBBY_PREFIX_LOCAL = '89'                  //  2 symbols

export const LOBBY_PHASES = Object.freeze({
  WAITING: 'waiting',
  PLAYING: 'playing',
  FINISHED: 'finished',
})

export const SCORING_MODES = Object.freeze({
  SELF: 'self',
  HOST: 'host',
  OPEN: 'open',
})

export const CONNECTION_STATES = Object.freeze({
  IDLE: 'idle',
  CONNECTING: 'connecting',
  SYNCING: 'syncing',
  LIVE: 'live',
  RECONNECTING: 'reconnecting',
  OFFLINE: 'offline',
  CLOSED: 'closed',
  ERROR: 'error',
})

export const PUBLICATION_STATES = Object.freeze({
  IDLE: 'idle',
  LOCAL_ONLY: 'local_only',
  PENDING: 'pending',
  PUBLISHED: 'published',
  SCHEMA_UPDATE_NEEDED: 'schema_update_needed',
  CONFLICT: 'conflict',
})

export const LIVE_EVENTS = Object.freeze({
  REACTION: 'reaction',
  CALL: 'call',             // { kind: 'blitz' | 'out', seatId, memberId, playerName }
  ROUND_LOCKED: 'round-locked', // { roundIndex, roundId, rev, matchId }
  HOST_CHANGED: 'host-changed', // { hostMemberId, hostName, term }
  NUDGE: 'nudge',           // { targetSeatId, fromMemberId, playerName }
  TURN_TICK: 'turn-tick',   // { seatId, points, diceLeft, hotDice, status }
  SETTINGS_CHANGED: 'settings-changed',
  GAME_FINISHED: 'game-finished',
})

export const SUPPORTED_GAME_SLUGS = Object.freeze([
  'farkle',
  'dutch-blitz',
  'three-thirteen',
  'custom',
  'yacht',
])

export function normalizeLobbyCode(raw) {
  if (typeof raw !== 'string') return ''
  const stripped = raw.trim().toUpperCase().replace(/[\s·-]+/g, '')
  if (stripped.length !== 6) return ''
  for (const ch of stripped) {
    if (!LOBBY_CODE_ALPHABET.includes(ch)) return ''
  }
  return stripped
}

export function formatLobbyCode(code) {
  const clean = normalizeLobbyCode(code)
  if (!clean) return String(code || '').toUpperCase()
  return `${clean.slice(0, 3)}·${clean.slice(3, 6)}`
}

export function transportKindForCode(code) {
  const clean = normalizeLobbyCode(code)
  if (!clean) return null
  const first = clean[0]
  if (LOBBY_PREFIX_LOCAL.includes(first)) return 'local'
  if (LOBBY_PREFIX_WORKER.includes(first)) return 'worker'
  if (LOBBY_PREFIX_SUPABASE.includes(first)) return 'supabase'
  return null
}

export function defaultScoringModeForGame(gameId) {
  if (gameId === 'custom') return SCORING_MODES.HOST
  return SCORING_MODES.SELF
}

/**
 * Canonical Live Table view-model shape produced by `useLobby()` / `useLiveTable()`.
 *
 * @typedef {Object} LiveTableSeat
 * @property {string} seatId
 * @property {string} personId
 * @property {string} name
 * @property {number} order
 * @property {string|null} claimedBy       memberId currently owning this seat
 * @property {'here'|'idle'|'away'} presence
 * @property {boolean} ready
 *
 * @typedef {Object} LiveTableDraft
 * @property {'empty'|'editing'|'submitted'} state
 * @property {Object|null} [entry]         present if own seat, host, or hideUntilLock=false
 * @property {number} [entryRev]
 * @property {string|null} [submittedBy]
 *
 * @typedef {Object} LiveTableViewModel
 * @property {'idle'|'connecting'|'syncing'|'live'|'reconnecting'|'offline'|'closed'|'error'} status
 * @property {'supabase'|'worker'|'local'} transportKind
 * @property {'host'|'player'|'spectator'} role
 * @property {{ memberId: string, seatId: string|null, name: string }} me
 * @property {{
 *   roomId: string,
 *   code: string,
 *   matchId: string,
 *   phase: 'waiting'|'playing'|'finished',
 *   rev: number,
 *   term: number,
 *   gameId: string,
 *   settings: Object,
 *   scoringMode: 'self'|'host'|'open',
 *   hideUntilLock: boolean,
 *   quiet: boolean,
 *   hostMemberId: string,
 *   publishToScorebook: boolean,
 * }|null} room
 * @property {LiveTableSeat[]} seats
 * @property {number} spectators
 * @property {Object|null} game            Standard Game Scorer game object renderable by Scoreboard/evaluate/ScoreRace
 * @property {{ index: number, roundId: string|null, draftRev: number, drafts: Record<string, LiveTableDraft>, lockAt: number|null, conflict: string|null }|null} round
 * @property {{ seatId: string, points: number, diceLeft: number, hotDice: number, bustRisk: number|null, status: 'rolling'|'banked'|'farkled', rolls: Array }|null} turn
 * @property {{ state: string, message: string|null, publishedGameId: string|null }} publication
 * @property {string|null} lastError
 * @property {{
 *   createRoom: (options: Object) => Promise<Object>,
 *   joinRoom: (code: string, options?: Object) => Promise<Object>,
 *   claimSeat: (seatId: string) => Promise<Object>,
 *   addAndClaimSeat: (person: { id: string, name: string }) => Promise<Object>,
 *   releaseSeat: (seatId?: string) => Promise<Object>,
 *   setReady: (ready: boolean) => Promise<Object>,
 *   reorderSeats: (seatIds: string[]) => Promise<Object>,
 *   setScoringMode: (mode: string) => Promise<Object>,
 *   setHideUntilLock: (hide: boolean) => Promise<Object>,
 *   setQuiet: (quiet: boolean) => Promise<Object>,
 *   updateSettings: (settings: Object) => Promise<Object>,
 *   start: () => Promise<Object>,
 *   setEditing: (editing: boolean) => Promise<void>,
 *   submitEntry: (seatId: string, entry: Object) => Promise<Object>,
 *   withdrawEntry: (seatId: string) => Promise<Object>,
 *   commitRound: (entries: Object) => Promise<Object>,
 *   lockRound: (substitutes?: Object) => Promise<Object>,
 *   cancelAutoLock: () => Promise<void>,
 *   correctRound: (roundId: string, entries: Object, reason?: string) => Promise<Object>,
 *   finishGame: () => Promise<Object>,
 *   broadcastTurn: (turnDraft: Object) => Promise<void>,
 *   call: (kind: 'blitz'|'out', seatId?: string) => Promise<void>,
 *   react: (emoji: string, label?: string) => Promise<void>,
 *   nudge: (seatId: string) => Promise<void>,
 *   transferHost: (targetMemberId: string) => Promise<Object>,
 *   rematch: () => Promise<Object>,
 *   retryPublication: () => Promise<Object>,
 *   reconnect: () => Promise<void>,
 *   leave: () => Promise<void>,
 * }} actions
 * @property {(cb: (event: { type: string, payload: Object }) => void) => () => void} onEvent
 */

/**
 * Deterministic fixture session for UI development and unit tests before live
 * transport wiring.
 */
export function createFixtureLobbySession(overrides = {}) {
  const listeners = new Set()
  const noop = async () => ({ ok: true })
  const base = {
    status: CONNECTION_STATES.LIVE,
    transportKind: 'local',
    role: 'host',
    me: { memberId: 'mem_host', seatId: 'seat_1', name: 'Sam' },
    room: {
      roomId: 'rm_fixture_1',
      code: '8Q7M4P',
      matchId: 'match_fixture_1',
      phase: LOBBY_PHASES.WAITING,
      rev: 1,
      term: 1,
      gameId: 'farkle',
      settings: { target: 10000, opening: 500, straight: 1500, threePairs: 1500, twoTriplets: 2500, multiRule: 'fixed' },
      scoringMode: SCORING_MODES.SELF,
      hideUntilLock: true,
      quiet: false,
      virtualDice: false,
      piggyback: true,
      hostMemberId: 'mem_host',
      publishToScorebook: false,
    },
    seats: [
      { seatId: 'seat_1', personId: 'p_sam', name: 'Sam', order: 0, claimedBy: 'mem_host', presence: 'here', ready: true },
      { seatId: 'seat_2', personId: 'p_jo', name: 'Jo', order: 1, claimedBy: 'mem_jo', presence: 'here', ready: true },
      { seatId: 'seat_3', personId: 'p_lee', name: 'Lee', order: 2, claimedBy: null, presence: 'away', ready: false },
    ],
    spectators: 0,
    game: {
      id: 'g_lobby_match_fixture_1',
      gameId: 'farkle',
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
      players: [
        { id: 'p_sam', name: 'Sam' },
        { id: 'p_jo', name: 'Jo' },
        { id: 'p_lee', name: 'Lee' },
      ],
      settings: { target: 10000, opening: 500, straight: 1500, threePairs: 1500, twoTriplets: 2500, multiRule: 'fixed' },
      rounds: [],
      finishedAt: null,
    },
    round: null,
    turn: null,
    virtual: null,
    publication: { state: PUBLICATION_STATES.LOCAL_ONLY, message: null, publishedGameId: null },
    lastError: null,
    actions: {
      createRoom: noop,
      joinRoom: noop,
      claimSeat: noop,
      addAndClaimSeat: noop,
      releaseSeat: noop,
      setReady: noop,
      reorderSeats: noop,
      setScoringMode: noop,
      setHideUntilLock: noop,
      setQuiet: noop,
      setVirtualDice: noop,
      setPiggyback: noop,
      updateSettings: noop,
      start: noop,
      vfRoll: noop,
      vfPiggyback: noop,
      vfToggleDie: noop,
      vfSelectDice: noop,
      vfKeepAndRoll: noop,
      vfBank: noop,
      vfContinueFarkle: noop,
      setEditing: noop,
      submitEntry: noop,
      withdrawEntry: noop,
      commitRound: noop,
      lockRound: noop,
      cancelAutoLock: noop,
      correctRound: noop,
      finishGame: noop,
      broadcastTurn: noop,
      call: noop,
      react: noop,
      nudge: noop,
      transferHost: noop,
      rematch: noop,
      retryPublication: noop,
      reconnect: noop,
      leave: noop,
    },
    onEvent(cb) {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    emitTestEvent(type, payload) {
      for (const cb of listeners) cb({ type, payload })
    },
  }
  return { ...base, ...overrides }
}
