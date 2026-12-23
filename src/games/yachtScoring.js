/**
 * Pure Yacht Dice scoring (no JSX) so the game definition, stats, and any
 * server-side referee can share one implementation.
 *
 * Entry shape: `{ category: '', score: '', scratched: false, dice: [] }`.
 * The stored `score` is the source of truth for totals; dice are kept so the
 * scorecard can show what was rolled and so a second yacht earns its bonus.
 */

import { num } from '../lib/util.js'

export const YACHT_CATEGORIES = Object.freeze([
  'ones',
  'twos',
  'threes',
  'fours',
  'fives',
  'sixes',
  'threeOfAKind',
  'fourOfAKind',
  'fullHouse',
  'smallStraight',
  'largeStraight',
  'yacht',
  'chance',
])

export const UPPER_CATEGORIES = Object.freeze(['ones', 'twos', 'threes', 'fours', 'fives', 'sixes'])

export const CATEGORY_LABELS = Object.freeze({
  ones: 'Ones',
  twos: 'Twos',
  threes: 'Threes',
  fours: 'Fours',
  fives: 'Fives',
  sixes: 'Sixes',
  threeOfAKind: '3 of a kind',
  fourOfAKind: '4 of a kind',
  fullHouse: 'Full house',
  smallStraight: 'Small straight',
  largeStraight: 'Large straight',
  yacht: 'Yacht',
  chance: 'Chance',
})

export const CATEGORY_HINTS = Object.freeze({
  ones: 'Sum of 1s',
  twos: 'Sum of 2s',
  threes: 'Sum of 3s',
  fours: 'Sum of 4s',
  fives: 'Sum of 5s',
  sixes: 'Sum of 6s',
  threeOfAKind: '3+ alike · sum all',
  fourOfAKind: '4+ alike · sum all',
  fullHouse: 'Three + a pair',
  smallStraight: '4 in a row',
  largeStraight: '5 in a row',
  yacht: 'All five alike',
  chance: 'Sum of all dice',
})

export const YACHT_DEFAULT_SETTINGS = Object.freeze({
  upperBonusThreshold: 63,
  upperBonusPoints: 35,
  extraYachtBonus: 100,
  smallStraightPoints: 30,
  largeStraightPoints: 40,
  fullHousePoints: 25,
  yachtPoints: 50,
})

export const YACHT_ROUNDS = YACHT_CATEGORIES.length

const UPPER_FACE = { ones: 1, twos: 2, threes: 3, fours: 4, fives: 5, sixes: 6 }

export function isUpperCategory(category) {
  return Object.hasOwn(UPPER_FACE, category)
}

/** Keeps only whole dice faces 1-6, at most five of them. */
export function cleanDice(dice) {
  if (!Array.isArray(dice)) return []
  return dice
    .map((d) => Number(d))
    .filter((d) => Number.isInteger(d) && d >= 1 && d <= 6)
    .slice(0, 5)
}

export function countFaces(dice) {
  const counts = [0, 0, 0, 0, 0, 0, 0]
  for (const d of cleanDice(dice)) counts[d] += 1
  return counts
}

function sum(dice) {
  return cleanDice(dice).reduce((a, b) => a + b, 0)
}

export function isYacht(dice) {
  const clean = cleanDice(dice)
  return clean.length === 5 && clean.every((d) => d === clean[0])
}

function hasRun(counts, length) {
  let run = 0
  for (let face = 1; face <= 6; face += 1) {
    run = counts[face] > 0 ? run + 1 : 0
    if (run >= length) return true
  }
  return false
}

/**
 * Points the five dice would earn in `category`. Returns null until all five
 * dice are known. `joker` lets an extra yacht stand in for a full house or
 * straight once the yacht box is already filled.
 */
export function scoreCategory(category, dice, settings = YACHT_DEFAULT_SETTINGS, { joker = false } = {}) {
  const clean = cleanDice(dice)
  if (clean.length !== 5) return null
  const s = { ...YACHT_DEFAULT_SETTINGS, ...(settings || {}) }
  const counts = countFaces(clean)
  const most = Math.max(...counts.slice(1))
  const yacht = most === 5

  if (isUpperCategory(category)) return counts[UPPER_FACE[category]] * UPPER_FACE[category]
  switch (category) {
    case 'threeOfAKind':
      return most >= 3 ? sum(clean) : 0
    case 'fourOfAKind':
      return most >= 4 ? sum(clean) : 0
    case 'fullHouse': {
      if (yacht && joker) return s.fullHousePoints
      const shape = counts.slice(1).filter(Boolean).sort((a, b) => a - b).join('')
      return shape === '23' ? s.fullHousePoints : 0
    }
    case 'smallStraight':
      return hasRun(counts, 4) || (yacht && joker) ? s.smallStraightPoints : 0
    case 'largeStraight':
      return hasRun(counts, 5) || (yacht && joker) ? s.largeStraightPoints : 0
    case 'yacht':
      return yacht ? s.yachtPoints : 0
    case 'chance':
      return sum(clean)
    default:
      return 0
  }
}

/** The points a saved entry contributes before bonuses. */
export function yachtEntryScore(entry) {
  if (!entry || entry.scratched) return 0
  return num(entry.score)
}

/**
 * Per-player scorecards for the whole game.
 * `filled[category] = { round, score, scratched, dice }` for the first round
 * that used each category.
 */
export function computeYachtTotals(game) {
  const settings = { ...YACHT_DEFAULT_SETTINGS, ...(game.settings || {}) }
  const totals = {}
  for (const p of game.players) {
    totals[p.id] = {
      total: 0,
      base: 0,
      upper: 0,
      lower: 0,
      upperBonus: 0,
      extraYachts: 0,
      yachts: 0,
      filledCount: 0,
      filled: {},
      note: null,
    }
  }

  game.rounds.forEach((round, roundIndex) => {
    for (const p of game.players) {
      const entry = round.entries?.[p.id]
      const t = totals[p.id]
      if (!entry || !t) continue
      const score = yachtEntryScore(entry)
      const category = YACHT_CATEGORIES.includes(entry.category) ? entry.category : null
      t.base += score
      if (!category) continue

      if (isUpperCategory(category)) t.upper += score
      else t.lower += score

      const priorYacht = t.filled.yacht
      if (
        category !== 'yacht'
        && isYacht(entry.dice)
        && priorYacht
        && !priorYacht.scratched
        && num(priorYacht.score) === settings.yachtPoints
      ) {
        t.extraYachts += 1
      }
      if (category === 'yacht' && !entry.scratched && score === settings.yachtPoints) t.yachts += 1

      if (!t.filled[category]) {
        t.filled[category] = {
          round: roundIndex,
          score,
          scratched: Boolean(entry.scratched),
          dice: cleanDice(entry.dice),
        }
        t.filledCount += 1
      }
    }
  })

  for (const p of game.players) {
    const t = totals[p.id]
    t.upperBonus = t.upper >= settings.upperBonusThreshold ? settings.upperBonusPoints : 0
    t.yachts += t.extraYachts
    t.total = t.base + t.upperBonus + t.extraYachts * settings.extraYachtBonus
    const bits = []
    if (t.upperBonus) bits.push(`+${t.upperBonus} bonus`)
    else if (t.upper > 0) bits.push(`upper ${t.upper}/${settings.upperBonusThreshold}`)
    if (t.yachts) bits.push(`${t.yachts} yacht${t.yachts === 1 ? '' : 's'}`)
    t.note = bits.length ? bits.join(' · ') : null
  }
  return totals
}

/**
 * Categories still open for a player, treating whatever they chose in
 * `roundIndex` (the round being edited) as open again.
 */
export function openCategories(playerTotals, roundIndex) {
  const filled = playerTotals?.filled || {}
  return YACHT_CATEGORIES.filter((category) => !filled[category] || filled[category].round === roundIndex)
}

/**
 * Scores every open category for the given dice, best first.
 * Each option: `{ category, score, joker, bonus }`.
 */
export function rankOptions(dice, playerTotals, roundIndex, settings = YACHT_DEFAULT_SETTINGS) {
  const s = { ...YACHT_DEFAULT_SETTINGS, ...(settings || {}) }
  if (cleanDice(dice).length !== 5) return []
  const filledYacht = playerTotals?.filled?.yacht
  const yachtBoxFilled = Boolean(filledYacht && filledYacht.round !== roundIndex)
  const joker = isYacht(dice) && yachtBoxFilled
  const bonus = joker && !filledYacht.scratched && num(filledYacht.score) === s.yachtPoints
  return openCategories(playerTotals, roundIndex)
    .map((category, order) => ({
      category,
      score: scoreCategory(category, dice, s, { joker }),
      joker,
      bonus: bonus && category !== 'yacht',
      order,
    }))
    .sort((a, b) => b.score - a.score || a.order - b.order)
}
