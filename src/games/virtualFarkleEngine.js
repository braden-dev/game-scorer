/**
 * Pure, deterministic-testable game engine for Virtual Farkle.
 * Handles fair dice rolls, official scoring validation, Hot Dice chains,
 * opening-board threshold, Final Round equal-turns finish, and Bot AI.
 */

import { scoreDice, describeDice } from './farkleScoring.js'
import { bustProbability } from './farkleOdds.js'
import { uid } from '../lib/util.js'

export const DEFAULT_VIRTUAL_SETTINGS = Object.freeze({
  target: 10000,
  opening: 500,
  straight: 1500,
  threePairs: 1500,
  twoTriplets: 2500,
  multiRule: 'fixed',
  piggyback: true,
})

export const BOT_PROFILES = Object.freeze([
  {
    id: 'bot_clara',
    name: 'Clara (Bot)',
    isBot: true,
    personality: 'cautious',
    tagline: 'Banks early & plays the odds',
  },
  {
    id: 'bot_ben',
    name: 'Ben (Bot)',
    isBot: true,
    personality: 'balanced',
    tagline: 'Calculates bust risk every roll',
  },
  {
    id: 'bot_rex',
    name: 'Rex (Bot)',
    isBot: true,
    personality: 'reckless',
    tagline: 'Chases Hot Dice & big swings',
  },
])

/** Cryptographically fair die roll (1..6) using rejection sampling. */
export function fairDie(rng = null) {
  if (typeof rng === 'function') {
    const v = Math.floor(rng() * 6) + 1
    return Math.max(1, Math.min(6, v))
  }
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const buf = new Uint8Array(1)
    while (true) {
      globalThis.crypto.getRandomValues(buf)
      if (buf[0] < 252) return (buf[0] % 6) + 1
    }
  }
  return Math.floor(Math.random() * 6) + 1
}

export function rollDice(count, rng = null) {
  const n = Math.max(1, Math.min(6, Number(count) || 6))
  return Array.from({ length: n }, () => fairDie(rng))
}

export function facesToCounts(faces) {
  const counts = [0, 0, 0, 0, 0, 0, 0]
  for (const f of faces) {
    if (f >= 1 && f <= 6) counts[f] += 1
  }
  return counts
}

/**
 * Find indices of dice in `rolled` that contribute to the highest-scoring
 * interpretation (used for "Select scoring" button and Bot AI).
 */
export function bestScoringIndices(rolled, settings) {
  const fullCounts = facesToCounts(rolled)
  const full = scoreDice(fullCounts, settings)
  if (full.score === 0) return []
  if (full.dice === rolled.length) return rolled.map((_, i) => i)

  // Match counts consumed by the optimal scoreDice decomposition.
  // Try removing non-scoring faces one by one while preserving optimal (score, dice).
  const keepIndices = rolled.map((_, i) => i)
  for (let i = rolled.length - 1; i >= 0; i -= 1) {
    const candidate = keepIndices.filter((idx) => idx !== i)
    const c = facesToCounts(candidate.map((idx) => rolled[idx]))
    const res = scoreDice(c, settings)
    if (res.score === full.score && res.dice === full.dice) {
      keepIndices.splice(keepIndices.indexOf(i), 1)
    }
  }
  return keepIndices
}

/**
 * Evaluate the current rolled dice and the player's selected indices.
 */
export function evaluateRollSelection(rolled, selectedIndices, settings) {
  const rollCounts = facesToCounts(rolled)
  const rollBest = scoreDice(rollCounts, settings)
  const isFarkleRoll = rolled.length > 0 && rollBest.score === 0

  const unique = [...new Set(selectedIndices)].filter((i) => i >= 0 && i < rolled.length)
  const selFaces = unique.map((i) => rolled[i])
  const selCounts = facesToCounts(selFaces)
  const selResult = scoreDice(selCounts, settings)
  const hasStraySelection = unique.length > 0 && selResult.dice < unique.length
  const validSelection = unique.length > 0 && selResult.score > 0 && !hasStraySelection
  const remainingAfterKeep = rolled.length - unique.length
  const triggersHotDice = validSelection && remainingAfterKeep === 0

  return {
    rollBest,
    isFarkleRoll,
    selectedCount: unique.length,
    selectedScore: validSelection ? selResult.score : 0,
    rawSelectedScore: selResult.score,
    hasStraySelection,
    validSelection,
    remainingAfterKeep,
    triggersHotDice,
    nextDiceCount: triggersHotDice ? 6 : remainingAfterKeep,
    breakdown: unique.length > 0 ? describeDice(selCounts, settings) : [],
    bestAutoIndices: isFarkleRoll ? [] : bestScoringIndices(rolled, settings),
  }
}

export function createTurnState() {
  return {
    phase: 'ready',        // 'ready' | 'rolled' | 'farkled' | 'banked'
    diceAvailable: 6,
    rolled: [],            // number[] currently on the felt
    selected: [],          // indices into `rolled`
    keptGroups: [],        // Array<{ faces: number[], score: number, hot: boolean, piggybackFrom?: string }>
    turnPoints: 0,
    hotStreak: 0,
    rollNumber: 0,
    piggyback: null,       // null | { fromPlayerId, fromPlayerName, basePoints, diceRemaining }
  }
}

/**
 * Start a turn by piggybacking on the previous player's banked score and
 * remaining dice. The incoming player MUST roll those remaining dice and
 * score at least once before they are allowed to bank.
 */
export function createPiggybackTurn(offer) {
  if (!offer || !offer.points || !offer.diceRemaining) return createTurnState()
  const diceAvailable = Math.max(1, Math.min(6, Math.round(offer.diceRemaining)))
  return {
    ...createTurnState(),
    diceAvailable,
    turnPoints: offer.points,
    keptGroups: [
      {
        faces: Array.isArray(offer.keptFaces) ? offer.keptFaces : [],
        score: offer.points,
        hot: false,
        piggybackFrom: offer.playerName,
      },
    ],
    piggyback: {
      fromPlayerId: offer.playerId,
      fromPlayerName: offer.playerName,
      basePoints: offer.points,
      diceRemaining: diceAvailable,
    },
  }
}

/**
 * Return piggyback eligibility for the currently active player.
 * Requires: piggyback house rule enabled, 2+ players, previous player banked
 * points (> 0), and the current player is already on the board.
 */
export function getPiggybackEligibility(game) {
  if (!game || game.finished || game.settings?.piggyback === false || game.players.length < 2) {
    return { offer: null, eligible: false, reason: null }
  }
  const offer = game.piggybackOffer
  const current = game.players[game.currentPlayerIndex]
  if (!offer || !current || offer.points <= 0 || offer.playerId === current.id) {
    return { offer: null, eligible: false, reason: null }
  }
  if (!current.onBoard) {
    return { offer, eligible: false, reason: 'not-on-board' }
  }
  return { offer, eligible: true, reason: null }
}

export function applyRollToTurn(turn, settings, rng = null) {
  const count = turn.diceAvailable > 0 ? turn.diceAvailable : 6
  const rolled = rollDice(count, rng)
  const evalResult = evaluateRollSelection(rolled, [], settings)
  return {
    ...turn,
    phase: evalResult.isFarkleRoll ? 'farkled' : 'rolled',
    rolled,
    selected: [],
    rollNumber: turn.rollNumber + 1,
  }
}

export function toggleTurnDie(turn, index) {
  if (turn.phase !== 'rolled') return turn
  if (index < 0 || index >= turn.rolled.length) return turn
  const exists = turn.selected.includes(index)
  const selected = exists
    ? turn.selected.filter((i) => i !== index)
    : [...turn.selected, index].sort((a, b) => a - b)
  return { ...turn, selected }
}

/**
 * Lock selected scoring dice from the current roll and prepare the next roll.
 * Does NOT roll yet (so the UI can animate Hot Dice / Keep before rolling, or roll immediately).
 */
export function lockSelectedDice(turn, settings) {
  if (turn.phase !== 'rolled') return { ok: false, turn, error: 'Roll the dice first.' }
  const evalResult = evaluateRollSelection(turn.rolled, turn.selected, settings)
  if (!evalResult.validSelection) {
    return {
      ok: false,
      turn,
      error: evalResult.hasStraySelection ? 'Remove non-scoring dice before continuing.' : 'Select at least one scoring die.',
    }
  }
  const faces = turn.selected.map((i) => turn.rolled[i])
  const hot = evalResult.triggersHotDice
  const nextTurn = {
    ...turn,
    phase: 'ready',
    diceAvailable: hot ? 6 : evalResult.remainingAfterKeep,
    rolled: [],
    selected: [],
    keptGroups: [...turn.keptGroups, { faces, score: evalResult.selectedScore, hot }],
    turnPoints: turn.turnPoints + evalResult.selectedScore,
    hotStreak: turn.hotStreak + (hot ? 1 : 0),
  }
  return { ok: true, turn: nextTurn, hot, addedPoints: evalResult.selectedScore }
}

export function createVirtualFarkleGame({ players, settings = {} }) {
  const normalizedSettings = { ...DEFAULT_VIRTUAL_SETTINGS, ...settings }
  const normalizedPlayers = players.map((p) => ({
    id: p.id || uid('p'),
    name: p.name,
    isBot: Boolean(p.isBot),
    personality: p.personality || null,
    total: 0,
    onBoard: normalizedSettings.opening <= 0,
    farkles: 0,
    hotDice: 0,
    bestTurn: 0,
    turns: 0,
  }))
  return {
    id: uid('vf'),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    settings: normalizedSettings,
    players: normalizedPlayers,
    currentPlayerIndex: 0,
    roundNumber: 1,
    rounds: [],            // Standard Game Scorer round entries [{ id, entries, updatedAt }]
    currentRoundEntries: {},
    finalRoundTriggeredBy: null, // playerId who first crossed target
    finalRoundRemaining: null,   // number of players still owed a final turn
    finished: false,
    winnerIds: [],
    lastTurnSummary: null,
    piggybackOffer: null,
  }
}

/**
 * Commit the current player's completed turn (banked score or 0 for Farkle)
 * and advance to the next player, honoring official Final Round equal-turns rules
 * and optional Piggyback carry-over offers.
 */
export function commitVirtualTurn(
  game,
  { points, hotDice = 0, farkled = false, diceRemaining = null, keptFaces = [], piggybackedFrom = null },
) {
  if (game.finished) return game
  const now = Date.now()
  const idx = game.currentPlayerIndex
  const player = game.players[idx]
  if (!player) return game

  const rawPoints = farkled ? 0 : Math.max(0, Math.round(Number(points) || 0))
  const opening = game.settings.opening ?? 500
  let banked = 0
  let gotOnBoard = false
  let nextOnBoard = player.onBoard

  if (rawPoints > 0) {
    if (!player.onBoard) {
      if (rawPoints >= opening) {
        nextOnBoard = true
        gotOnBoard = true
        banked = rawPoints
      } else {
        banked = 0
      }
    } else {
      banked = rawPoints
    }
  }

  const nextPlayers = game.players.map((p, i) => {
    if (i !== idx) return p
    return {
      ...p,
      total: p.total + banked,
      onBoard: nextOnBoard,
      farkles: p.farkles + (farkled ? 1 : 0),
      hotDice: p.hotDice + hotDice,
      bestTurn: Math.max(p.bestTurn, banked),
      turns: p.turns + 1,
    }
  })

  const updatedPlayer = nextPlayers[idx]
  const currentRoundEntries = {
    ...game.currentRoundEntries,
    [player.id]: { score: String(rawPoints) },
  }

  let rounds = game.rounds
  let nextRoundEntries = currentRoundEntries
  let nextRoundNumber = game.roundNumber

  // Final-round tracking: once someone hits target, every OTHER player gets 1 last turn.
  let finalRoundTriggeredBy = game.finalRoundTriggeredBy
  let finalRoundRemaining = game.finalRoundRemaining

  if (finalRoundTriggeredBy === null && updatedPlayer.total >= game.settings.target) {
    finalRoundTriggeredBy = updatedPlayer.id
    finalRoundRemaining = nextPlayers.length - 1
  } else if (finalRoundTriggeredBy !== null) {
    finalRoundRemaining = Math.max(0, (finalRoundRemaining ?? 0) - 1)
  }

  const isLastSeatInRound = idx === nextPlayers.length - 1
  const finished = finalRoundTriggeredBy !== null && finalRoundRemaining === 0

  if (isLastSeatInRound || finished) {
    rounds = [...game.rounds, { id: uid('r'), entries: currentRoundEntries, updatedAt: now }]
    nextRoundEntries = {}
    if (!finished) nextRoundNumber += 1
  }

  const nextPlayerIndex = finished ? idx : (idx + 1) % nextPlayers.length
  let winnerIds = []
  if (finished) {
    const topScore = Math.max(...nextPlayers.map((p) => p.total))
    winnerIds = nextPlayers.filter((p) => p.total === topScore).map((p) => p.id)
  }

  const canOfferPiggyback = !finished
    && game.settings.piggyback !== false
    && nextPlayers.length >= 2
    && !farkled
    && banked > 0
  const piggybackOffer = canOfferPiggyback
    ? {
      playerId: player.id,
      playerName: player.name,
      points: banked,
      diceRemaining: Math.max(1, Math.min(6, Math.round(Number(diceRemaining) || 6))),
      keptFaces: Array.isArray(keptFaces) ? keptFaces.slice(-6) : [],
    }
    : null

  return {
    ...game,
    updatedAt: now,
    players: nextPlayers,
    currentPlayerIndex: nextPlayerIndex,
    roundNumber: nextRoundNumber,
    rounds,
    currentRoundEntries: nextRoundEntries,
    finalRoundTriggeredBy,
    finalRoundRemaining,
    finished,
    winnerIds,
    piggybackOffer,
    lastTurnSummary: {
      playerId: player.id,
      playerName: player.name,
      rawPoints,
      banked,
      farkled,
      hotDice,
      gotOnBoard,
      stayedOffBoard: !farkled && rawPoints > 0 && banked === 0,
      piggybackedFrom: piggybackedFrom || null,
      diceRemaining: piggybackOffer ? piggybackOffer.diceRemaining : null,
    },
  }
}

/**
 * Decide whether a Bot player should piggyback on the previous player's
 * banked points and remaining dice instead of starting fresh with 6 dice.
 */
export function chooseBotPiggyback(game) {
  const { offer, eligible } = getPiggybackEligibility(game)
  if (!eligible || !offer) return false
  const player = game.players[game.currentPlayerIndex]
  if (!player) return false

  const settings = game.settings
  const personality = player.personality || 'balanced'
  const risk = bustProbability(offer.diceRemaining, settings) ?? 0.5
  const survival = 1 - risk

  // Hot Dice carry-over (all 6 dice at 2.3% bust risk) is almost always worth taking.
  if (offer.diceRemaining >= 6 && offer.points >= 150) return true

  // In Final Round, piggyback if it meaningfully helps catch the leader.
  if (game.finalRoundTriggeredBy !== null) {
    const scoreToBeat = Math.max(...game.players.map((p) => p.total))
    const gap = scoreToBeat - player.total
    if (offer.points >= Math.min(Math.max(gap, 250), 400) && survival >= 0.35) return true
  }

  const expectedPiggyback = survival * (offer.points + offer.diceRemaining * 55)
  const thresholds = {
    cautious: { minExpected: 550, maxRisk: 0.45 },
    balanced: { minExpected: 430, maxRisk: 0.60 },
    reckless: { minExpected: 300, maxRisk: 0.72 },
  }[personality] ?? { minExpected: 430, maxRisk: 0.60 }

  return risk <= thresholds.maxRisk && expectedPiggyback >= thresholds.minExpected
}

/**
 * Decide a Bot player's next move given the current rolled dice.
 * Returns `{ selectIndices: number[], action: 'roll' | 'bank' }`.
 */
export function chooseBotMove(turn, game) {
  const player = game.players[game.currentPlayerIndex]
  const settings = game.settings
  const personality = player?.personality || 'balanced'
  const bestIndices = bestScoringIndices(turn.rolled, settings)
  if (!bestIndices.length) return { selectIndices: [], action: 'farkle' }

  const evalAll = evaluateRollSelection(turn.rolled, bestIndices, settings)
  const potentialTotal = turn.turnPoints + evalAll.selectedScore
  const nextDice = evalAll.nextDiceCount

  // If Hot Dice triggers, always take all 6 and roll again (2.3% bust risk!).
  if (evalAll.triggersHotDice) {
    // Unless banking right now already wins in the final round!
    if (game.finalRoundTriggeredBy !== null) {
      const scoreToBeat = Math.max(...game.players.map((p) => p.total))
      if (player.onBoard && player.total + potentialTotal > scoreToBeat) {
        return { selectIndices: bestIndices, action: 'bank' }
      }
    }
    return { selectIndices: bestIndices, action: 'roll' }
  }

  // Must reach opening threshold if not yet on board.
  if (!player.onBoard && settings.opening > 0 && potentialTotal < settings.opening) {
    return { selectIndices: bestIndices, action: 'roll' }
  }

  // In Final Round, keep rolling until beating the leader!
  if (game.finalRoundTriggeredBy !== null) {
    const scoreToBeat = Math.max(...game.players.map((p) => p.total))
    if (player.total + potentialTotal <= scoreToBeat) {
      return { selectIndices: bestIndices, action: 'roll' }
    }
    return { selectIndices: bestIndices, action: 'bank' }
  }

  // If banking crosses the target score, bank it!
  if (player.total + potentialTotal >= settings.target) {
    return { selectIndices: bestIndices, action: 'bank' }
  }

  const risk = bustProbability(nextDice, settings) ?? 0.5
  const thresholds = {
    cautious: { minBank: 350, maxRisk: 0.16, bankAtPoints: 500 },
    balanced: { minBank: 450, maxRisk: 0.28, bankAtPoints: 800 },
    reckless: { minBank: 700, maxRisk: 0.45, bankAtPoints: 1400 },
  }[personality] ?? { minBank: 450, maxRisk: 0.28, bankAtPoints: 800 }

  if (potentialTotal >= thresholds.bankAtPoints) {
    return { selectIndices: bestIndices, action: 'bank' }
  }
  if (nextDice >= 4 && risk <= thresholds.maxRisk) {
    return { selectIndices: bestIndices, action: 'roll' }
  }
  if (potentialTotal < thresholds.minBank && nextDice >= 2) {
    return { selectIndices: bestIndices, action: 'roll' }
  }
  return { selectIndices: bestIndices, action: risk <= thresholds.maxRisk ? 'roll' : 'bank' }
}

/**
 * Convert a finished Virtual Farkle match into a standard Game Scorer record
 * so human games can be archived into the shared scorebook and Leaderboard.
 */
export function toScorebookGame(vGame) {
  const now = Date.now()
  return {
    id: uid('g'),
    gameId: 'farkle',
    createdAt: vGame.createdAt || now,
    updatedAt: now,
    finishedAt: vGame.finished ? now : null,
    players: vGame.players.map((p) => ({ id: p.id, name: p.name })),
    settings: { ...vGame.settings },
    rounds: vGame.rounds.map((r) => ({
      id: r.id || uid('r'),
      entries: r.entries,
      updatedAt: r.updatedAt || now,
    })),
  }
}
