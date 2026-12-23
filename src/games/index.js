import farkle from './farkle.jsx'
import dutchBlitz from './dutchBlitz.jsx'
import threeThirteen from './threeThirteen.jsx'
import custom from './custom.jsx'
import yacht from './yacht.jsx'

export const GAMES = [farkle, dutchBlitz, threeThirteen, yacht, custom]

export const GAMES_BY_ID = Object.assign(
  Object.create(null),
  Object.fromEntries(GAMES.map((g) => [g.id, g])),
)

export function getGameDef(id) {
  return typeof id === 'string' && Object.hasOwn(GAMES_BY_ID, id) ? GAMES_BY_ID[id] : undefined
}

export function normalizeGameSettings(gameId, settings) {
  const def = getGameDef(gameId)
  if (!def) return settings
  const source = settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {}
  const next = { ...def.defaultSettings, ...source }

  for (const [key, defaultValue] of Object.entries(def.defaultSettings)) {
    const value = source[key]
    if (typeof defaultValue === 'number') {
      next[key] = typeof value === 'number' && Number.isFinite(value) ? value : defaultValue
    } else if (typeof defaultValue === 'string') {
      next[key] = typeof value === 'string' ? value : defaultValue
    } else if (typeof defaultValue === 'boolean') {
      next[key] = typeof value === 'boolean' ? value : defaultValue
    } else if (value === null || value === undefined) {
      next[key] = defaultValue
    }
  }

  return next
}

/**
 * Everything that can vary per game instance rather than per game type:
 * which direction wins, what a round is called, how long the game runs, and
 * the name to show. Fixed games read their static definition; `custom` games
 * resolve these from their own settings via `def.resolve(settings)`.
 *
 * @returns {{ id: string, name: string, displayName: string, betterIs: 'high'|'low',
 *   roundNoun: string, maxRounds: number|null, target: number|null }|null}
 */
export function resolveGameConfig(def, settings) {
  if (!def) return null
  const s = settings && typeof settings === 'object' ? settings : def.defaultSettings
  const maxRounds = typeof def.maxRounds === 'function' ? def.maxRounds(s) : null
  const base = {
    id: def.id,
    name: def.name,
    displayName: def.name,
    betterIs: def.betterIs === 'low' ? 'low' : 'high',
    roundNoun: def.roundNoun || 'Round',
    maxRounds: Number.isFinite(maxRounds) && maxRounds > 0 ? maxRounds : null,
    target: def.betterIs !== 'low' && typeof s?.target === 'number' && Number.isFinite(s.target) ? s.target : null,
  }
  const overrides = typeof def.resolve === 'function' ? def.resolve(s) : null
  return overrides ? { ...base, ...overrides } : base
}

/**
 * A game stores the settings it was created with, so one started before a new
 * house rule shipped is missing that key entirely — which reads as `undefined`
 * in the UI and silently scores as 0. Backfill defaults for anything absent,
 * keeping whatever the game already set.
 *
 * Runs on load and on import, so it also covers backups from older versions.
 */
export function migrateState(state) {
  return {
    ...state,
    games: state.games.map((game) => {
      const def = GAMES_BY_ID[game.gameId]
      if (!def) return game
      return { ...game, settings: normalizeGameSettings(game.gameId, game.settings) }
    }),
  }
}

/** Totals + standings + finished state for a saved game. */
export function evaluate(game) {
  const def = getGameDef(game.gameId)
  const normalizedGame = { ...game, settings: normalizeGameSettings(game.gameId, game.settings) }
  const config = resolveGameConfig(def, normalizedGame.settings)
  const totals = def.computeTotals(normalizedGame)
  const status = def.checkStatus(normalizedGame, totals)
  const standings = normalizedGame.players
    .map((p, index) => ({ player: p, index, ...totals[p.id] }))
    .sort((a, b) => (config.betterIs === 'low' ? a.total - b.total : b.total - a.total))

  let rank = 0
  let prev = null
  standings.forEach((row, i) => {
    if (prev === null || row.total !== prev) rank = i + 1
    prev = row.total
    row.rank = rank
  })

  return { def, config, totals, standings, status }
}
