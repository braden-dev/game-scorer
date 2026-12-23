import { getGameDef, normalizeGameSettings, resolveGameConfig } from '../games/index.js'

/**
 * Round-by-round cumulative totals for one game, ready for charts.
 *
 * Totals are recomputed with the game's own `computeTotals` for every prefix
 * of rounds, so game-specific rules (Farkle's opening threshold, Yacht's
 * upper bonus) show up exactly when they kick in.
 *
 * @returns {{
 *   gameId: string,
 *   betterIs: 'high'|'low',
 *   players: Array<{ id: string, name: string, index: number }>,
 *   steps: Array<{ round: number, totals: Record<string, number>, deltas: Record<string, number>, leaderIds: string[] }>,
 *   series: Array<{ id: string, name: string, index: number, values: number[] }>,
 * }|null}
 *
 * `steps[0]` is the zero baseline before any round; `steps[k]` is after round k.
 */
export function buildProgression(game) {
  const def = getGameDef(game?.gameId)
  if (!def || !Array.isArray(game.players) || !Array.isArray(game.rounds)) return null
  const settings = normalizeGameSettings(game.gameId, game.settings)
  const config = resolveGameConfig(def, settings)
  const players = game.players
    .filter((p) => p && typeof p.id === 'string')
    .map((p, index) => ({ id: p.id, name: p.name || p.id, index }))
  const rounds = game.rounds.filter((round) => round && typeof round === 'object' && round.entries && typeof round.entries === 'object')

  const zero = Object.fromEntries(players.map((p) => [p.id, 0]))
  const steps = [{ round: 0, totals: zero, deltas: { ...zero }, leaderIds: [] }]
  let previous = zero

  for (let k = 1; k <= rounds.length; k += 1) {
    const computed = def.computeTotals({ ...game, players: game.players, settings, rounds: rounds.slice(0, k) })
    const totals = {}
    const deltas = {}
    for (const p of players) {
      const value = Number(computed?.[p.id]?.total)
      totals[p.id] = Number.isFinite(value) ? value : 0
      deltas[p.id] = totals[p.id] - (previous[p.id] ?? 0)
    }
    steps.push({ round: k, totals, deltas, leaderIds: leadersOf(totals, players, config.betterIs) })
    previous = totals
  }

  return {
    gameId: game.gameId,
    betterIs: config.betterIs,
    players,
    steps,
    series: players.map((p) => ({ ...p, values: steps.map((step) => step.totals[p.id]) })),
  }
}

function leadersOf(totals, players, betterIs) {
  if (!players.length) return []
  const values = players.map((p) => totals[p.id])
  const best = betterIs === 'low' ? Math.min(...values) : Math.max(...values)
  return players.filter((p) => totals[p.id] === best).map((p) => p.id)
}

/**
 * Every round where a different player took sole possession of the lead.
 * Ties never count as a change — the previous sole leader is remembered until
 * someone else leads outright. The first outright leader is included with
 * `previousLeaderId: null`.
 *
 * @returns {Array<{ round: number, leaderId: string, previousLeaderId: string|null }>}
 */
export function leadChanges(progression) {
  if (!progression?.steps) return []
  const changes = []
  let current = null
  for (const step of progression.steps) {
    if (step.round === 0 || step.leaderIds.length !== 1) continue
    const [leaderId] = step.leaderIds
    if (leaderId !== current) {
      changes.push({ round: step.round, leaderId, previousLeaderId: current })
      current = leaderId
    }
  }
  return changes
}

/** The most recent per-player round delta, or null before the first round. */
export function lastRoundDeltas(progression) {
  const steps = progression?.steps
  if (!steps || steps.length < 2) return null
  return steps.at(-1).deltas
}
