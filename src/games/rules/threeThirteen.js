import { num } from '../../lib/util.js'

const RANKS = [
  { key: 'A', label: 'A', rank: 1 },
  { key: '2', label: '2', rank: 2 },
  { key: '3', label: '3', rank: 3 },
  { key: '4', label: '4', rank: 4 },
  { key: '5', label: '5', rank: 5 },
  { key: '6', label: '6', rank: 6 },
  { key: '7', label: '7', rank: 7 },
  { key: '8', label: '8', rank: 8 },
  { key: '9', label: '9', rank: 9 },
  { key: '10', label: '10', rank: 10 },
  { key: 'J', label: 'J', rank: 11 },
  { key: 'Q', label: 'Q', rank: 12 },
  { key: 'K', label: 'K', rank: 13 },
]

export function cardValue(rankKey, settings) {
  if (rankKey === 'JOKER') return settings.jokerValue
  const r = RANKS.find((x) => x.key === rankKey)
  if (!r) return 0
  if (r.rank === 1) return settings.aceValue
  if (r.rank <= 9) return r.rank
  return settings.faceValue === 'rank' ? r.rank : 10
}

/** Which rank is wild in a given round (round 0 deals 3 cards → 3s wild). */
export function wildFor(roundIndex) {
  const rank = roundIndex + 3
  const found = RANKS.find((r) => r.rank === rank)
  return { rank, label: found ? found.label : String(rank), cards: rank }
}

/**
 * Going out first earns the bonus; anyone else who empties their hand on the
 * final turn simply avoids penalties. Entries saved before the bonus existed
 * have no `first` flag, so they keep scoring 0 exactly as they did.
 */
function scoreEntry(entry, settings) {
  if (entry.first) return settings.firstOutBonus ?? 0
  if (entry.out) return 0
  return num(entry.points)
}

export default {
  id: 'three-thirteen',
  name: '3-13',
  tagline: 'Eleven rounds of rummy, wilds every hand',
  icon: '🃏',
  accent: '#a78bfa',
  minPlayers: 2,
  maxPlayers: 8,
  betterIs: 'low',
  roundNoun: 'Round',
  roundTitle: (i) => {
    const w = wildFor(i)
    return `Round ${i + 1} · ${w.cards} cards · ${w.label}s wild`
  },
  maxRounds: (settings) => settings.rounds,
  defaultSettings: {
    rounds: 11,
    faceValue: 'ten',
    aceValue: 1,
    jokerValue: 0,
    firstOutBonus: -5,
  },
  settingsFields: [
    { key: 'rounds', label: 'Number of rounds', type: 'number', min: 1, max: 11 },
    {
      key: 'firstOutBonus',
      label: 'First player out scores',
      type: 'number',
      min: -50,
      max: 0,
      step: 5,
      help: 'A negative number subtracts from their total. Set to 0 if going out first earns no bonus.',
    },
    {
      key: 'faceValue',
      label: '10, J, Q, K value',
      type: 'select',
      options: [
        { value: 'ten', label: '10 points each' },
        { value: 'rank', label: 'By rank (10 / 11 / 12 / 13)' },
      ],
    },
    {
      key: 'aceValue',
      label: 'Ace value',
      type: 'select',
      options: [
        { value: 1, label: '1 point (ace low)' },
        { value: 15, label: '15 points (ace high or low)' },
      ],
    },
    {
      key: 'jokerValue',
      label: 'Jokers',
      type: 'select',
      options: [
        { value: 0, label: 'Not used' },
        { value: 20, label: 'Wild — 20 points if held' },
      ],
    },
  ],
  blankEntry: () => ({ points: '', out: false, first: false }),
  entryScore: scoreEntry,
  entrySummary: (entry, settings) => {
    if (entry.first) return `🥇 ${settings.firstOutBonus ?? 0}`
    if (entry.out) return '✓ out'
    return String(num(entry.points))
  },

  /**
   * Only one player can go out first — marking someone clears whoever held it
   * before, so the round can't quietly hand out two bonuses.
   */
  normalizeEntries(entries, changedId) {
    if (!entries[changedId]?.first) return entries
    const next = {}
    for (const [id, entry] of Object.entries(entries)) {
      next[id] = id !== changedId && entry.first ? { ...entry, first: false, out: true } : entry
    }
    return next
  },

  roundWarning(entries, players) {
    const anyOut = players.some((p) => entries[p.id]?.out)
    const anyFirst = players.some((p) => entries[p.id]?.first)
    if (anyOut && !anyFirst) {
      return 'Nobody is marked as going out first, so no one gets the bonus this round.'
    }
    return null
  },

  computeTotals(game) {
    const totals = {}
    for (const p of game.players) totals[p.id] = { total: 0, outs: 0, firsts: 0 }
    for (const round of game.rounds) {
      for (const p of game.players) {
        const entry = round.entries[p.id]
        if (!entry) continue
        totals[p.id].total += scoreEntry(entry, game.settings)
        if (entry.out) totals[p.id].outs += 1
        if (entry.first) totals[p.id].firsts += 1
      }
    }
    for (const p of game.players) {
      const t = totals[p.id]
      const bits = []
      if (t.firsts) bits.push(`out first ${t.firsts}×`)
      else if (t.outs) bits.push(`out ${t.outs}×`)
      t.note = bits.length ? bits.join(' · ') : null
    }
    return totals
  },

  checkStatus(game, totals) {
    if (game.rounds.length >= game.settings.rounds) {
      const ranked = game.players
        .map((p) => ({ id: p.id, total: totals[p.id].total }))
        .sort((a, b) => a.total - b.total)
      return { finished: true, winnerId: ranked[0]?.id ?? null }
    }
    return { finished: false, winnerId: null }
  },
}
