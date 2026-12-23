import { validGameSettings } from '../games/rules/index.js'
import { copyCloudMetadata, findCloudTombstone, getCloudTombstones, normalizeName } from './cloudState.js'
import { loadSyncStore } from './sync.js'
import { parseTimestamp } from './time.js'
import { uid } from './util.js'

const list = (value) => Array.isArray(value) ? value : []
const validId = (id) => typeof id === 'string' && id.trim().length > 0
const deleted = (row) => (row?.deletedAt ?? row?.deleted_at) != null
const active = (row) => validId(row?.id) && !deleted(row)
const createdAt = (row) => parseTimestamp(row?.createdAt ?? row?.created_at)
const updatedAt = (row) => parseTimestamp(row?.updatedAt ?? row?.updated_at)
const deletedAt = (row) => parseTimestamp(row?.deletedAt ?? row?.deleted_at)
const finishedAt = (row) => parseTimestamp(row?.finishedAt ?? row?.finished_at)
const version = (row) => Math.max(updatedAt(row) ?? 0, deletedAt(row) ?? 0)
const nextVersion = (now, row) => Math.max(parseTimestamp(now) ?? 0, version(row) + 1)

// A caller may have a raw snapshot, a hydrated cache, or a whole sync store.
// A local active row always hides old tombstones retained for reconciliation.
function archivedRows(state, cloudCache, entity) {
  const key = entity === 'people' ? 'roster' : 'games'
  const local = entity === 'people' ? list(state?.roster) : [...list(state?.games), ...list(state?.unsupportedGames)]
  const activeIds = new Set(local.filter(active).map((row) => row.id))
  const archived = new Map()
  const store = cloudCache === undefined ? loadSyncStore() : cloudCache
  for (const source of [store?.reconciledCache, store?.cache, store, state]) {
    if (!source) continue
    const candidates = [
      ...getCloudTombstones(source, entity),
      ...list(source[key]),
      ...(entity === 'people' ? list(source.people) : []),
    ]
    for (const row of candidates) {
      if (!validId(row?.id) || activeIds.has(row.id) || !deleted(row)) continue
      const previous = archived.get(row.id)
      if (previous && (version(previous) > version(row)
        || (version(previous) === version(row) && previous.deletedAt > deletedAt(row)))) {
        // A pending local delete may only have its ID and timestamps.
        previous.createdAt ??= createdAt(row)
        if (entity === 'people') previous.name ??= row.name
        continue
      }
      const dates = {
        createdAt: createdAt(row) ?? previous?.createdAt ?? null,
        updatedAt: updatedAt(row) ?? deletedAt(row),
        deletedAt: deletedAt(row),
      }
      if (entity === 'people') {
        const name = row.name ?? previous?.name ?? row.normalizedName ?? row.normalized_name
        archived.set(row.id, { id: row.id, name, ...dates })
      } else {
        archived.set(row.id, {
          ...previous, ...row, ...dates,
          gameId: row.gameId ?? row.game_id ?? previous?.gameId,
          finishedAt: finishedAt(row),
        })
      }
    }
  }
  const result = [...archived.values()]
  if (entity === 'people') for (const person of result) person.name ??= 'Unknown'
  return result.sort((a, b) => b.deletedAt - a.deletedAt || a.id.localeCompare(b.id))
}

/** Return unique archived people, newest deletion first, with millisecond dates. */
export function getArchivedPeople(state, cloudCache) {
  return archivedRows(state, cloudCache, 'people')
}

/** Retain game settings and any nested players and rounds saved in the tombstone. */
export function getArchivedGames(state, cloudCache) {
  return archivedRows(state, cloudCache, 'games')
}

/** Count each active person once per game. Finished games keep their actual play date after edits. */
export function getPersonActivity(roster, games = []) {
  const activity = new Map(list(roster).filter(active).map(({ id }) => [id, { gamesCount: 0, lastPlayedAt: null }]))
  for (const game of list(games)) {
    if (!game || deleted(game)) continue
    const playedAt = finishedAt(game) ?? updatedAt(game) ?? createdAt(game)
    const seen = new Set()
    for (const player of list(game.players)) {
      if (!active(player) || seen.has(player.id)) continue
      const record = activity.get(player.id)
      if (!record) continue
      seen.add(player.id)
      record.gamesCount++
      if (playedAt !== null && (record.lastPlayedAt === null || playedAt > record.lastPlayedAt)) {
        record.lastPlayedAt = playedAt
      }
    }
  }
  return Object.fromEntries(activity)
}

/** Pinned order is most recently pinned first. Break activity ties by name, then stable ID. */
export function sortRosterForPicker(roster, games = [], { favoriteIds = [] } = {}) {
  const people = list(roster).filter(active)
  const activity = getPersonActivity(people, games)
  const pins = new Map([...new Set(list(favoriteIds))].map((id, index) => [id, index]))
  return people.sort((a, b) => {
    const left = activity[a.id]
    const right = activity[b.id]
    return (pins.get(a.id) ?? pins.size) - (pins.get(b.id) ?? pins.size)
      || (right.lastPlayedAt ?? -Infinity) - (left.lastPlayedAt ?? -Infinity)
      || right.gamesCount - left.gamesCount
      || String(a.name).localeCompare(String(b.name), undefined, { sensitivity: 'base' })
      || a.id.localeCompare(b.id)
  })
}

/** Match the scorebook and backup limits, including names longer than the 24-character setup input. */
export function validatePersonName(value) {
  const name = typeof value === 'string' ? value.trim() : ''
  if (!name) return { ok: false, name, error: 'Enter a name.' }
  if (name.includes('\0')) return { ok: false, name, error: 'Remove the invalid character from this name.' }
  if (Array.from(name).length > 80 || Array.from(normalizeName(name)).length > 80) {
    return { ok: false, name, error: 'Use a name with 80 characters or fewer.' }
  }
  return { ok: true, name, error: null }
}

function activePerson(state, id) {
  return list(state?.roster).find((person) => active(person) && person.id === id) ?? null
}

// Cloud hydration stores timestamps, position and snapshot fields as non-enumerable properties.
function personSnapshot(person) {
  const snapshot = { ...person }
  if (person.createdAt != null) snapshot.createdAt = person.createdAt
  if (person.updatedAt != null) snapshot.updatedAt = person.updatedAt
  return snapshot
}

function replaceSeat(game, seat, person, at) {
  return game.players.map((player, seatOrder) => {
    if (seatOrder === seat) {
      return { ...player, id: person.id, name: person.name, nameSnapshot: person.name, seatOrder, updatedAt: at }
    }
    if (!player || (player.seatOrder ?? player.seat_order) === seatOrder) return player
    // Sync sorts seats with explicit positions first. Legacy tables need all
    // positions filled together or the renamed/merged player jumps to seat 0.
    return {
      ...player, seatOrder, nameSnapshot: player.nameSnapshot ?? player.name_snapshot ?? player.name,
      updatedAt: nextVersion(at, player),
    }
  })
}

/** Rename live tables immediately. Never rewrite a finished game's membership snapshots. */
export function buildRenamePersonPlan(state, personId, newName, now = Date.now()) {
  const previous = activePerson(state, personId)
  if (!previous) return { ok: false, error: 'Choose an active person to rename.' }
  const validation = validatePersonName(newName)
  if (!validation.ok) return { ok: false, error: validation.error }
  const at = nextVersion(now, previous)
  const person = { ...personSnapshot(previous), name: validation.name, updatedAt: at }
  const roster = state.roster.map((row) => row === previous ? person : row)
  const games = list(state.games).map((game) => {
    if (!game || deleted(game) || finishedAt(game) !== null) return game
    const seat = list(game.players).findIndex((player) => active(player) && player.id === personId)
    if (seat < 0) return game
    const changedAt = Math.max(nextVersion(now, game), nextVersion(now, game.players[seat]))
    const players = replaceSeat(game, seat, person, changedAt)
    return { ...game, players, updatedAt: changedAt }
  })
  const nextState = copyCloudMetadata({ ...state, roster, games }, state)
  return { ok: true, nextState, person, updatedAt: at }
}

/** Revive the same ID, advancing beyond both the client delete and any newer server timestamp. */
export function buildRestorePersonPlan(state, archivedPerson, now = Date.now(), tombstone = null) {
  const id = archivedPerson?.id
  if (!validId(id) || (tombstone?.id != null && tombstone.id !== id)) {
    return { ok: false, error: 'Choose a person from the archive.' }
  }
  if (activePerson(state, id)) return { ok: false, error: 'This person is already on the roster.' }
  const roster = list(state?.roster)
  const cached = findCloudTombstone(state, 'people', id)
  const name = archivedPerson.name ?? tombstone?.name ?? cached?.name
  const validation = validatePersonName(name)
  if (!validation.ok) return { ok: false, error: validation.error }
  const inline = roster.filter((row) => row?.id === id)
  const latest = Math.max(parseTimestamp(now) ?? 0, version(archivedPerson), version(tombstone), version(cached),
    ...inline.map(version))
  const restoreVersion = latest + 2
  if (!Number.isFinite(new Date(restoreVersion).getTime())) {
    return { ok: false, error: 'This archived record has an invalid timestamp.' }
  }
  const restoredPerson = {
    // Guarded restores compare the original payload exactly, including any padding.
    id, name,
    createdAt: createdAt(archivedPerson) ?? createdAt(tombstone) ?? createdAt(cached) ?? createdAt(inline[0]) ?? 0,
    updatedAt: restoreVersion, deletedAt: null,
  }
  const nextState = copyCloudMetadata({
    ...state, roster: [...roster.filter((row) => row?.id !== id), restoredPerson],
  }, state)
  return { ok: true, nextState, restoredPerson, restoreVersion }
}

const hasEntry = (round, id) => round?.entries != null && Object.hasOwn(round.entries, id)

/** Use the same conflict scan for the confirmation dialog and the final commit. */
export function previewMergePeople(state, sourcePersonId, targetPersonId) {
  const source = activePerson(state, sourcePersonId)
  const target = activePerson(state, targetPersonId)
  const result = { ok: false, affectedGamesCount: 0, affectedRoundsCount: 0, conflictGames: [], source, target }
  if (!source || !target || source === target) {
    return { ...result, error: 'Choose two different active people.' }
  }
  for (const game of list(state?.games)) {
    if (!game || deleted(game)) continue
    const players = list(game.players)
    const rounds = list(game.rounds)
    const seats = players.filter((player) => player?.id === sourcePersonId)
    const entries = rounds.filter((round) => hasEntry(round, sourcePersonId))
    if (!seats.length && !entries.length) continue
    // Orphaned entries and duplicate seats have no unambiguous score transfer.
    if (seats.length !== 1 || players.some((player) => player?.id === targetPersonId)
      || rounds.some((round) => hasEntry(round, targetPersonId))) {
      result.conflictGames.push(game)
      continue
    }
    result.affectedGamesCount++
    result.affectedRoundsCount += entries.length
  }
  if (result.conflictGames.length) {
    return { ...result, code: 'same_game_conflict', error: 'These game seats or scores overlap. Merging could lose scores.' }
  }
  return { ...result, ok: true }
}

/**
 * Replace exactly one seat and move its scores without touching unrelated rows.
 * Queue each removedMemberships composite delete and the source person delete
 * alongside the scorebook delta. Removing array elements alone cannot delete cloud rows.
 */
export function buildMergePeoplePlan(state, sourcePersonId, targetPersonId, now = Date.now()) {
  const preview = previewMergePeople(state, sourcePersonId, targetPersonId)
  if (!preview.ok) return preview
  const { source, target } = preview
  const removedMemberships = []
  const membershipVersions = new Map()
  for (const row of getCloudTombstones(state, 'game_players')) {
    if (row.id !== source.id && row.id !== target.id) continue
    membershipVersions.set(row.gameId, Math.max(membershipVersions.get(row.gameId) ?? 0, version(row)))
  }
  let sourceDeleteVersion = nextVersion(now, source)
  const games = list(state.games).map((game) => {
    if (!game || deleted(game)) return game
    const seat = list(game.players).findIndex((player) => player?.id === source.id)
    if (seat < 0) return game
    const at = Math.max(nextVersion(now, game), nextVersion(now, game.players[seat]), (membershipVersions.get(game.id) ?? 0) + 1)
    removedMemberships.push({ gameId: game.id, personId: source.id, deletedAt: at })
    sourceDeleteVersion = Math.max(sourceDeleteVersion, at)
    const players = replaceSeat(game, seat, target, at)
    const rounds = list(game.rounds).map((round) => {
      if (!hasEntry(round, source.id)) return round
      const { [source.id]: entry, ...others } = round.entries
      return {
        ...round, entries: { ...others, [target.id]: entry }, updatedAt: nextVersion(at, round),
        ...(round.roundIndex != null ? { roundIndex: round.roundIndex } : {}),
      }
    })
    return { ...game, players, rounds, updatedAt: at }
  })
  const roster = state.roster.filter((row) => row?.id !== source.id)
  const nextState = copyCloudMetadata({ ...state, roster, games }, state)
  return { ...preview, nextState, removedMemberships, removedPersonSnapshot: personSnapshot(source), sourceDeleteVersion }
}

// Preferences never enter the shared scorebook, backups or cloud outbox.
const PREFS_KEY = 'gamescorer.roster.v1'
const MAX_CREWS = 24
const MAX_CREW_MEMBERS = 12
const uniqueIds = (ids) => [...new Set(list(ids).filter(validId))]

function cleanCrew(crew) {
  const name = typeof crew?.name === 'string' ? crew.name.trim() : ''
  const memberIds = uniqueIds(crew?.memberIds)
  if (!validId(crew?.id) || !name || Array.from(name).length > 40
    || !memberIds.length || memberIds.length > MAX_CREW_MEMBERS) return null
  return { id: crew.id, name, memberIds }
}

function cleanPrefs(value) {
  const crews = []
  for (const input of list(value?.crews)) {
    const crew = cleanCrew(input)
    if (crew && !crews.some((item) => item.id === crew.id)) crews.push(crew)
    if (crews.length === MAX_CREWS) break
  }
  const gameRuleDefaults = Object.fromEntries(Object.entries(value?.gameRuleDefaults ?? {})
    .filter(([gameId, settings]) => validGameSettings(gameId, settings)))
  return { favoriteIds: uniqueIds(value?.favoriteIds), crews, gameRuleDefaults }
}

function prefsStorage(storage) {
  if (storage !== undefined) return storage
  return globalThis.localStorage ?? globalThis.window?.localStorage
}

/** Read device-local preferences. An unavailable or malformed store starts empty. */
export function loadRosterPrefs(storage) {
  try {
    return cleanPrefs(JSON.parse(prefsStorage(storage)?.getItem(PREFS_KEY) ?? 'null'))
  } catch {
    return cleanPrefs(null)
  }
}

/** Persist a validated preferences snapshot and return it even if the browser denies storage. */
export function saveRosterPrefs(prefs, storage) {
  const next = cleanPrefs(prefs)
  try {
    prefsStorage(storage)?.setItem(PREFS_KEY, JSON.stringify(next))
  } catch {
    // Preferences are best effort when the device is out of space or blocks localStorage.
  }
  return next
}

/** Toggle a pin and return the new IDs in pin-recency order. */
export function toggleFavoritePerson(personId, storage) {
  const prefs = loadRosterPrefs(storage)
  if (!validId(personId)) return prefs.favoriteIds
  const favoriteIds = prefs.favoriteIds.includes(personId)
    ? prefs.favoriteIds.filter((id) => id !== personId)
    : [personId, ...prefs.favoriteIds]
  return saveRosterPrefs({ ...prefs, favoriteIds }, storage).favoriteIds
}

/** Save up to 24 recent crews of 1–12 distinct members. Omitting an ID creates a crew. */
export function saveCrew(crew, storage) {
  const prefs = loadRosterPrefs(storage)
  const next = cleanCrew({ ...crew, id: crew?.id ?? uid('crew') })
  if (!next) return prefs.crews
  const crews = [next, ...prefs.crews.filter((item) => item.id !== next.id)]
  return saveRosterPrefs({ ...prefs, crews }, storage).crews
}

/** Remove just this crew. Roster members, favorites and other crews stay intact. */
export function deleteCrew(crewId, storage) {
  const prefs = loadRosterPrefs(storage)
  const crews = prefs.crews.filter((crew) => crew.id !== crewId)
  return saveRosterPrefs({ ...prefs, crews }, storage).crews
}

/** Store a game's setup overrides without filling in missing rules or modifying past games. */
export function saveGameRuleDefaults(gameId, settings, storage) {
  if (!validGameSettings(gameId, settings)) return null
  const prefs = loadRosterPrefs(storage)
  const gameRuleDefaults = { ...prefs.gameRuleDefaults, [gameId]: settings }
  return saveRosterPrefs({ ...prefs, gameRuleDefaults }, storage).gameRuleDefaults[gameId]
}

/** Return the saved overrides or null when the setup should use built-in defaults. */
export function loadGameRuleDefaults(gameId, storage) {
  const { gameRuleDefaults } = loadRosterPrefs(storage)
  return Object.hasOwn(gameRuleDefaults, gameId) ? gameRuleDefaults[gameId] : null
}
