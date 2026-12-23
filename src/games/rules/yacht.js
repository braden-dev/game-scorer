import { num } from '../../lib/util.js'

export const YACHT_CATEGORIES = Object.freeze([
  'ones', 'twos', 'threes', 'fours', 'fives', 'sixes',
  'threeOfAKind', 'fourOfAKind', 'fullHouse', 'smallStraight', 'largeStraight', 'yacht', 'chance',
])
export const CATEGORIES = YACHT_CATEGORIES

export const defaultSettings = Object.freeze({
  upperBonusThreshold: 63,
  upperBonusPoints: 35,
  extraYachtBonus: 100,
  smallStraightPoints: 30,
  largeStraightPoints: 40,
  fullHousePoints: 25,
  yachtPoints: 50,
})

export function scoreCategory(category, dice, settings = defaultSettings) {
  if (!Array.isArray(dice) || dice.length !== 5
    || !dice.every((die) => Number.isInteger(die) && die >= 1 && die <= 6)) return 0
  const counts = Array(7).fill(0)
  for (const face of dice) counts[face] += 1
  const face = YACHT_CATEGORIES.indexOf(category) + 1
  if (face >= 1 && face <= 6) return face * counts[face]
  const sum = dice.reduce((a, b) => a + b, 0)
  const most = Math.max(...counts)
  const unique = [...new Set(dice)].sort().join('')
  switch (category) {
    case 'threeOfAKind': return most >= 3 ? sum : 0
    case 'fourOfAKind': return most >= 4 ? sum : 0
    case 'fullHouse': return counts.includes(3) && counts.includes(2) ? settings.fullHousePoints : 0
    case 'smallStraight': return /1234|2345|3456/.test(unique) ? settings.smallStraightPoints : 0
    case 'largeStraight': return /12345|23456/.test(unique) ? settings.largeStraightPoints : 0
    case 'yacht': return most === 5 ? settings.yachtPoints : 0
    case 'chance': return sum
    default: return 0
  }
}

export function entryScore(entry, settings = defaultSettings) {
  if (!entry || entry.scratched) return 0
  if (entry.score !== '' && entry.score != null) return num(entry.score)
  return scoreCategory(entry.category, entry.dice, settings)
}

export default {
  id: 'yacht',
  name: 'Yacht Dice',
  minPlayers: 1,
  maxPlayers: 12,
  betterIs: 'high',
  roundNoun: 'Round',
  roundTitle: (i) => `Round ${i + 1}`,
  maxRounds: () => YACHT_CATEGORIES.length,
  categories: YACHT_CATEGORIES,
  defaultSettings,
  blankEntry: () => ({ category: '', score: '', scratched: false, dice: [] }),
  entryScore,
  entrySummary: (entry, settings) => entry.scratched ? 'Scratched' : String(entryScore(entry, settings)),

  computeTotals(game) {
    const { settings } = game
    return Object.fromEntries(game.players.map(({ id }) => {
      let upper = 0
      let lower = 0
      let extraBonus = 0
      const categories = {}
      for (const { entries } of game.rounds) {
        const entry = entries[id]
        const index = YACHT_CATEGORIES.indexOf(entry?.category)
        if (index < 0 || Object.hasOwn(categories, entry.category)) continue
        if (categories.yacht > 0 && scoreCategory('yacht', entry.dice, settings) > 0) {
          extraBonus += settings.extraYachtBonus
        }
        const score = entryScore(entry, settings)
        categories[entry.category] = score
        if (index < 6) upper += score
        else lower += score
      }
      const upperBonus = upper >= settings.upperBonusThreshold ? settings.upperBonusPoints : 0
      return [id, {
        total: upper + lower + upperBonus + extraBonus,
        upper, lower, upperBonus, extraBonus, categories,
        note: upperBonus ? `+${upperBonus} upper bonus` : null,
      }]
    }))
  },

  checkStatus(game, totals) {
    const finished = game.rounds.length >= YACHT_CATEGORIES.length
    const winner = game.players.slice().sort((a, b) => totals[b.id].total - totals[a.id].total)[0]
    return { finished, winnerId: finished ? winner?.id ?? null : null }
  },
}
