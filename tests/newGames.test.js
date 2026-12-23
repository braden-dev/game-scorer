import test from 'node:test'
import assert from 'node:assert/strict'
import './support/jsxLoader.js'

const { GAMES, evaluate, getGameDef, normalizeGameSettings, resolveGameConfig } = await import('../src/games/index.js')
const {
  YACHT_CATEGORIES,
  computeYachtTotals,
  rankOptions,
  scoreCategory,
} = await import('../src/games/yachtScoring.js')
const { buildGameBreakdown, buildLeaderboard } = await import('../src/lib/stats.js')

const players = [{ id: 'p1', name: 'Ann' }, { id: 'p2', name: 'Bo' }]

function round(id, entries) {
  return { id, entries }
}

test('registers all five games in a stable order', () => {
  assert.deepEqual(GAMES.map((g) => g.id), ['farkle', 'dutch-blitz', 'three-thirteen', 'yacht', 'custom'])
  assert.equal(getGameDef('custom').name, 'Any Game')
  assert.equal(getGameDef('yacht').name, 'Yacht Dice')
})

test('custom game pins its default settings and entry shape', () => {
  const def = getGameDef('custom')
  assert.deepEqual(def.defaultSettings, {
    title: 'Custom Game',
    winBy: 'high',
    endBy: 'target',
    target: 100,
    rounds: 10,
    allowNegative: true,
    roundNoun: 'Round',
  })
  assert.deepEqual(def.blankEntry(), { score: '', note: '' })
})

test('yacht pins its default settings, categories, and entry shape', () => {
  const def = getGameDef('yacht')
  assert.deepEqual(def.defaultSettings, {
    upperBonusThreshold: 63,
    upperBonusPoints: 35,
    extraYachtBonus: 100,
    smallStraightPoints: 30,
    largeStraightPoints: 40,
    fullHousePoints: 25,
    yachtPoints: 50,
  })
  assert.deepEqual(YACHT_CATEGORIES, ['ones', 'twos', 'threes', 'fours', 'fives', 'sixes', 'threeOfAKind', 'fourOfAKind', 'fullHouse', 'smallStraight', 'largeStraight', 'yacht', 'chance'])
  assert.deepEqual(def.blankEntry(), { category: '', score: '', scratched: false, dice: [] })
  assert.equal(def.betterIs, 'high')
  assert.equal(def.maxRounds(def.defaultSettings), 13)
})

test('resolveGameConfig reads fixed games statically and custom games from settings', () => {
  assert.deepEqual(resolveGameConfig(getGameDef('farkle'), getGameDef('farkle').defaultSettings), {
    id: 'farkle', name: 'Farkle', displayName: 'Farkle', betterIs: 'high', roundNoun: 'Turn', maxRounds: null, target: 10000,
  })
  assert.equal(resolveGameConfig(getGameDef('three-thirteen'), { rounds: 11 }).target, null)
  assert.equal(resolveGameConfig(getGameDef('three-thirteen'), { rounds: 11 }).maxRounds, 11)

  const golf = resolveGameConfig(getGameDef('custom'), normalizeGameSettings('custom', {
    title: 'Golf', winBy: 'low', endBy: 'rounds', rounds: 9, roundNoun: 'Hole',
  }))
  assert.equal(golf.displayName, 'Golf')
  assert.equal(golf.betterIs, 'low')
  assert.equal(golf.roundNoun, 'Hole')
  assert.equal(golf.maxRounds, 9)
  assert.equal(golf.target, null)
  assert.equal(resolveGameConfig(undefined, {}), null)
})

test('custom low-wins games rank the lowest total first and finish on target', () => {
  const game = {
    id: 'g_hearts',
    gameId: 'custom',
    players,
    settings: { title: 'Hearts', winBy: 'low', endBy: 'target', target: 100 },
    rounds: [
      round('r1', { p1: { score: '60', note: '' }, p2: { score: '20', note: '' } }),
    ],
  }
  let result = evaluate(game)
  assert.equal(result.config.betterIs, 'low')
  assert.deepEqual(result.standings.map((row) => row.player.id), ['p2', 'p1'])
  assert.equal(result.status.finished, false)

  game.rounds.push(round('r2', { p1: { score: '45', note: 'shot' }, p2: { score: '-5', note: '' } }))
  result = evaluate(game)
  assert.equal(result.totals.p1.total, 105)
  assert.equal(result.totals.p2.total, 15)
  assert.equal(result.status.finished, true)
  assert.equal(result.status.winnerId, 'p2')
})

test('custom rounds and manual finishes', () => {
  const byRounds = {
    gameId: 'custom',
    players,
    settings: { endBy: 'rounds', rounds: 2 },
    rounds: [round('a', { p1: { score: '3' }, p2: { score: '5' } })],
  }
  assert.equal(evaluate(byRounds).status.finished, false)
  byRounds.rounds.push(round('b', { p1: { score: '3' }, p2: { score: '0' } }))
  assert.deepEqual(evaluate(byRounds).status, { finished: true, winnerId: 'p1' })

  const manual = { gameId: 'custom', players, settings: { endBy: 'manual' }, rounds: [round('a', { p1: { score: '1' }, p2: { score: '2' } })] }
  assert.equal(evaluate(manual).status.finished, false)
  assert.deepEqual(evaluate({ ...manual, manualFinished: true }).status, { finished: true, winnerId: 'p2' })
  assert.equal(evaluate({ ...manual, finishedAt: 123 }).status.finished, true)
  assert.equal(evaluate({ ...manual, settings: { endBy: 'manual' }, manualFinished: false, finishedAt: null }).status.finished, false)
})

test('custom target and rounds never finish on invalid lengths', () => {
  const base = { gameId: 'custom', players, rounds: [round('a', { p1: { score: '1' }, p2: { score: '0' } })] }
  assert.equal(evaluate({ ...base, settings: { endBy: 'target', target: 0 } }).status.finished, false)
  assert.equal(evaluate({ ...base, settings: { endBy: 'rounds', rounds: 0 } }).status.finished, false)
})

test('yacht category scoring', () => {
  assert.equal(scoreCategory('fours', [4, 4, 2, 4, 1]), 12)
  assert.equal(scoreCategory('threeOfAKind', [3, 3, 3, 2, 6]), 17)
  assert.equal(scoreCategory('threeOfAKind', [3, 3, 2, 2, 6]), 0)
  assert.equal(scoreCategory('fourOfAKind', [5, 5, 5, 5, 1]), 21)
  assert.equal(scoreCategory('fullHouse', [2, 2, 3, 3, 3]), 25)
  assert.equal(scoreCategory('fullHouse', [6, 6, 6, 6, 6]), 0)
  assert.equal(scoreCategory('fullHouse', [6, 6, 6, 6, 6], undefined, { joker: true }), 25)
  assert.equal(scoreCategory('smallStraight', [1, 2, 3, 4, 6]), 30)
  assert.equal(scoreCategory('smallStraight', [3, 4, 5, 6, 6]), 30)
  assert.equal(scoreCategory('smallStraight', [1, 2, 3, 5, 6]), 0)
  assert.equal(scoreCategory('largeStraight', [2, 3, 4, 5, 6]), 40)
  assert.equal(scoreCategory('largeStraight', [1, 2, 3, 4, 6]), 0)
  assert.equal(scoreCategory('yacht', [2, 2, 2, 2, 2]), 50)
  assert.equal(scoreCategory('chance', [1, 2, 3, 4, 6]), 16)
  assert.equal(scoreCategory('chance', [1, 2, 3]), null)
})

function yachtGame(roundsByPlayer) {
  const count = Math.max(...Object.values(roundsByPlayer).map((list) => list.length))
  const rounds = []
  for (let i = 0; i < count; i += 1) {
    const entries = {}
    for (const [pid, list] of Object.entries(roundsByPlayer)) if (list[i]) entries[pid] = list[i]
    rounds.push(round(`r${i}`, entries))
  }
  return { id: 'g_yacht', gameId: 'yacht', players, settings: {}, rounds }
}

const box = (category, score, dice = [], scratched = false) => ({ category, score: String(score), scratched, dice })

test('yacht awards the upper bonus at 63 and extra yacht bonuses after a scored yacht', () => {
  const game = yachtGame({
    p1: [
      box('ones', 3), box('twos', 6), box('threes', 9), box('fours', 12), box('fives', 15), box('sixes', 18),
      box('yacht', 50, [4, 4, 4, 4, 4]),
      box('chance', 30, [6, 6, 6, 6, 6]),
    ],
    p2: [
      box('ones', 2), box('yacht', 0, [1, 2, 3, 4, 5], true), box('fourOfAKind', 10, [2, 2, 2, 2, 2]),
    ],
  })
  const totals = computeYachtTotals({ ...game, settings: getGameDef('yacht').defaultSettings })
  assert.equal(totals.p1.upper, 63)
  assert.equal(totals.p1.upperBonus, 35)
  assert.equal(totals.p1.extraYachts, 1)
  assert.equal(totals.p1.total, 63 + 35 + 50 + 30 + 100)
  assert.equal(totals.p1.yachts, 2)
  // A scratched yacht box never earns extra-yacht bonuses.
  assert.equal(totals.p2.extraYachts, 0)
  assert.equal(totals.p2.total, 12)
  assert.equal(totals.p2.filled.yacht.scratched, true)
})

test('yacht ranks open boxes, honours the joker, and reopens the edited round', () => {
  const game = yachtGame({ p1: [box('yacht', 50, [3, 3, 3, 3, 3]), box('fullHouse', 25, [2, 2, 5, 5, 5])] })
  const totals = computeYachtTotals({ ...game, settings: getGameDef('yacht').defaultSettings })
  const options = rankOptions([6, 6, 6, 6, 6], totals.p1, 2)
  assert.equal(options.some((o) => o.category === 'yacht'), false)
  assert.equal(options.some((o) => o.category === 'fullHouse'), false)
  assert.equal(options[0].category, 'largeStraight')
  assert.equal(options[0].score, 40)
  assert.ok(options.every((o) => o.joker && o.bonus))

  const editing = rankOptions([2, 2, 5, 5, 5], totals.p1, 1)
  assert.equal(editing.find((o) => o.category === 'fullHouse').score, 25)
})

test('yacht finishes after thirteen rounds', () => {
  const list = YACHT_CATEGORIES.map((category) => box(category, 1))
  const game = yachtGame({ p1: list, p2: list.map((entry) => ({ ...entry, score: '2' })) })
  const result = evaluate(game)
  assert.equal(game.rounds.length, 13)
  assert.deepEqual(result.status, { finished: true, winnerId: 'p2' })
  assert.equal(evaluate({ ...game, rounds: game.rounds.slice(0, 12) }).status.finished, false)
})

test('stats group custom games by title and include yacht metrics', () => {
  const hearts = {
    id: 'g_h', gameId: 'custom', players, finishedAt: 10,
    settings: { title: 'Hearts', winBy: 'low', endBy: 'rounds', rounds: 1 },
    rounds: [round('a', { p1: { score: '10' }, p2: { score: '30' } })],
  }
  const golf = {
    id: 'g_g', gameId: 'custom', players, finishedAt: 20,
    settings: { title: 'Golf', winBy: 'low', endBy: 'rounds', rounds: 1 },
    rounds: [round('a', { p1: { score: '40' }, p2: { score: '36' } })],
  }
  const list = YACHT_CATEGORIES.map((category) => box(category, 0, [], true))
  const yacht = { ...yachtGame({ p1: list.map((e, i) => (i === 11 ? box('yacht', 50, [1, 1, 1, 1, 1]) : e)), p2: list }), id: 'g_y', finishedAt: 30 }
  const breakdown = buildGameBreakdown('p1', [hearts, golf, yacht])
  assert.deepEqual(breakdown.map((entry) => [entry.gameId, entry.title ?? null, entry.wins]), [
    ['custom', 'Golf', 0],
    ['custom', 'Hearts', 1],
    ['yacht', null, 1],
  ])
  assert.deepEqual(breakdown[1].gameSpecific, { bestFinalTotal: 10, averageFinalTotal: 10 })
  assert.equal(breakdown[2].gameSpecific.yachts, 1)
  assert.equal(breakdown[2].gameSpecific.upperBonuses, 0)

  assert.deepEqual(buildLeaderboard([hearts, golf, yacht], { gameId: 'custom' }).map((e) => [e.personId, e.wins]), [['p1', 1], ['p2', 1]])
  assert.deepEqual(buildLeaderboard([hearts, golf, yacht], { since: 15 }).map((e) => [e.personId, e.wins]), [['p1', 1], ['p2', 1]])
  assert.deepEqual(buildLeaderboard([hearts, golf, yacht], { since: 25 }).map((e) => [e.personId, e.rank]), [['p1', 1], ['p2', 2]])
})
