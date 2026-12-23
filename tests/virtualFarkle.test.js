import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyRollToTurn,
  bestScoringIndices,
  BOT_PROFILES,
  chooseBotMove,
  commitVirtualTurn,
  createTurnState,
  createVirtualFarkleGame,
  DEFAULT_VIRTUAL_SETTINGS,
  evaluateRollSelection,
  lockSelectedDice,
  rollDice,
  toggleTurnDie,
  toScorebookGame,
} from '../src/games/virtualFarkleEngine.js'
import { readRoute, hrefForRoute } from '../src/lib/router.js'

function fixedRng(faces) {
  let i = 0
  return () => (faces[i++ % faces.length] - 1) / 6
}

test('rollDice produces valid 1-6 faces for requested count', () => {
  const rolled = rollDice(6, fixedRng([1, 2, 3, 4, 5, 6]))
  assert.deepEqual(rolled, [1, 2, 3, 4, 5, 6])
  const random = rollDice(6)
  assert.equal(random.length, 6)
  for (const f of random) assert.ok(Number.isInteger(f) && f >= 1 && f <= 6)
})

test('evaluateRollSelection detects Farkle rolls and rejects non-scoring stray dice', () => {
  const farkleEval = evaluateRollSelection([2, 3, 4, 6, 2, 3], [], DEFAULT_VIRTUAL_SETTINGS)
  assert.equal(farkleEval.isFarkleRoll, true)
  assert.deepEqual(farkleEval.bestAutoIndices, [])

  const strayEval = evaluateRollSelection([1, 2, 3, 4, 6, 6], [0, 1], DEFAULT_VIRTUAL_SETTINGS)
  assert.equal(strayEval.hasStraySelection, true)
  assert.equal(strayEval.validSelection, false)

  const cleanEval = evaluateRollSelection([1, 2, 3, 4, 6, 6], [0], DEFAULT_VIRTUAL_SETTINGS)
  assert.equal(cleanEval.validSelection, true)
  assert.equal(cleanEval.selectedScore, 100)
  assert.equal(cleanEval.nextDiceCount, 5)
})

test('lockSelectedDice handles Hot Dice by resetting diceAvailable to 6 and incrementing hotStreak', () => {
  let turn = applyRollToTurn(createTurnState(), DEFAULT_VIRTUAL_SETTINGS, fixedRng([1, 2, 3, 4, 5, 6]))
  assert.equal(turn.phase, 'rolled')
  assert.deepEqual(bestScoringIndices(turn.rolled, DEFAULT_VIRTUAL_SETTINGS), [0, 1, 2, 3, 4, 5])
  for (let i = 0; i < 6; i += 1) turn = toggleTurnDie(turn, i)

  const locked = lockSelectedDice(turn, DEFAULT_VIRTUAL_SETTINGS)
  assert.equal(locked.ok, true)
  assert.equal(locked.hot, true)
  assert.equal(locked.turn.turnPoints, 1500)
  assert.equal(locked.turn.diceAvailable, 6)
  assert.equal(locked.turn.hotStreak, 1)
  assert.equal(locked.turn.phase, 'ready')
})

test('commitVirtualTurn enforces opening threshold and Final Round equal-turns finish', () => {
  let game = createVirtualFarkleGame({
    players: [
      { id: 'p_a', name: 'Alice' },
      { id: 'p_b', name: 'Bob' },
    ],
    settings: { target: 2000, opening: 500 },
  })

  // Alice banks 300 -> below 500 opening, stays at 0 off board
  game = commitVirtualTurn(game, { points: 300 })
  assert.equal(game.players[0].total, 0)
  assert.equal(game.players[0].onBoard, false)
  assert.equal(game.lastTurnSummary.stayedOffBoard, true)
  assert.equal(game.currentPlayerIndex, 1)

  // Bob banks 2100 -> gets on board and triggers Final Round (1 player left: Alice!)
  game = commitVirtualTurn(game, { points: 2100 })
  assert.equal(game.players[1].total, 2100)
  assert.equal(game.players[1].onBoard, true)
  assert.equal(game.finalRoundTriggeredBy, 'p_b')
  assert.equal(game.finalRoundRemaining, 1)
  assert.equal(game.finished, false)
  assert.equal(game.currentPlayerIndex, 0)

  // Alice gets her final turn and banks 2500 -> overtakes Bob and wins!
  game = commitVirtualTurn(game, { points: 2500, hotDice: 1 })
  assert.equal(game.finished, true)
  assert.deepEqual(game.winnerIds, ['p_a'])
  assert.equal(game.players[0].total, 2500)
  assert.equal(game.players[0].hotDice, 1)

  // Export to standard scorebook format preserves players, rounds, settings, finishedAt
  const exported = toScorebookGame(game)
  assert.equal(exported.gameId, 'farkle')
  assert.equal(exported.players.length, 2)
  assert.ok(exported.finishedAt)
  assert.equal(exported.rounds.length, 2)
})

test('chooseBotMove picks valid scoring dice and respects opening & Hot Dice rules', () => {
  const game = createVirtualFarkleGame({
    players: [BOT_PROFILES[1]],
    settings: { target: 10000, opening: 500 },
  })

  // Off board with only 150 -> bot must roll again
  const lowRoll = applyRollToTurn(createTurnState(), game.settings, fixedRng([1, 5, 2, 3, 4, 6]))
  const lowMove = chooseBotMove(lowRoll, game)
  assert.equal(lowMove.action, 'roll')
  assert.ok(lowMove.selectIndices.length >= 2)

  // Straight (Hot Dice, 1500) -> bot selects all 6 and rolls all 6
  const hotRoll = applyRollToTurn(createTurnState(), game.settings, fixedRng([1, 2, 3, 4, 5, 6]))
  const hotMove = chooseBotMove(hotRoll, game)
  assert.equal(hotMove.selectIndices.length, 6)
  assert.equal(hotMove.action, 'roll')
})

test('router resolves /play/farkle cleanly', () => {
  assert.deepEqual(readRoute('/play/farkle'), { type: 'play', gameId: 'farkle' })
  assert.equal(hrefForRoute({ type: 'play', gameId: 'farkle' }), '/play/farkle')
})
