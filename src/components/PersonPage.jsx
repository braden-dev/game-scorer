import { useState } from 'react'
import {
  Archive, ArrowLeft, Ellipsis, Flame, GitMerge, PencilLine, RotateCcw, ShieldCheck, Skull, Swords, TriangleAlert, Trophy,
} from 'lucide-react'
import { buildGameBreakdown, buildPersonProfile, buildPersonStats } from '../lib/stats.js'
import { navigate } from '../lib/router.js'
import { compareUpdatedAt } from '../lib/time.js'
import { getGameDef } from '../games/index.js'
import { GameGlyph } from '../ui/glyphs/index.jsx'
import PlayerToken from '../ui/PlayerToken.jsx'
import { GameCard } from './Home.jsx'
import Modal from './Modal.jsx'
import {
  buildMergePreview, collectArchivedPeople, compareNames, filterPeople, findNameMatch, isArchivedPerson, liveGamesOf,
  normalizeName, plural, starButton,
} from './People.jsx'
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

function gamesWith(personId, liveGames) {
  return liveGames
    .filter((game) => game.players?.some((player) => player.id === personId) && getGameDef(game.gameId))
    .sort(compareUpdatedAt)
}

function RecentGames({ name, games, onNavigate }) {
  return (
    <section className="stats-section">
      <h2 className="section-title">Recent games</h2>
      {games.length > 0 ? (
        <ul className="saved-list">
          {games.map((game) => (
            <GameCard key={game.id} game={game} onOpen={() => onNavigate({ type: 'game', id: game.id })} />
          ))}
        </ul>
      ) : <p className="muted">No games involving {name} yet.</p>}
    </section>
  )
}

/**
 * Player Card. Management is opt-in: the star appears with `onToggleFavorite`,
 * and the Manage sheet with any of `onRenamePerson(id, name)`,
 * `onMergePeople(sourceId, targetId)` or `onArchivePerson(id)`. An archived
 * person gets a recovery card with `onRestorePerson(person)` instead of
 * "not found".
 */
export default function PersonPage({
  personId,
  roster = [],
  archivedRoster = [],
  games = [],
  isFavorite = false,
  onToggleFavorite,
  onRenamePerson,
  onArchivePerson,
  onRestorePerson,
  onMergePeople,
  onNavigate = navigate,
  onOpenSettings,
}) {
  const [managing, setManaging] = useState(false)
  const [renameValue, setRenameValue] = useState('')
  const [renameError, setRenameError] = useState('')
  const [mergeTargetId, setMergeTargetId] = useState('')
  const [mergeArmed, setMergeArmed] = useState(false)

  const person = roster.find((entry) => entry && entry.id === personId && !isArchivedPerson(entry))
  const liveGames = liveGamesOf(games)
  const backToPeople = (
    <button type="button" className="icon-btn" onClick={() => onNavigate({ type: 'people' })} aria-label="Back to people"><ArrowLeft size={20} aria-hidden="true" /></button>
  )

  if (!person) {
    const archived = collectArchivedPeople(roster, archivedRoster).find((entry) => entry.id === personId)
    if (archived) {
      const archivedStats = buildPersonStats(archived.id, liveGames)
      const archivedGames = gamesWith(archived.id, liveGames)
      return (
        <main className="person-page archived-person view-page has-tabbar">
          <header className="view-head">
            {backToPeople}
            <p className="view-sub">Archived player card</p>
          </header>
          <section className="archived-card" aria-label={`${archived.name} is archived`}>
            <PlayerToken player={archived} size="xl" className="archived-token" />
            <span className="archived-badge"><Archive size={13} aria-hidden="true" /> Archived</span>
            <h1 className="player-card-name">{archived.name}</h1>
            <p className="archived-card-copy">
              {archived.name} is hidden from new game pickers. Their past games and scores are safe — restore anytime to pick up where they left off.
            </p>
            <div className="archived-card-stats" aria-label={`${archived.name} summary`}>
              <span><strong>{archivedStats.games}</strong> games</span>
              <span><strong>{archivedStats.wins}</strong> wins</span>
              <span><strong>{Math.round(archivedStats.winRate * 100)}%</strong> win rate</span>
            </div>
            {onRestorePerson ? (
              <button type="button" className="btn brass big restore-person-btn" onClick={() => onRestorePerson(archived)}>
                <RotateCcw size={18} aria-hidden="true" /> Restore to roster
              </button>
            ) : (
              <p className="hint">Restore {archived.name} from People → Archived.</p>
            )}
          </section>
          <RecentGames name={archived.name} games={archivedGames} onNavigate={onNavigate} />
          <TabBar active="people" onNavigate={onNavigate} onOpenSettings={onOpenSettings} />
        </main>
      )
    }

    return (
      <main className="view-page has-tabbar">
        <header className="view-head">
          {backToPeople}
          <h1>Person not found</h1>
        </header>
        <p className="empty" role="alert">That person is no longer in the shared directory.</p>
        <TabBar active="people" onNavigate={onNavigate} onOpenSettings={onOpenSettings} />
      </main>
    )
  }

  /* ----- management sheet ----- */
  const canManage = Boolean(onRenamePerson || onMergePeople || onArchivePerson)
  const activePeople = filterPeople(roster)
  const openManage = () => {
    setRenameValue(person.name)
    setRenameError('')
    setMergeTargetId('')
    setMergeArmed(false)
    setManaging(true)
  }
  const closeManage = () => { setManaging(false); setMergeArmed(false) }

  const trimmedRename = renameValue.trim()
  const renameUnchanged = trimmedRename === String(person.name ?? '').trim()
  const renameTwin = trimmedRename && !renameUnchanged ? findNameMatch(activePeople, trimmedRename, person.id) : null
  const saveRename = (event) => {
    event?.preventDefault?.()
    if (!onRenamePerson) return
    if (!trimmedRename) {
      setRenameError('Enter a name — it can’t be blank.')
      return
    }
    if (renameUnchanged) {
      closeManage()
      return
    }
    onRenamePerson(person.id, trimmedRename)
    closeManage()
  }

  const ownName = normalizeName(person.name)
  const mergeCandidates = activePeople
    .filter((entry) => entry.id !== person.id)
    .sort((first, second) => (
      (Number(normalizeName(second.name) === ownName) - Number(normalizeName(first.name) === ownName)) || compareNames(first, second)
    ))
  const sameNameCandidates = mergeCandidates.filter((entry) => normalizeName(entry.name) === ownName)
  const otherCandidates = mergeCandidates.filter((entry) => normalizeName(entry.name) !== ownName)
  const mergeTarget = mergeCandidates.find((entry) => entry.id === mergeTargetId) ?? null
  const preview = mergeTarget ? buildMergePreview(person.id, mergeTarget.id, games) : null
  const confirmMerge = () => {
    if (!onMergePeople || !mergeTarget || preview?.conflict) return
    const targetId = mergeTarget.id
    onMergePeople(person.id, targetId)
    closeManage()
    onNavigate({ type: 'person', id: targetId })
  }

  const archivePerson = () => {
    if (!onArchivePerson) return
    onArchivePerson(person.id)
    closeManage()
  }

  const stats = buildPersonStats(person.id, liveGames)
  const profile = buildPersonProfile(person.id, liveGames)
  const breakdown = buildGameBreakdown(person.id, liveGames)
  const recentGames = gamesWith(person.id, liveGames)
  const favorite = stats.favoriteGame ? getGameDef(stats.favoriteGame)?.name ?? stats.favoriteGame : '—'
  const { rivals, nemesis, favoriteVictim } = profile.headToHead
  const activeIds = new Set(activePeople.map((entry) => entry.id))
  const openPerson = (id) => { if (activeIds.has(id)) onNavigate({ type: 'person', id }) }
  const streak = profile.currentWinStreak

  return (
    <main className="person-page view-page has-tabbar">
      <header className="view-head person-head">
        {backToPeople}
        <p className="view-sub">Player card · scorebook history and stats</p>
        {(onToggleFavorite || canManage) && (
          <div className="head-actions">
            {onToggleFavorite && starButton({ on: isFavorite, name: person.name, onToggle: () => onToggleFavorite(person.id), className: 'icon-btn' })}
            {canManage && (
              <button type="button" className="btn ghost small manage-btn" onClick={openManage} aria-haspopup="dialog">
                <Ellipsis size={16} aria-hidden="true" /> Manage
              </button>
            )}
          </div>
        )}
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

      <RecentGames name={person.name} games={recentGames} onNavigate={onNavigate} />

      {managing && canManage && (
        <Modal
          title={`Manage ${person.name}`}
          subtitle="Rename, fold in a duplicate, or archive. Past games are never deleted."
          onClose={closeManage}
          className="manage-person"
        >
          {onRenamePerson && (
            <section className="manage-section" aria-label="Rename player">
              <h3 className="manage-title"><PencilLine size={16} aria-hidden="true" /> Rename player</h3>
              <form className="manage-rename" onSubmit={saveRename}>
                <input
                  type="text"
                  value={renameValue}
                  maxLength={24}
                  autoComplete="off"
                  aria-label={`New name for ${person.name}`}
                  aria-invalid={renameError ? 'true' : 'false'}
                  onChange={(event) => { setRenameValue(event.target.value); setRenameError('') }}
                />
                <button type="submit" className="btn primary" disabled={renameUnchanged && !renameError}>
                  {renameTwin ? 'Save anyway' : 'Save'}
                </button>
              </form>
              {renameError && <p className="field-error" role="alert">{renameError}</p>}
              {!renameError && renameTwin && (
                <p className="warn manage-warn">
                  Someone is already named <strong>{renameTwin.name}</strong>. If they&rsquo;re the same person, merge below instead so their games stay together.
                </p>
              )}
              <p className="manage-copy">Updates the roster and active games; all stats stay linked to this player.</p>
            </section>
          )}

          {onMergePeople && (
            <section className="manage-section" aria-label="Merge duplicate">
              <h3 className="manage-title"><GitMerge size={16} aria-hidden="true" /> Merge a duplicate</h3>
              {mergeCandidates.length > 0 ? (
                <>
                  <p className="manage-copy">Entered {person.name} twice? Fold this entry into the right one.</p>
                  <label className="field-stack">
                    <span>Merge {person.name} into</span>
                    <select
                      value={mergeTargetId}
                      onChange={(event) => { setMergeTargetId(event.target.value); setMergeArmed(false) }}
                    >
                      <option value="">Choose a person…</option>
                      {sameNameCandidates.length > 0 && (
                        <optgroup label="Same name">
                          {sameNameCandidates.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                        </optgroup>
                      )}
                      {otherCandidates.length > 0 && (
                        <optgroup label={sameNameCandidates.length ? 'Everyone else' : 'Everyone'}>
                          {otherCandidates.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                        </optgroup>
                      )}
                    </select>
                  </label>

                  {mergeTarget && preview && (preview.conflict ? (
                    <div className="merge-preview blocked" role="alert">
                      <TriangleAlert size={17} aria-hidden="true" />
                      <p>
                        <strong>Can&rsquo;t merge these two.</strong>
                        {` ${person.name} and ${mergeTarget.name} both played in ${preview.sharedCount === 1 ? 'the same game' : `${preview.sharedCount} of the same games`}, so they’re different people. Only merge true duplicates — the same person entered twice.`}
                      </p>
                    </div>
                  ) : (
                    <div className="merge-preview" role="status">
                      <GitMerge size={17} aria-hidden="true" />
                      <p>
                        <strong>{`Transfers ${plural(preview.transferCount, 'game')} to ${mergeTarget.name} and archives ${person.name}.`}</strong>
                        {' '}Wins, scores and streaks combine under {mergeTarget.name}.
                      </p>
                    </div>
                  ))}

                  {mergeTarget && preview && !preview.conflict && (
                    mergeArmed ? (
                      <div className="merge-confirm">
                        <button type="button" className="btn primary merge-go" onClick={confirmMerge}>
                          <GitMerge size={16} aria-hidden="true" /> Yes, merge into {mergeTarget.name}
                        </button>
                        <button type="button" className="btn ghost" onClick={() => setMergeArmed(false)}>Not now</button>
                      </div>
                    ) : (
                      <button type="button" className="btn ghost merge-arm" onClick={() => setMergeArmed(true)}>
                        Merge into {mergeTarget.name}…
                      </button>
                    )
                  )}
                  {mergeTarget && preview?.conflict && (
                    <button type="button" className="btn ghost merge-arm" disabled>Merge unavailable</button>
                  )}
                </>
              ) : (
                <p className="manage-copy">There&rsquo;s no one else in People to merge {person.name} into.</p>
              )}
            </section>
          )}

          {onArchivePerson && (
            <section className="manage-section archive-zone" aria-label="Archive player">
              <h3 className="manage-title"><Archive size={16} aria-hidden="true" /> Archive / remove from roster</h3>
              <p className="manage-copy">
                {`Hides ${person.name} from new game pickers. All past games and stats stay intact, and you can restore them anytime from People → Archived.`}
              </p>
              <p className="manage-safe"><ShieldCheck size={15} aria-hidden="true" /> Nothing is deleted.</p>
              <button type="button" className="btn archive-btn" onClick={archivePerson}>
                <Archive size={16} aria-hidden="true" /> Archive {person.name}
              </button>
            </section>
          )}
        </Modal>
      )}

      <TabBar active="people" onNavigate={onNavigate} onOpenSettings={onOpenSettings} />
    </main>
  )
}
