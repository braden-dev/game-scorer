import { ArrowLeft, Flame, Skull, Swords, Trophy } from 'lucide-react'
import { buildGameBreakdown, buildPersonProfile, buildPersonStats } from '../lib/stats.js'
import { navigate } from '../lib/router.js'
import { compareUpdatedAt } from '../lib/time.js'
import { getGameDef } from '../games/index.js'
import { GameGlyph } from '../ui/glyphs/index.jsx'
import PlayerToken from '../ui/PlayerToken.jsx'
import { GameCard } from './Home.jsx'
import TabBar from './TabBar.jsx'
import WinRing from './WinRing.jsx'

function formatAverage(value) {
  return value == null ? '—' : value.toFixed(2)
}

function ordinal(value) {
  if (value == null) return '—'
  const suffix = value % 100 >= 11 && value % 100 <= 13
    ? 'th'
    : ({ 1: 'st', 2: 'nd', 3: 'rd' }[value % 10] ?? 'th')
  return `${value}${suffix} place`
}

function shortOrdinal(value) {
  const suffix = value % 100 >= 11 && value % 100 <= 13
    ? 'th'
    : ({ 1: 'st', 2: 'nd', 3: 'rd' }[value % 10] ?? 'th')
  return `${value}${suffix}`
}

function formatMetricName(name) {
  return name.replace(/([A-Z])/g, ' $1').replace(/^./, (letter) => letter.toUpperCase())
}

function metricValue(value) {
  return typeof value === 'number' && !Number.isInteger(value) ? value.toFixed(2) : String(value)
}

function record(entry) {
  return `${entry.wins}–${entry.losses}${entry.ties ? `–${entry.ties}` : ''}`
}

/** Last-10 results, oldest to newest: W for wins, the finishing place otherwise. */
function FormStrip({ form }) {
  if (!form.length) return null
  const wins = form.filter((result) => result.won).length
  return (
    <div className="form-strip" aria-label={`Last ${form.length} games: ${wins} win${wins === 1 ? '' : 's'}`}>
      {form.map((result, index) => {
        const tone = result.won ? 'win' : result.rank === result.players ? 'last' : 'mid'
        return (
          <span
            key={`${result.recordId ?? 'g'}-${index}`}
            className={`form-pip ${tone}`}
            title={`${shortOrdinal(result.rank)} of ${result.players} · ${getGameDef(result.gameId)?.name ?? result.gameId}`}
            style={{ '--i': index }}
          >
            {result.won ? 'W' : shortOrdinal(result.rank)}
          </span>
        )
      })}
    </div>
  )
}

function RivalCard({ kind, rival, onOpen }) {
  const nemesis = kind === 'nemesis'
  const Icon = nemesis ? Skull : Swords
  return (
    <button type="button" className={`rival-card ${kind}`} onClick={onOpen}>
      <span className="rival-card-label"><Icon size={14} aria-hidden="true" /> {nemesis ? 'Nemesis' : 'Favorite victim'}</span>
      <PlayerToken personId={rival.opponentId} name={rival.name} size="md" />
      <strong>{rival.name}</strong>
      <span className="rival-card-record">
        {nemesis ? `beats you ${rival.losses} of ${rival.games}` : `you beat them ${rival.wins} of ${rival.games}`}
      </span>
    </button>
  )
}

export default function PersonPage({ personId, roster = [], games = [], onNavigate = navigate, onOpenSettings }) {
  const person = roster.find((entry) => entry.id === personId)
  const liveGames = games.filter((game) => game && !game.deletedAt && !game.deleted_at)

  if (!person || person.deletedAt || person.deleted_at) {
    return (
      <main className="view-page has-tabbar">
        <header className="view-head">
          <button type="button" className="icon-btn" onClick={() => onNavigate({ type: 'people' })} aria-label="Back to people"><ArrowLeft size={20} aria-hidden="true" /></button>
          <h1>Person not found</h1>
        </header>
        <p className="empty" role="alert">That person is no longer in the shared directory.</p>
        <TabBar active="people" onNavigate={onNavigate} onOpenSettings={onOpenSettings} />
      </main>
    )
  }

  const stats = buildPersonStats(person.id, liveGames)
  const profile = buildPersonProfile(person.id, liveGames)
  const breakdown = buildGameBreakdown(person.id, liveGames)
  const recentGames = liveGames
    .filter((game) => game.players?.some((player) => player.id === person.id) && getGameDef(game.gameId))
    .sort(compareUpdatedAt)
  const favorite = stats.favoriteGame ? getGameDef(stats.favoriteGame)?.name ?? stats.favoriteGame : '—'
  const { rivals, nemesis, favoriteVictim } = profile.headToHead
  const activeIds = new Set(roster.filter((entry) => entry && !entry.deletedAt && !entry.deleted_at).map((entry) => entry.id))
  const openPerson = (id) => { if (activeIds.has(id)) onNavigate({ type: 'person', id }) }
  const streak = profile.currentWinStreak

  return (
    <main className="person-page view-page has-tabbar">
      <header className="view-head">
        <button type="button" className="icon-btn" onClick={() => onNavigate({ type: 'people' })} aria-label="Back to people"><ArrowLeft size={20} aria-hidden="true" /></button>
        <p className="view-sub">Player card · scorebook history and stats</p>
      </header>

      <section className="player-card felt-mat" aria-label={`${person.name} player card`}>
        <div className="player-card-top">
          <PlayerToken player={person} size="xl" />
          <div className="player-card-id">
            <h1 className="player-card-name">{person.name}</h1>
            <span className="title-badge">{profile.title}</span>
          </div>
          <WinRing rate={stats.winRate} size={76} sub="wins" className="player-card-ring" />
        </div>

        <div className="stats-summary" aria-label={`${person.name} summary`}>
          <div><strong>{stats.games}</strong><span>Games</span></div>
          <div><strong>{stats.wins}</strong><span>Wins</span></div>
          <div><strong>{Math.round(stats.winRate * 100)}%</strong><span>Win rate</span></div>
          <div><strong>{formatAverage(stats.averageFinish)}</strong><span>Average finish</span></div>
        </div>

        {profile.form.length > 0 && (
          <div className="player-card-form">
            <span className="mini-label">Last {profile.form.length}</span>
            <FormStrip form={profile.form} />
          </div>
        )}

        <div className="streak-row">
          <span className={`streak-tile${streak >= 2 ? ' hot' : ''}`}>
            <Flame size={16} aria-hidden="true" />
            <strong>{streak}</strong>
            <span>current streak</span>
          </span>
          <span className="streak-tile">
            <Trophy size={16} aria-hidden="true" />
            <strong>{stats.longestWinStreak}</strong>
            <span>longest streak</span>
          </span>
        </div>
      </section>

      {stats.games === 0 && (
        <p className="empty person-empty">No finished games yet. In-progress games still appear in Recent games below.</p>
      )}

      {rivals.length > 0 && (
        <section className="panel stats-section rivalries">
          <h2 className="section-title">Rivalries</h2>
          {(nemesis || favoriteVictim) && (
            <div className="rival-cards">
              {nemesis && <RivalCard kind="nemesis" rival={nemesis} onOpen={() => openPerson(nemesis.opponentId)} />}
              {favoriteVictim && <RivalCard kind="victim" rival={favoriteVictim} onOpen={() => openPerson(favoriteVictim.opponentId)} />}
            </div>
          )}
          <ul className="rival-list">
            {rivals.slice(0, 6).map((rival) => {
              const decided = rival.wins + rival.losses
              const share = decided ? rival.wins / decided : 0.5
              return (
                <li key={rival.opponentId}>
                  <button type="button" className="rival-row" onClick={() => openPerson(rival.opponentId)}>
                    <PlayerToken personId={rival.opponentId} name={rival.name} size="sm" />
                    <span className="rival-name">
                      <strong>{rival.name}</strong>
                      <span>{rival.games} game{rival.games === 1 ? '' : 's'} together</span>
                    </span>
                    <span className="rival-bar" style={{ '--share': share }} aria-hidden="true"><span /></span>
                    <span className="rival-record" aria-label={`${rival.wins} wins, ${rival.losses} losses${rival.ties ? `, ${rival.ties} ties` : ''}`}>{record(rival)}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      <section className="panel stats-section">
        <h2 className="section-title">Per-game breakdown</h2>
        {breakdown.length > 0 ? (
          <div className="breakdown-list">
            {breakdown.map((entry) => {
              const definition = getGameDef(entry.gameId)
              const label = entry.title || definition?.name || entry.gameId
              return (
                <article key={`${entry.gameId}:${entry.title ?? ''}`} className="breakdown-card" data-game={entry.gameId}>
                  <div className="breakdown-head">
                    <span className="breakdown-glyph" aria-hidden="true"><GameGlyph gameId={entry.gameId} size={28} /></span>
                    <span className="breakdown-title">
                      <strong>{label}</strong>
                      <span className="muted">{entry.games} game{entry.games === 1 ? '' : 's'} · {entry.wins} win{entry.wins === 1 ? '' : 's'} · {formatAverage(entry.averageFinish)} average finish</span>
                    </span>
                    <WinRing rate={entry.winRate} size={48} stroke={5} />
                  </div>
                  {Object.keys(entry.gameSpecific).length > 0 && (
                    <div className="metric-row">
                      {Object.entries(entry.gameSpecific).map(([name, value]) => (
                        <span key={name}>{formatMetricName(name)}: <strong>{value == null ? '—' : metricValue(value)}</strong></span>
                      ))}
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        ) : <p className="muted">Per-game stats appear after a finished game.</p>}
      </section>

      <section className="panel stats-section">
        <h2 className="section-title">Fun stats</h2>
        <dl className="fun-stats">
          <div><dt>Best finish</dt><dd>{ordinal(stats.bestFinish)}</dd></div>
          <div><dt>Longest win streak</dt><dd>{stats.longestWinStreak}</dd></div>
          <div><dt>Favorite game</dt><dd>{favorite}</dd></div>
          <div><dt>Most-played teammate</dt><dd>{stats.mostPlayedTeammate ? `${stats.mostPlayedTeammate.name} (${stats.mostPlayedTeammate.games})` : '—'}</dd></div>
        </dl>
      </section>

      <section className="stats-section">
        <h2 className="section-title">Recent games</h2>
        {recentGames.length > 0 ? (
          <ul className="saved-list">
            {recentGames.map((game) => (
              <GameCard key={game.id} game={game} onOpen={() => onNavigate({ type: 'game', id: game.id })} />
            ))}
          </ul>
        ) : <p className="muted">No games involving {person.name} yet.</p>}
      </section>

      <TabBar active="people" onNavigate={onNavigate} onOpenSettings={onOpenSettings} />
    </main>
  )
}
