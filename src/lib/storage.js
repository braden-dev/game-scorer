import { getGameRules } from '../games/rules/index.js'
import { hasCloudMetadata, mergeCloudCache } from './cloudState.js'
import { parseTimestamp } from './time.js'
import { loadSyncStore, saveSyncStore } from './sync.js'

const KEY = 'gamescorer.v1'

const empty = () => ({ games: [], roster: [], activeGameId: null })
const observations = new WeakMap()
const lastSeen = new WeakMap()
const subscribers = new Set()

function getStorage(storage) {
  if (storage !== undefined) return storage
  try {
    return globalThis?.localStorage ?? globalThis?.window?.localStorage
  } catch {
    return null
  }
}

function parseState(raw) {
  if (!raw) return empty()
  const parsed = JSON.parse(raw)
  const games = [
    ...(Array.isArray(parsed?.games) ? parsed.games : []),
    ...(Array.isArray(parsed?.unsupportedGames) ? parsed.unsupportedGames : []),
  ]
  const future = (game) => game?.gameId && !getGameRules(game.gameId)
  const unsupportedGames = games.filter(future)
  return {
    games: games.filter((game) => !future(game)),
    roster: Array.isArray(parsed?.roster) ? parsed.roster : [],
    activeGameId: parsed?.activeGameId ?? null,
    ...(unsupportedGames.length ? { unsupportedGames } : {}),
  }
}

// Hold the tab's last *observed* state separately from what was on disk. Otherwise
// an immediate second save (App's effect) can undo the first save's reconciliation.
function remember(storage, state, loaded = true) {
  if (!storage) return state
  const snapshot = JSON.parse(JSON.stringify(state))
  lastSeen.set(storage, { snapshot, loaded })
  for (const value of [state, state.games, state.roster]) {
    if (value && typeof value === 'object') observations.set(value, { storage, snapshot })
  }
  return state
}

function observed(storage, state) {
  for (const value of [state, state.games, state.roster]) {
    const previous = observations.get(value)
    if (previous?.storage === storage) return previous.snapshot
  }
  // Reconstructed sync states carry tombstones but may share no array references.
  // A detached plain snapshot has no proof of which missing ids it meant to delete.
  const latest = lastSeen.get(storage)
  if (!latest || hasCloudMetadata(state)) return latest?.snapshot
  if (!latest.loaded) return null
  const current = byId(latest.snapshot.games)
  if (state.games?.some((game) => version(game) < version(current.get(game.id)))) return null
  return latest.snapshot
}

export function loadState(storage) {
  try {
    const target = getStorage(storage)
    return remember(target, parseState(target?.getItem(KEY)))
  } catch (err) {
    console.warn('Could not read saved games, starting fresh.', err)
    return empty()
  }
}

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b)
const byId = (items) => new Map((items ?? []).map((item) => [item.id, item]))
const version = (item) => parseTimestamp(item?.updatedAt ?? item?.updated_at) ?? 0

function mergeRecords(base = [], next = [], disk = [], nested = false) {
  if (same(next, base)) return disk
  if (same(disk, base) || same(disk, next)) return next
  const before = byId(base)
  const incoming = byId(next)
  const stored = byId(disk)
  // Preserve intentional reordering, including concurrent additions and deletions.
  const reordered = !same(next.map((item) => item.id), base.map((item) => item.id))
  const ids = reordered
    ? new Set([...incoming.keys(), ...stored.keys()])
    : new Set([...stored.keys(), ...incoming.keys()])
  const result = []
  for (const id of ids) {
    const old = before.get(id)
    const ours = incoming.get(id)
    const theirs = stored.get(id)
    if (!ours) {
      // Absence is a deletion only for a record this tab saw and nobody edited.
      if (theirs && !same(old, theirs)) result.push(theirs)
    } else if (!theirs) {
      if (!old) result.push(ours)
    } else if (same(ours, old)) result.push(theirs)
    else if (same(theirs, old) || same(ours, theirs)) result.push(ours)
    else {
      const winner = version(ours) > version(theirs) ? ours : theirs
      if (nested) {
        const merged = { ...winner }
        for (const field of ['players', 'rounds']) {
          if (ours[field] || theirs[field]) merged[field] = mergeRecords(old?.[field], ours[field], theirs[field])
        }
        result.push(merged)
      } else result.push(winner)
    }
  }
  return result
}

export function mergeStoredState(previous, next, disk) {
  const merged = {
    ...next,
    games: mergeRecords(previous?.games, next.games, disk.games, true),
    roster: mergeRecords(previous?.roster, next.roster, disk.roster),
  }
  if (next.unsupportedGames) {
    merged.unsupportedGames = mergeRecords(previous?.unsupportedGames, next.unsupportedGames, disk.unsupportedGames)
  } else if (disk.unsupportedGames) merged.unsupportedGames = disk.unsupportedGames
  // Do not fight another tab over its current page on every storage notification.
  if (previous && previous.activeGameId === next.activeGameId && disk.activeGameId !== undefined) {
    merged.activeGameId = disk.activeGameId
  }
  return merged
}

export function saveState(state, storage) {
  try {
    const target = getStorage(storage)
    if (!target) return state
    const raw = target.getItem(KEY)
    const disk = parseState(raw)
    const previous = observed(target, state)
    const next = mergeStoredState(previous, state, disk)
    const serialized = JSON.stringify(next)
    if (raw !== serialized) target.setItem(KEY, serialized)
    remember(target, state, false)
    // Browsers deliver native storage events only to *other* tabs.
    if (raw !== serialized || !same(next, state)) {
      for (const subscriber of subscribers) {
        if (subscriber.storage === target && (!subscriber.externalOnly || !same(next, state))) subscriber.notify(next)
      }
    }
    return next
  } catch (err) {
    console.warn('Could not save games to localStorage.', err)
    return state
  }
}

export function subscribeToState(listener, {
  storage = getStorage(), target = globalThis.window ?? globalThis, getCurrent, externalOnly = false,
} = {}) {
  if (!storage || typeof listener !== 'function') return () => {}
  const notify = (next) => {
    const current = getCurrent?.()
    if (current) {
      if (same(current.games, next.games) && same(current.roster, next.roster)
        && same(current.unsupportedGames, next.unsupportedGames)) return
      next = { ...next, activeGameId: current.activeGameId }
    }
    listener(remember(storage, next))
  }
  const subscriber = { storage, notify, externalOnly }
  const onStorage = (event) => {
    if (event.key !== KEY || (event.storageArea && event.storageArea !== storage)) return
    // Queued events can be stale by the time a suspended tab resumes.
    try { notify(parseState(storage.getItem(KEY))) } catch { /* Ignore corrupt writes. */ }
  }
  subscribers.add(subscriber)
  target?.addEventListener?.('storage', onStorage)
  return () => {
    subscribers.delete(subscriber)
    target?.removeEventListener?.('storage', onStorage)
  }
}

/**
 * Keep the cloud cache in the same nested shape the app renders. The active
 * game is intentionally retained here for device-local navigation; only
 * toRemoteRows() crosses the cloud boundary and omits it.
 */
export function saveStateToCloudCache(state, storage) {
  const store = loadSyncStore(storage)
  const nextStore = {
    ...store,
    cache: mergeCloudCache(store.cache, state),
  }
  saveSyncStore(nextStore, storage)
  return nextStore
}

export function hasStateData(state) {
  return Boolean(state?.games?.length || state?.roster?.length)
}

export function shouldOfferInitialMigration({ configured, hadLocalDataAtStartup, initialMigrationCompleted }) {
  return Boolean(configured && hadLocalDataAtStartup && !initialMigrationCompleted)
}

export function loadReconciledState(storage) {
  const store = loadSyncStore(storage)
  return store.lastSyncAt && store.reconciledCache ? store.reconciledCache : null
}
