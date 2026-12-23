import { num } from '../../lib/util.js'

export default {
  id: 'farkle',
  name: 'Farkle',
  tagline: 'Push your luck with six dice',
  icon: '🎲',
  accent: '#f97316',
  minPlayers: 2,
  maxPlayers: 12,
  betterIs: 'high',
  roundNoun: 'Turn',
  roundTitle: (i) => `Turn ${i + 1}`,
  maxRounds: () => null,
  defaultSettings: {
    target: 10000,
    opening: 500,
    straight: 1500,
    threePairs: 1500,
    twoTriplets: 2500,
    multiRule: 'fixed',
  },
  settingsFields: [
    { key: 'target', label: 'Target score', type: 'number', min: 500, step: 500 },
    { key: 'opening', label: 'Points to get on the board', type: 'number', min: 0, step: 50, help: 'Set to 0 to let players bank from their first turn.' },
    { key: 'straight', label: 'Straight (1-6)', type: 'number', min: 0, step: 100 },
    { key: 'threePairs', label: 'Three pairs', type: 'number', min: 0, step: 100 },
    { key: 'twoTriplets', label: 'Two triplets', type: 'number', min: 0, step: 100, help: '0 disables this combination.' },
    {
      key: 'multiRule',
      label: '4 / 5 / 6 of a kind',
      type: 'select',
      options: [
        { value: 'fixed', label: 'Flat 1,000 / 2,000 / 3,000' },
        { value: 'double', label: 'Double the triple per extra die' },
      ],
    },
  ],
  blankEntry: () => ({ score: '' }),
  entryScore: (entry) => num(entry.score),
  entrySummary: (entry) => {
    const v = num(entry.score)
    return v === 0 ? 'Farkle' : `${v.toLocaleString()}`
  },

  computeTotals(game) {
    const totals = {}
    for (const p of game.players) totals[p.id] = { total: 0, onBoard: game.settings.opening <= 0 }
    for (const round of game.rounds) {
      for (const p of game.players) {
        const entry = round.entries[p.id]
        if (!entry) continue
        const value = num(entry.score)
        const t = totals[p.id]
        if (!t.onBoard) {
          if (value >= game.settings.opening) {
            t.onBoard = true
            t.total += value
          }
          // Otherwise nothing banks — the player stays off the board.
        } else {
          t.total += value
        }
      }
    }
    for (const p of game.players) {
      const t = totals[p.id]
      t.note = t.onBoard ? null : 'not on board'
    }
    return totals
  },

  checkStatus(game, totals) {
    const leaders = game.players
      .map((p) => ({ id: p.id, total: totals[p.id].total }))
      .sort((a, b) => b.total - a.total)
    const top = leaders[0]
    if (game.rounds.length > 0 && top && top.total >= game.settings.target) {
      return { finished: true, winnerId: top.id }
    }
    return { finished: false, winnerId: null }
  },
}
