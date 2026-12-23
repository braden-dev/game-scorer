import { num } from '../../lib/util.js'

export default {
  id: 'dutch-blitz',
  name: 'Dutch Blitz',
  tagline: 'A vonderful goot game — fast and loud',
  icon: '⚡',
  accent: '#facc15',
  minPlayers: 2,
  maxPlayers: 4,
  betterIs: 'high',
  roundNoun: 'Round',
  roundTitle: (i) => `Round ${i + 1}`,
  maxRounds: () => null,
  defaultSettings: {
    target: 75,
    blitzPenalty: 2,
  },
  settingsFields: [
    { key: 'target', label: 'Target score', type: 'number', min: 10, step: 5 },
    { key: 'blitzPenalty', label: 'Penalty per Blitz card left', type: 'number', min: 0, step: 1 },
  ],
  blankEntry: () => ({ dutch: '', blitz: '', blitzed: false }),
  entryScore: (entry, settings) => num(entry.dutch) - settings.blitzPenalty * num(entry.blitz),
  entrySummary: (entry, settings) => {
    const s = num(entry.dutch) - settings.blitzPenalty * num(entry.blitz)
    return `${s > 0 ? '+' : ''}${s}${entry.blitzed ? ' ⚡' : ''}`
  },

  computeTotals(game) {
    const totals = {}
    for (const p of game.players) totals[p.id] = { total: 0, blitzes: 0 }
    for (const round of game.rounds) {
      for (const p of game.players) {
        const entry = round.entries[p.id]
        if (!entry) continue
        totals[p.id].total += num(entry.dutch) - game.settings.blitzPenalty * num(entry.blitz)
        if (entry.blitzed) totals[p.id].blitzes += 1
      }
    }
    for (const p of game.players) {
      const b = totals[p.id].blitzes
      totals[p.id].note = b ? `${b} blitz${b > 1 ? 'es' : ''}` : null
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
