import { useMemo, useState } from 'react'
import { CalendarDays, Crown } from 'lucide-react'
import { GAMES, evaluate, getGameDef } from '../games/index.js'
import { navigate } from '../lib/router.js'
import { compareUpdatedAt } from '../lib/time.js'
import { describeSession, groupIntoSessions } from '../lib/sessions.js'
import { GameGlyph } from '../ui/glyphs/index.jsx'
import PlayerToken from '../ui/PlayerToken.jsx'
import { ChipRow } from './fields.jsx'
import { GameCard } from './Home.jsx'
import TabBar from './TabBar.jsx'

function isFinished(game) {
  return Boolean(game.finishedAt) || evaluate(game).status.finished
}

export function filterGames(games = [], status = 'all', gameType = 'all') {
  return games
    .filter((game) => game && !game.deletedAt && !game.deleted_at && getGameDef(game.gameId))
    .filter((game) => gameType === 'all' || game.gameId === gameType)
    .filter((game) => status === 'all' || (status === 'finished' ? isFinished(game) : !isFinished(game)))
    .sort(compareUpdatedAt)
}

/**
 * The night's headline: who won the most finished games in the session.
 * Returns null when nothing in the session has finished yet.
 */
export function sessionChampion(session) {
  const wins = new Map()
  for (const game of session.games) {
    try {
      const { standings, status } = evaluate(game)
      if (!status.finished && !game.finishedAt) continue
      const best = standings[0]
      if (!best) continue
      for (const row of standings.filter((entry) => entry.rank === best.rank)) {
        const current = wins.get(row.player.id) || { id: row.player.id, name: row.player.name, wins: 0 }
        current.wins += 1
        wins.set(row.player.id, current)
      }
    } catch {
      // A malformed remote game should never take down the history page.
    }
  }
  const ranked = [...wins.values()].sort((a, b) => b.wins - a.wins || a.name.localeCompare(b.name))
  if (!ranked.length) return null
  const tied = ranked.filter((entry) => entry.wins === ranked[0].wins)
  return { ...ranked[0], tied: tied.length > 1 ? tied : null }
}

function timeRange(session) {
  if (session.start === null) return null
  const format = (value) => new Date(value).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const start = format(session.start)
  const end = session.end && session.end - session.start > 10 * 60 * 1000 ? format(session.end) : null
  return end && end !== start ? `${start} – ${end}` : start
}

function peopleIn(session) {
  const seen = new Map()
  for (const game of session.games) {
    for (const player of game.players || []) {
      if (player?.id && !seen.has(player.id)) seen.set(player.id, player)
    }
  }
  return [...seen.values()]
}

function SessionHeader({ session, now }) {
  const label = describeSession(session, now)
  const range = timeRange(session)
  const champion = sessionChampion(session)
  const people = peopleIn(session)
  const shown = people.slice(0, 6)
  return (
    <header className="session-head">
      <div className="session-title">
        <span className="session-kicker"><CalendarDays size={13} aria-hidden="true" /> Game night</span>
        <h2>{label}</h2>
        <span className="session-meta">
          {session.games.length} game{session.games.length === 1 ? '' : 's'}
          {' · '}{people.length} player{people.length === 1 ? '' : 's'}
          {range ? ` · ${range}` : ''}
        </span>
      </div>
      <div className="session-side">
        <span className="token-stack" aria-label={people.map((person) => person.name).join(', ')}>
          {shown.map((person, index) => <PlayerToken key={person.id} player={person} index={index} size="sm" />)}
          {people.length > shown.length && <span className="token-more">+{people.length - shown.length}</span>}
        </span>
        {champion && (
          <span className="session-champ">
            <Crown size={13} aria-hidden="true" />
            {champion.tied
              ? `${champion.tied.map((entry) => entry.name).join(' & ')} split the night`
              : `${champion.name} · ${champion.wins} win${champion.wins === 1 ? '' : 's'}`}
          </span>
        )}
      </div>
    </header>
  )
}

export default function Games({ games = [], onNavigate = navigate, onOpenSettings }) {
  const [status, setStatus] = useState('all')
  const [gameType, setGameType] = useState('all')
  const gameTypes = useMemo(() => GAMES.filter((definition) => games.some((game) => !game.deletedAt && !game.deleted_at && game.gameId === definition.id)), [games])
  const visibleGames = filterGames(games, status, gameType)
  const sessions = groupIntoSessions(visibleGames)
  const now = Date.now()

  const statusOptions = [
    { value: 'all', label: 'All games' },
    { value: 'active', label: 'In progress' },
    { value: 'finished', label: 'Finished' },
  ]
  const typeOptions = [
    { value: 'all', label: 'Every game' },
    ...gameTypes.map((definition) => ({
      value: definition.id,
      label: definition.name,
      glyph: <GameGlyph gameId={definition.id} size={16} />,
    })),
  ]

  return (
    <main className="games-page view-page has-tabbar">
      <header className="view-head page-head">
        <div>
          <p className="eyebrow">The scorebook</p>
          <h1>Games</h1>
          <p className="view-sub">Every game night, newest first</p>
        </div>
      </header>

      <div className="filter-stack" aria-label="Game filters">
        <ChipRow label="Status" value={status} onChange={setStatus} options={statusOptions} />
        {gameTypes.length > 1 && <ChipRow label="Game" value={gameType} onChange={setGameType} options={typeOptions} />}
      </div>

      {sessions.length > 0 ? (
        <div className="session-list">
          {sessions.map((session) => (
            <section key={session.id} className="session" aria-label={describeSession(session, now)}>
              <SessionHeader session={session} now={now} />
              <ul className="saved-list history-list">
                {session.games.map((game) => (
                  <GameCard key={game.id} game={game} onOpen={() => onNavigate({ type: 'game', id: game.id })} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <p className="empty">{games.length ? 'No games match these filters.' : 'No games yet — start one from Home.'}</p>
      )}

      <TabBar active="games" onNavigate={onNavigate} onOpenSettings={onOpenSettings} />
    </main>
  )
}
