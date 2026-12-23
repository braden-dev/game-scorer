import test from 'node:test'
import assert from 'node:assert/strict'
import { loadState, saveState, subscribeToState } from '../src/lib/storage.js'

function sharedDisk() {
  const disk = new Map()
  return () => ({
    getItem: (key) => disk.get(key) ?? null,
    setItem: (key, value) => disk.set(key, value),
  })
}

const player = { id: 'p1', name: 'Jo' }
const initialGame = {
  id: 'g1', gameId: 'farkle', updatedAt: 1, players: [player], settings: { target: 500 },
  rounds: ['a', 'b'].map((id) => ({ id, entries: { p1: { score: 0 } }, updatedAt: 1 })),
}
const initial = { games: [initialGame], roster: [player], activeGameId: null }

test('a stale navigation effect cannot erase a new game, overwrite newer settings or resurrect a deletion', () => {
  const tab = sharedDisk()
  const a = tab()
  const b = tab()
  saveState(initial, a)
  const stale = loadState(b)
  const updated = { ...initialGame, settings: { target: 2500 }, updatedAt: 123 }
  saveState({ ...loadState(a), games: [updated, { ...initialGame, id: 'g2' }], roster: [] }, a)
  const navigated = { ...stale, activeGameId: 'g1' }
  saveState(navigated, b)
  saveState(navigated, b)
  assert.deepEqual(loadState(a), { games: [updated, { ...initialGame, id: 'g2' }], roster: [], activeGameId: 'g1' })
  saveState({ ...loadState(a), games: [], activeGameId: null }, a)
  saveState({ ...navigated, roster: [...navigated.roster, { id: 'p2', name: 'Sam' }] }, b)
  assert.deepEqual(loadState(a), { games: [], roster: [{ id: 'p2', name: 'Sam' }], activeGameId: null })
})

test('concurrent edits to separate rounds survive even with identical parent timestamps', () => {
  const tab = sharedDisk()
  const a = tab()
  const b = tab()
  saveState(initial, a)
  const left = loadState(a)
  const right = loadState(b)
  const edit = (state, index, score) => {
    const game = state.games[0]
    game.rounds[index] = { ...game.rounds[index], updatedAt: score, entries: { p1: { score } } }
    return state
  }
  saveState(edit(left, 0, 325), a)
  saveState(edit(right, 1, 550), b)
  assert.deepEqual(loadState(a).games[0].rounds.map((r) => r.entries.p1.score), [325, 550])
})

test('an intentional deletion does not destroy a concurrently changed record', () => {
  const tab = sharedDisk()
  const a = tab()
  const b = tab()
  saveState(initial, a)
  const stale = loadState(b)
  const changed = { ...initialGame, updatedAt: 999 }
  saveState({ ...loadState(a), games: [changed] }, a)
  saveState({ ...stale, games: [] }, b)
  assert.deepEqual(loadState(a).games, [changed])
  saveState({ ...loadState(b), games: [] }, b)
  assert.deepEqual(loadState(a).games, [])
})

test('storage notifications read the latest version, preserve this tab’s page and stop at unsubscribe', () => {
  const tab = sharedDisk()
  const a = tab()
  const b = tab()
  saveState(initial, a)
  let current = loadState(b)
  const seen = []
  const updates = []
  const target = new EventTarget()
  const unsubscribe = subscribeToState((state) => {
    current = state
    updates.push(state)
    saveState(state, b)
  }, { storage: b, target, getCurrent: () => current, externalOnly: true })
  const local = subscribeToState((state) => seen.push(state), { storage: a, target })
  const fire = (key, storageArea) => target.dispatchEvent(Object.assign(new Event('storage'), { key, storageArea, newValue: '{}' }))
  saveState({ ...initial, activeGameId: 'g1' }, a)
  fire('gamescorer.v1', b)
  assert.equal(updates.length, 0)
  saveState({ ...initial, activeGameId: 'g1', games: [] }, a)
  fire('unrelated.pref', b)
  fire('gamescorer.v1', {})
  assert.equal(updates.length, 0)
  fire('gamescorer.v1', b)
  fire('gamescorer.v1', b)
  assert.equal(updates.length, 1)
  assert.equal(current.activeGameId, null)
  assert.deepEqual(current.games, [])
  assert.equal(loadState(a).activeGameId, 'g1')
  assert.equal(seen.length, 2)
  unsubscribe()
  local()
  saveState(initial, a)
  fire('gamescorer.v1', b)
  assert.equal(updates.length, 1)
  assert.equal(seen.length, 2)
})

test('a detached stale copy cannot replace a newer game or silently delete a game it never saw', () => {
  const disk = sharedDisk()()
  const games = [{ ...initialGame, updatedAt: 100, settings: { target: 5000 } }, { ...initialGame, id: 'fresh' }]
  saveState({ ...initial, games }, disk)
  saveState(structuredClone(initial), disk)
  assert.deepEqual(loadState(disk).games, games)
  // Reading the latest disk state must not grant an old detached copy authority to delete it.
  saveState(structuredClone(initial), disk)
  assert.deepEqual(loadState(disk).games, games)
})

test('a save containing just the playable records retains future games from disk', () => {
  const disk = sharedDisk()()
  const future = { ...initialGame, id: 'future', gameId: 'newer-release', settings: { v: 9 } }
  disk.setItem('gamescorer.v1', JSON.stringify({ ...initial, games: [initialGame, future] }))
  const { games, roster } = loadState(disk)
  saveState({ games, roster, activeGameId: 'g1' }, disk)
  assert.deepEqual(loadState(disk).unsupportedGames, [future])
})
