import test from 'node:test'
import assert from 'node:assert/strict'
import { bustProbability, bustTable, formatOdds, riskBand } from '../src/games/farkleOdds.js'

const DEFAULTS = { target: 10000, opening: 500, straight: 1500, threePairs: 1500, twoTriplets: 2500, multiRule: 'fixed' }

function pct(p) {
  return Math.round(p * 10000) / 100
}

test('bust odds match the exact enumeration for default rules', () => {
  assert.deepEqual(
    [6, 5, 4, 3, 2, 1].map((n) => pct(bustProbability(n, DEFAULTS))),
    [2.31, 7.72, 15.74, 27.78, 44.44, 66.67],
  )
})

test('exact fractions behind the published odds', () => {
  assert.equal(bustProbability(1, DEFAULTS), 4 / 6)
  assert.equal(bustProbability(2, DEFAULTS), 16 / 36)
  assert.equal(bustProbability(3, DEFAULTS), 60 / 216)
  assert.equal(bustProbability(4, DEFAULTS), 204 / 1296)
  assert.equal(bustProbability(5, DEFAULTS), 600 / 7776)
  assert.equal(bustProbability(6, DEFAULTS), 1080 / 46656)
})

test('disabling three pairs makes six-dice rolls riskier', () => {
  const noPairs = { ...DEFAULTS, threePairs: 0 }
  // 360 three-pair rolls of only 2/3/4/6 stop scoring.
  assert.equal(bustProbability(6, noPairs), 1440 / 46656)
  assert.equal(bustProbability(5, noPairs), bustProbability(5, DEFAULTS))
})

test('bust table is memoized per scoring-relevant rule set', () => {
  assert.equal(bustTable(DEFAULTS), bustTable({ ...DEFAULTS, target: 5000, opening: 0 }))
  assert.notEqual(bustTable(DEFAULTS), bustTable({ ...DEFAULTS, threePairs: 0 }))
  assert.equal(bustTable(DEFAULTS).length, 7)
})

test('invalid dice counts return null', () => {
  for (const n of [0, 7, -1, 2.5, 'x', null]) assert.equal(bustProbability(n, DEFAULTS), null)
})

test('formats odds and risk bands for the arc', () => {
  assert.equal(formatOdds(1080 / 46656), '2.3%')
  assert.equal(formatOdds(60 / 216), '28%')
  assert.equal(formatOdds(null), '—')
  assert.equal(riskBand(0.0231), 'safe')
  assert.equal(riskBand(0.2778), 'tense')
  assert.equal(riskBand(0.6667), 'danger')
})
