import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluate, YACHT_CATEGORIES } from '../src/games/rules/index.js'
import { generateLobbyCode, transportKindForCode } from '../src/lib/lobby/codes.js'
import { createCheckpointStore } from '../src/lib/lobby/checkpoint.js'
import { makeCommand, ROOM_TTL_MS } from '../src/lib/lobby/protocol.js'
import { createLobbyState, joinLobby, reduceLobby, snapshotForMember, setMemberPresence, promoteAfterGrace } from '../src/lib/lobby/reducer.js'
import { publishCompletedMatch } from '../src/lib/lobby/publication.js'

const players = [{ id: 'a', name: 'Jo' }, { id: 'b', name: 'Lee' }]
const scores = { a: { score: '500' }, b: { score: '700' } }

function table(options = {}) {
  let now = 10
  let state = createLobbyState({
    hostMemberId: 'host', hostPersonId: 'a', roomId: 'rm_test', code: '8Q7M4P',
    gameId: 'farkle', players, now, ...options,
  })
  state = joinLobby(state, { memberId: 'guest', name: 'Lee' })
  state = joinLobby(state, { memberId: 'viewer', name: 'Bo', spectator: true })
  const apply = (actor, command, ok = true) => {
    const old = JSON.stringify(state)
    const result = reduceLobby(state, command, { memberId: actor, now: ++now })
    assert.equal(JSON.stringify(state), old, 'input was mutated')
    assert.equal(result.ok, ok, result.error ?? command.type)
    if (!ok) assert.equal(result.state, state)
    state = result.state
    return result
  }
  const send = (actor, type, payload = {}, ok) => apply(actor, makeCommand(state, type, payload), ok)
  return {
    get state() { return state },
    view: (id = 'host') => snapshotForMember(state, id),
    apply, send,
    host: (type, payload, ok) => send('host', type, payload, ok),
    guest: (type, payload, ok) => send('guest', type, payload, ok),
    setup() {
      send('guest', 'claimSeat', { seatId: 'seat_2' })
      send('host', 'start')
    },
  }
}

test('codes stay in their transport partitions and reject the worker alphabet’s incomplete bucket', () => {
  for (const kind of ['supabase', 'worker', 'local']) {
    for (let i = 0; i < 200; ++i) assert.equal(transportKindForCode(generateLobbyCode(kind)), kind)
  }
  const random = { getRandomValues(bytes) { bytes.set([255, 252, 0, 1, 2, 3, 4, 5]) } }
  assert.equal(generateLobbyCode('worker', random), 'SBCDEF')
  assert.throws(() => generateLobbyCode('constructor'), /Unknown/)
})

test('waiting room validates identity, order, readiness, settings, roles and seat ownership', () => {
  const t = table({ players: [players[0]] })
  assert.equal(t.view().me.seatId, 'seat_1')
  assert.equal(t.view('viewer').role, 'spectator')
  assert.equal(t.view().spectators, 1)
  t.host('start', {}, false)
  t.guest('addAndClaimSeat', { person: { id: '__proto__', name: 'Bad' } }, false)
  t.guest('addAndClaimSeat', { person: players[0] }, false)
  t.guest('addAndClaimSeat', { person: players[1] })
  t.guest('setReady', { ready: true })
  t.send('viewer', 'releaseSeat', { seatId: 'seat_2' }, false)
  t.guest('reorderSeats', { seatIds: ['seat_2', 'seat_1'] }, false)
  t.host('reorderSeats', { seatIds: ['seat_1', 'seat_1'] }, false)
  t.host('reorderSeats', { seatIds: ['seat_2', 'seat_1'] })
  assert.equal(t.view().seats[0].ready, true)
  assert.deepEqual(t.view().game.players.map((p) => p.id), ['b', 'a'])
  t.guest('releaseSeat')
  t.send('viewer', 'claimSeat', { seatId: 'seat_2' }, false)
  t.guest('claimSeat', { seatId: 'seat_2' })
  t.host('setScoringMode', { mode: 'host' })
  t.host('setQuiet', { quiet: true })
  t.host('setHideUntilLock', { hide: false })
  assert.equal(t.view().room.quiet, true)
  assert.equal(t.view().room.hideUntilLock, false)
  t.host('start')
  t.host('reorderSeats', { seatIds: ['seat_2', 'seat_1'] }, false)
  t.host('updateSettings', { settings: { target: '500' } }, false)
  const result = t.host('updateSettings', { settings: { target: 500 } })
  assert.equal(result.events[0].type, 'settings-changed')
  t.guest('commitRound', { entries: scores }, false)
  t.host('commitRound', { entries: scores })
  assert.equal(t.view().room.phase, 'finished')
})

test('private drafts, retry idempotence, stale round rejection and explicit substitutions', () => {
  const t = table()
  t.setup()
  t.guest('setEditing', { editing: true })
  assert.equal(t.view().round.drafts.seat_2.state, 'editing')
  const hostEntry = { seatId: 'seat_1', entry: scores.a }
  t.guest('submitEntry', hostEntry, false)
  t.host('submitEntry', { ...hostEntry, entry: { score: 'NaN' } }, false)
  const delayed = makeCommand(t.state, 'submitEntry', hostEntry)
  const submitted = makeCommand(t.state, 'submitEntry', hostEntry)
  t.apply('host', submitted)
  assert.equal(t.apply('host', submitted).duplicate, true)
  assert.equal(t.apply('host', delayed, false).code, 'stale')
  for (const id of ['guest', 'viewer']) {
    assert.equal(Object.hasOwn(t.view(id).round.drafts.seat_1, 'entry'), false)
  }
  assert.deepEqual(t.view().round.drafts.seat_1.entry, scores.a)
  t.host('setHideUntilLock', { hide: false })
  assert.deepEqual(t.view('viewer').round.drafts.seat_1.entry, scores.a)
  t.host('commitRound', { entries: scores }, false)
  t.host('lockRound', {}, false)
  const next = t.host('lockRound', { substitutes: { seat_2: scores.b } })
  assert.equal(next.events[0].payload.rev, t.view().room.rev)
  assert.equal(t.view().round.index, 1)
  assert.deepEqual(t.view().game.rounds[0].entries, scores)
  assert.equal(t.apply('host', delayed, false).code, 'stale')
  assert.equal(t.view().game.rounds.length, 1)
})

test('3-13 keeps both first-out claims until a player resolves the conflict', () => {
  const t = table({ gameId: 'three-thirteen', settings: { rounds: 1 } })
  t.setup()
  const entry = { out: true, first: true, points: '0' }
  t.host('submitEntry', { seatId: 'seat_1', entry })
  t.guest('submitEntry', { seatId: 'seat_2', entry })
  assert.match(t.view().round.conflict, /first out/i)
  assert.equal(t.view().round.lockAt, null)
  assert.ok(Object.values(t.view().round.drafts).every((draft) => draft.entry.first))
  assert.equal(t.host('lockRound', {}, false).code, 'first_out_conflict')
  t.guest('withdrawEntry', { seatId: 'seat_2' })
  assert.equal(t.view().round.conflict, null)
  t.guest('submitEntry', { seatId: 'seat_2', entry: { ...entry, first: false } })
  assert.ok(t.view().round.lockAt)
  t.host('cancelAutoLock')
  assert.equal(t.view().round.lockAt, null)
  const result = t.host('lockRound')
  assert.deepEqual(result.events.map((event) => event.type), ['round-locked', 'game-finished'])
  assert.equal(evaluate(t.view().game).totals.a.total, -5)
  assert.equal(t.view().round, null)
  const roundId = t.view().game.rounds[0].id
  t.host('correctRound', { roundId, entries: { b: entry } }, false)
})

test('open scoring, corrections, manual finish, publication and rematches preserve contract boundaries', async () => {
  const t = table({ gameId: 'custom', settings: { endBy: 'manual', winBy: 'low' }, scoringMode: 'open', publishToScorebook: true })
  t.setup()
  t.send('viewer', 'commitRound', { entries: scores }, false)
  t.guest('commitRound', { entries: scores })
  const roundId = t.view().game.rounds[0].id
  t.guest('correctRound', { roundId, entries: scores }, false)
  t.host('correctRound', { roundId, entries: { b: { score: -20 } }, reason: 'typo' })
  t.guest('finishGame', {}, false)
  t.host('finishGame')
  const first = t.view()
  assert.equal(evaluate(first.game).status.winnerId, 'b')
  let published
  const save = (game) => { published = game }
  await publishCompletedMatch(t.view('guest'), save)
  assert.equal(published, undefined)
  const result = await publishCompletedMatch(first, save)
  assert.equal(result.state, 'published')
  assert.equal(published.id, first.game.id)
  assert.equal(published.rounds[0].correctionReason, undefined)
  assert.equal(JSON.stringify(published).includes('memberId'), false)
  assert.equal((await publishCompletedMatch(first, () => ({ reason: 'schema_update_needed' }))).state, 'schema_update_needed')
  const stale = makeCommand(t.state, 'setQuiet', { quiet: true })
  t.host('rematch')
  assert.notEqual(t.view().room.matchId, first.room.matchId)
  assert.notEqual(t.view().game.id, first.game.id)
  assert.equal(t.view().room.roomId, first.room.roomId)
  assert.equal(t.view().game.rounds.length, 0)
  assert.ok(t.view().seats.every((seat) => !seat.ready && seat.claimedBy))
  assert.equal(t.apply('host', stale, false).code, 'stale')
})

test('Yacht refuses duplicate categories, including corrections, and finishes at thirteen boxes', () => {
  const t = table({ gameId: 'yacht', scoringMode: 'host' })
  t.setup()
  for (const category of YACHT_CATEGORIES) {
    const entries = { a: { category, score: 1 }, b: { category, scratched: true } }
    t.host('commitRound', { entries })
    if (t.view().round) t.host('commitRound', { entries }, false)
  }
  assert.equal(t.view().room.phase, 'finished')
  t.host('correctRound', { roundId: t.view().game.rounds[0].id, entries: { a: { category: 'twos', score: 4 } } }, false)
  assert.equal(evaluate(t.view().game).totals.a.total, 13)
})

test('ephemeral events never advance committed revisions, and transfers fence the old host', () => {
  const t = table()
  t.setup()
  const rev = t.view().room.rev
  assert.equal(t.guest('broadcastTurn', { points: 400, diceLeft: 3 }).events[0].type, 'turn-tick')
  assert.equal(t.view().turn.points, 400)
  assert.equal(t.guest('call', { kind: 'out' }).events[0].payload.playerName, 'Lee')
  assert.equal(t.host('nudge', { seatId: 'seat_2' }).events[0].type, 'nudge')
  assert.equal(t.send('viewer', 'react', { emoji: '👏' }).events[0].type, 'reaction')
  assert.equal(t.view().room.rev, rev)
  const stale = makeCommand(t.state, 'setQuiet', { quiet: true })
  t.host('transferHost', { targetMemberId: 'viewer' }, false)
  assert.equal(t.host('transferHost', { targetMemberId: 'guest' }).events[0].type, 'host-changed')
  assert.equal(t.view('guest').room.term, 2)
  t.apply('host', stale, false)
  t.host('setQuiet', { quiet: true }, false)
  assert.equal(promoteAfterGrace(t.state).state, t.state)
  const promoted = promoteAfterGrace(setMemberPresence(t.state, 'guest', 'away'))
  assert.equal(promoted.state.room.hostMemberId, 'host')
  assert.equal(promoted.state.room.term, 3)
})

test('checkpoints, resume handles and drafts are isolated by origin, base, room and round and expire', () => {
  const disk = new Map()
  const storage = { getItem: (key) => disk.get(key), setItem: (key, value) => disk.set(key, value), removeItem: (key) => disk.delete(key) }
  let now = 10
  const open = (options) => createCheckpointStore({ storage, now: () => now, ...options })
  const t = table()
  t.setup()
  const { room, round, me } = t.view()
  const scope = { ...room, ...me, roundId: round.roundId }
  const store = open()
  store.saveResume(scope)
  store.saveCheckpoint({ state: t.state })
  store.saveDraft(scope, scores.a)
  assert.equal(open().loadResume(room.code).roomId, room.roomId)
  assert.deepEqual(open().loadCheckpoint(room.code, room.roomId).state, t.state)
  assert.deepEqual(open().loadDraft(scope), scores.a)
  assert.equal(open().loadDraft({ ...scope, roundId: 'other' }), null)
  assert.equal(open().loadResume(room.code, 'other'), null)
  assert.equal(open({ base: '/other/' }).loadResume(room.code), null)
  assert.equal(open({ origin: 'https://other.test' }).loadDraft(scope), null)
  now += ROOM_TTL_MS
  assert.equal(open().loadResume(room.code), null)
  assert.equal(open().loadCheckpoint(room.code, room.roomId), null)
  assert.equal(open().loadDraft(scope), null)
})
