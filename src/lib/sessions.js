import { parseTimestamp } from './time.js'

const DAY_MS = 24 * 3600 * 1000

function startOf(game) {
  return parseTimestamp(game?.createdAt) ?? parseTimestamp(game?.updatedAt) ?? parseTimestamp(game?.finishedAt)
}

function endOf(game) {
  const times = [game?.createdAt, game?.updatedAt, game?.finishedAt]
    .map(parseTimestamp)
    .filter((value) => value !== null)
  return times.length ? Math.max(...times) : null
}

/**
 * Clusters games into "Game Nights": a new session starts whenever a game
 * begins more than `gapMs` after the previous session's last activity.
 *
 * Sessions are returned newest first; games inside a session are newest first
 * too, matching the rest of the history UI. Games without any timestamp are
 * collected into a trailing undated session.
 *
 * @returns {Array<{ id: string, start: number|null, end: number|null, games: object[],
 *   playerIds: string[], gameIds: string[] }>}
 */
export function groupIntoSessions(games, gapMs = 3 * 3600 * 1000) {
  if (!Array.isArray(games)) return []
  const dated = []
  const undated = []
  for (const game of games) {
    if (!game || typeof game !== 'object') continue
    if (startOf(game) === null) undated.push(game)
    else dated.push(game)
  }
  dated.sort((a, b) => startOf(a) - startOf(b) || String(a.id ?? '').localeCompare(String(b.id ?? '')))

  const sessions = []
  let current = null
  for (const game of dated) {
    const start = startOf(game)
    const end = endOf(game) ?? start
    if (!current || start - current.end > gapMs) {
      current = { start, end, games: [] }
      sessions.push(current)
    }
    current.games.push(game)
    current.end = Math.max(current.end, end)
  }

  const finish = (session, id) => {
    const playerIds = new Set()
    const gameIds = new Set()
    for (const game of session.games) {
      gameIds.add(game.gameId)
      for (const player of game.players || []) if (player?.id) playerIds.add(player.id)
    }
    return {
      id,
      start: session.start,
      end: session.end,
      games: session.games.slice().reverse(),
      playerIds: [...playerIds],
      gameIds: [...gameIds],
    }
  }

  const result = sessions.map((session) => finish(session, `session_${session.start}`)).reverse()
  if (undated.length) result.push(finish({ start: null, end: null, games: undated.slice().reverse() }, 'session_undated'))
  return result
}

function sameDay(a, b) {
  const x = new Date(a)
  const y = new Date(b)
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate()
}

/** "Tonight", "Last night", "Friday", or "Sat, Mar 2" relative to `now`. */
export function describeSession(session, now = Date.now()) {
  if (!session || session.start === null || session.start === undefined) return 'Undated games'
  const start = session.start
  if (sameDay(start, now)) return new Date(start).getHours() >= 17 ? 'Tonight' : 'Today'
  if (sameDay(start, now - DAY_MS)) return new Date(start).getHours() >= 17 ? 'Last night' : 'Yesterday'
  const days = Math.floor((now - start) / DAY_MS)
  const date = new Date(start)
  if (days < 7 && days >= 0) return date.toLocaleDateString(undefined, { weekday: 'long' })
  const sameYear = date.getFullYear() === new Date(now).getFullYear()
  return date.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  })
}
