import { num } from '../../lib/util.js'

export const defaultSettings = Object.freeze({
  title: 'Custom Game',
  winBy: 'high',
  endBy: 'target',
  target: 100,
  rounds: 10,
  allowNegative: true,
  roundNoun: 'Round',
})

export function entryScore(entry, settings = defaultSettings) {
  const score = num(entry?.score)
  return settings.allowNegative === false ? Math.max(0, score) : score
}

export default {
  id: 'custom',
  name: 'Any Game',
  minPlayers: 1,
  maxPlayers: 12,
  betterIs: 'high',
  roundNoun: 'Round',
  roundTitle: (i, settings) => `${settings?.roundNoun || 'Round'} ${i + 1}`,
  maxRounds: (settings) => settings.endBy === 'rounds' ? settings.rounds : null,
  defaultSettings,
  blankEntry: () => ({ score: '', note: '' }),
  entryScore,
  entrySummary: (entry, settings) => String(entryScore(entry, settings)),

  computeTotals(game) {
    return Object.fromEntries(game.players.map(({ id }) => [id, {
      total: game.rounds.reduce((sum, round) => sum + entryScore(round.entries[id], game.settings), 0),
      note: null,
    }]))
  },

  checkStatus(game, totals) {
    const { endBy, winBy, rounds, target } = game.settings
    const ranked = game.players.slice().sort((a, b) =>
      (totals[a.id].total - totals[b.id].total) * (winBy === 'low' ? 1 : -1))
    const finished = endBy === 'manual'
      ? Boolean(game.manualFinished || game.finishedAt)
      : endBy === 'rounds'
        ? game.rounds.length >= rounds
        : game.rounds.length > 0 && game.players.some(({ id }) => totals[id].total >= target)
    return { finished, winnerId: finished ? ranked[0]?.id ?? null : null }
  },
}
