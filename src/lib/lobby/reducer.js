import { evaluate, getGameRules, normalizeGameSettings, validGameSettings, YACHT_CATEGORIES } from '../../games/rules/index.js'
import {
  applyRollToTurn,
  commitVirtualTurn,
  createPiggybackTurn,
  createTurnState,
  createVirtualFarkleGame,
  getPiggybackEligibility,
  lockSelectedDice,
  toggleTurnDie,
} from '../../games/virtualFarkleEngine.js'
import {
  defaultScoringModeForGame, LIVE_EVENTS, LOBBY_PHASES, normalizeLobbyCode, PUBLICATION_STATES, SCORING_MODES,
} from './contract.js'
import {
  AUTO_LOCK_MS, byteSize, ephemeralAction, errorResult, isId, isRecord, MAX_MEMBERS, MAX_ROOM_BYTES,
  requireValid as check, validateCommand,
} from './protocol.js'

const { WAITING, PLAYING, FINISHED } = LOBBY_PHASES
const { SELF, HOST, OPEN } = SCORING_MODES
const conflictMessage = 'Two players claimed first out. Withdraw or change one entry before locking this round.'

function text(value, max, label) {
  check(typeof value === 'string' && value.trim() && [...value.trim()].length <= max, `Invalid ${label}.`)
  return value.trim()
}

function boolean(value) {
  check(typeof value === 'boolean', 'Expected a switch setting.')
  return value
}

function mode(value) {
  check(Object.values(SCORING_MODES).includes(value), 'Unknown scoring mode.')
  return value
}

function houseRules(gameId, settings) {
  const defaults = getGameRules(gameId)?.defaultSettings
  check(defaults && validGameSettings(gameId, settings), 'Invalid game or house rules.')
  check(Object.keys(settings).every((key) => Object.hasOwn(defaults, key)), 'Unknown house rule.')
  const rules = normalizeGameSettings(gameId, settings)
  for (const [key, value] of Object.entries(rules)) {
    if (typeof value === 'string') text(value, 80, key)
    if (typeof value === 'number') {
      check(Number.isSafeInteger(value) && Math.abs(value) <= 1e9, 'Invalid numeric house rule.')
      if (key !== 'firstOutBonus' && key !== 'target') check(value >= 0, 'House rule cannot be negative.')
    }
  }
  if (gameId === 'custom') {
    check(['manual', 'target', 'rounds'].includes(rules.endBy) && ['high', 'low'].includes(rules.winBy),
      'Unknown finish or win rule.')
  }
  if (gameId === 'farkle') check(['double', 'fixed'].includes(rules.multiRule), 'Unknown dice rule.')
  if (gameId === 'three-thirteen') check(['ten', 'rank'].includes(rules.faceValue) && rules.rounds <= 11, 'Invalid 3-13 rules.')
  if (rules.rounds !== undefined) check(rules.rounds > 0, 'Enter at least one round.')
  return rules
}

function makeSeat(person, order, claimedBy = null) {
  const personId = person?.personId ?? person?.id
  check(isId(personId), 'Invalid player id.')
  const seatId = person.seatId ?? `seat_${order + 1}`
  check(isId(seatId), 'Invalid seat id.')
  return {
    seatId, personId, name: text(person.name, 80, 'player name'), order, claimedBy,
    ready: false, presence: claimedBy ? 'here' : 'away',
  }
}

function updatePlayers(state) {
  const { seats, game } = state
  const rules = getGameRules(game.gameId)
  check(seats.length <= rules.maxPlayers, `This game allows ${rules.maxPlayers} players.`)
  check(new Set(seats.map((seat) => seat.personId)).size === seats.length, 'Player already at this table.')
  check(new Set(seats.map((seat) => seat.seatId)).size === seats.length, 'Duplicate seat.')
  game.players = seats.map(({ personId: id, name }) => ({ id, name }))
}

function publicationFor(room) {
  return {
    state: room.publishToScorebook ? PUBLICATION_STATES.IDLE : PUBLICATION_STATES.LOCAL_ONLY,
    message: null, publishedGameId: null,
  }
}

function newGame(room, now) {
  return {
    id: 'g_lobby_' + room.matchId, gameId: room.gameId, createdAt: now, updatedAt: now,
    players: [], settings: { ...room.settings }, rounds: [], finishedAt: null,
  }
}

// Clocks, entropy and authenticated actor ids enter through the transport.
export function createLobbyState(options) {
  const { roomId, hostMemberId, gameId, now = 0 } = options
  const code = normalizeLobbyCode(options.code)
  check(code && isId(roomId) && isId(hostMemberId), 'Invalid room identity.')
  const virtualDice = gameId === 'farkle' ? boolean(options.virtualDice ?? false) : false
  const piggyback = boolean(options.piggyback ?? true)
  const room = {
    roomId, code, matchId: options.matchId ?? `match_${roomId}_1`,
    phase: WAITING, rev: 1, term: 1, gameId, settings: houseRules(gameId, options.settings ?? {}),
    scoringMode: mode(options.scoringMode ?? defaultScoringModeForGame(gameId)),
    hideUntilLock: boolean(options.hideUntilLock ?? true), quiet: boolean(options.quiet ?? false),
    virtualDice, piggyback,
    hostMemberId, publishToScorebook: boolean(options.publishToScorebook ?? false),
  }
  check(isId(room.matchId), 'Invalid match id.')
  const players = options.players ?? options.seats ?? []
  check(Array.isArray(players), 'Expected a list of players.')
  const hostPersonId = options.hostPersonId ?? options.personId ?? options.host?.id
  const seats = players.map((person, index) => makeSeat(person, index,
    hostPersonId && (person?.personId ?? person?.id) === hostPersonId ? hostMemberId : null))
  const name = text(options.hostName ?? options.name ?? options.host?.name
    ?? seats.find((seat) => seat.claimedBy)?.name ?? 'Host', 80, 'host name')
  const state = {
    room, seats, game: newGame(room, now), round: null, turn: null, virtual: null, publication: publicationFor(room),
    members: [{ memberId: hostMemberId, name, spectator: false, presence: 'here' }],
    matchNumber: 1, recent: [],
  }
  updatePlayers(state)
  return state
}

function memberFor(state, memberId) {
  const member = state.members.find((item) => item.memberId === memberId)
  check(member, 'Join this table first.', 'forbidden')
  return member
}

function seatFor(state, seatId) {
  const seat = state.seats.find((item) => item.seatId === seatId)
  check(seat, 'Select an existing seat.')
  return seat
}

function ownSeat(state, memberId) {
  return state.seats.find((seat) => seat.claimedBy === memberId)
}

export function joinLobby(state, { memberId, name = 'Guest', spectator = false }) {
  check(isId(memberId) && !state.members.some((item) => item.memberId === memberId), 'Invalid or duplicate member id.')
  check(state.members.length < MAX_MEMBERS, 'This room is full.', 'full')
  const member = { memberId, name: text(name, 80, 'name'), spectator: boolean(spectator), presence: 'here' }
  return { ...state, room: { ...state.room, rev: state.room.rev + 1 }, members: [...state.members, member] }
}

export function setMemberPresence(state, memberId, presence) {
  check(['here', 'idle', 'away'].includes(presence), 'Invalid presence.')
  if (memberFor(state, memberId).presence === presence) return state
  const next = structuredClone(state)
  memberFor(next, memberId).presence = presence
  const seat = ownSeat(next, memberId)
  if (seat) {
    seat.presence = presence
    if (presence === 'away' && next.round?.drafts[seat.seatId]?.state === 'editing') {
      next.round.drafts[seat.seatId].state = 'empty'
      next.round.draftRev++
    }
  }
  next.room.rev++
  return next
}

export function snapshotForMember(state, memberId) {
  const { room, game, seats, round, turn, virtual = null, publication } = state
  const member = memberFor(state, memberId)
  const host = memberId === room.hostMemberId
  const mine = ownSeat(state, memberId)
  const view = structuredClone({
    role: host ? 'host' : member.spectator ? 'spectator' : 'player',
    me: { memberId, seatId: mine?.seatId ?? null, name: member.name },
    room, game, seats, round, turn, virtual, publication,
    spectators: state.members.filter((item) => item.spectator && item.presence !== 'away').length,
  })
  if (view.round && room.hideUntilLock && !host) {
    for (const [id, draft] of Object.entries(view.round.drafts)) {
      if (id !== mine?.seatId) delete draft.entry
    }
  }
  return view
}

function nextRound(state) {
  const index = state.game.rounds.length
  return {
    index, roundId: `r_${state.room.matchId}_${index + 1}`, draftRev: 0, lockAt: null, conflict: null,
    drafts: Object.fromEntries(state.seats.map(({ seatId }) => [seatId, {
      state: 'empty', entryRev: 0, submittedBy: null, entry: null,
    }])),
  }
}

function checkNumber(value, negative = false) {
  const score = typeof value === 'string' && /^-?\d{1,10}$/.test(value) ? Number(value) : value
  check(Number.isSafeInteger(score) && Math.abs(score) <= 1e9 && (negative || score >= 0), 'Enter a valid score.')
}

function validateEntry(game, personId, entry, exceptRoundId) {
  check(isRecord(entry), 'An entry is required for every seat.')
  const { gameId, settings } = game
  const fields = getGameRules(gameId).blankEntry()
  const result = { ...fields }
  for (const key of Object.keys(fields)) {
    if (Object.hasOwn(entry, key)) result[key] = entry[key]
    if (typeof fields[key] === 'boolean') boolean(result[key])
  }
  switch (gameId) {
    case 'three-thirteen':
      if (result.first) result.out = true
      if (result.out) result.points = '0'
      checkNumber(result.points)
      break
    case 'dutch-blitz':
      if (result.blitzed) result.blitz = '0'
      checkNumber(result.dutch)
      checkNumber(result.blitz)
      break
    case 'custom':
      checkNumber(result.score, settings.allowNegative)
      check(typeof result.note === 'string' && result.note.length <= 500, 'Keep notes under 500 characters.')
      break
    case 'yacht':
      check(YACHT_CATEGORIES.includes(result.category), 'Choose a Yacht category.')
      check(!game.rounds.some((round) => round.id !== exceptRoundId
        && round.entries[personId]?.category === result.category), 'That category is already scored.')
      check(Array.isArray(result.dice) && [0, 5].includes(result.dice.length)
        && result.dice.every((n) => Number.isInteger(n) && n >= 1 && n <= 6), 'Expected five dice.')
      if (result.scratched) result.score = '0'
      if (result.score !== '' || result.dice.length === 0) checkNumber(result.score)
      break
    default:
      checkNumber(result.score)
  }
  return structuredClone(result)
}

function hasFirstOutConflict(game, entries) {
  return game.gameId === 'three-thirteen' && entries.filter((entry) => entry?.first).length > 1
}

function updateDrafts(state, now) {
  const { round, game } = state
  const drafts = Object.values(round.drafts)
  round.draftRev++
  round.conflict = hasFirstOutConflict(game, drafts.map((draft) => draft.entry)) ? conflictMessage : null
  round.lockAt = !round.conflict && drafts.every((draft) => draft.state === 'submitted')
    ? now + AUTO_LOCK_MS : null
}

function collectEntries(state, input, { lock = false, correction } = {}) {
  check(isRecord(input), 'Enter scores by player or seat.')
  const used = new Set()
  const entries = {}
  for (const { personId, seatId, name } of state.seats) {
    const key = Object.hasOwn(input, personId) ? personId : Object.hasOwn(input, seatId) ? seatId : null
    if (key) {
      check(!used.has(key), 'Ambiguous player and seat ids.')
      used.add(key)
    }
    const draft = lock && state.round.drafts[seatId]
    check(!(key && draft?.state === 'submitted'), 'Withdraw the submitted score before substituting it.')
    const entry = key ? input[key] : draft?.entry ?? correction?.entries[personId]
    check(entry, `Waiting for ${name}. Enter an explicit substitute score to lock.`, 'incomplete')
    entries[personId] = validateEntry(state.game, personId, entry, correction?.id)
  }
  check(used.size === Object.keys(input).length, 'Unknown or duplicate seat in scores.')
  check(!hasFirstOutConflict(state.game, Object.values(entries)), conflictMessage, 'first_out_conflict')
  return entries
}

function evaluateMatch(state, now, events) {
  const { game, room } = state
  const wasFinished = room.phase === FINISHED
  game.updatedAt = Math.max(now, game.updatedAt + 1)
  const { standings, status } = evaluate(game)
  if (status.finished) {
    game.finishedAt ??= game.updatedAt
    room.phase = FINISHED
    state.turn = null
    state.round = null
    if (!wasFinished) events.push({
      type: LIVE_EVENTS.GAME_FINISHED,
      payload: { matchId: room.matchId, winnerId: status.winnerId, standings },
    })
  } else {
    room.phase = PLAYING
    game.finishedAt = null
    state.round ??= nextRound(state)
  }
}

function commitRound(state, entries, now, events) {
  const { game, room, round } = state
  game.rounds.push({ id: round.roundId, entries, updatedAt: now })
  state.turn = null
  state.round = null
  events.push({
    type: LIVE_EVENTS.ROUND_LOCKED,
    payload: { roundIndex: round.index, roundId: round.roundId, rev: room.rev, matchId: room.matchId },
  })
  evaluateMatch(state, now, events)
}

function requireHost(state, memberId) {
  check(state.room.hostMemberId === memberId, 'Only the host can do that.', 'forbidden')
}

function requireOwner(seat, memberId) {
  check(seat?.claimedBy === memberId, 'Only the player in this seat can do that.', 'forbidden')
}

function ephemeral(state, member, type, payload) {
  const { room } = state
  const memberId = member.memberId
  const mine = ownSeat(state, memberId)
  const playerName = mine?.name ?? member.name
  if (type === 'react') {
    const emoji = text(payload.emoji, 24, 'reaction')
    const label = payload.label ? text(payload.label, 80, 'label') : ''
    return { type: LIVE_EVENTS.REACTION, payload: { memberId, seatId: mine?.seatId ?? null, playerName, emoji, label } }
  }
  check(!member.spectator, 'Spectators can only watch or react.', 'forbidden')
  if (type === 'nudge') {
    const target = seatFor(state, payload.seatId)
    return { type: LIVE_EVENTS.NUDGE, payload: { targetSeatId: target.seatId, fromMemberId: memberId, playerName } }
  }
  const seat = seatFor(state, payload.seatId ?? mine?.seatId)
  if (room.hostMemberId !== memberId) requireOwner(seat, memberId)
  const { seatId } = seat
  if (type === 'call') {
    const { kind } = payload
    check(kind === 'blitz' || kind === 'out', 'Unknown call.')
    return { type: LIVE_EVENTS.CALL, payload: { kind, seatId, memberId, playerName: seat.name } }
  }
  check(room.gameId === 'farkle', 'Turn broadcasts are only available for Farkle.')
  const { points = 0, diceLeft = 6, hotDice = 0, bustRisk = null, status = 'rolling', rolls = [] } = payload
  check(Number.isSafeInteger(points) && points >= 0 && Number.isInteger(diceLeft) && diceLeft >= 0 && diceLeft <= 6
    && Number.isSafeInteger(hotDice) && hotDice >= 0 && (bustRisk === null || Number.isFinite(bustRisk))
    && ['rolling', 'banked', 'farkled'].includes(status) && Array.isArray(rolls) && rolls.length <= 100,
  'Invalid Farkle turn.')
  return {
    type: LIVE_EVENTS.TURN_TICK,
    payload: { seatId, points, diceLeft, hotDice, bustRisk, status, rolls: structuredClone(rolls) },
  }
}

function transfer(state, targetMemberId) {
  const target = memberFor(state, targetMemberId)
  check(!target.spectator && target.presence !== 'away' && target.memberId !== state.room.hostMemberId,
    'Choose another connected player as host.')
  state.room.hostMemberId = targetMemberId
  state.room.term++
  if (state.publication.state === PUBLICATION_STATES.PENDING) state.publication = publicationFor(state.room)
  return {
    type: LIVE_EVENTS.HOST_CHANGED,
    payload: { hostMemberId: targetMemberId, hostName: target.name, term: state.room.term },
  }
}

export function promoteAfterGrace(state) {
  const host = memberFor(state, state.room.hostMemberId)
  const target = state.members.find((item) => item.presence === 'here' && !item.spectator)
  if (host.presence !== 'away' || !target) return { state, events: [] }
  const next = structuredClone(state)
  next.room.rev++
  return { state: next, events: [transfer(next, target.memberId)] }
}

function requireVirtualTurnActor(state, memberId) {
  const { room, seats, virtual } = state
  check(room.virtualDice && room.gameId === 'farkle' && virtual, 'Virtual dice are not active for this room.')
  check(room.phase === PLAYING && !virtual.game.finished, 'This game has finished.')
  const activePlayer = virtual.game.players[virtual.game.currentPlayerIndex]
  const activeSeat = seats.find((seat) => seat.personId === activePlayer?.id)
  const host = room.hostMemberId === memberId
  const mine = ownSeat(state, memberId)
  const ownsActive = Boolean(activeSeat && activeSeat.claimedBy === memberId)
  const hostCanCover = host && (!activeSeat?.claimedBy || activeSeat.presence === 'away')
  const openCanAct = room.scoringMode === OPEN && Boolean(mine)
  check(ownsActive || hostCanCover || openCanAct,
    `Wait for ${activePlayer?.name || 'the current player'} to finish their turn.`, 'forbidden')
  return { activePlayer, activeSeat }
}

function syncVirtualGameToLobby(state, now, events) {
  const vGame = state.virtual.game
  state.game.updatedAt = Math.max(now, state.game.updatedAt + 1)
  state.game.rounds = vGame.rounds.map((r, index) => ({
    id: `r_${state.room.matchId}_${index + 1}`,
    entries: structuredClone(r.entries),
    updatedAt: r.updatedAt || now,
  }))
  if (vGame.finished) {
    state.game.finishedAt ??= state.game.updatedAt
    state.room.phase = FINISHED
    state.turn = null
    state.round = null
    const standings = [...vGame.players]
      .sort((a, b) => b.total - a.total)
      .map((p, i) => ({ id: p.id, name: p.name, total: p.total, rank: i + 1 }))
    events.push({
      type: LIVE_EVENTS.GAME_FINISHED,
      payload: {
        matchId: state.room.matchId,
        winnerId: vGame.winnerIds[0] ?? standings[0]?.id ?? null,
        standings,
      },
    })
  }
}

function transition(state, command, memberId, now, events, rng) {
  const { room, game, round, seats } = state
  const { type, payload } = command
  const member = memberFor(state, memberId)
  const mine = ownSeat(state, memberId)
  const host = room.hostMemberId === memberId
  const waiting = () => check(room.phase === WAITING, 'Seat setup is closed for this match.')
  const playable = () => check(room.phase !== FINISHED, 'This game has finished.')
  const settingsChanged = () => events.push({
    type: LIVE_EVENTS.SETTINGS_CHANGED,
    payload: {
      settings: room.settings, scoringMode: room.scoringMode, hideUntilLock: room.hideUntilLock,
      quiet: room.quiet, virtualDice: room.virtualDice, piggyback: room.piggyback,
    },
  })
  check(!member.spectator || type === 'leave', 'Spectators cannot change a game.', 'forbidden')
  switch (type) {
    case 'claimSeat': {
      playable()
      const seat = seatFor(state, payload.seatId)
      check(!mine || mine === seat, 'Release your current seat first.')
      check(!seat.claimedBy || seat.claimedBy === memberId, 'That seat is already taken.', 'claimed')
      seat.claimedBy = memberId
      seat.presence = member.presence
      break
    }
    case 'addAndClaimSeat': {
      waiting()
      check(!mine, 'Release your current seat first.')
      seats.push(makeSeat({ id: payload.person?.id, name: payload.person?.name }, seats.length, memberId))
      updatePlayers(state)
      break
    }
    case 'releaseSeat':
    case 'leave': {
      if (type === 'leave' && host) {
        const target = state.members.find((item) => item.memberId !== memberId && !item.spectator && item.presence !== 'away')
        check(target, 'Transfer hosting or close this room first.')
        events.push(transfer(state, target.memberId))
      }
      const seat = type === 'leave' ? mine : seatFor(state, payload.seatId ?? mine?.seatId)
      if (seat) {
        if (!host) requireOwner(seat, memberId)
        if (round && round.drafts[seat.seatId].state === 'editing') {
          round.drafts[seat.seatId].state = 'empty'
          round.draftRev++
        }
        Object.assign(seat, { claimedBy: null, presence: 'away', ready: false })
      }
      if (type === 'leave') state.members = state.members.filter((item) => item !== member)
      break
    }
    case 'setReady':
      waiting()
      requireOwner(mine, memberId)
      mine.ready = boolean(payload.ready)
      break
    case 'reorderSeats': {
      requireHost(state, memberId)
      waiting()
      const { seatIds } = payload
      check(Array.isArray(seatIds) && seatIds.length === seats.length
        && new Set(seatIds).size === seats.length, 'List each seat exactly once.')
      state.seats = seatIds.map((id, order) => ({ ...seatFor(state, id), order }))
      updatePlayers(state)
      break
    }
    case 'setScoringMode':
      requireHost(state, memberId)
      playable()
      check(!round || Object.values(round.drafts).every((draft) => draft.state === 'empty'),
        'Withdraw current entries before changing the scoring mode.')
      room.scoringMode = mode(payload.mode)
      settingsChanged()
      break
    case 'setHideUntilLock':
      requireHost(state, memberId)
      room.hideUntilLock = boolean(payload.hide)
      settingsChanged()
      break
    case 'setQuiet':
      requireHost(state, memberId)
      room.quiet = boolean(payload.quiet)
      settingsChanged()
      break
    case 'setVirtualDice':
      requireHost(state, memberId)
      waiting()
      check(room.gameId === 'farkle', 'Virtual 3D dice are only available for Farkle.')
      room.virtualDice = boolean(payload.virtualDice)
      settingsChanged()
      break
    case 'setPiggyback':
      requireHost(state, memberId)
      waiting()
      check(room.gameId === 'farkle', 'Piggybacking is only available for Farkle.')
      room.piggyback = boolean(payload.piggyback)
      settingsChanged()
      break
    case 'updateSettings':
      requireHost(state, memberId)
      playable()
      check(isRecord(payload.settings), 'Enter house rules.')
      room.settings = houseRules(room.gameId, { ...room.settings, ...payload.settings })
      game.settings = { ...room.settings }
      if (state.virtual?.game) {
        state.virtual.game.settings = { ...room.settings, piggyback: room.piggyback !== false }
      }
      settingsChanged()
      if (room.phase === PLAYING && !room.virtualDice) evaluateMatch(state, now, events)
      break
    case 'start': {
      requireHost(state, memberId)
      waiting()
      const def = getGameRules(room.gameId)
      check(seats.length >= def.minPlayers, `This game needs at least ${def.minPlayers} players.`)
      room.phase = PLAYING
      game.createdAt = game.updatedAt = now
      if (room.virtualDice && room.gameId === 'farkle') {
        const orderedPlayers = [...seats]
          .sort((a, b) => a.order - b.order)
          .map((seat) => ({ id: seat.personId, name: seat.name, isBot: false }))
        state.round = null
        state.virtual = {
          game: createVirtualFarkleGame({
            players: orderedPlayers,
            settings: { ...room.settings, piggyback: room.piggyback !== false },
          }),
          turn: createTurnState(),
          rollSeq: 0,
          moment: null,
        }
      } else {
        state.virtual = null
        state.round = nextRound(state)
      }
      break
    }
    case 'vfRoll': {
      requireVirtualTurnActor(state, memberId)
      const v = state.virtual
      check(v.turn.phase === 'ready', 'Select scoring dice or end the current roll first.')
      v.turn = applyRollToTurn(v.turn, v.game.settings, rng)
      v.rollSeq = (v.rollSeq || 0) + 1
      v.moment = v.turn.phase === 'farkled'
        ? { kind: 'farkle', label: 'Farkle!', sub: v.turn.turnPoints ? `−${v.turn.turnPoints.toLocaleString()} lost` : null, seq: v.rollSeq }
        : null
      break
    }
    case 'vfPiggyback': {
      requireVirtualTurnActor(state, memberId)
      const v = state.virtual
      check(v.turn.phase === 'ready' && v.turn.rollNumber === 0 && !v.turn.piggyback, 'You can only piggyback at the start of your turn.')
      const eligibility = getPiggybackEligibility(v.game)
      check(eligibility.eligible && eligibility.offer, 'Piggybacking is not available right now.')
      const piggyTurn = createPiggybackTurn(eligibility.offer)
      v.turn = applyRollToTurn(piggyTurn, v.game.settings, rng)
      v.rollSeq = (v.rollSeq || 0) + 1
      v.moment = v.turn.phase === 'farkled'
        ? { kind: 'farkle', label: 'Farkle!', sub: `−${piggyTurn.turnPoints.toLocaleString()} lost`, seq: v.rollSeq }
        : null
      break
    }
    case 'vfToggleDie': {
      requireVirtualTurnActor(state, memberId)
      const v = state.virtual
      check(v.turn.phase === 'rolled', 'Roll the dice before selecting.')
      const index = payload.index
      check(Number.isInteger(index) && index >= 0 && index < v.turn.rolled.length, 'Invalid die index.')
      v.turn = toggleTurnDie(v.turn, index)
      break
    }
    case 'vfSelectDice': {
      requireVirtualTurnActor(state, memberId)
      const v = state.virtual
      check(v.turn.phase === 'rolled', 'Roll the dice before selecting.')
      const indices = payload.indices
      check(Array.isArray(indices) && indices.length <= v.turn.rolled.length, 'Invalid dice selection.')
      const clean = [...new Set(indices)].filter((i) => Number.isInteger(i) && i >= 0 && i < v.turn.rolled.length).sort((a, b) => a - b)
      v.turn = { ...v.turn, selected: clean }
      break
    }
    case 'vfKeepAndRoll': {
      requireVirtualTurnActor(state, memberId)
      const v = state.virtual
      const locked = lockSelectedDice(v.turn, v.game.settings)
      check(locked.ok, locked.error || 'Select at least one scoring die.')
      v.turn = applyRollToTurn(locked.turn, v.game.settings, rng)
      v.rollSeq = (v.rollSeq || 0) + 1
      if (v.turn.phase === 'farkled') {
        v.moment = { kind: 'farkle', label: 'Farkle!', sub: v.turn.turnPoints ? `−${v.turn.turnPoints.toLocaleString()} lost` : null, seq: v.rollSeq }
      } else if (locked.hot) {
        v.moment = { kind: 'hot', label: 'Hot Dice!', sub: `${locked.turn.hotStreak}× · roll all six`, seq: v.rollSeq }
      } else {
        v.moment = null
      }
      break
    }
    case 'vfBank': {
      requireVirtualTurnActor(state, memberId)
      const v = state.virtual
      check(!(v.turn.piggyback && v.turn.rollNumber === 0), 'Roll the piggybacked dice before banking.')
      let points = v.turn.turnPoints
      let hotDice = v.turn.hotStreak
      let diceRemaining = v.turn.diceAvailable
      let keptFaces = v.turn.keptGroups.at(-1)?.faces || []
      if (v.turn.phase === 'rolled') {
        const locked = lockSelectedDice(v.turn, v.game.settings)
        check(locked.ok, locked.error || 'Select scoring dice before banking.')
        points = locked.turn.turnPoints
        hotDice = locked.turn.hotStreak
        diceRemaining = locked.turn.diceAvailable
        keptFaces = locked.turn.keptGroups.at(-1)?.faces || []
      } else {
        check(v.turn.phase === 'ready' && points > 0, 'Score points before banking.')
      }
      v.game = commitVirtualTurn(v.game, {
        points,
        hotDice,
        farkled: false,
        diceRemaining,
        keptFaces,
        piggybackedFrom: v.turn.piggyback?.fromPlayerName || null,
      })
      v.turn = createTurnState()
      v.rollSeq = (v.rollSeq || 0) + 1
      v.moment = { kind: 'bank', label: 'Banked', sub: `+${points.toLocaleString()}`, seq: v.rollSeq }
      syncVirtualGameToLobby(state, now, events)
      break
    }
    case 'vfContinueFarkle': {
      requireVirtualTurnActor(state, memberId)
      const v = state.virtual
      check(v.turn.phase === 'farkled', 'No Farkle to advance from.')
      v.game = commitVirtualTurn(v.game, {
        points: 0,
        hotDice: v.turn.hotStreak,
        farkled: true,
        piggybackedFrom: v.turn.piggyback?.fromPlayerName || null,
      })
      v.turn = createTurnState()
      v.moment = null
      syncVirtualGameToLobby(state, now, events)
      break
    }
    case 'setEditing':
    case 'submitEntry':
    case 'withdrawEntry': {
      check(room.scoringMode === SELF, 'Individual entries require self scoring.')
      const seat = type === 'setEditing' ? mine : seatFor(state, payload.seatId)
      requireOwner(seat, memberId)
      const draft = round.drafts[seat.seatId]
      if (type === 'setEditing') {
        check(draft.state !== 'submitted', 'Withdraw your entry before editing.')
        draft.state = boolean(payload.editing) ? 'editing' : 'empty'
      } else {
        const submitting = type === 'submitEntry'
        draft.entry = submitting ? validateEntry(game, seat.personId, payload.entry) : null
        draft.state = submitting ? 'submitted' : 'empty'
        draft.entryRev++
        draft.submittedBy = submitting ? memberId : null
      }
      updateDrafts(state, now)
      break
    }
    case 'cancelAutoLock':
      requireHost(state, memberId)
      round.lockAt = null
      break
    case 'lockRound':
      requireHost(state, memberId)
      check(room.scoringMode === SELF, 'Use collective scoring in this mode.')
      check(!round.conflict, round.conflict, 'first_out_conflict')
      commitRound(state, collectEntries(state, payload.substitutes ?? {}, { lock: true }), now, events)
      break
    case 'commitRound':
      check(room.scoringMode === HOST || room.scoringMode === OPEN, 'Lock individual entries in self scoring.')
      if (room.scoringMode === HOST) requireHost(state, memberId)
      commitRound(state, collectEntries(state, payload.entries), now, events)
      break
    case 'correctRound': {
      requireHost(state, memberId)
      const existing = game.rounds.find((item) => item.id === payload.roundId)
      check(existing, 'This round does not exist.')
      check(isRecord(payload.entries) && Object.keys(payload.entries).length, 'Enter the corrected scores.')
      const entries = collectEntries(state, payload.entries, { correction: existing })
      existing.entries = entries
      existing.updatedAt = Math.max(now, existing.updatedAt + 1)
      if (payload.reason) existing.correctionReason = text(payload.reason, 200, 'correction reason')
      state.publication = publicationFor(room)
      evaluateMatch(state, now, events)
      break
    }
    case 'finishGame':
      requireHost(state, memberId)
      check(room.phase === PLAYING && room.gameId === 'custom' && room.settings.endBy === 'manual',
        'Only a manual Custom game can be finished here.')
      game.manualFinished = true
      evaluateMatch(state, now, events)
      break
    case 'rematch':
      requireHost(state, memberId)
      check(room.phase === FINISHED, 'Finish the current game first.')
      room.matchId = `match_${room.roomId}_${++state.matchNumber}`
      room.phase = WAITING
      state.game = newGame(room, now)
      state.round = null
      state.turn = null
      state.virtual = null
      state.publication = publicationFor(room)
      for (const seat of seats) seat.ready = false
      updatePlayers(state)
      break
    case 'transferHost':
      requireHost(state, memberId)
      events.push(transfer(state, payload.targetMemberId))
      break
    case 'setPublication': {
      requireHost(state, memberId)
      check(room.phase === FINISHED && room.publishToScorebook, 'This match is not ready to publish.')
      check(Object.values(PUBLICATION_STATES).includes(payload.state), 'Invalid publication state.')
      state.publication = {
        state: payload.state, message: payload.message ? text(payload.message, 500, 'publication status') : null,
        publishedGameId: payload.state === PUBLICATION_STATES.PUBLISHED ? game.id : null,
      }
      break
    }
    default:
      check(false, 'Unknown command.')
  }
}

/** Apply exactly one authenticated command. A rejection never mutates the input. */
export function reduceLobby(state, command, { memberId, now = 0, rng = null } = {}) {
  try {
    const member = memberFor(state, memberId)
    const key = memberId + ':' + command?.id
    if (state.recent.includes(key)) return { ok: true, state, events: [], duplicate: true }
    validateCommand(state, command)
    if (ephemeralAction(command.type)) {
      const event = ephemeral(state, member, command.type, command.payload)
      const next = event.type === LIVE_EVENTS.TURN_TICK ? { ...state, turn: event.payload } : state
      return { ok: true, state: next, events: [event], ephemeral: true }
    }
    const next = structuredClone(state)
    const events = []
    next.room.rev++
    transition(next, command, memberId, now, events, rng)
    next.recent = [...next.recent.slice(-127), key]
    check(byteSize(next) <= MAX_ROOM_BYTES, 'This room is full. Finish the current game.', 'full')
    return { ok: true, state: next, events }
  } catch (error) {
    return { ...errorResult(error), state, events: [] }
  }
}
