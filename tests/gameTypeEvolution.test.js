import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { evaluate, getGameRules, YACHT_CATEGORIES, scoreCategory } from '../src/games/rules/index.js'
import { SUPPORTED_GAME_SLUGS } from '../src/lib/lobby/contract.js'
import { buildBackup, mergeBackup, parseBackup } from '../src/lib/backup.js'
import { fromRemoteRows, toRemoteRows } from '../src/lib/cloudState.js'
import { createCloudApi, isGameSchemaError, LEGACY_GAME_TYPES } from '../src/lib/cloudApi.js'
import { mergeRemoteState } from '../src/lib/sync.js'
import { partitionGameMutation } from '../src/lib/useCloudSync.js'

const players = [{ id: 'a', name: 'Jo' }, { id: 'b', name: 'Kim' }]
function game(gameId, settings = {}, rounds = []) {
  return { id: 'g_' + gameId, gameId, players, settings, createdAt: 10, updatedAt: 20, finishedAt: null, rounds }
}

test('the original three JSX definitions and JSX-free rules agree on scoring, ranking, finish and defaults', async () => {
  const { outputFiles } = await build({
    entryPoints: ['src/games/index.js'], bundle: true, format: 'esm', write: false,
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const ui = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
  const examples = {
    farkle: [{ score: '499' }, { score: 500 }, { score: 300 }, { score: 0 }, { score: '9999' }],
    'dutch-blitz': [{ dutch: '30', blitz: '0', blitzed: true }, { dutch: 10, blitz: 8 }, { dutch: 23, blitz: 1 }],
    'three-thirteen': [{ out: true }, { out: true, first: true }, { points: '18' }, { points: 0 }],
  }
  for (const [id, entries] of Object.entries(examples)) {
    const original = ui.getGameDef(id)
    const pure = getGameRules(id)
    assert.deepEqual(pure.defaultSettings, original.defaultSettings)
    assert.deepEqual(pure.blankEntry(), original.blankEntry())
    for (const settings of [{}, { opening: 0, target: 100, blitzPenalty: 3, firstOutBonus: -10, rounds: 3 }]) {
      const sample = game(id, settings)
      for (let index = 0; index < 13; index += 1) {
        const { totals, standings, status } = ui.evaluate(sample)
        const result = evaluate(sample)
        assert.deepEqual({ totals: result.totals, standings: result.standings, status: result.status }, { totals, standings, status })
        sample.rounds.push({ id: 'r' + index, entries: { a: entries[index % entries.length], b: entries[(index + 1) % entries.length] } })
      }
    }
  }
})

test('Custom supports targets, round limits, low score, negatives and durable manual completion', () => {
  const rules = getGameRules('custom')
  assert.deepEqual(rules.blankEntry(), { score: '', note: '' })
  assert.deepEqual(rules.defaultSettings, {
    title: 'Custom Game', winBy: 'high', endBy: 'target', target: 100, rounds: 10, allowNegative: true, roundNoun: 'Round',
  })
  const sample = game('custom', { winBy: 'low' }, [{ entries: { a: { score: 101 }, b: { score: -4 } } }])
  assert.deepEqual(evaluate(sample).status, { finished: true, winnerId: 'b' })
  assert.equal(evaluate(sample).standings[0].total, -4)
  sample.settings = { endBy: 'rounds', rounds: 1, allowNegative: false }
  assert.equal(evaluate(sample).totals.b.total, 0)
  assert.equal(evaluate(sample).status.winnerId, 'a')
  sample.settings.endBy = 'manual'
  assert.equal(evaluate(sample).status.finished, false)
  assert.equal(evaluate({ ...sample, manualFinished: true }).status.finished, true)
  assert.equal(evaluate({ ...sample, finishedAt: 55 }).status.finished, true)
})

test('Yacht counts each box once, applies upper and extra bonuses and ends on round 13', () => {
  const rules = getGameRules('yacht')
  assert.deepEqual(rules.blankEntry(), { category: '', score: '', scratched: false, dice: [] })
  assert.equal(rules.maxRounds(), 13)
  const sample = game('yacht', {}, YACHT_CATEGORIES.map((category, i) => ({
    id: 'r' + i,
    entries: {
      a: { category, score: i < 6 ? String(3 * (i + 1)) : category === 'yacht' ? 50 : '', dice: category === 'chance' ? [2, 2, 2, 2, 2] : [] },
      b: { category, scratched: true, score: 123 },
    },
  })))
  const { totals, status } = evaluate(sample)
  assert.deepEqual(status, { finished: true, winnerId: 'a' })
  assert.equal(totals.a.upperBonus, 35)
  assert.equal(totals.a.total, 63 + 35 + 50 + 10 + 100)
  assert.equal(totals.b.total, 0)
  sample.rounds.pop()
  assert.equal(evaluate(sample).status.finished, false)
  assert.equal(evaluate({ ...sample, settings: { upperBonusThreshold: 64 } }).totals.a.upperBonus, 0)
  assert.equal(scoreCategory('smallStraight', [2, 3, 4, 5, 5]), 30)
  assert.equal(scoreCategory('largeStraight', [6, 2, 4, 3, 5]), 40)
  assert.equal(scoreCategory('fullHouse', [6, 3, 6, 3, 6]), 25)
})

test('all game settings round trip while malformed types are excluded and future game backups remain intact', () => {
  const games = SUPPORTED_GAME_SLUGS.map((id) => game(id, getGameRules(id).defaultSettings))
  const future = game('future-game', { unexplored: [1, 2] }, [{ id: 'r', entries: { a: { points: 6 } } }])
  const state = { games, roster: players }
  const rows = toRemoteRows(state)
  rows.games.push({ id: future.id, game_id: future.gameId, settings: future.settings })
  rows.gamePlayers.push({ game_id: future.id, person_id: 'a', name_snapshot: 'Jo', seat_order: 0 })
  rows.rounds.push({ id: 'r', game_id: future.id, entries: future.rounds[0].entries })
  const restored = mergeRemoteState({ games: [], roster: [] }, fromRemoteRows(rows))
  assert.deepEqual(restored.games.map((g) => g.settings), games.map((g) => g.settings))
  assert.deepEqual(restored.unsupportedGames[0].rounds, future.rounds)
  assert.equal(toRemoteRows(restored).games.length, 5)
  const backup = parseBackup(buildBackup({
    games: [...games, future, game('custom', { allowNegative: 'no' }), game('yacht', { yachtPoints: '60' })],
    roster: players,
  }))
  assert.equal(backup.invalid.games, 2)
  const merged = mergeBackup({ games: [], roster: [] }, backup)
  assert.deepEqual(merged.state.games, games)
  assert.deepEqual(merged.state.unsupportedGames, [future])
  assert.deepEqual(parseBackup(buildBackup(merged.state)).unsupportedGames, [future])
})

test('capability discovery coalesces requests and refreshes missing tables on demand', async () => {
  let calls = 0
  const api = createCloudApi({ from(table) {
    assert.equal(table, 'scorebook_game_types')
    return { select() {
      calls += 1
      return calls === 1 ? { error: { code: 'PGRST205', message: 'missing' } }
        : { data: SUPPORTED_GAME_SLUGS.map((game_id) => ({ game_id })) }
    } }
  } })
  const [first, second] = await Promise.all([api.fetchGameTypes(), api.fetchGameTypes()])
  assert.equal(calls, 1)
  assert.deepEqual(first, new Set(LEGACY_GAME_TYPES))
  first.add('yacht')
  assert.equal(second.has('yacht'), false)
  assert.deepEqual(await api.fetchGameTypes({ refresh: true }), new Set(SUPPORTED_GAME_SLUGS))
  assert.equal(calls, 2)
})

test('provider errors retain structured metadata for both returned and rejected Supabase errors', async () => {
  for (const [code, constraint] of [['23514', 'games_game_id_check'], ['23503', 'games_game_id_supported_fkey']]) {
    const error = { code, constraint, table: 'games', completedRows: { people: [{ id: 'a' }] }, message: 'constraint error' }
    const api = createCloudApi({ from() {
      return { select: () => ({ eq: () => code === '23503' ? Promise.reject(error) : { error } }) }
    } })
    await assert.rejects(api.upsertRows({ games: [{ id: 'g', game_id: 'yacht' }] }), (thrown) => {
      assert.equal(thrown.table, 'games')
      assert.equal(thrown.code, code)
      assert.equal(thrown.constraint, constraint)
      assert.deepEqual(thrown.completedRows, error.completedRows)
      return isGameSchemaError(thrown)
    })
  }
  assert.equal(isGameSchemaError({ code: '23503', constraint: 'rounds_game_id_fkey' }), false)
  assert.equal(isGameSchemaError({ code: 'PGRST205', table: 'games' }), false)
})

test('schema deferral includes child-only updates, deletes and corresponding restore tombstones', () => {
  const index = new Map([['g1', 'yacht'], ['g2', 'farkle']])
  const legacy = new Set(LEGACY_GAME_TYPES)
  const rows = { rounds: [{ id: 'r1', game_id: 'g1' }, { id: 'r2', game_id: 'g2' }] }
  const { ready, deferred } = partitionGameMutation({ id: 'm', operation: 'restore', payload: { rows }, restore: rows }, index, legacy)
  assert.deepEqual(ready.restore.rounds, [rows.rounds[1]])
  assert.deepEqual(deferred.restore.rounds, [rows.rounds[0]])
  assert.equal(deferred.id, 'm')
  assert.equal(deferred.status, 'schema_update_needed')
  const deletion = { id: 'm2', entity: 'rounds', entityId: 'r1', operation: 'softDelete', payload: { gameId: 'g1' } }
  assert.equal(partitionGameMutation(deletion, index, legacy).ready, undefined)
})
