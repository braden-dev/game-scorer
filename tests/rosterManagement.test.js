import assert from 'node:assert/strict'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { evaluate } from '../src/games/rules/index.js'
import { createCloudApi } from '../src/lib/cloudApi.js'
import {
  applyCloudSoftDelete, findCloudTombstone, fromRemoteRows, toRemoteRows, toRemoteRowsDelta,
} from '../src/lib/cloudState.js'
import {
  buildMergePeoplePlan, buildRenamePersonPlan, buildRestorePersonPlan,
  deleteCrew, getArchivedGames, getArchivedPeople, getPersonActivity, loadGameRuleDefaults,
  loadRosterPrefs, previewMergePeople, saveCrew, saveGameRuleDefaults, saveRosterPrefs,
  sortRosterForPicker, toggleFavoritePerson, validatePersonName,
} from '../src/lib/roster.js'
import { enqueueMutation, loadSyncStore, mergeRemoteState, saveSyncStore } from '../src/lib/sync.js'

const iso = (ms) => new Date(ms).toISOString()
const ids = (rows) => rows.map((row) => row.id)
const old = { id: 'old', name: 'Alex', createdAt: 5, updatedAt: 50 }
const keep = { id: 'keep', name: 'Alexandra', createdAt: 100, updatedAt: 150 }
const third = { id: 'third', name: 'Jo', createdAt: 7, updatedAt: 60 }
const people = [old, keep, third]
const archived = {
  id: 'gone', name: 'Lee', normalized_name: 'lee',
  created_at: iso(6), updated_at: iso(800), deleted_at: iso(400),
}

function game(id, players = [old, third], options = {}) {
  return {
    id, gameId: 'farkle', players, rounds: [], settings: { opening: 0 },
    createdAt: 10, updatedAt: 25, finishedAt: null, ...options,
  }
}

function storage() {
  const values = new Map()
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  }
}

function withStorage(t, store) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  })
}

test('archive combines inline and remote deletions, ignores active IDs and uses the newest version per ID', () => {
  const state = {
    roster: [
      old, { ...old, deletedAt: 9999 }, { ...keep, deletedAt: 650 },
      { id: 'gone', name: 'Old name', updatedAt: 100, deletedAt: 500 }, null,
    ],
  }
  const cache = {
    people: [archived, { ...old, deleted_at: iso(1000) }, third, { id: '', deletedAt: 400 }],
    roster: [{ id: 'first', name: 'First', deletedAt: 0 }],
  }
  assert.deepEqual(getArchivedPeople(state, cache), [
    { ...keep, deletedAt: 650 },
    { id: 'gone', name: 'Lee', createdAt: 6, updatedAt: 800, deletedAt: 400 },
    { id: 'first', name: 'First', createdAt: null, updatedAt: 0, deletedAt: 0 },
  ])
  assert.deepEqual(getArchivedPeople(null, null), [])
})

test('archives read both hydrated sync caches, including persisted non-enumerable tombstones', (t) => {
  const device = storage()
  withStorage(t, device)
  const cache = applyCloudSoftDelete({ roster: people, games: [game('local')] }, 'games', 'local', 900)
  const reconciledCache = fromRemoteRows({
    people: [archived],
    games: [{
      id: 'remote', game_id: 'yacht', settings: { bonus: true },
      created_at: iso(1), updated_at: iso(1000), deleted_at: iso(400), finished_at: iso(20),
    }],
  })
  saveSyncStore({ cache, reconciledCache }, device)
  const store = loadSyncStore(device)
  const person = getArchivedPeople({})[0]
  assert.deepEqual(person, { id: 'gone', name: 'Lee', createdAt: 6, updatedAt: 800, deletedAt: 400 })
  assert.deepEqual(getArchivedPeople({}, store.reconciledCache), [person])
  assert.deepEqual(getArchivedPeople(reconciledCache, null), [person])
  assert.equal(findCloudTombstone(store.reconciledCache, 'people', 'gone').updatedAt, 800)
  const games = getArchivedGames({})
  assert.deepEqual(ids(games), ['local', 'remote'])
  assert.deepEqual(games[0].players, [old, third])
  assert.equal(games[1].gameId, 'yacht')
  assert.equal(games[1].finishedAt, 20)
  assert.deepEqual(games[1].settings, { bonus: true })
  assert.deepEqual(getArchivedGames({ games: [game('local')] }, store), [games[1]])
})

test('game archive excludes live games and keeps only the latest deletion of each game', () => {
  const state = { games: [game('live'), game('twice', [], { deleted_at: iso(40) })] }
  const result = getArchivedGames(state, { games: [
    game('live', [], { deletedAt: 300 }),
    game('twice', [], { deletedAt: 55 }),
    { id: 'other', game_id: 'custom', created_at: iso(1), updated_at: iso(75), deleted_at: iso(60) },
  ] })
  assert.deepEqual(ids(result), ['other', 'twice'])
  assert.equal(result[0].createdAt, 1)
  assert.equal(result[0].gameId, 'custom')
  assert.equal(result[1].deletedAt, 55)
})

test('activity counts unique live seats, ignores unwanted records and preserves actual play dates', () => {
  const roster = [...people, { id: 'inactive', name: 'Inactive', deletedAt: 0 }]
  const games = [
    game('one', [old, old, keep, { id: 'unknown' }], { finishedAt: iso(40), updatedAt: 999 }),
    game('two', [old, { ...keep, deleted_at: iso(55) }], { updatedAt: '60' }),
    game('three', [keep], { createdAt: 70, updatedAt: null }),
    game('deleted', [old, third], { deletedAt: 1, updatedAt: 500 }),
    game('deleted2', [third], { deleted_at: iso(4) }), null, {},
  ]
  assert.deepEqual(getPersonActivity(roster, games), {
    old: { gamesCount: 2, lastPlayedAt: 60 },
    keep: { gamesCount: 2, lastPlayedAt: 70 },
    third: { gamesCount: 0, lastPlayedAt: null },
  })
  assert.deepEqual(getPersonActivity(null, null), {})
})

test('picker honors pin order, recency, frequency, then alphabetical order without mutating input', () => {
  const ada = { id: 'a', name: 'Ada' }
  const zoe = { id: 'z', name: 'Zoe' }
  const hannah = { id: 'h', name: 'hannah' }
  const roster = Object.freeze([zoe, { id: 'x', deleted_at: 0 }, old, keep, hannah, third, ada])
  const games = [game('older', [keep]), game('same', [old, keep], { updatedAt: 30 }), game('new', [third], { updatedAt: 70 })]
  assert.deepEqual(ids(sortRosterForPicker(roster, games)), ['third', 'keep', 'old', 'a', 'h', 'z'])
  assert.deepEqual(ids(sortRosterForPicker(roster, games, { favoriteIds: ['z', 'x', 'a', 'z'] })),
    ['z', 'a', 'third', 'keep', 'old', 'h'])
  assert.deepEqual(ids(sortRosterForPicker(people)), ['old', 'keep', 'third'])
})

test('names are trimmed and limited to 80 Unicode characters in both database columns', () => {
  assert.deepEqual(validatePersonName('  Renée  '), { ok: true, name: 'Renée', error: null })
  assert.equal(validatePersonName('🟠'.repeat(80)).ok, true)
  for (const input of [null, {}, 7, '   ', 'x\0y', 'a'.repeat(81), '🟠'.repeat(81)]) {
    const result = validatePersonName(input)
    assert.equal(result.ok, false)
    assert.ok(result.error)
  }
})

test('rename advances the person and unfinished seats, leaving completed and deleted tables untouched', () => {
  const state = fromRemoteRows(toRemoteRows({
    roster: people,
    games: [game('playing', [third, old]), game('ended', [old], { finishedAt: 30 })],
  }), 'playing')
  const hidden = game('deleted', [old], { deletedAt: 20 })
  state.games.push(hidden)
  const before = toRemoteRows(state)
  const plan = buildRenamePersonPlan(state, old.id, '  Al  ', 1)
  assert.equal(plan.ok, true)
  assert.equal(plan.updatedAt, state.roster[0].updatedAt + 1)
  assert.deepEqual(plan.person, { ...old, name: 'Al', updatedAt: plan.updatedAt })
  assert.equal(plan.nextState.activeGameId, 'playing')
  assert.equal(plan.nextState.games[0].players[1].name, 'Al')
  assert.equal(plan.nextState.games[0].players[0], state.games[0].players[0])
  assert.equal(plan.nextState.games[1], state.games[1])
  assert.equal(plan.nextState.games[2], hidden)
  const rows = toRemoteRowsDelta(plan.nextState, state)
  assert.deepEqual(ids(rows.games), ['playing'])
  assert.equal(rows.gamePlayers[1].seat_order, 1)
  assert.equal(rows.gamePlayers[1].name_snapshot, 'Al')
  assert.equal(toRemoteRows(plan.nextState).gamePlayers[2].name_snapshot, 'Alex')
  assert.deepEqual(toRemoteRows(state), before)
  assert.equal(buildRenamePersonPlan(state, old.id, 'Later', 999).updatedAt, 999)
})

test('rename and restore reject invalid choices without replacing a live identity', () => {
  const state = { roster: [old, { ...third, deletedAt: 3 }] }
  for (const invalid of [
    buildRenamePersonPlan(state, old.id, ' '),
    buildRenamePersonPlan(state, 'missing', 'Joe'),
    buildRenamePersonPlan(state, third.id, 'Joe'),
    buildRestorePersonPlan(state, old),
    buildRestorePersonPlan(state, null),
    buildRestorePersonPlan(state, { id: 'lost', name: ' ', deletedAt: 2 }),
    buildRestorePersonPlan(state, archived, 1, { id: 'different', deletedAt: 2 }),
  ]) {
    assert.equal(invalid.ok, false)
    assert.ok(invalid.error)
  }
  assert.equal(state.roster[0], old)
})

test('restore clears both styles of deletion marker and beats all client and server timestamps', () => {
  const inline = { ...archived, updated_at: iso(900), deleted_at: iso(700) }
  const state = { roster: [old, inline, { ...inline, deletedAt: 901 }], games: [game('active')] }
  for (const [now, tombstone, latest] of [
    [1, null, 901],
    [2000, null, 2000],
    [1000, { updatedAt: 2001, deletedAt: 999 }, 2001],
    [1, { updated_at: iso(500), deleted_at: iso(2002) }, 2002],
  ]) {
    const plan = buildRestorePersonPlan(state, archived, now, tombstone)
    assert.equal(plan.ok, true)
    assert.ok(plan.restoreVersion > latest + 1)
    assert.deepEqual(plan.restoredPerson, {
      id: 'gone', name: 'Lee', createdAt: 6, updatedAt: plan.restoreVersion, deletedAt: null,
    })
    assert.deepEqual(plan.nextState.roster, [old, plan.restoredPerson])
    assert.equal(plan.nextState.games, state.games)
    assert.deepEqual(getArchivedPeople(plan.nextState, { people: [archived] }), [])
  }
  assert.equal(state.roster[1].deleted_at, iso(700))
})

test('a revive survives stale deletes, both reconciliation orders and a sync-store restart', () => {
  const cache = fromRemoteRows({ people: [archived, { ...archived, id: 'also-gone' }] })
  const candidate = { ...archived, updated_at: iso(10) }
  const { nextState, restoreVersion } = buildRestorePersonPlan(cache, candidate, 35)
  assert.ok(restoreVersion > 800)
  const expected = { ...archived, updated_at: iso(restoreVersion), deleted_at: null }
  const delta = toRemoteRowsDelta(nextState, cache)
  assert.deepEqual(delta, { people: [expected], games: [], gamePlayers: [], rounds: [] })
  const device = storage()
  saveSyncStore({ cache: nextState, reconciledCache: cache }, device)
  const synced = loadSyncStore(device).cache
  for (const state of [
    synced, mergeRemoteState(synced, cache), mergeRemoteState(cache, fromRemoteRows(delta)),
    applyCloudSoftDelete(synced, 'people', 'gone', 400),
  ]) {
    assert.deepEqual(ids(state.roster), ['gone'])
    assert.deepEqual(ids(getArchivedPeople(state, null)), ['also-gone'])
    assert.deepEqual(toRemoteRows(state).people.find((row) => row.id === 'gone'), expected)
  }
  const newer = fromRemoteRows({ people: [{ ...archived, updated_at: iso(restoreVersion + 1) }] })
  assert.deepEqual(mergeRemoteState(synced, newer).roster, [])
})

test('a restore preserves the exact archived name and normalization needed for a guarded write', () => {
  const original = { ...archived, name: '  Işık  ', normalized_name: 'ışık' }
  const state = fromRemoteRows({ people: [original] })
  const plan = buildRestorePersonPlan(state, getArchivedPeople(state, null)[0], 100)
  assert.deepEqual(toRemoteRowsDelta(plan.nextState, state).people, [
    { ...original, updated_at: iso(plan.restoreVersion), deleted_at: null },
  ])
  assert.equal(buildRestorePersonPlan(state, original, Number.MAX_VALUE).ok, false)
})

test('a partial newer tombstone retains the archived name and creation time from a local snapshot', () => {
  const state = { roster: [{ ...old, deletedAt: 65 }] }
  assert.deepEqual(getArchivedPeople(state, { people: [{ id: old.id, deletedAt: 100 }] }), [
    { ...old, updatedAt: 100, deletedAt: 100 },
  ])
})

test('the real REST adapter revives people via either guarded restore or versioned upsert', async () => {
  const cache = fromRemoteRows({ people: [archived] })
  const plan = buildRestorePersonPlan(cache, getArchivedPeople(cache, null)[0], 50)
  const delta = toRemoteRowsDelta(plan.nextState, cache)
  for (const operation of ['restoreRows', 'upsertRows']) {
    const writes = []
    const client = createClient('https://scorebook.invalid', 'test-only', {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: {
        fetch: async (url, options) => {
          if (options.method === 'POST') return new Response(null, { status: 201 })
          if (options.method === 'GET') return Response.json([archived])
          const row = JSON.parse(options.body)
          writes.push({ url: new URL(url), method: options.method, row })
          return Response.json([row])
        },
      },
    })
    const api = createCloudApi(client)
    const expected = { people: [findCloudTombstone(cache, 'people', 'gone')] }
    if (operation === 'restoreRows') {
      await assert.rejects(api.restoreRows(delta, { people: [{ ...archived, updated_at: iso(799) }] }), /stale mutation/)
    }
    const result = await api[operation](delta, expected)
    assert.deepEqual(result.people, delta.people)
    assert.equal(writes.length, 1)
    const { method, row, url } = writes[0]
    assert.equal(method, 'PATCH')
    assert.equal(url.pathname, '/rest/v1/people')
    assert.equal(url.searchParams.get('id'), 'eq.gone')
    assert.equal(url.searchParams.get('updated_at'), 'eq.' + archived.updated_at)
    if (operation === 'restoreRows') assert.equal(url.searchParams.get('deleted_at'), 'eq.' + archived.deleted_at)
    assert.equal(row.deleted_at, null)
    assert.equal(row.updated_at, iso(plan.restoreVersion))
    assert.equal(row.created_at, archived.created_at)
  }
})

test('preview and merge reject missing, archived and identical people even without games', () => {
  const state = { roster: [old, { ...keep, deleted_at: iso(300) }], games: [] }
  for (const pair of [['old', 'old'], ['old', 'keep'], ['keep', 'old'], ['missing', 'old'], ['old', 'missing']]) {
    const preview = previewMergePeople(state, ...pair)
    assert.equal(preview.ok, false)
    assert.equal(preview.affectedGamesCount, 0)
    assert.equal(preview.affectedRoundsCount, 0)
    assert.deepEqual(preview.conflictGames, [])
    assert.deepEqual(buildMergePeoplePlan(state, ...pair), preview)
  }
  const plan = buildMergePeoplePlan({ roster: people, games: [] }, 'old', 'keep', 0)
  assert.deepEqual(plan.nextState.roster, [keep, third])
  assert.deepEqual(plan.removedMemberships, [])
  assert.equal(plan.sourceDeleteVersion, 51)
})

test('all collisions block the whole merge, including a target score without a seat', () => {
  const games = [
    game('safe'),
    game('both', [old, keep], { finishedAt: 100 }),
    game('also-both', [keep, third, old]),
    game('orphan', [old, third], { rounds: [{ id: 'r', entries: { old: { score: 0 }, keep: { score: 42 } } }] }),
    game('missing-seat', [third], { rounds: [{ id: 'r2', entries: { old: { score: 100 } } }] }),
    game('duplicate-seat', [old, old]),
    game('deleted', [keep, old], { deleted_at: iso(500) }),
  ]
  const state = { roster: people, games }
  const previous = structuredClone(state)
  for (const action of [previewMergePeople, buildMergePeoplePlan]) {
    const plan = action(state, 'old', 'keep')
    assert.equal(plan.ok, false)
    assert.equal(plan.code, 'same_game_conflict')
    assert.deepEqual(ids(plan.conflictGames), ['both', 'also-both', 'orphan', 'missing-seat', 'duplicate-seat'])
    assert.equal(plan.nextState, undefined)
    assert.ok(plan.error)
  }
  assert.deepEqual(state, previous)
})

test('merge rekeys scores without changing seats, totals, game history, settings or unrelated rows', () => {
  const entry = { score: 700, dice: [1, 3, 5], note: 'a turn' }
  const one = game('one', [third, old], {
    updatedAt: 120, finishedAt: 80,
    rounds: [
      { id: 'r1', entries: { old: entry, third: { score: 50 } }, updatedAt: 999 },
      { id: 'r2', entries: { third: { score: 50 } }, updatedAt: 110 },
    ],
  })
  const two = game('two', [{ ...old, updatedAt: iso(600) }, third], {
    rounds: [{ id: 'r3', entries: { old: { score: 0 } } }],
  })
  const unrelated = game('unrelated', [keep, third])
  const deleted = game('deleted', [old, keep], { deletedAt: 400 })
  const state = { roster: people, games: [one, unrelated, two, deleted], activeGameId: 'two' }
  const before = structuredClone(state)
  assert.deepEqual(previewMergePeople(state, 'old', 'keep'), {
    ok: true, source: old, target: keep, affectedGamesCount: 2, affectedRoundsCount: 2, conflictGames: [],
  })
  const plan = buildMergePeoplePlan(state, 'old', 'keep', 100)
  assert.equal(plan.ok, true)
  assert.deepEqual(plan.nextState.roster, [keep, third])
  assert.equal(plan.nextState.activeGameId, 'two')
  assert.deepEqual(plan.removedPersonSnapshot, old)
  assert.deepEqual(plan.removedMemberships, [
    { gameId: 'one', personId: 'old', deletedAt: 121 },
    { gameId: 'two', personId: 'old', deletedAt: 601 },
  ])
  assert.ok(plan.sourceDeleteVersion > old.updatedAt)
  const [first, untouched, second, skipped] = plan.nextState.games
  assert.deepEqual(ids(first.players), ['third', 'keep'])
  assert.equal(first.players[1].name, keep.name)
  assert.equal(first.finishedAt, one.finishedAt)
  assert.equal(first.settings, one.settings)
  assert.equal(first.players[0].name, third.name)
  assert.equal(first.rounds[0].entries.keep, entry)
  assert.equal(first.rounds[0].entries.third, one.rounds[0].entries.third)
  assert.ok(!Object.hasOwn(first.rounds[0].entries, 'old'))
  assert.equal(first.rounds[1], one.rounds[1])
  assert.ok(first.rounds[0].updatedAt > 999)
  assert.ok(first.updatedAt > one.updatedAt)
  assert.equal(evaluate(first).totals.keep.total, evaluate(one).totals.old.total)
  assert.deepEqual(ids(second.players), ['keep', 'third'])
  assert.deepEqual(second.rounds[0].entries, { keep: { score: 0 } })
  assert.equal(untouched, unrelated)
  assert.equal(skipped, deleted)
  assert.deepEqual(state, before)
})

test('legacy games keep exact seat positions in both directions of a stale-device merge', () => {
  const players = people.map(({ id, name }) => ({ id, name }))
  const other = { id: 'other', name: 'Eve' }
  for (const seat of [0, 1, 2]) {
    const seated = [players[2], other]
    seated.splice(seat, 0, players[0])
    const state = { roster: [...players, other], games: [game('legacy', seated)] }
    const rename = buildRenamePersonPlan(state, 'old', 'Al', 500)
    const plan = buildMergePeoplePlan(state, 'old', 'keep', 500)
    const merged = applyCloudSoftDelete(plan.nextState, 'game_players', { gameId: 'legacy', personId: 'old' }, 500)
    for (const [change, expected] of [[rename.nextState, 'old'], [merged, 'keep']]) {
      for (const synced of [mergeRemoteState(change, state), mergeRemoteState(state, change)]) {
        assert.deepEqual(ids(synced.games[0].players), seated.map((player) => player.id === 'old' ? expected : player.id))
      }
    }
  }
})

test('scorebook round trips retain totals and bonuses across all supported game types after a merge', () => {
  const entries = {
    farkle: { score: 10500 },
    'dutch-blitz': { dutch: 85, blitz: 2, blitzed: true },
    'three-thirteen': { points: 0, out: true, first: true },
    custom: { score: -25, note: 'penalty' },
    yacht: { category: 'yacht', dice: [6, 6, 6, 6, 6] },
  }
  const games = Object.entries(entries).map(([gameId, entry]) => game(gameId, [old, third], {
    gameId, settings: {}, rounds: [{ id: 'round-' + gameId, entries: { old: entry } }],
  }))
  const plan = buildMergePeoplePlan({ roster: people, games }, 'old', 'keep', 700)
  const restored = fromRemoteRows(toRemoteRows(plan.nextState))
  assert.equal(restored.games.length, games.length)
  for (const [index, current] of restored.games.entries()) {
    const before = evaluate(games[index])
    const after = evaluate(current)
    assert.deepEqual(after.totals.keep, before.totals.old, current.gameId)
    assert.deepEqual(after.totals.third, before.totals.third)
    assert.equal(after.status.finished, before.status.finished)
    if (before.status.winnerId === 'old') assert.equal(after.status.winnerId, 'keep')
    assert.deepEqual(current.rounds[0].entries, { keep: entries[current.gameId] })
  }
})

test('merge deltas never revive archived bystanders or backdate the surviving person', () => {
  const state = fromRemoteRows({
    people: [
      archived,
      { id: 'old', name: 'Alex', created_at: iso(5), updated_at: iso(50) },
      { id: 'keep', name: 'Alexandra', created_at: iso(100), updated_at: iso(150) },
    ],
    games: [{ id: 'g', game_id: 'farkle', created_at: iso(10), updated_at: iso(100), settings: {} }],
    gamePlayers: [
      { game_id: 'g', person_id: 'old', seat_order: 0, name_snapshot: 'Alex', updated_at: iso(40) },
      { game_id: 'g', person_id: 'gone', seat_order: 1, name_snapshot: 'Previous name', updated_at: iso(900) },
    ],
  })
  const plan = buildMergePeoplePlan(state, 'old', 'keep', 2000)
  const expected = toRemoteRows({ roster: [keep] }).people
  assert.deepEqual(toRemoteRowsDelta(plan.nextState, state).people, expected)
  assert.deepEqual(toRemoteRowsDelta({ ...plan.nextState }, state).people, expected)
  const full = toRemoteRows(plan.nextState)
  assert.deepEqual(full.people, [...expected, archived])
  assert.equal(full.gamePlayers[1].name_snapshot, 'Previous name')
  const inline = { ...state, roster: [...state.roster, archived] }
  assert.deepEqual(toRemoteRows(inline).people.find((person) => person.id === archived.id), archived)
  state.roster.push({ id: 'gone', name: 'Unversioned seat' })
  assert.deepEqual(toRemoteRows(state).people.find((person) => person.id === archived.id), archived)
})

test('enqueued merge tombstones keep old devices from reintroducing source seats or scores', () => {
  const rows = toRemoteRows({ roster: people, games: [
    game('table', [third, old], {
      rounds: [{ id: 'r', entries: { old: { score: 45 } }, updatedAt: 600 }],
    }),
  ] })
  rows.gamePlayers.push({
    game_id: 'table', person_id: 'keep', name_snapshot: 'Old snapshot', seat_order: 0,
    updated_at: iso(800), deleted_at: iso(900),
  })
  const state = fromRemoteRows(rows, 'table')
  const plan = buildMergePeoplePlan(state, 'old', 'keep', 200)
  const delta = toRemoteRowsDelta(plan.nextState, state)
  assert.equal(plan.removedPersonSnapshot.createdAt, 5)
  assert.equal(plan.removedPersonSnapshot.updatedAt, 50)
  assert.equal(delta.gamePlayers[1].person_id, 'keep')
  assert.equal(delta.gamePlayers[1].seat_order, 1)
  assert.equal(delta.gamePlayers[1].name_snapshot, 'Alexandra')
  assert.equal(delta.gamePlayers[1].deleted_at, null)
  assert.ok(Date.parse(delta.gamePlayers[1].updated_at) > 900)
  assert.equal(delta.rounds[0].round_index, 0)
  assert.ok(Date.parse(delta.rounds[0].updated_at) > 600)
  let store = { cache: plan.nextState }
  for (const { gameId, personId, deletedAt } of plan.removedMemberships) {
    store = enqueueMutation(store, {
      id: 'seat-' + gameId, entity: 'game_players', entityId: { gameId, personId },
      operation: 'softDelete', updatedAt: deletedAt, payload: { seatOrder: 1, nameSnapshot: 'Alex' },
    })
  }
  store = enqueueMutation(store, {
    id: 'person', entity: 'people', entityId: 'old', operation: 'softDelete',
    updatedAt: plan.sourceDeleteVersion, payload: { person: plan.removedPersonSnapshot },
  })
  const device = storage()
  saveSyncStore(store, device)
  const reloaded = loadSyncStore(device).cache
  for (const merged of [mergeRemoteState(state, reloaded), mergeRemoteState(reloaded, state)]) {
    assert.deepEqual(ids(merged.roster), ['keep', 'third'])
    assert.deepEqual(ids(merged.games[0].players), ['third', 'keep'])
    assert.deepEqual(merged.games[0].rounds[0].entries, { keep: { score: 45 } })
    assert.deepEqual(ids(getArchivedPeople(merged, null)), ['old'])
    const remote = toRemoteRows(merged)
    const removed = remote.gamePlayers.find((player) => player.person_id === 'old')
    assert.equal(removed.deleted_at, iso(plan.removedMemberships[0].deletedAt))
    assert.equal(removed.seat_order, 1)
    assert.equal(remote.people.find((person) => person.id === 'old').deleted_at, iso(plan.sourceDeleteVersion))
  }
})

test('roster preferences round-trip on one device without changing backups, another device or cloud state', (t) => {
  const first = storage()
  const second = storage()
  withStorage(t, first)
  first.setItem('gamescorer.v1', 'scorebook data')
  first.setItem('gamescorer.cloud.v1', 'cloud cache')
  const family = { id: 'family', name: 'Family Night', memberIds: ['keep', 'old'] }
  const prefs = saveRosterPrefs({
    favoriteIds: ['old', null, 'old', 'keep', ' '],
    crews: [null, { ...family, name: ' Family Night ', memberIds: ['keep', 'old', 'keep'] }, family],
    gameRuleDefaults: { farkle: { target: 5000 }, yacht: [], invalid: {} },
  })
  assert.deepEqual(prefs, {
    favoriteIds: ['old', 'keep'], crews: [family], gameRuleDefaults: { farkle: { target: 5000 } },
  })
  assert.deepEqual(loadRosterPrefs(first), prefs)
  assert.deepEqual(loadRosterPrefs(second), { favoriteIds: [], crews: [], gameRuleDefaults: {} })
  assert.deepEqual(toggleFavoritePerson('third'), ['third', 'old', 'keep'])
  assert.deepEqual(toggleFavoritePerson('old', first), ['third', 'keep'])
  assert.deepEqual(toggleFavoritePerson('', first), ['third', 'keep'])
  assert.deepEqual(loadRosterPrefs().crews, [family])
  assert.equal(loadGameRuleDefaults('farkle').target, 5000)
  assert.equal(first.getItem('gamescorer.v1'), 'scorebook data')
  assert.equal(first.getItem('gamescorer.cloud.v1'), 'cloud cache')
})

test('crew creation, ordered membership, updates and deletion preserve other device preferences', () => {
  const device = storage()
  toggleFavoritePerson('third', device)
  const [first] = saveCrew({ name: '  Friends ', memberIds: ['keep', 'old', null, 'keep', ''] }, device)
  assert.ok(first.id)
  assert.equal(first.name, 'Friends')
  assert.deepEqual(first.memberIds, ['keep', 'old'])
  const second = { id: 'solo', name: 'Solo', memberIds: ['old'] }
  assert.deepEqual(saveCrew(second, device), [second, first])
  const updated = { ...first, name: 'Family', memberIds: ['old', 'third'] }
  assert.deepEqual(saveCrew(updated, device), [updated, second])
  assert.deepEqual(deleteCrew('no-such-crew', device), [updated, second])
  assert.deepEqual(deleteCrew(first.id, device), [second])
  assert.deepEqual(loadRosterPrefs(device), { favoriteIds: ['third'], crews: [second], gameRuleDefaults: {} })
})

test('crew bounds reject invalid edits and retain at most 24 recently saved crews', () => {
  const device = storage()
  const crew = { id: 'crew', name: 'Group', memberIds: Array.from({ length: 12 }, (_, i) => String(i)) }
  assert.deepEqual(saveCrew(crew, device), [crew])
  for (const invalid of [
    undefined, { ...crew, id: '' }, { ...crew, name: ' ' }, { ...crew, name: 'x'.repeat(41) },
    { ...crew, memberIds: [null, ''] }, { ...crew, memberIds: [...crew.memberIds, 'extra'] },
  ]) {
    assert.deepEqual(saveCrew(invalid, device), [crew])
  }
  for (let i = 0; i < 26; i++) saveCrew({ ...crew, id: 'crew-' + i }, device)
  const { crews } = loadRosterPrefs(device)
  assert.equal(crews.length, 24)
  assert.equal(crews[0].id, 'crew-25')
  assert.equal(crews.at(-1).id, 'crew-2')
})

test('rule overrides are game-specific, validated and detached from the original settings object', () => {
  const device = storage()
  const original = { target: 2000, opening: 500, piggyback: false }
  assert.equal(loadGameRuleDefaults('farkle', device), null)
  assert.deepEqual(saveGameRuleDefaults('farkle', original, device), original)
  original.target = 123
  assert.deepEqual(saveGameRuleDefaults('custom', { allowNegative: true }, device), { allowNegative: true })
  assert.equal(saveGameRuleDefaults('farkle', { target: 'invalid' }, device), null)
  assert.equal(saveGameRuleDefaults('farkle', { opening: Infinity }, device), null)
  assert.equal(saveGameRuleDefaults('yacht', null, device), null)
  assert.equal(saveGameRuleDefaults('__proto__', {}, device), null)
  assert.equal(loadGameRuleDefaults('constructor', device), null)
  assert.deepEqual(loadGameRuleDefaults('farkle', device), { target: 2000, opening: 500, piggyback: false })
  assert.deepEqual(loadGameRuleDefaults('custom', device), { allowNegative: true })
})

test('corrupt, missing and denied storage fail safely for every device-local operation', () => {
  const denied = {
    getItem() { throw new Error('blocked') },
    setItem() { throw new Error('out of space') },
  }
  const empty = { favoriteIds: [], crews: [], gameRuleDefaults: {} }
  const crew = { id: 'family', name: 'Family', memberIds: ['keep'] }
  for (const device of [null, denied, { getItem: () => '{bad json' }]) {
    assert.deepEqual(loadRosterPrefs(device), empty)
    assert.deepEqual(saveRosterPrefs(null, device), empty)
    assert.deepEqual(toggleFavoritePerson('keep', device), ['keep'])
    assert.deepEqual(saveCrew(crew, device), [crew])
    assert.deepEqual(deleteCrew(crew.id, device), [])
    assert.deepEqual(saveGameRuleDefaults('farkle', { target: 1000 }, device), { target: 1000 })
    assert.equal(loadGameRuleDefaults('farkle', device), null)
  }
})
