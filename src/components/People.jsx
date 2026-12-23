import { useState } from 'react'
import {
  Archive, Check, ChevronDown, ChevronRight, Info, Pencil, Plus, RotateCcw, Search, Star, Trash2, Users,
} from 'lucide-react'
import { buildPersonStats } from '../lib/stats.js'
import { navigate } from '../lib/router.js'
import { compareUpdatedAt, parseTimestamp } from '../lib/time.js'
import { relativeDate } from '../lib/util.js'
import Modal from './Modal.jsx'
import PlayerChip from './PlayerChip.jsx'
import TabBar from './TabBar.jsx'

/* ---------- shared roster helpers (also used by NewGame and PersonPage) ---------- */

/** True for anyone soft-deleted or archived, whichever field the store uses. */
export function isArchivedPerson(person) {
  return Boolean(person && (person.deletedAt || person.deleted_at || person.archivedAt || person.archived_at))
}

export function normalizeName(name) {
  return String(name ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
}

export function filterPeople(roster = [], query = '') {
  const normalizedQuery = query.trim().toLowerCase()
  return roster.filter((person) => (
    person && !isArchivedPerson(person) && (!normalizedQuery || String(person.name || '').toLowerCase().includes(normalizedQuery))
  ))
}

/** First person whose name matches `name` exactly (ignoring case and spacing). */
export function findNameMatch(people = [], name = '', excludeId = null) {
  const target = normalizeName(name)
  if (!target) return null
  return people.find((person) => person && person.id !== excludeId && normalizeName(person.name) === target) ?? null
}

/**
 * Archived people a typed name probably refers to: exact matches first, then
 * (from 3 characters) anyone whose name contains it, e.g. "michelle" → "Aunt Michelle".
 */
export function findArchivedMatches(archived = [], name = '', limit = 3) {
  const target = normalizeName(name)
  if (!target) return []
  const exact = archived.filter((person) => person && normalizeName(person.name) === target)
  const partial = target.length >= 3
    ? archived.filter((person) => person && !exact.includes(person) && normalizeName(person.name).includes(target))
    : []
  return [...exact, ...partial].slice(0, limit)
}

export function compareNames(first, second) {
  return String(first?.name ?? '').localeCompare(String(second?.name ?? ''), undefined, { sensitivity: 'base', numeric: true })
    || String(first?.id ?? '').localeCompare(String(second?.id ?? ''))
}

export function liveGamesOf(games = []) {
  return games.filter((game) => game && !game.deletedAt && !game.deleted_at)
}

/**
 * Per-person play history. `score` blends recency and frequency: every game a
 * person sat in adds a weight that decays with how long ago the game was.
 */
export function buildPlayHistory(games = []) {
  const history = new Map()
  liveGamesOf(games).slice().sort(compareUpdatedAt).forEach((game, rank) => {
    const weight = 0.85 ** Math.min(rank, 80)
    const seen = new Set()
    for (const player of game.players ?? []) {
      const id = player?.id
      if (!id || seen.has(id)) continue
      seen.add(id)
      const entry = history.get(id) ?? { games: 0, score: 0 }
      entry.games += 1
      entry.score += weight
      history.set(id, entry)
    }
  })
  return history
}

/** New Game order: pinned favorites, then the regulars by recent play, then A–Z. */
export function orderPeopleForPicking(people = [], { favoriteIds = [], games = [] } = {}) {
  const favorites = new Set(favoriteIds)
  const history = buildPlayHistory(games)
  return people.slice().sort((first, second) => {
    const pinned = Number(favorites.has(second.id)) - Number(favorites.has(first.id))
    if (pinned) return pinned
    const played = (history.get(second.id)?.score ?? 0) - (history.get(first.id)?.score ?? 0)
    if (Math.abs(played) > 1e-9) return played
    return compareNames(first, second)
  })
}

/** Directory order: pinned favorites first, then everyone A–Z. */
export function orderDirectory(people = [], favoriteIds = []) {
  const favorites = new Set(favoriteIds)
  return people.slice().sort((first, second) => (
    (Number(favorites.has(second.id)) - Number(favorites.has(first.id))) || compareNames(first, second)
  ))
}

/** Everyone archived: the explicit archive list plus any tombstoned roster entries, minus anyone active again. */
export function collectArchivedPeople(roster = [], archivedRoster = []) {
  const activeIds = new Set(filterPeople(roster).map((person) => person.id))
  const seen = new Set()
  const archived = []
  for (const person of [...archivedRoster, ...roster.filter(isArchivedPerson)]) {
    if (!person?.id || seen.has(person.id) || activeIds.has(person.id)) continue
    seen.add(person.id)
    archived.push(person)
  }
  const archivedAt = (person) => parseTimestamp(person.archivedAt ?? person.archived_at ?? person.deletedAt ?? person.deleted_at) ?? 0
  return archived.sort((first, second) => (archivedAt(second) - archivedAt(first)) || compareNames(first, second))
}

export function crewMemberIds(crew) {
  const raw = crew?.memberIds ?? crew?.member_ids ?? crew?.personIds ?? crew?.members ?? []
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.map((member) => (typeof member === 'string' ? member : member?.id)).filter(Boolean))]
}

/** Crew members who are still active, in the crew's saved order. */
export function activeCrewMembers(crew, roster = []) {
  const byId = new Map(filterPeople(roster).map((person) => [person.id, person]))
  return crewMemberIds(crew).map((id) => byId.get(id)).filter(Boolean)
}

export function liveCrewsOf(crews = []) {
  return crews.filter((crew) => crew && crew.id && !crew.deletedAt && !crew.deleted_at)
}

export function sameMembers(firstIds = [], secondIds = []) {
  const first = new Set(firstIds)
  const second = new Set(secondIds)
  return first.size === second.size && [...first].every((id) => second.has(id))
}

/** What merging `sourceId` into `targetId` would do, and whether it is safe. */
export function buildMergePreview(sourceId, targetId, games = []) {
  const sat = (game, id) => (game.players ?? []).some((player) => player?.id === id)
  const sourceGames = liveGamesOf(games).filter((game) => sat(game, sourceId))
  const shared = targetId ? sourceGames.filter((game) => sat(game, targetId)) : []
  return { transferCount: sourceGames.length, sharedCount: shared.length, conflict: shared.length > 0 }
}

export function plural(count, word, many = `${word}s`) {
  return `${count} ${count === 1 ? word : many}`
}

/**
 * Brass pin toggle. Rendered by calling it (not as a component) so the button
 * sits directly in the tree. Stops propagation so a star inside a tappable
 * row never also opens the row.
 */
export function starButton({ on, name, onToggle, className = '' }) {
  return (
    <button
      type="button"
      className={`star-btn${on ? ' on' : ''}${className ? ` ${className}` : ''}`}
      aria-pressed={on}
      aria-label={on ? `Unpin ${name}` : `Pin ${name} as a regular`}
      title={on ? 'Pinned regular · tap to unpin' : 'Pin as a regular'}
      onClick={(event) => {
        event?.stopPropagation?.()
        event?.preventDefault?.()
        onToggle()
      }}
    >
      <Star size={18} aria-hidden="true" />
    </button>
  )
}

function formatRate(rate) {
  return `${Math.round(rate * 100)}%`
}

function archivedLabel(person) {
  const when = person.archivedAt ?? person.archived_at ?? person.deletedAt ?? person.deleted_at
  return when ? `archived ${relativeDate(when)}` : 'archived'
}

/** Groups of two or more active people who share a name. */
function duplicateNameGroups(people) {
  const groups = new Map()
  for (const person of people) {
    const key = normalizeName(person.name)
    if (!key) continue
    groups.set(key, [...(groups.get(key) ?? []), person])
  }
  return [...groups.values()].filter((group) => group.length > 1)
}

/**
 * People tab: the shared roster manager. Every prop past `roster` is optional;
 * features appear only when their handler is wired up.
 *
 * Renaming, merging and archiving live on the Player Card (PersonPage);
 * `onMergePeople` here only enables the duplicate-name hint that points there.
 */
export default function People({
  roster = [],
  archivedRoster = [],
  games = [],
  crews = [],
  favoriteIds = [],
  onAddPerson,
  onRestorePerson,
  onMergePeople,
  onToggleFavorite,
  onSaveCrew,
  onDeleteCrew,
  onNavigate = navigate,
  onOpenSettings,
}) {
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [lastAdded, setLastAdded] = useState('')
  const [crewDraft, setCrewDraft] = useState(null)
  const [confirmCrewDelete, setConfirmCrewDelete] = useState(false)
  // null = automatic (open only while a search matches someone archived); true/false = the user's explicit choice.
  const [archivedPref, setArchivedPref] = useState(null)

  const liveGames = liveGamesOf(games)
  const favoriteSet = new Set(favoriteIds)
  const everyone = orderDirectory(filterPeople(roster), favoriteIds)
  const people = orderDirectory(filterPeople(roster, query), favoriteIds)
  const archived = collectArchivedPeople(roster, archivedRoster)
  const trimmedQuery = query.trim().toLowerCase()
  const archivedMatches = trimmedQuery
    ? archived.filter((person) => String(person.name ?? '').toLowerCase().includes(trimmedQuery))
    : archived
  const archivedOpen = archivedPref ?? (Boolean(trimmedQuery) && archivedMatches.length > 0)
  const liveCrews = liveCrewsOf(crews)
  const showCrews = !trimmedQuery && (liveCrews.length > 0 || Boolean(onSaveCrew))
  const duplicates = onMergePeople && !trimmedQuery ? duplicateNameGroups(everyone) : []

  const pinned = people.filter((person) => favoriteSet.has(person.id))
  const unpinned = people.filter((person) => !favoriteSet.has(person.id))
  const groups = pinned.length && unpinned.length
    ? [{ key: 'pinned', label: 'Pinned regulars', people: pinned }, { key: 'everyone', label: 'Everyone', people: unpinned }]
    : [{ key: 'all', label: null, people }]

  /* ----- add person ----- */
  const trimmedNew = newName.trim()
  const duplicate = findNameMatch(everyone, trimmedNew)
  const archivedTwin = findArchivedMatches(archived, trimmedNew, 1)[0] ?? null
  const openAdd = () => { setAdding(true); setLastAdded('') }
  const closeAdd = () => { setAdding(false); setNewName(''); setLastAdded('') }
  const submitAdd = (event) => {
    event?.preventDefault?.()
    if (!trimmedNew || !onAddPerson) return
    onAddPerson(trimmedNew)
    setLastAdded(trimmedNew)
    setNewName('')
  }
  const restoreTwin = () => {
    if (!archivedTwin || !onRestorePerson) return
    onRestorePerson(archivedTwin)
    setLastAdded(archivedTwin.name)
    setNewName('')
  }

  /* ----- crews ----- */
  const openCrewEditor = (crew) => {
    setConfirmCrewDelete(false)
    setCrewDraft(crew
      ? { id: crew.id, name: String(crew.name ?? ''), memberIds: crewMemberIds(crew) }
      : { id: null, name: '', memberIds: [] })
  }
  const closeCrewEditor = () => { setCrewDraft(null); setConfirmCrewDelete(false) }
  const toggleDraftMember = (personId) => setCrewDraft((draft) => (draft && {
    ...draft,
    memberIds: draft.memberIds.includes(personId)
      ? draft.memberIds.filter((id) => id !== personId)
      : [...draft.memberIds, personId],
  }))
  const everyoneIds = new Set(everyone.map((person) => person.id))
  const draftActiveCount = crewDraft ? crewDraft.memberIds.filter((id) => everyoneIds.has(id)).length : 0
  const draftHiddenCount = crewDraft ? crewDraft.memberIds.length - draftActiveCount : 0
  const draftName = crewDraft ? crewDraft.name.trim() : ''
  const draftNameTaken = crewDraft
    ? liveCrews.find((crew) => crew.id !== crewDraft.id && normalizeName(crew.name) === normalizeName(draftName))
    : null
  const canSaveCrew = Boolean(onSaveCrew && draftName && draftActiveCount >= 2)
  const saveCrew = () => {
    if (!canSaveCrew) return
    onSaveCrew({ ...(crewDraft.id ? { id: crewDraft.id } : {}), name: draftName, memberIds: crewDraft.memberIds })
    closeCrewEditor()
  }
  const deleteCrew = () => {
    if (!crewDraft?.id || !onDeleteCrew) return
    onDeleteCrew(crewDraft.id)
    closeCrewEditor()
  }

  const renderRow = (person, index) => {
    const stats = buildPersonStats(person.id, liveGames)
    const isPinned = favoriteSet.has(person.id)
    return (
      <li key={person.id} className={`directory-card${isPinned ? ' is-pinned' : ''}${onToggleFavorite ? ' has-star' : ''}`}>
        <button
          type="button"
          className="directory-open"
          onClick={() => onNavigate({ type: 'person', id: person.id })}
        >
          <PlayerChip player={person} index={index} />
          <span className="directory-info">
            <strong>{person.name}</strong>
            <span className="directory-meta">
              {stats.games} game{stats.games === 1 ? '' : 's'} · {stats.wins} win{stats.wins === 1 ? '' : 's'} · {formatRate(stats.winRate)} win rate
            </span>
          </span>
          <span className="directory-rate" aria-hidden="true" style={{ '--rate': stats.winRate }} />
          <ChevronRight size={18} className="directory-arrow" aria-hidden="true" />
        </button>
        {onToggleFavorite && starButton({ on: isPinned, name: person.name, onToggle: () => onToggleFavorite(person.id) })}
      </li>
    )
  }

  return (
    <main className="directory people-manager view-page has-tabbar">
      <header className="view-head page-head">
        <div>
          <p className="eyebrow">The regulars</p>
          <h1>People</h1>
          <p className="view-sub">Everyone in the shared scorebook</p>
        </div>
        {onAddPerson && (
          <div className="head-actions">
            <button type="button" className="btn brass add-person-btn" onClick={adding ? closeAdd : openAdd} aria-expanded={adding}>
              <Plus size={17} aria-hidden="true" /> Add person
            </button>
          </div>
        )}
      </header>

      {onAddPerson && adding && (
        <form className="add-person-bar" onSubmit={submitAdd} aria-label="Add a person">
          <div className="add-person-row">
            <label className="visually-hidden" htmlFor="add-person-name">New person&rsquo;s name</label>
            <input
              id="add-person-name"
              type="text"
              value={newName}
              placeholder="Name, e.g. Aunt Michelle"
              maxLength={24}
              autoFocus
              autoComplete="off"
              onChange={(event) => { setNewName(event.target.value); setLastAdded('') }}
            />
            <button type="submit" className={`btn ${duplicate ? 'ghost' : 'primary'}`} disabled={!trimmedNew}>
              {duplicate ? 'Add anyway' : 'Add'}
            </button>
            <button type="button" className="btn ghost" onClick={closeAdd}>Done</button>
          </div>
          {archivedTwin && onRestorePerson ? (
            <p className="add-person-note restore" role="status">
              <Archive size={15} aria-hidden="true" />
              <span><strong>{archivedTwin.name}</strong> is archived with all their games.</span>
              <button type="button" className="btn brass small" onClick={restoreTwin}>
                <RotateCcw size={14} aria-hidden="true" /> Restore instead
              </button>
            </p>
          ) : duplicate ? (
            <p className="add-person-note warn" role="status">
              <Info size={15} aria-hidden="true" />
              <span>There&rsquo;s already a <strong>{duplicate.name}</strong> in People. Add another only if they&rsquo;re a different person.</span>
            </p>
          ) : lastAdded ? (
            <p className="add-person-note ok" role="status">
              <Check size={15} aria-hidden="true" />
              <span><strong>{lastAdded}</strong> is in the scorebook. Add someone else, or tap Done.</span>
            </p>
          ) : null}
        </form>
      )}

      <label className="search-label">
        <span className="visually-hidden">Search people</span>
        <Search size={17} aria-hidden="true" className="search-icon" />
        <input
          type="search"
          value={query}
          placeholder="Find someone…"
          onChange={(event) => { setQuery(event.target.value); setArchivedPref(null) }}
        />
      </label>

      {duplicates.length > 0 && (
        <p className="dupe-notice" role="note">
          <Info size={16} aria-hidden="true" />
          <span>
            {plural(duplicates[0].length, 'person', 'people')} are named <strong>{duplicates[0][0].name}</strong>.
            {' '}If they&rsquo;re the same person, open one and use Manage → Merge.
          </span>
          <button type="button" className="link-btn" onClick={() => onNavigate({ type: 'person', id: duplicates[0][duplicates[0].length - 1].id })}>
            Review
          </button>
        </p>
      )}

      {showCrews && (
        <section className="crews-shelf" aria-label="Saved crews">
          <h2 className="section-title">
            <Users size={14} aria-hidden="true" /> Saved crews
            {onSaveCrew && liveCrews.length > 0 && everyone.length >= 2 && (
              <button type="button" className="link-btn" onClick={() => openCrewEditor(null)}>+ New crew</button>
            )}
          </h2>
          {liveCrews.length > 0 ? (
            <ul className="crew-list">
              {liveCrews.map((crew) => {
                const members = activeCrewMembers(crew, roster)
                const body = (
                  <>
                    <span className="crew-stack" aria-hidden="true">
                      {members.slice(0, 4).map((member, index) => (
                        <PlayerChip key={member.id} player={member} index={index} size="sm" />
                      ))}
                      {members.length > 4 && <span className="crew-more">+{members.length - 4}</span>}
                      {members.length === 0 && <span className="crew-more">0</span>}
                    </span>
                    <span className="crew-card-info">
                      <strong>{crew.name}</strong>
                      <span>{members.length ? members.map((member) => member.name).join(', ') : 'No active members'}</span>
                    </span>
                  </>
                )
                return (
                  <li key={crew.id} className="crew-card">
                    {onSaveCrew ? (
                      <button type="button" className="crew-card-open" onClick={() => openCrewEditor(crew)} aria-label={`Edit crew ${crew.name}, ${plural(members.length, 'person', 'people')}`}>
                        {body}
                        <Pencil size={15} className="crew-card-edit" aria-hidden="true" />
                      </button>
                    ) : (
                      <div className="crew-card-open static">{body}</div>
                    )}
                  </li>
                )
              })}
            </ul>
          ) : (
            <button type="button" className="crew-empty" onClick={() => openCrewEditor(null)} disabled={everyone.length < 2}>
              <span className="crew-empty-icon" aria-hidden="true"><Users size={18} /></span>
              <span className="crew-empty-copy">
                <strong>+ New crew</strong>
                <small>{everyone.length < 2 ? 'Add at least two people to build a crew.' : 'Save a lineup like “Family Night” and seat everyone in one tap.'}</small>
              </span>
            </button>
          )}
        </section>
      )}

      {/* Each .map() is the sole child of its element so shallow tree walkers (and tests) see every row. */}
      {people.length > 0 ? (
        <div className="directory-groups">
          {groups.map((group) => (
            <section key={group.key} className="directory-group" aria-label={group.label ?? 'People directory'}>
              {group.label && (
                <h2 className={`section-title directory-group-title${group.key === 'pinned' ? ' pinned' : ''}`}>
                  {group.key === 'pinned' && <Star size={13} aria-hidden="true" />} {group.label}
                  <small>{group.people.length}</small>
                </h2>
              )}
              <ul className="directory-list">
                {group.people.map(renderRow)}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <p className="empty">
          {query
            ? archivedMatches.length ? 'No active people match — check Archived below.' : 'No people match that search.'
            : archived.length ? 'Everyone is archived right now. Restore someone below, or add a new person.' : 'No people yet — add someone when you start a game.'}
        </p>
      )}

      {archived.length > 0 && (!trimmedQuery || archivedMatches.length > 0) && (
        <section className={`archived-drawer${archivedOpen ? ' open' : ''}`} aria-label="Archived and removed people">
          <button
            type="button"
            className="archived-toggle"
            aria-expanded={archivedOpen}
            onClick={() => setArchivedPref(!archivedOpen)}
          >
            <span className="archived-toggle-icon" aria-hidden="true"><Archive size={17} /></span>
            <span className="archived-toggle-copy">
              <strong>Archived &amp; removed</strong>
              <small>{plural(archivedMatches.length, 'person', 'people')} · past games kept safe</small>
            </span>
            <ChevronDown size={18} className="archived-chevron" aria-hidden="true" />
          </button>
          {archivedOpen && (
            <div className="archived-body">
              <p className="archived-note">Their past games and scores are safe. Restore anytime.</p>
              <ul className="archived-list">
                {archivedMatches.map((person, index) => {
                  const stats = buildPersonStats(person.id, liveGames)
                  return (
                    <li key={person.id} className="archived-row">
                      <button type="button" className="archived-open" onClick={() => onNavigate({ type: 'person', id: person.id })}>
                        <PlayerChip player={person} index={index} size="sm" />
                        <span className="archived-info">
                          <strong>{person.name}</strong>
                          <span>{plural(stats.games, 'game')} · {archivedLabel(person)}</span>
                        </span>
                      </button>
                      {onRestorePerson && (
                        <button type="button" className="btn brass small restore-btn" onClick={() => onRestorePerson(person)} aria-label={`Restore ${person.name}`}>
                          <RotateCcw size={14} aria-hidden="true" /> Restore
                        </button>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </section>
      )}

      {crewDraft && (
        <Modal
          title={crewDraft.id ? 'Edit crew' : 'New crew'}
          subtitle="Tap people to add them. On New Game, one tap seats the whole crew."
          onClose={closeCrewEditor}
          className="crew-editor"
          footer={(
            <>
              {crewDraft.id && onDeleteCrew && (
                <button
                  type="button"
                  className={`btn danger-ghost crew-delete${confirmCrewDelete ? ' armed' : ''}`}
                  onClick={confirmCrewDelete ? deleteCrew : () => setConfirmCrewDelete(true)}
                >
                  <Trash2 size={16} aria-hidden="true" /> {confirmCrewDelete ? 'Tap again to delete' : 'Delete crew'}
                </button>
              )}
              <span className="spacer" />
              <button type="button" className="btn primary" disabled={!canSaveCrew} onClick={saveCrew}>
                <Check size={16} aria-hidden="true" /> Save crew
              </button>
            </>
          )}
        >
          <form className="crew-editor-form" onSubmit={(event) => { event?.preventDefault?.(); saveCrew() }}>
            <label className="field-stack">
              <span>Crew name</span>
              <input
                type="text"
                value={crewDraft.name}
                placeholder="Family Night"
                maxLength={32}
                autoComplete="off"
                onChange={(event) => { const value = event.target.value; setCrewDraft((draft) => draft && { ...draft, name: value }) }}
              />
            </label>
            {draftNameTaken && <p className="warn">You already have a crew called “{draftNameTaken.name}”.</p>}
            <div className="crew-picker" role="group" aria-label="Crew members">
              {everyone.map((person, index) => {
                const on = crewDraft.memberIds.includes(person.id)
                return (
                  <button
                    key={person.id}
                    type="button"
                    className={`crew-pick${on ? ' on' : ''}`}
                    aria-pressed={on}
                    onClick={() => toggleDraftMember(person.id)}
                  >
                    <PlayerChip player={person} index={index} size="sm" />
                    <span className="crew-pick-name">{person.name}</span>
                    <span className="crew-pick-check" aria-hidden="true"><Check size={14} /></span>
                  </button>
                )
              })}
            </div>
            <p className="hint crew-editor-hint">
              {draftActiveCount < 2 ? 'Pick at least 2 people.' : `${plural(draftActiveCount, 'person', 'people')} in this crew.`}
              {draftHiddenCount > 0 && ` ${plural(draftHiddenCount, 'archived member')} kept for when they’re restored.`}
              {crewDraft.id && onDeleteCrew && ' Deleting a crew never removes anyone from People.'}
            </p>
          </form>
        </Modal>
      )}

      <TabBar active="people" onNavigate={onNavigate} onOpenSettings={onOpenSettings} />
    </main>
  )
}
