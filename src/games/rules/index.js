import farkle from './farkle.js'
import dutchBlitz from './dutchBlitz.js'
import threeThirteen from './threeThirteen.js'
import custom from './custom.js'
import yacht from './yacht.js'

export { farkle, dutchBlitz, threeThirteen, custom, yacht }
export { YACHT_CATEGORIES, scoreCategory } from './yacht.js'
export const GAMES = Object.freeze([farkle, dutchBlitz, threeThirteen, custom, yacht])
export const RULES_BY_ID = Object.freeze(Object.fromEntries(GAMES.map((game) => [game.id, game])))

export function getGameRules(gameId) {
  return typeof gameId === 'string' && Object.hasOwn(RULES_BY_ID, gameId) ? RULES_BY_ID[gameId] : undefined
}

export { getGameRules as getRules, getGameRules as getGameDef }

function validSetting(value, defaultValue) {
  return typeof value === typeof defaultValue && (typeof value !== 'number' || Number.isFinite(value))
}

// Keep unknown keys so a newer version's settings can round-trip through an older client.
export function validGameSettings(gameId, settings) {
  const defaults = getGameRules(gameId)?.defaultSettings
  return Boolean(defaults && settings && typeof settings === 'object' && !Array.isArray(settings)
    && Object.entries(defaults).every(([key, initial]) =>
      !Object.hasOwn(settings, key) || validSetting(settings[key], initial)))
}

export function normalizeGameSettings(gameId, settings) {
  const defaults = getGameRules(gameId)?.defaultSettings
  if (!defaults) return settings
  const normalized = settings && typeof settings === 'object' && !Array.isArray(settings) ? { ...settings } : {}
  for (const [key, initial] of Object.entries(defaults)) {
    if (!validSetting(normalized[key], initial)) normalized[key] = initial
  }
  return normalized
}

export function evaluate(game) {
  const def = getGameRules(game.gameId)
  if (!def) throw new Error('Unsupported game type.')
  const settings = normalizeGameSettings(game.gameId, game.settings)
  const normalizedGame = { ...game, settings }
  const totals = def.computeTotals(normalizedGame)
  const status = def.checkStatus(normalizedGame, totals)
  const low = def.id === 'custom' ? settings.winBy === 'low' : def.betterIs === 'low'
  const standings = game.players
    .map((player, index) => ({ player, index, ...totals[player.id] }))
    .sort((a, b) => low ? a.total - b.total : b.total - a.total)
  standings.forEach((row, i) => {
    row.rank = i > 0 && row.total === standings[i - 1].total ? standings[i - 1].rank : i + 1
  })
  return { def, totals, standings, status }
}

export { evaluate as evaluateGame }
