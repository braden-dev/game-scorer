import test from 'node:test'
import assert from 'node:assert/strict'
import './support/jsxLoader.js'

const { buildProgression, leadChanges, lastRoundDeltas } = await import('../src/lib/progression.js')
const { describeSession, groupIntoSessions } = await import('../src/lib/sessions.js')
const {
  buildHeadToHead,
  buildLeaderboard,
  buildLeaderboardMovement,
  buildPersonProfile,
  buildPersonStats,
  derivePlayerTitle,
  sameLeaderboardScore,
} = await import('../src/lib/stats.js')

const HOUR = 3600 * 1000
const players = (...ids) => ids.map((id) => ({ id, name: id.toUpperCase() }))

function farkle(id, rounds, { target = 1000, opening = 0, ...rest } = {}) {
  const ids = Object.keys(rounds[0] ?? {})
  return {
    id,
    gameId: 'farkle',
    players: players(...ids),
    settings: { target, opening, straight: 1500, threePairs: 1500, twoTriplets: 2500, multiRule: 'fixed' },
    rounds: rounds.map((scores, i) => ({
      id: `${id}_r${i}`,
      entries: Object.fromEntries(Object.entries(scores).map(([pid, score]) => [pid, { score: String(score) }])),
    })),
    ...rest,
  }
}

test('buildProgression returns a zero baseline and cumulative totals per round', () => {
  const game = farkle('g', [
    { a: 300, b: 500 },
    { a: 600, b: 0 },
    { a: 0, b: 450 },
  ])
  const progression = buildProgression(game)
  assert.equal(progression.betterIs, 'high')
  assert.equal(progression.steps.length, 4)
  assert.deepEqual(progression.steps[0], { round: 0, totals: { a: 0, b: 0 }, deltas: { a: 0, b: 0 }, leaderIds: [] })
  assert.deepEqual(progression.series.map((s) => [s.id, s.values]), [
    ['a', [0, 300, 900, 900]],
    ['b', [0, 500, 500, 950]],
  ])
  assert.deepEqual(progression.steps[3].deltas, { a: 0, b: 450 })
  assert.deepEqual(lastRoundDeltas(progression), { a: 0, b: 450 })
  assert.deepEqual(progression.steps.map((s) => s.leaderIds), [[], ['b'], ['a'], ['b']])
})

test('buildProgression respects game-specific rules like the Farkle opening threshold', () => {
  const game = farkle('g', [{ a: 300, b: 500 }, { a: 600, b: 100 }], { opening: 500 })
  const progression = buildProgression(game)
  assert.deepEqual(progression.series.find((s) => s.id === 'a').values, [0, 0, 600])
  assert.deepEqual(progression.series.find((s) => s.id === 'b').values, [0, 500, 600])
  assert.deepEqual(progression.steps[2].leaderIds, ['a', 'b'])
})

test('leadChanges records each new sole leader and ignores ties', () => {
  const game = farkle('g', [
    { a: 100, b: 0, c: 0 },
    { a: 0, b: 100, c: 0 },
    { a: 0, b: 50, c: 0 },
    { a: 200, b: 0, c: 0 },
  ])
  assert.deepEqual(leadChanges(buildProgression(game)), [
    { round: 1, leaderId: 'a', previousLeaderId: null },
    { round: 3, leaderId: 'b', previousLeaderId: 'a' },
    { round: 4, leaderId: 'a', previousLeaderId: 'b' },
  ])
  assert.deepEqual(leadChanges(null), [])
  assert.equal(buildProgression({ gameId: 'nope', players: [], rounds: [] }), null)
})

test('low-score games lead with the smallest total', () => {
  const game = {
    id: 'g13',
    gameId: 'three-thirteen',
    players: players('a', 'b'),
    settings: { rounds: 11, faceValue: 'ten', aceValue: 1, jokerValue: 0, firstOutBonus: -5 },
    rounds: [
      { id: 'r1', entries: { a: { points: '10' }, b: { points: '0', out: true, first: true } } },
      { id: 'r2', entries: { a: { points: '0', out: true, first: true }, b: { points: '30' } } },
    ],
  }
  const progression = buildProgression(game)
  assert.equal(progression.betterIs, 'low')
  assert.deepEqual(progression.steps.map((s) => s.leaderIds), [[], ['b'], ['a']])
})

test('groupIntoSessions clusters games within the gap and orders newest first', () => {
  const base = Date.UTC(2026, 11, 18, 1)
  const games = [
    { id: 'g1', gameId: 'farkle', createdAt: base, updatedAt: base + HOUR, players: players('a', 'b') },
    { id: 'g2', gameId: 'dutch-blitz', createdAt: base + 2 * HOUR, updatedAt: base + 3 * HOUR, players: players('b', 'c') },
    { id: 'g3', gameId: 'farkle', createdAt: base + 10 * HOUR, updatedAt: base + 11 * HOUR, players: players('a') },
    { id: 'g4', gameId: 'yacht', players: players('z') },
  ]
  const sessions = groupIntoSessions(games)
  assert.deepEqual(sessions.map((s) => s.games.map((g) => g.id)), [['g3'], ['g2', 'g1'], ['g4']])
  assert.deepEqual(sessions[1].playerIds.sort(), ['a', 'b', 'c'])
  assert.deepEqual(sessions[1].gameIds.sort(), ['dutch-blitz', 'farkle'])
  assert.equal(sessions[1].start, base)
  assert.equal(sessions[1].end, base + 3 * HOUR)
  assert.equal(sessions[2].id, 'session_undated')

  // A wider gap merges the whole day into one night.
  assert.equal(groupIntoSessions(games, 8 * HOUR).length, 2)
  assert.deepEqual(groupIntoSessions(null), [])
})

test('groupIntoSessions accepts ISO timestamps and uses the latest activity as the session end', () => {
  const sessions = groupIntoSessions([
    { id: 'a', createdAt: '2026-12-18T19:00:00.000Z', finishedAt: '2026-12-18T23:30:00.000Z' },
    { id: 'b', createdAt: '2026-12-19T02:00:00.000Z' },
  ])
  assert.equal(sessions.length, 1)
  assert.deepEqual(sessions[0].games.map((g) => g.id), ['b', 'a'])
})

test('describeSession speaks in game-night terms', () => {
  const now = new Date(2026, 11, 22, 23, 0).getTime()
  assert.equal(describeSession({ start: new Date(2026, 11, 22, 19, 0).getTime() }, now), 'Tonight')
  assert.equal(describeSession({ start: new Date(2026, 11, 22, 10, 0).getTime() }, now), 'Today')
  assert.equal(describeSession({ start: new Date(2026, 11, 21, 20, 0).getTime() }, now), 'Last night')
  assert.equal(describeSession({ start: null }, now), 'Undated games')
  assert.match(describeSession({ start: new Date(2026, 11, 18, 20, 0).getTime() }, now), /Friday/)
})

function finished(id, scores, finishedAt) {
  return { ...farkle(id, [scores], { target: 100 }), finishedAt, createdAt: finishedAt - 1 }
}

test('profiles expose current streaks, last-ten form, and an earned title', () => {
  const games = [
    finished('g1', { a: 100, b: 50 }, 100),
    finished('g2', { a: 50, b: 100 }, 200),
    finished('g3', { a: 100, b: 50 }, 300),
    finished('g4', { a: 100, b: 50 }, 400),
    finished('g5', { a: 100, b: 50 }, 500),
  ]
  const profile = buildPersonProfile('a', games)
  assert.equal(profile.currentWinStreak, 3)
  assert.equal(profile.longestWinStreak, 3)
  assert.deepEqual(profile.form.map((f) => f.rank), [1, 2, 1, 1, 1])
  assert.equal(profile.title, 'On a heater')
  assert.equal(buildPersonProfile('b', games).currentWinStreak, 0)
  // The classic summary keeps its original shape.
  assert.equal('currentWinStreak' in buildPersonStats('a', games), false)
  assert.equal(derivePlayerTitle({ games: 0 }), 'New to the table')
})

test('head-to-head finds rivals, the nemesis, and the favorite victim', () => {
  const games = [
    finished('g1', { a: 100, b: 50, c: 75 }, 100),
    finished('g2', { a: 100, b: 50, c: 120 }, 200),
    finished('g3', { a: 50, c: 100 }, 300),
    finished('g4', { a: 100, b: 100 }, 400),
  ]
  const h2h = buildHeadToHead('a', games)
  // Equal games together: the closer record is the hotter rivalry.
  assert.deepEqual(h2h.rivals.map((r) => [r.opponentId, r.games, r.wins, r.losses, r.ties]), [
    ['c', 3, 1, 2, 0],
    ['b', 3, 2, 0, 1],
  ])
  assert.equal(h2h.nemesis.opponentId, 'c')
  assert.equal(h2h.favoriteVictim.opponentId, 'b')
  assert.deepEqual(buildHeadToHead('nobody', games), { rivals: [], nemesis: null, favoriteVictim: null })
})

test('leaderboard sort options and weekly movement', () => {
  const now = 100 * 24 * HOUR
  const games = [
    finished('g1', { a: 100, b: 50 }, now - 20 * 24 * HOUR),
    finished('g2', { a: 100, b: 50 }, now - 15 * 24 * HOUR),
    finished('g3', { b: 100, c: 50 }, now - 2 * 24 * HOUR),
    finished('g4', { b: 100, c: 50 }, now - 1 * 24 * HOUR),
    finished('g5', { b: 100, c: 50 }, now - HOUR),
  ]
  assert.deepEqual(buildLeaderboard(games).map((e) => [e.personId, e.rank]), [['b', 1], ['a', 2], ['c', 3]])
  assert.deepEqual(buildLeaderboard(games, { sortBy: 'winRate' }).map((e) => e.personId), ['a', 'b', 'c'])
  assert.deepEqual(buildLeaderboard(games, { sortBy: 'streak' }).map((e) => [e.personId, e.currentWinStreak]), [['b', 3], ['a', 2], ['c', 0]])
  assert.deepEqual(buildLeaderboard(games, { sortBy: 'games' }).map((e) => [e.personId, e.games]), [['b', 5], ['c', 3], ['a', 2]])
  assert.equal(sameLeaderboardScore({ games: 2, wins: 1 }, { games: 2, wins: 1 }, 'games'), true)

  const movement = buildLeaderboardMovement(games, {}, now)
  assert.deepEqual(movement.get('b'), { previousRank: 2, delta: 1, isNew: false })
  assert.deepEqual(movement.get('a'), { previousRank: 1, delta: -1, isNew: false })
  assert.deepEqual(movement.get('c'), { previousRank: null, delta: null, isNew: true })
})
