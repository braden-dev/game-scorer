import { useState } from 'react'
import { Star } from 'lucide-react'
import { getGameDef, resolveGameConfig } from '../games/index.js'
import { GameGlyph } from '../ui/glyphs/index.jsx'
import { ArrowLeft, Check, ChevronDown, ChevronUp, Dices, Play, Radio, RotateCcw, Users, X } from '../ui/icons.js'
import { navigate } from '../lib/router.js'
import { buzz, playSound } from '../fx/index.js'
import {
  activeCrewMembers, filterPeople, findArchivedMatches, liveCrewsOf, normalizeName, orderPeopleForPicking, sameMembers,
} from './People.jsx'
import { SettingsForm, Toggle } from './fields.jsx'
import PlayerChip from './PlayerChip.jsx'

/** Above this many people the picker shows the regulars plus a "Show all" toggle. */
const PICKER_CALM_LIMIT = 12
const PICKER_TOP_COUNT = 10

/**
 * New Game setup. Tapping a person only ever seats them in this game: removing
 * someone from the shared roster lives on their Player Card (People → person →
 * Manage), never here. `onRemoveFromRoster` is still accepted for older callers
 * but intentionally unused.
 *
 * Optional: `games` (orders the regulars), `crews` + `onSaveCrew` (one-tap
 * lineups), `favoriteIds` (pinned first), `onNavigate` (Manage people link),
 * `archivedRoster` + `onRestorePerson` (restore an archived match from search).
 */
export default function NewGame({
  gameId,
  roster = [],
  games = [],
  crews = [],
  favoriteIds = [],
  archivedRoster = [],
  onCancel,
  onStart,
  onAddToRoster,
  onRemoveFromRoster, // accepted for older callers; deliberately never wired to a roster chip
  onRestorePerson,
  onSaveCrew,
  onNavigate,
  onStartLive,
}) {
  const def = getGameDef(gameId)
  const [selected, setSelected] = useState([])
  const [name, setName] = useState('')
  const [settings, setSettings] = useState({ ...def.defaultSettings })
  const [showSettings, setShowSettings] = useState(() => Boolean(def.SetupPanel))
  const [live, setLive] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [crewFormOpen, setCrewFormOpen] = useState(false)
  const [crewName, setCrewName] = useState('')

  const toggle = (personId) => {
    playSound('flick')
    buzz('tap')
    setSelected((prev) =>
      prev.includes(personId) ? prev.filter((x) => x !== personId) : [...prev, personId])
  }

  const addPerson = (e) => {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    const existing = filterPeople(roster).find((p) => p.name.trim().toLowerCase() === trimmed.toLowerCase())
    if (existing) {
      toggle(existing.id)
      setName('')
      return
    }
    createPerson(trimmed)
  }

  const createPerson = (personName) => {
    const person = onAddToRoster(personName)
    setSelected((prev) => [...prev, person.id])
    setName('')
  }

  const searchMatches = filterPeople(roster, name).filter((person) => !selected.includes(person.id))
  const exactMatch = searchMatches.find((person) => person.name.trim().toLowerCase() === name.trim().toLowerCase())
  const favoriteSet = new Set(favoriteIds)
  const availableRoster = orderPeopleForPicking(
    filterPeople(roster).filter((person) => !selected.includes(person.id)),
    { favoriteIds, games },
  )
  const pinnedAvailable = availableRoster.filter((person) => favoriteSet.has(person.id)).length
  const collapsible = availableRoster.length > PICKER_CALM_LIMIT
  const visibleRoster = collapsible && !showAll
    ? availableRoster.slice(0, Math.max(PICKER_TOP_COUNT, pinnedAvailable))
    : availableRoster

  // Someone archived (e.g. removed by mistake) who matches the search: offer them back instead of a duplicate.
  const activeIds = new Set(filterPeople(roster).map((person) => person.id))
  const archivedMatches = onRestorePerson && name.trim()
    ? findArchivedMatches(archivedRoster.filter((person) => person && !activeIds.has(person.id)), name)
    : []

  const seatPeople = (people) => {
    const ids = people.map((person) => person.id).filter((id) => !selected.includes(id))
    if (!ids.length) return
    playSound('flick')
    buzz('tap')
    setSelected((prev) => [...prev, ...ids.filter((id) => !prev.includes(id))])
  }

  const restoreArchived = (person) => {
    onRestorePerson(person)
    playSound('flick')
    buzz('tap')
    setSelected((prev) => (prev.includes(person.id) ? prev : [...prev, person.id]))
    setName('')
  }

  const move = (index, delta) => {
    setSelected((prev) => {
      const next = prev.slice()
      const target = index + delta
      if (target < 0 || target >= next.length) return prev
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  const players = selected.map((id) => roster.find((p) => p.id === id)).filter(Boolean)
  const enough = players.length >= def.minPlayers

  const crewChips = liveCrewsOf(crews)
    .map((crew) => ({ crew, members: activeCrewMembers(crew, roster) }))
    .filter(({ members }) => members.length > 0)
  const seatedIds = players.map((p) => p.id)
  // Compare against active members only, so a crew with someone archived still reads as "this lineup".
  const matchingCrew = players.length >= 2
    ? crewChips.find(({ members }) => sameMembers(members.map((member) => member.id), seatedIds))?.crew ?? null
    : null
  const canSaveCrew = Boolean(onSaveCrew) && players.length >= 2 && !matchingCrew
  const trimmedCrewName = crewName.trim()
  const sameNameCrew = trimmedCrewName
    ? liveCrewsOf(crews).find((crew) => normalizeName(crew.name) === normalizeName(trimmedCrewName))
    : null
  const saveCrew = (event) => {
    event?.preventDefault?.()
    if (!canSaveCrew || !trimmedCrewName) return
    onSaveCrew({ ...(sameNameCrew ? { id: sameNameCrew.id } : {}), name: trimmedCrewName, memberIds: seatedIds })
    buzz('snap')
    setCrewFormOpen(false)
    setCrewName('')
  }
  const tooMany = players.length > def.maxPlayers
  const liveMode = Boolean(onStartLive) && live
  const config = resolveGameConfig(def, settings)
  const title = def.SetupPanel ? config.displayName : def.name

  return (
    <div className="newgame" data-game={def.id}>
      <header className="view-head newgame-head">
        <button type="button" className="icon-btn" onClick={onCancel} aria-label="Back"><ArrowLeft size={20} aria-hidden="true" /></button>
        <span className="newgame-glyph" aria-hidden="true"><GameGlyph gameId={def.id} size={36} /></span>
        <div>
          <h1>New {title}</h1>
          <p className="view-sub">{def.tagline}</p>
        </div>
      </header>

      {def.id === 'farkle' && (
        <section className="panel" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Dices size={22} style={{ color: 'var(--accent)', flex: 'none' }} aria-hidden="true" />
            <div>
              <strong style={{ display: 'block', fontSize: 14.5 }}>No physical dice?</strong>
              <span className="muted" style={{ fontSize: 12.5 }}>Play Virtual 3D Farkle — live across phones, pass &amp; play, solo, or vs. bots.</span>
            </div>
          </div>
          <button type="button" className="chip active" onClick={() => navigate({ type: 'play', gameId: 'farkle' })}>
            Play Virtual 3D Farkle →
          </button>
        </section>
      )}

      <section className="panel">
        <h2 className="section-title">Who's playing? <small>{players.length ? `${players.length} seated · tap arrows to set turn order` : 'add people in turn order'}</small></h2>

        {crewChips.length > 0 && (
          <div className="crew-bar" role="group" aria-label="Saved crews">
            <span className="crew-bar-label">Crews</span>
            <div className="crew-bar-scroll">
              {crewChips.map(({ crew, members }) => {
                const allSeated = members.every((member) => selected.includes(member.id))
                return (
                  <button
                    key={crew.id}
                    type="button"
                    className={`chip crew-chip${allSeated ? ' active' : ''}`}
                    aria-pressed={allSeated}
                    title={allSeated ? 'Everyone in this crew is seated' : `Seat ${members.map((member) => member.name).join(', ')}`}
                    onClick={() => seatPeople(members)}
                  >
                    {allSeated ? <Check size={15} aria-hidden="true" /> : <Users size={15} aria-hidden="true" />}
                    {`${crew.name} · ${members.length}`}
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {players.length > 0 && (
          <ol className="turn-order">
            {players.map((p, i) => (
              <li key={p.id}>
                <span className="turn-num">{i + 1}</span>
                <PlayerChip player={p} index={i} size="sm" />
                <span className="turn-name">{p.name}</span>
                <span className="turn-actions">
                  <button type="button" className="icon-btn" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up"><ChevronUp size={17} aria-hidden="true" /></button>
                  <button type="button" className="icon-btn" onClick={() => move(i, 1)} disabled={i === players.length - 1} aria-label="Move down"><ChevronDown size={17} aria-hidden="true" /></button>
                  <button type="button" className="icon-btn" onClick={() => toggle(p.id)} aria-label={`Take ${p.name} out of this game`} title="Take out of this game"><X size={16} aria-hidden="true" /></button>
                </span>
              </li>
            ))}
          </ol>
        )}

        {matchingCrew && (
          <p className="lineup-saved"><Check size={14} aria-hidden="true" /> Saved crew: <strong>{matchingCrew.name}</strong></p>
        )}
        {canSaveCrew && !crewFormOpen && (
          <button type="button" className="save-crew-btn" onClick={() => setCrewFormOpen(true)}>
            <Users size={14} aria-hidden="true" /> Save as crew
          </button>
        )}
        {canSaveCrew && crewFormOpen && (
          <form className="save-crew-form" onSubmit={saveCrew} aria-label="Save this lineup as a crew">
            <input
              type="text"
              value={crewName}
              placeholder="Crew name, e.g. Family Night"
              maxLength={32}
              autoFocus
              autoComplete="off"
              aria-label="Crew name"
              onChange={(e) => setCrewName(e.target.value)}
            />
            <button type="submit" className="btn primary small" disabled={!trimmedCrewName}>{sameNameCrew ? 'Update' : 'Save'}</button>
            <button type="button" className="btn ghost small" onClick={() => { setCrewFormOpen(false); setCrewName('') }}>Cancel</button>
            {sameNameCrew && <p className="hint">Replaces the people in your “{sameNameCrew.name}” crew with these {players.length}.</p>}
          </form>
        )}

        <form className="add-player" onSubmit={addPerson}>
          <input
            type="text"
            value={name}
            placeholder="Add a player…"
            onChange={(e) => setName(e.target.value)}
            maxLength={24}
          />
          <button type="submit" className="btn primary" disabled={!name.trim()}>Add</button>
        </form>

        {name.trim() && (
          <div className="person-search-results" aria-label="People search results">
            {searchMatches.map((person) => (
              <button key={person.id} type="button" className="person-search-result" onClick={() => { toggle(person.id); setName('') }}>
                Use existing <strong>{person.name}</strong>
              </button>
            ))}
            {archivedMatches.length > 0 && (
              <div className="person-search-archived">
                {archivedMatches.map((person) => (
                  <button key={person.id} type="button" className="person-search-result restore" onClick={() => restoreArchived(person)}>
                    <RotateCcw size={14} aria-hidden="true" /> <span>Restore archived <strong>{person.name}</strong> and seat them</span>
                  </button>
                ))}
              </div>
            )}
            <button type="button" className="person-search-result create" onClick={() => createPerson(name.trim())}>
              Create new person “{name.trim()}”
            </button>
            {exactMatch && <p className="hint">Choose whether this is the existing person or a deliberately separate entry.</p>}
            {!exactMatch && archivedMatches.length > 0 && <p className="hint">Restoring keeps all of their past games together instead of starting a duplicate.</p>}
          </div>
        )}

        {availableRoster.length > 0 && (
          <>
            <div className="picker-head">
              <p className="hint">Tap to add someone you've played with before:</p>
              {onNavigate && (
                <button type="button" className="link-btn manage-people-link" onClick={() => onNavigate({ type: 'people' })}>
                  Manage people →
                </button>
              )}
            </div>
            <div className="roster">
              {visibleRoster.map((p) => {
                const pinned = favoriteSet.has(p.id)
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`roster-chip${pinned ? ' is-pinned' : ''}`}
                    onClick={() => toggle(p.id)}
                    aria-label={pinned ? `${p.name}, pinned regular` : undefined}
                  >
                    <PlayerChip player={p} size="sm" />
                    <span className="roster-chip-name">{p.name}</span>
                    {pinned && <Star size={13} className="roster-star" aria-hidden="true" />}
                  </button>
                )
              })}
            </div>
            {collapsible && (
              <button type="button" className="link-btn roster-more" onClick={() => setShowAll((value) => !value)} aria-expanded={showAll}>
                {showAll ? 'Show fewer' : `Show all (${availableRoster.length})`}
              </button>
            )}
          </>
        )}

        {!enough && !liveMode && (
          <p className="warn">
            Needs at least {def.minPlayers} player{def.minPlayers === 1 ? '' : 's'}.
          </p>
        )}
        {tooMany && <p className="warn">{def.name} plays best with up to {def.maxPlayers} players — you have {players.length}.</p>}
      </section>

      {def.SetupPanel && (
        <section className="panel">
          <def.SetupPanel settings={settings} onChange={(next) => setSettings(next)} />
        </section>
      )}

      <section className="panel">
        <button type="button" className="disclosure" onClick={() => setShowSettings((s) => !s)} aria-expanded={showSettings}>
          <span>House rules</span>
          <span className="disclosure-arrow">{showSettings ? '▾' : '▸'}</span>
        </button>
        {showSettings && (
          <SettingsForm
            fields={def.settingsFields}
            settings={settings}
            onChange={(key, value) => setSettings((prev) => ({ ...prev, [key]: value }))}
          />
        )}
      </section>

      {onStartLive && (
        <section className={`panel live-toggle${live ? ' on' : ''}`}>
          <Toggle checked={live} onChange={(value) => { setLive(value); buzz('snap') }}>
            <Radio size={15} aria-hidden="true" /> Play live on everyone&rsquo;s phones
          </Toggle>
          <p className="hint">
            {live
              ? 'You host a live table: friends join with a code or QR and enter their own scores.'
              : 'Keep score on this phone, or turn this on to open a live table everyone can join.'}
          </p>
        </section>
      )}

      <div className="sticky-actions">
        <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>
        <button
          type="button"
          className="btn primary big"
          disabled={liveMode ? players.length < 1 : !enough}
          onClick={() => {
            playSound('bank')
            buzz('crown')
            if (liveMode) onStartLive(players, settings)
            else onStart(players, settings)
          }}
        >
          {liveMode ? <Radio size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}
          {liveMode ? 'Open live table' : 'Start game'}
        </button>
      </div>
    </div>
  )
}
