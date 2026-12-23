/**
 * Exact Farkle bust odds.
 *
 * Enumerates every multiset of `n` dice (with its multinomial weight) and asks
 * the real scoring engine whether anything scores. Because it reuses
 * `scoreDice`, house rules that switch whole-set combinations off (three
 * pairs, two triplets, straight) change the odds automatically.
 *
 * With the default rules the chance of farkling is:
 *   6 dice 2.31% · 5 dice 7.72% · 4 dice 15.74% · 3 dice 27.78% · 2 dice 44.44% · 1 die 66.67%
 */

import { scoreDice } from './farkleScoring.js'

const DEFAULT_RULES = Object.freeze({
  straight: 1500,
  threePairs: 1500,
  twoTriplets: 2500,
  multiRule: 'fixed',
})

const FACTORIAL = [1, 1, 2, 6, 24, 120, 720]
const tables = new Map()

/** Only the parts of the settings that can change whether a roll scores at all. */
function rulesKey(settings) {
  const s = settings || DEFAULT_RULES
  return [
    Number(s.straight) > 0 ? 1 : 0,
    Number(s.threePairs) > 0 ? 1 : 0,
    Number(s.twoTriplets) > 0 ? 1 : 0,
  ].join('')
}

/** Calls `visit(counts)` for every way to distribute `n` dice over faces 1-6. */
function forEachMultiset(n, visit) {
  const counts = [0, 0, 0, 0, 0, 0, 0]
  const place = (face, remaining) => {
    if (face === 6) {
      counts[6] = remaining
      visit(counts)
      counts[6] = 0
      return
    }
    for (let k = remaining; k >= 0; k -= 1) {
      counts[face] = k
      place(face + 1, remaining - k)
    }
    counts[face] = 0
  }
  place(1, n)
}

function multinomialWeight(counts, n) {
  let weight = FACTORIAL[n]
  for (let face = 1; face <= 6; face += 1) weight /= FACTORIAL[counts[face]]
  return weight
}

function buildTable(settings) {
  const rules = { ...DEFAULT_RULES, ...(settings || {}) }
  const table = [0]
  for (let n = 1; n <= 6; n += 1) {
    let busts = 0
    forEachMultiset(n, (counts) => {
      if (scoreDice(counts, rules).score === 0) busts += multinomialWeight(counts, n)
    })
    table.push(busts / 6 ** n)
  }
  return Object.freeze(table)
}

/** `[0, p(1 die), …, p(6 dice)]`, memoized per scoring-relevant rule set. */
export function bustTable(settings) {
  const key = rulesKey(settings)
  if (!tables.has(key)) tables.set(key, buildTable(settings))
  return tables.get(key)
}

/**
 * Probability (0-1) that rolling `diceLeft` dice scores nothing.
 * Returns null for anything outside 1-6 dice.
 */
export function bustProbability(diceLeft, settings) {
  const n = Number(diceLeft)
  if (!Number.isInteger(n) || n < 1 || n > 6) return null
  return bustTable(settings)[n]
}

/** "27.8%" style label with one decimal under 10% and whole numbers above. */
export function formatOdds(probability) {
  if (probability === null || probability === undefined || !Number.isFinite(probability)) return '—'
  const pct = probability * 100
  if (pct > 0 && pct < 10) return `${pct.toFixed(1)}%`
  return `${Math.round(pct)}%`
}

/** Traffic-light band for the risk arc: 'safe' < 12% ≤ 'tense' < 35% ≤ 'danger'. */
export function riskBand(probability) {
  if (probability === null || probability === undefined) return 'safe'
  if (probability < 0.12) return 'safe'
  if (probability < 0.35) return 'tense'
  return 'danger'
}
