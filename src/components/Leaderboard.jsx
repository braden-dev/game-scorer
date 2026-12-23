import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Flame, Medal } from 'lucide-react'
import { buildLeaderboard, sameLeaderboardScore } from '../lib/stats.js'
import { groupIntoSessions } from '../lib/sessions.js'
import { navigate } from '../lib/router.js'
import { GAMES } from '../games/index.js'
import { GameGlyph } from '../ui/glyphs/index.jsx'
import { ChipRow } from './fields.jsx'
import PlayerChip from './PlayerChip.jsx'
import Podium from './Podium.jsx'
import TabBar from './TabBar.jsx'

const DAY_MS = 24 * 3600 * 1000
const WEEK_MS = 7 * DAY_MS

const SORTS = [
  { value: 'wins', label: 'Wins' },
  { value: 'winRate', label: 'Win rate' },
  { value: 'streak', label: 'Streak' },
  { value: 'games', label: 'Games' },
  { value: 'average', label: 'Avg finish' },
]

function displayAverage(value) {
  return value == null ? '—' : value.toFixed(2)
}

function plural(count, noun) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

/** The headline number for a row, matching the active sort. */
export function leaderboardMetric(entry, sortBy) {
  switch (sortBy) {
    case 'winRate': return { value: `${Math.round(entry.winRate * 100)}%`, label: 'win rate' }
    case 'games': return { value: String(entry.games), label: entry.games === 1 ? 'game' : 'games' }
    case 'streak': return { value: String(entry.currentWinStreak ?? 0), label: 'win streak' }
    case 'average': return { value: displayAverage(entry.averageFinish), label: 'avg finish' }
    default: return { value: String(entry.wins), label: entry.wins === 1 ? 'win' : 'wins' }
  }
}

/** Keep only active roster people, then re-rank so ties still share a place. */
export function rankForRoster(entries, roster, sortBy = 'wins') {
  const activeIds = Array.isArray(roster)
    ? new Set(roster.filter((person) => person && !person.deletedAt && !person.deleted_at).map((person) => person.id))
    : null
  const ranked = []
  for (const entry of entries) {
    if (activeIds && !activeIds.has(entry.personId)) continue
    const previous = ranked[ranked.length - 1]
    const rank = previous && sameLeaderboardScore(entry, previous, sortBy) ? previous.rank : ranked.length + 1
    ranked.push({ ...entry, rank })
  }
  return ranked
}

/** Start of tonight's session if the newest game night is still warm (< 12h). */
function tonightStart(games, now) {
  const [latest] = groupIntoSessions(games.filter((game) => game && !game.deletedAt && !game.deleted_at))
  if (!latest || latest.id === 'session_undated') return null
  return now - latest.end < 12 * 3600 * 1000 ? latest.start : null
}

function Movement({ move }) {
  if (!move) return <span className="lb-move" aria-hidden="true" />
  if (move.isNew) return <span className="lb-move new" title="New on the board this week">NEW</span>
  if (!move.delta) return <span className="lb-move same" aria-label="No change this week">–</span>
  const up = move.delta > 0
  const Icon = up ? ArrowUp : ArrowDown
  return (
    <span className={`lb-move ${up ? 'up' : 'down'}`} aria-label={`${up ? 'Up' : 'Down'} ${Math.abs(move.delta)} this week`}>
      <Icon size={12} strokeWidth={2.6} aria-hidden="true" />{Math.abs(move.delta)}
    </span>
  )
}

export default function Leaderboard({ games = [], roster, onNavigate = navigate, onOpenSettings }) {
  const [gameId, setGameId] = useState('all')
  const [period, setPeriod] = useState('all')
  const [sortBy, setSortBy] = useState('wins')
  const now = Date.now()

  const tonight = useMemo(() => tonightStart(games, now), [games])
  const playedIds = new Set(games.filter((game) => game && !game.deletedAt && !game.deleted_at).map((game) => game.gameId))
  const gameOptions = [
    { value: 'all', label: 'All games' },
    ...GAMES.filter((definition) => playedIds.has(definition.id)).map((definition) => ({
      value: definition.id,
      label: definition.name,
      glyph: <GameGlyph gameId={definition.id} size={16} />,
    })),
  ]
  const periodOptions = [
    { value: 'all', label: 'All time' },
    { value: 'month', label: '30 days' },
    { value: 'week', label: '7 days' },
    ...(tonight !== null ? [{ value: 'tonight', label: 'Tonight' }] : []),
  ]
  const activePeriod = period === 'tonight' && tonight === null ? 'all' : period
  const since = activePeriod === 'month' ? now - 30 * DAY_MS
    : activePeriod === 'week' ? now - WEEK_MS
      : activePeriod === 'tonight' ? tonight
        : undefined
  const options = { gameId, since, sortBy }

  const ranked = rankForRoster(buildLeaderboard(games, options), roster, sortBy)
  // Weekly movement only reads sensibly for the all-time board.
  const movement = new Map()
  if (activePeriod === 'all' && ranked.length > 1) {
    const before = rankForRoster(buildLeaderboard(games, { ...options, until: now - WEEK_MS }), roster, sortBy)
    const previousRanks = new Map(before.map((entry) => [entry.personId, entry.rank]))
    for (const entry of ranked) {
      const previousRank = previousRanks.get(entry.personId) ?? null
      movement.set(entry.personId, {
        delta: previousRank === null ? null : previousRank - entry.rank,
        isNew: previousRank === null && before.length > 0,
      })
    }
  }

  const podiumEntries = ranked.slice(0, 3).map((entry, index) => {
    const metric = leaderboardMetric(entry, sortBy)
    return {
      id: entry.personId,
      name: entry.name,
      rank: entry.rank,
      index,
      value: metric.value,
      sub: metric.label,
    }
  })

  return (
    <main className="leaderboard-page view-page has-tabbar">
      <header className="view-head page-head">
        <div>
          <p className="eyebrow"><Medal size={14} aria-hidden="true" /> Hall of fame</p>
          <h1>Leaderboard</h1>
          <p className="view-sub">Finished games only</p>
        </div>
      </header>

      <div className="filter-stack" aria-label="Leaderboard filters">
        <ChipRow label="Game" value={gameId} onChange={setGameId} options={gameOptions} />
        <ChipRow label="Period" value={activePeriod} onChange={setPeriod} options={periodOptions} />
        <ChipRow label="Sort" value={sortBy} onChange={setSortBy} options={SORTS} />
      </div>

      {ranked.length > 0 && (
        <section className="lb-podium felt-mat" aria-label="Top three">
          <Podium entries={podiumEntries} onSelect={(entry) => onNavigate({ type: 'person', id: entry.id })} />
        </section>
      )}

      {ranked.length > 0 ? (
        <ol className="leaderboard-list">
          {ranked.map((entry, index) => {
            const metric = leaderboardMetric(entry, sortBy)
            const streak = entry.currentWinStreak ?? 0
            return (
              <li key={entry.personId} className={`leaderboard-row${entry.rank === 1 ? ' top' : ''}`} style={{ '--i': index }}>
                <button type="button" className="leaderboard-open" onClick={() => onNavigate({ type: 'person', id: entry.personId })}>
                  <span className="rank">{entry.rank}</span>
                  <Movement move={movement.get(entry.personId)} />
                  <PlayerChip player={{ id: entry.personId, name: entry.name }} index={index} />
                  <span className="leaderboard-name">
                    <strong>{entry.name}</strong>
                    <span>{plural(entry.wins, 'win')} · {plural(entry.games, 'game')} · {displayAverage(entry.averageFinish)} avg</span>
                  </span>
                  {streak >= 2 && (
                    <span className={`streak-flame${streak >= 4 ? ' blazing' : ''}`} aria-label={`${streak} wins in a row`}>
                      <Flame size={15} aria-hidden="true" />{streak}
                    </span>
                  )}
                  <span className="leaderboard-metrics">
                    <strong>{metric.value}</strong>
                    <span>{metric.label}</span>
                  </span>
                </button>
              </li>
            )
          })}
        </ol>
      ) : (
        <p className="empty">
          {gameId !== 'all' || activePeriod !== 'all'
            ? 'No finished games match these filters yet.'
            : 'Finish a game to see the leaderboard. In-progress games do not count yet.'}
        </p>
      )}

      <TabBar active="leaderboard" onNavigate={onNavigate} onOpenSettings={onOpenSettings} />
    </main>
  )
}
