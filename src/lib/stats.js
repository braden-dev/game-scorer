import { GAMES_BY_ID, evaluate, getGameDef, normalizeGameSettings, resolveGameConfig } from '../games/index.js'
import { parseTimestamp } from './time.js'

const FORM_LENGTH = 10
const WEEK_MS = 7 * 24 * 3600 * 1000

const gameSpecificBuilders = {
  farkle: ({ totals }) => finalTotalMetrics(totals, 'high'),
  'dutch-blitz': ({ totals }) => ({
    ...finalTotalMetrics(totals, 'high'),
    blitzWins: totals.reduce((sum, total) => sum + (total.blitzes || 0), 0),
  }),
  'three-thirteen': ({ totals }) => ({
    ...finalTotalMetrics(totals, 'low'),
    firstOuts: totals.reduce((sum, total) => sum + (total.firsts || 0), 0),
  }),
  yacht: ({ totals }) => ({
    ...finalTotalMetrics(totals, 'high'),
    upperBonuses: totals.reduce((sum, total) => sum + (total.upperBonus ? 1 : 0), 0),
    yachts: totals.reduce((sum, total) => sum + (total.yachts || 0), 0),
  }),
  custom: ({ totals, records }) => {
    const betterIs = resolveGameConfig(getGameDef('custom'), normalizeGameSettings('custom', records[0]?.game?.settings)).betterIs
    return finalTotalMetrics(totals, betterIs)
  },
}

/** Custom games are grouped by their own title so "Hearts" and "Golf" stay separate. */
function breakdownKey(game) {
  if (game.gameId !== 'custom') return game.gameId
  const title = String(game.settings?.title ?? '').trim() || 'Custom Game'
  return `custom:${title.toLowerCase()}`
}

function customTitle(game) {
  return String(game.settings?.title ?? '').trim() || 'Custom Game'
}

function recordTime(record) {
  return parseTimestamp(record.game.finishedAt) ?? parseTimestamp(record.game.createdAt)
}

function numberOrNull(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function finalTotalMetrics(totals, betterIs) {
  const values = totals.map(({ total }) => total).filter((total) => total !== null)
  if (!values.length) return { bestFinalTotal: null, averageFinalTotal: null }

  return {
    bestFinalTotal: betterIs === 'low' ? Math.min(...values) : Math.max(...values),
    averageFinalTotal: values.reduce((sum, total) => sum + total, 0) / values.length,
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function knownGameShape(game) {
  return isRecord(game)
    && typeof game.gameId === 'string'
    && Array.isArray(game.players)
    && game.players.every((player) => isRecord(player) && typeof player.id === 'string')
    && isRecord(game.settings)
    && Array.isArray(game.rounds)
    && game.rounds.every((round) => isRecord(round) && isRecord(round.entries))
}

function compareIds(firstId, secondId) {
  return firstId === secondId ? 0 : firstId < secondId ? -1 : 1
}

function knownGameDef(gameId) {
  if (typeof gameId !== 'string' || !Object.hasOwn(GAMES_BY_ID, gameId)) return null
  return getGameDef(gameId)
}

function compareFinishedGames(first, second) {
  const firstFinished = parseTimestamp(first.game.finishedAt)
  const secondFinished = parseTimestamp(second.game.finishedAt)
  const firstCreated = parseTimestamp(first.game.createdAt)
  const secondCreated = parseTimestamp(second.game.createdAt)
  const firstTime = firstFinished ?? firstCreated
  const secondTime = secondFinished ?? secondCreated

  if (firstTime !== null && secondTime !== null && firstTime !== secondTime) return firstTime - secondTime
  if (firstTime === null && secondTime !== null) return 1
  if (firstTime !== null && secondTime === null) return -1
  if (firstCreated !== null && secondCreated !== null && firstCreated !== secondCreated) {
    return firstCreated - secondCreated
  }
  if (firstCreated === null && secondCreated !== null) return 1
  if (firstCreated !== null && secondCreated === null) return -1
  return compareIds(first.game.id || '', second.game.id || '') || first.originalIndex - second.originalIndex
}

function normalizeStandings(evaluated) {
  const standings = Array.isArray(evaluated?.standings) ? evaluated.standings : []
  return standings
    .map((row, index) => {
      const player = row?.player || row
      const id = player?.id || row?.id
      const total = numberOrNull(row?.total ?? evaluated?.totals?.[id]?.total)
      const rank = numberOrNull(row?.rank)
      return id && total !== null ? { id, player, total, rank: rank || index + 1, source: row } : null
    })
    .filter(Boolean)
}

/**
 * Unknown game IDs are ignored. Null or empty inputs produce empty stats.
 * Known games must have the expected players, settings, rounds, and entries
 * shape. Malformed remote records are ignored with a diagnostic; evaluator
 * errors from structurally valid records are intentionally still surfaced.
 */
function evaluatedGames(games) {
  if (!Array.isArray(games)) return []

  return games.flatMap((game, originalIndex) => {
    if (!isRecord(game) || !knownGameDef(game.gameId)) return []
    if (!knownGameShape(game)) {
      console.warn(`[scorebook] Skipping malformed known game ${game?.id ?? 'unknown'} in stats`)
      return []
    }
    const evaluated = evaluate(game)
    if (evaluated?.status?.finished !== true) return []
    const standings = normalizeStandings(evaluated)
    if (!standings.length) return []
    return [{ game, evaluated, standings, originalIndex }]
  }).sort(compareFinishedGames)
}

function playerRow(record, personId) {
  return record.standings.find((row) => row.id === personId) || null
}

function favoriteGame(gameCounts) {
  return [...gameCounts.entries()]
    .sort(([firstId, firstCount], [secondId, secondCount]) => secondCount - firstCount || firstId.localeCompare(secondId))
    .at(0)?.[0] || null
}

function mostPlayedTeammate(teammateCounts) {
  return [...teammateCounts.values()]
    .sort((first, second) => second.games - first.games || first.id.localeCompare(second.id))
    .at(0) || null
}

function buildSummary(personId, records) {
  const personRecords = records
    .map((record) => ({ record, row: playerRow(record, personId) }))
    .filter(({ row }) => row)
  const games = personRecords.length
  const wins = personRecords.filter(({ row }) => row.rank === 1).length
  const gameCounts = new Map()
  const teammateCounts = new Map()
  let totalRank = 0
  let bestFinish = null
  let longestWinStreak = 0
  let currentWinStreak = 0
  const form = []

  for (const { record, row } of personRecords) {
    form.push({
      rank: row.rank,
      players: record.standings.length,
      won: row.rank === 1,
      gameId: record.game.gameId,
      recordId: record.game.id ?? null,
      at: recordTime(record),
    })
    totalRank += row.rank
    bestFinish = bestFinish === null ? row.rank : Math.min(bestFinish, row.rank)
    gameCounts.set(record.game.gameId, (gameCounts.get(record.game.gameId) || 0) + 1)
    if (row.rank === 1) {
      currentWinStreak += 1
      longestWinStreak = Math.max(longestWinStreak, currentWinStreak)
    } else {
      currentWinStreak = 0
    }

    const seenTeammates = new Set()
    for (const teammate of record.game.players || []) {
      if (!teammate?.id || teammate.id === personId || seenTeammates.has(teammate.id)) continue
      seenTeammates.add(teammate.id)
      const existing = teammateCounts.get(teammate.id) || { id: teammate.id, name: teammate.name || teammate.id, games: 0 }
      existing.games += 1
      teammateCounts.set(teammate.id, existing)
    }
  }

  const teammate = mostPlayedTeammate(teammateCounts)
  return {
    games,
    wins,
    winRate: games ? wins / games : 0,
    averageFinish: games ? totalRank / games : null,
    bestFinish,
    longestWinStreak,
    currentWinStreak,
    favoriteGame: favoriteGame(gameCounts),
    mostPlayedTeammate: teammate ? { ...teammate } : null,
    form: form.slice(-FORM_LENGTH),
  }
}

const LEGACY_SUMMARY_KEYS = [
  'games',
  'wins',
  'winRate',
  'averageFinish',
  'bestFinish',
  'longestWinStreak',
  'favoriteGame',
  'mostPlayedTeammate',
]

function legacySummary(summary) {
  return Object.fromEntries(LEGACY_SUMMARY_KEYS.map((key) => [key, summary[key]]))
}

function gameSpecific(personId, records) {
  const builder = gameSpecificBuilders[records[0].game.gameId]
  if (!builder) return {}

  const totals = records.map(({ evaluated }) => {
    const total = evaluated?.totals?.[personId] || {}
    return { ...total, total: numberOrNull(total.total) }
  })
  return builder({ totals, records })
}

/** Classic per-person summary (stable shape relied on by existing screens). */
export function buildPersonStats(personId, games) {
  return legacySummary(buildSummary(personId, evaluatedGames(games)))
}

/**
 * Wins, losses, and ties against every opponent who shared a finished game,
 * plus the two storylines worth telling: the Nemesis who beats this person
 * most, and the Favorite Victim this person beats most.
 */
export function buildHeadToHead(personId, games) {
  return headToHeadFromRecords(personId, evaluatedGames(games))
}

function headToHeadFromRecords(personId, records) {
  const rivals = new Map()
  for (const record of records) {
    const me = playerRow(record, personId)
    if (!me) continue
    for (const other of record.standings) {
      if (other.id === personId) continue
      const entry = rivals.get(other.id) || {
        opponentId: other.id,
        name: other.player?.name || other.id,
        games: 0,
        wins: 0,
        losses: 0,
        ties: 0,
      }
      entry.games += 1
      if (me.rank < other.rank) entry.wins += 1
      else if (me.rank > other.rank) entry.losses += 1
      else entry.ties += 1
      rivals.set(other.id, entry)
    }
  }
  const list = [...rivals.values()].sort((a, b) => (
    b.games - a.games
    || Math.abs(a.wins - a.losses) - Math.abs(b.wins - b.losses)
    || a.opponentId.localeCompare(b.opponentId)
  ))
  const pick = (score) => list
    .filter((entry) => score(entry) > 0)
    .sort((a, b) => score(b) - score(a) || b.games - a.games || a.opponentId.localeCompare(b.opponentId))
    .at(0) || null
  return {
    rivals: list,
    nemesis: pick((entry) => entry.losses - entry.wins),
    favoriteVictim: pick((entry) => entry.wins - entry.losses),
  }
}

const GAME_TITLES = {
  farkle: 'Dice Devil',
  'dutch-blitz': 'Blitz Bandit',
  'three-thirteen': 'Rummy Royalty',
  yacht: 'Captain of the Yacht',
  custom: 'House Rules Hero',
}

/** A short, earned nickname for the Player Card. */
export function derivePlayerTitle(summary) {
  if (!summary || !summary.games) return 'New to the table'
  if (summary.currentWinStreak >= 3) return 'On a heater'
  if (summary.games >= 4 && summary.winRate >= 0.5) return 'The Closer'
  if (summary.games >= 5 && summary.wins === 0) return 'Due for a win'
  if (summary.favoriteGame && GAME_TITLES[summary.favoriteGame] && summary.wins > 0) return GAME_TITLES[summary.favoriteGame]
  if (summary.averageFinish !== null && summary.averageFinish <= 1.8) return 'Steady Hand'
  return 'Regular at the table'
}

/** Everything the Player Card needs in one pass over the scorebook. */
export function buildPersonProfile(personId, games) {
  const records = evaluatedGames(games)
  const summary = buildSummary(personId, records)
  return {
    ...summary,
    title: derivePlayerTitle(summary),
    headToHead: headToHeadFromRecords(personId, records),
  }
}

export function buildGameBreakdown(personId, games) {
  const grouped = new Map()
  for (const record of evaluatedGames(games)) {
    if (!playerRow(record, personId)) continue
    const key = breakdownKey(record.game)
    const records = grouped.get(key) || []
    records.push(record)
    grouped.set(key, records)
  }

  return [...grouped.entries()]
    .sort(([firstKey], [secondKey]) => compareIds(firstKey, secondKey))
    .map(([, records]) => {
    const summary = buildSummary(personId, records)
    const { gameId } = records[0].game
    return {
      gameId,
      ...(gameId === 'custom' ? { title: customTitle(records[0].game) } : {}),
      games: summary.games,
      wins: summary.wins,
      winRate: summary.winRate,
      averageFinish: summary.averageFinish,
      gameSpecific: gameSpecific(personId, records),
    }
    })
}

const LEADERBOARD_SORTS = {
  wins: (entry) => [-entry.wins, -entry.winRate, entry.averageFinish ?? Infinity],
  winRate: (entry) => [-entry.winRate, -entry.wins, entry.averageFinish ?? Infinity],
  games: (entry) => [-entry.games, -entry.wins],
  streak: (entry) => [-entry.currentWinStreak, -entry.longestWinStreak, -entry.wins],
  average: (entry) => [entry.averageFinish ?? Infinity, -entry.games],
}

export const LEADERBOARD_SORT_KEYS = Object.freeze(Object.keys(LEADERBOARD_SORTS))

function sortKey(entry, sortBy) {
  return (LEADERBOARD_SORTS[sortBy] || LEADERBOARD_SORTS.wins)(entry)
}

/** True when two leaderboard entries share a rank under `sortBy`. */
export function sameLeaderboardScore(first, second, sortBy = 'wins') {
  const a = sortKey(first, sortBy)
  const b = sortKey(second, sortBy)
  return a.length === b.length && a.every((value, index) => value === b[index])
}

function compareKeys(first, second) {
  for (let i = 0; i < first.length; i += 1) {
    if (first[i] !== second[i]) return first[i] < second[i] ? -1 : 1
  }
  return 0
}

function filterRecords(records, { gameId, since, until } = {}) {
  const sinceTime = parseTimestamp(since)
  const untilTime = parseTimestamp(until)
  return records.filter((record) => {
    if (gameId && gameId !== 'all' && record.game.gameId !== gameId) return false
    if (sinceTime === null && untilTime === null) return true
    const time = recordTime(record)
    if (time === null) return false
    if (sinceTime !== null && time < sinceTime) return false
    if (untilTime !== null && time > untilTime) return false
    return true
  })
}

/**
 * Ranked leaderboard of everyone in finished known games.
 *
 * Options (all optional, defaults keep the classic behaviour):
 * - `gameId`: only count one game type ('all' or omitted for every game)
 * - `since` / `until`: only count games finished in that window
 * - `sortBy`: 'wins' (default) | 'winRate' | 'games' | 'streak' | 'average'
 */
export function buildLeaderboard(games, options = {}) {
  const sortBy = Object.hasOwn(LEADERBOARD_SORTS, options?.sortBy) ? options.sortBy : 'wins'
  const records = filterRecords(evaluatedGames(games), options || {})
  const people = new Map()
  for (const record of records) {
    for (const player of record.game.players || []) {
      if (player?.id && !people.has(player.id)) people.set(player.id, player)
    }
  }

  const leaderboard = [...people.entries()]
    .map(([personId, player]) => ({
      personId,
      name: player.name || personId,
      ...buildSummary(personId, records),
    }))
    .filter((entry) => entry.games > 0)
    .sort((first, second) => (
      compareKeys(sortKey(first, sortBy), sortKey(second, sortBy))
      || first.personId.localeCompare(second.personId)
    ))

  let rank = 1
  return leaderboard.map((entry, index) => {
    const previous = leaderboard[index - 1]
    const tied = previous && sameLeaderboardScore(entry, previous, sortBy)
    if (!tied) rank = index + 1
    return { rank, ...entry }
  })
}

/**
 * Week-over-week rank movement for the leaderboard badges.
 * @returns {Map<string, { previousRank: number|null, delta: number|null, isNew: boolean }>}
 */
export function buildLeaderboardMovement(games, options = {}, now = Date.now(), windowMs = WEEK_MS) {
  const current = buildLeaderboard(games, options)
  const before = buildLeaderboard(games, { ...options, until: now - windowMs })
  const previousRanks = new Map(before.map((entry) => [entry.personId, entry.rank]))
  const movement = new Map()
  for (const entry of current) {
    const previousRank = previousRanks.get(entry.personId) ?? null
    movement.set(entry.personId, {
      previousRank,
      delta: previousRank === null ? null : previousRank - entry.rank,
      isNew: previousRank === null && before.length > 0,
    })
  }
  return movement
}
