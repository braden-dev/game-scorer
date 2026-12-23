import { cloudConfigured, supabase } from '../supabase.js'
import { generateLobbyCode } from './codes.js'
import {
  CONNECTION_STATES, LIVE_EVENTS, LOBBY_PHASES, normalizeLobbyCode, PUBLICATION_STATES, transportKindForCode,
} from './contract.js'
import { createCheckpointStore } from './checkpoint.js'
import { makeCommand, errorResult } from './protocol.js'
import { publishCompletedMatch } from './publication.js'
import { createLocalTransport } from './transports/local.js'
import { createSupabaseTransport } from './transports/supabase.js'
import { createWorkerTransport } from './transports/worker.js'

const { IDLE, CONNECTING, LIVE, CLOSED, ERROR } = CONNECTION_STATES
const emptyPublication = { state: PUBLICATION_STATES.IDLE, message: null, publishedGameId: null }

export function defaultTransportKind(options = {}) {
  const env = options.env ?? import.meta.env ?? {}
  if (options.transportKind) return options.transportKind
  if (env.VITE_LOBBY_DEFAULT === 'local') return 'local'
  if (env.VITE_LOBBY_DEFAULT === 'worker' && (options.workerUrl || env.VITE_LOBBY_WORKER_URL)) return 'worker'
  const configured = options.cloudConfigured ?? cloudConfigured
  if (options.supabase || (typeof configured === 'function' ? configured() : configured)) return 'supabase'
  return 'local'
}

function transportFor(kind, options) {
  if (options.transportFactory) return options.transportFactory(kind)
  const env = options.env ?? import.meta.env ?? {}
  if (kind === 'worker') return createWorkerTransport({
    ...options, workerUrl: options.workerUrl ?? env.VITE_LOBBY_WORKER_URL,
  })
  if (kind === 'supabase') return createSupabaseTransport({ ...options, supabase: options.supabase ?? supabase })
  if (kind === 'local') return createLocalTransport(options)
  throw new Error('Unknown lobby transport.')
}

function emptyView(kind) {
  return {
    status: IDLE, transportKind: kind, role: 'spectator', me: { memberId: '', seatId: null, name: '' },
    room: null, seats: [], spectators: 0, game: null, round: null, turn: null, virtual: null,
    publication: emptyPublication, lastError: null,
  }
}

function draftScope(view, seatId = view.me.seatId) {
  if (!view.round || !seatId) return null
  const { roomId, code, matchId } = view.room
  return { roomId, code, matchId, roundId: view.round.roundId, memberId: view.me.memberId, seatId }
}

// Only public room options cross the wire, even if the caller also provided
// transport dependencies, a React callback or an entire scorebook record.
function roomOptions(input, defaults) {
  const result = {}
  for (const key of ['gameId', 'settings', 'hostName', 'hostPersonId', 'scoringMode', 'hideUntilLock',
    'quiet', 'virtualDice', 'piggyback', 'publishToScorebook', 'name', 'personId', 'spectator', 'role', 'view']) {
    const value = input[key] ?? defaults[key]
    if (value !== undefined) result[key] = value
  }
  result.name ??= input.displayName ?? defaults.displayName
  result.hostPersonId ??= input.host?.id
  result.hostName ??= input.host?.name
  const players = input.players ?? input.seats ?? defaults.players
  if (players) result.players = players.map(({ id, name, personId, seatId }) => ({ id: id ?? personId, name, seatId }))
  return result
}

export function createLobbySession(initialOptions = {}) {
  let options = initialOptions
  // A tab opened by the host can inherit a copy of sessionStorage. TV links
  // must never reclaim the host's connection or overwrite its resume token.
  const participants = options.checkpoints ?? createCheckpointStore(options)
  const spectators = options.spectatorCheckpoints ?? createCheckpointStore({ ...options, spectatorStore: true })
  let checkpoints = participants
  const listeners = new Set()
  const events = new Set()
  let transport
  let resume
  let lastConnection
  let publishing
  let generation = 0
  let view

  function update(change) {
    view = { ...view, ...change }
    for (const listener of listeners) listener()
  }

  function onEvent(callback) {
    events.add(callback)
    return () => events.delete(callback)
  }

  function emit(event) {
    if (event.type === LIVE_EVENTS.TURN_TICK) update({ turn: event.payload })
    for (const listener of events) listener(event)
  }

  function saveDraft(entry, seatId) {
    const scope = draftScope(view, seatId)
    if (scope && entry && view.me.seatId === scope.seatId) checkpoints.saveDraft(scope, entry)
  }

  function acceptSnapshot(snapshot) {
    // The host can press Retry as soon as the error snapshot renders, before
    // the prior command's acknowledgement has finished flushing to all peers.
    if (view.publication.state === PUBLICATION_STATES.PENDING
      && snapshot.publication.state !== PUBLICATION_STATES.PENDING) publishing = null
    const old = draftScope(view)
    const scope = draftScope(snapshot)
    if (old && (old.roundId !== scope?.roundId || old.seatId !== scope?.seatId)) checkpoints.clearDraft(old)
    if (scope) {
      const draft = snapshot.round.drafts[scope.seatId]
      if (draft?.state === 'submitted') checkpoints.clearDraft(scope)
      else {
        const local = checkpoints.loadDraft(scope)
        if (draft && local) Object.assign(draft, { state: 'editing', entry: local })
      }
    }
    update({ ...snapshot, status: LIVE })
    if (view.role === 'host' && view.room.publishToScorebook && view.room.phase === LOBBY_PHASES.FINISHED
      && [PUBLICATION_STATES.IDLE, PUBLICATION_STATES.PENDING].includes(view.publication.state)) {
      queueMicrotask(() => { void publish() })
    }
  }

  async function open(mode, code, input = {}, force = false) {
    const normalized = normalizeLobbyCode(code)
    if ((mode === 'join' || code) && !normalized) {
      const error = 'Enter a six-character room code.'
      update({ lastError: error })
      return { ok: false, error, code: 'bad_code' }
    }
    if (!force && mode === 'join' && view.room?.code === normalized && view.status === LIVE) {
      return { ok: true, code: normalized, room: view.room, memberId: view.me.memberId }
    }
    const kind = mode === 'join' ? transportKindForCode(normalized) : input.transportKind ?? defaultTransportKind(options)
    if (normalized && transportKindForCode(normalized) !== kind) {
      const error = 'This code belongs to another lobby transport.'
      update({ lastError: error })
      return { ok: false, error, code: 'bad_code' }
    }
    const current = ++generation
    const prior = transport
    transport = null
    publishing = null
    update({ ...emptyView(kind), status: CONNECTING })
    const cancelled = { ok: false, code: 'closed', error: 'Connection interrupted.' }
    try {
      await prior?.close()
      if (current !== generation) return cancelled
      const inputOptions = roomOptions(input, options)
      if (mode === 'join' && input.resume !== false && inputOptions.spectator == null && !inputOptions.role
        && !participants.loadResume(normalized, input.roomId) && spectators.loadResume(normalized, input.roomId)) {
        inputOptions.spectator = true
      }
      const spectator = inputOptions.view === 'tv' || inputOptions.spectator || inputOptions.role === 'spectator'
      checkpoints = mode === 'join' && spectator ? spectators : participants
      for (let i = 0; i < 4; ++i) {
        const roomCode = normalized || generateLobbyCode(kind)
        resume = mode === 'join' && input.resume !== false ? checkpoints.loadResume(roomCode, input.roomId) : null
        const checkpoint = resume ? checkpoints.loadCheckpoint(roomCode, resume.roomId) : null
        lastConnection = { code: roomCode, input: inputOptions }
        const client = transportFor(kind, options)
        transport = client
        const active = () => current === generation && transport === client
        const result = await client.connect({
          mode, code: roomCode, options: lastConnection.input, resume, checkpoint,
          onResume(next) {
            if (!active()) return
            resume = next
            checkpoints.saveResume(next)
          },
          onCheckpoint(next) {
            if (!active()) return
            if (next) checkpoints.saveCheckpoint(next)
            else if (resume) checkpoints.clearCheckpoint(roomCode, resume.roomId)
          },
          onSnapshot(next) { if (active()) acceptSnapshot(next) },
          onStatus(status, message) {
            if (active() && (view.status !== status || message)) {
              update({ status, ...(message ? { lastError: message } : {}) })
            }
          },
          onEvent(event) { if (active()) emit(event) },
        })
        if (!active()) return cancelled
        if (result.ok) return result
        transport = null
        await client.close()
        if (current !== generation) return cancelled
        if (result.code === 'code_in_use' && !normalized && i < 3) continue
        if (resume && result.code === 'expired') checkpoints.clearResume(roomCode, resume.roomId)
        update({ status: ERROR, lastError: result.error })
        return result
      }
    } catch (error) {
      if (current !== generation) return cancelled
      const failed = transport
      transport = null
      update({ status: ERROR, lastError: error.message })
      await failed?.close().catch(() => {})
      return errorResult(error)
    }
  }

  async function send(type, payload = {}) {
    const current = generation
    let result
    try {
      if (!transport || view.status !== LIVE) throw new Error('Reconnect to the table before sending changes.')
      result = await transport.send(makeCommand(view, type, payload))
      if (!result) throw new Error('The table closed.')
    } catch (error) {
      result = errorResult(error)
    }
    if (current === generation) {
      const lastError = result.ok ? null : result.error
      if (lastError !== view.lastError) update({ lastError })
    }
    return result
  }

  function publish() {
    const { room, game, publication } = view
    if (view.role !== 'host' || !room?.publishToScorebook || room.phase !== LOBBY_PHASES.FINISHED) {
      return Promise.resolve({ ok: false, error: 'Only the host can save a completed match.' })
    }
    if (publication.publishedGameId === game.id) return Promise.resolve({ ok: true, ...publication })
    if (publishing?.gameId === game.id && publishing.updatedAt === game.updatedAt) return publishing.promise
    const current = generation
    const sameMatch = () => generation === current && view.room?.matchId === room.matchId
      && view.room.term === room.term && view.game.updatedAt === game.updatedAt
    const job = { gameId: game.id, updatedAt: game.updatedAt }
    publishing = job
    job.promise = Promise.resolve().then(async () => {
      if (publication.state !== PUBLICATION_STATES.PENDING) {
        const pending = await send('setPublication', { state: PUBLICATION_STATES.PENDING })
        if (!pending.ok) return pending
      }
      if (!sameMatch()) return { ok: false, error: 'Match changed.' }
      const result = await publishCompletedMatch(view, options.onPublishGame)
      if (!sameMatch()) return { ok: false, error: 'Match changed.' }
      const ack = await send('setPublication', result)
      return { ...ack, ...result, ok: ack.ok && result.state === PUBLICATION_STATES.PUBLISHED }
    }).finally(() => { if (publishing === job) publishing = null })
    return job.promise
  }

  async function disconnect(leave = false) {
    const client = transport
    if (leave && view.status === LIVE) await send('leave')
    if (client !== transport) return
    generation++
    transport = null
    if (leave) {
      const scope = draftScope(view)
      if (scope) checkpoints.clearDraft(scope)
      if (resume) checkpoints.clearResume(resume.code, resume.roomId)
      resume = null
      lastConnection = null
    }
    update({ ...emptyView(view.transportKind), status: CLOSED })
    await client?.close()
  }

  const actions = {
    createRoom: (input = {}) => open('create', input.code, input),
    joinRoom: (code, input) => open('join', code, input),
    claimSeat: (seatId) => send('claimSeat', { seatId }),
    addAndClaimSeat: (person) => send('addAndClaimSeat', { person }),
    releaseSeat: (seatId) => send('releaseSeat', { seatId }),
    setReady: (ready) => send('setReady', { ready }),
    reorderSeats: (seatIds) => send('reorderSeats', { seatIds }),
    setScoringMode: (mode) => send('setScoringMode', { mode }),
    setHideUntilLock: (hide) => send('setHideUntilLock', { hide }),
    setQuiet: (quiet) => send('setQuiet', { quiet }),
    setVirtualDice: (virtualDice) => send('setVirtualDice', { virtualDice }),
    setPiggyback: (piggyback) => send('setPiggyback', { piggyback }),
    updateSettings: (settings) => send('updateSettings', { settings }),
    start: () => send('start'),
    vfRoll: () => send('vfRoll'),
    vfPiggyback: () => send('vfPiggyback'),
    vfToggleDie: (index) => send('vfToggleDie', { index }),
    vfSelectDice: (indices) => send('vfSelectDice', { indices }),
    vfKeepAndRoll: () => send('vfKeepAndRoll'),
    vfBank: () => send('vfBank'),
    vfContinueFarkle: () => send('vfContinueFarkle'),
    setEditing: async (editing, entry) => {
      if (editing && entry) saveDraft(entry)
      await send('setEditing', { editing })
    },
    submitEntry: (seatId, entry) => {
      saveDraft(entry, seatId)
      return send('submitEntry', { seatId, entry })
    },
    withdrawEntry: (seatId) => send('withdrawEntry', { seatId }),
    commitRound: (entries) => send('commitRound', { entries }),
    lockRound: (substitutes) => send('lockRound', { substitutes }),
    cancelAutoLock: async () => { await send('cancelAutoLock') },
    correctRound: (roundId, entries, reason) => send('correctRound', { roundId, entries, reason }),
    finishGame: () => send('finishGame'),
    broadcastTurn: async (turnDraft) => { await send('broadcastTurn', turnDraft) },
    call: async (kind, seatId) => { await send('call', { kind, seatId }) },
    react: async (emoji, label) => { await send('react', { emoji, label }) },
    nudge: async (seatId) => { await send('nudge', { seatId }) },
    transferHost: (targetMemberId) => send('transferHost', { targetMemberId }),
    rematch: () => send('rematch'),
    retryPublication: publish,
    reconnect: async () => {
      if (lastConnection) await open('join', lastConnection.code, lastConnection.input, true)
    },
    leave: () => disconnect(true),
  }

  view = { ...emptyView(defaultTransportKind(options)), actions, onEvent }
  return {
    actions, onEvent, getSnapshot: () => view,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    setOptions(next) { options = next },
    hasResume: (code) => Boolean(participants.loadResume(code) || spectators.loadResume(code)),
    destroy: () => disconnect(false),
  }
}
