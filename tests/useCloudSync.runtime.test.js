import test from 'node:test'
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { createCloudApi } from '../src/lib/cloudApi.js'
import { fromRemoteRows, toRemoteRows, toRemoteRowsDelta } from '../src/lib/cloudState.js'
import { loadSyncStore, saveSyncStore } from '../src/lib/sync.js'

class MemoryStorage {
  #values = new Map()

  getItem(key) { return this.#values.get(key) ?? null }
  setItem(key, value) { this.#values.set(key, String(value)) }
}

function mutableCloudClient(initialRows, {
  enforceLiveRoundPositions = false,
  enforceLivePlayerPositions = false,
  onUpdate,
} = {}) {
  const tables = Object.fromEntries(Object.entries(initialRows).map(([table, rows]) => [table, rows.map((row) => ({ ...row }))]))
  const calls = []

  return {
    calls,
    rows(table) { return tables[table] ?? [] },
    from(table) {
      let action = 'select'
      let payload = null
      const filters = []
      const orders = []
      let rangeStart = 0
      let rangeEnd = Number.POSITIVE_INFINITY
      let limitCount = Number.POSITIVE_INFINITY
      const query = {
        select(columns) {
          calls.push({ table, operation: 'select', columns })
          return query
        },
        order(column, options) {
          calls.push({ table, operation: 'order', column, options })
          orders.push({ column, ascending: options?.ascending !== false })
          return query
        },
        range(from, to) {
          calls.push({ table, operation: 'range', from, to })
          rangeStart = from
          rangeEnd = to
          return query
        },
        limit(count) {
          calls.push({ table, operation: 'limit', count })
          limitCount = count
          return query
        },
        gte(column, value) {
          calls.push({ table, operation: 'gte', column, value })
          filters.push((row) => row[column] >= value)
          return query
        },
        eq(column, value) {
          calls.push({ table, operation: 'eq', column, value })
          filters.push((row) => row[column] === value)
          return query
        },
        gt(column, value) {
          calls.push({ table, operation: 'gt', column, value })
          filters.push((row) => row[column] > value)
          return query
        },
        or(value) {
          calls.push({ table, operation: 'or', value })
          return query
        },
        is(column, value) {
          calls.push({ table, operation: 'is', column, value })
          filters.push((row) => (row[column] ?? null) === value)
          return query
        },
        update(nextPayload) {
          action = 'update'
          payload = nextPayload
          calls.push({ table, operation: 'update', payload: nextPayload })
          return query
        },
        then(resolve, reject) {
          try {
            const tableRows = tables[table] ?? (tables[table] = [])
            const matches = tableRows
              .filter((row) => filters.every((matchesFilter) => matchesFilter(row)))
              .sort((left, right) => {
                for (const { column, ascending } of orders) {
                  if (left[column] === right[column]) continue
                  const result = left[column] > right[column] ? 1 : -1
                  return ascending ? result : -result
                }
                return 0
              })
            const page = matches.slice(rangeStart, Math.min(rangeEnd + 1, rangeStart + limitCount))
            const data = action === 'select' ? page : matches
            if (enforceLiveRoundPositions && table === 'rounds' && ['update', 'upsert'].includes(action)) {
              const incomingRows = action === 'update'
                ? matches.map((row) => ({ ...row, ...payload }))
                : tableRows.map((row) => {
                  const incoming = payload.find((candidate) => candidate.id === row.id)
                  return incoming ? { ...row, ...incoming } : row
                }).concat(payload.filter((candidate) => !tableRows.some((row) => row.id === candidate.id)))
              const livePositions = incomingRows
                .filter((row) => row.deleted_at == null)
                .map((row) => `${row.game_id}:${row.round_index}`)
              if (new Set(livePositions).size !== livePositions.length) {
                return Promise.resolve({
                  data: null,
                  error: { message: 'duplicate key value violates unique constraint rounds_live_game_round_index_idx' },
                }).then(resolve, reject)
              }
            }
            if (enforceLivePlayerPositions && table === 'game_players' && ['update', 'upsert'].includes(action)) {
              const incomingRows = action === 'update'
                ? matches.map((row) => ({ ...row, ...payload }))
                : tableRows.map((row) => {
                  const incoming = payload.find((candidate) => candidate.game_id === row.game_id
                    && candidate.person_id === row.person_id)
                  return incoming ? { ...row, ...incoming } : row
                }).concat(payload.filter((candidate) => !tableRows.some((row) => (
                  row.game_id === candidate.game_id && row.person_id === candidate.person_id
                ))))
              const livePositions = incomingRows
                .filter((row) => row.deleted_at == null)
                .map((row) => `${row.game_id}:${row.seat_order}`)
              if (new Set(livePositions).size !== livePositions.length) {
                return Promise.resolve({
                  data: null,
                  error: { message: 'duplicate key value violates unique constraint game_players_live_game_seat_idx' },
                }).then(resolve, reject)
              }
            }
            if (action === 'update') {
              for (const row of matches) {
                Object.assign(row, payload)
                onUpdate?.(table, row, payload)
              }
            }
            return Promise.resolve({ data, error: null }).then(resolve, reject)
          } catch (error) {
            return Promise.reject(error).then(resolve, reject)
          }
        },
        upsert(rows, options) {
          action = 'upsert'
          payload = rows
          calls.push({ table, operation: 'upsert', payload: rows, options })
          return query
        },
      }
      return query
    },
  }
}

function deferred() {
  let resolve
  const promise = new Promise((value) => { resolve = value })
  return { promise, resolve }
}

function browserHarness() {
  const listeners = new Map()
  const documentListeners = new Map()
  const previous = {
    document: globalThis.document,
    localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'),
    navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
    addEventListener: globalThis.addEventListener,
    removeEventListener: globalThis.removeEventListener,
    window: globalThis.window,
    actEnvironment: globalThis.IS_REACT_ACT_ENVIRONMENT,
  }
  const window = {
    event: { type: 'load' },
    HTMLIFrameElement: class {},
    addEventListener(name, listener) { listeners.set(name, listener) },
    removeEventListener(name, listener) { listeners.delete(name) },
  }
  const document = {
    nodeType: 9,
    defaultView: window,
    visibilityState: 'visible',
    addEventListener(name, listener) { documentListeners.set(name, listener) },
    removeEventListener(name, listener) { documentListeners.delete(name) },
    createElement(type) {
      const element = {
        nodeType: 1,
        nodeName: type.toUpperCase(),
        tagName: type.toUpperCase(),
        ownerDocument: document,
        children: [],
        firstChild: null,
        style: {},
        appendChild(child) { this.children.push(child); this.firstChild ??= child; return child },
        insertBefore(child) { this.children.unshift(child); this.firstChild = child; return child },
        removeChild(child) { this.children = this.children.filter((item) => item !== child); this.firstChild = this.children[0] ?? null; return child },
        addEventListener() {},
        removeEventListener() {},
        setAttribute() {},
      }
      return element
    },
    createTextNode(text) { return { nodeType: 3, nodeValue: text, ownerDocument: document } },
  }
  document.documentElement = document.createElement('html')
  document.body = document.createElement('body')
  document.activeElement = document.body
  globalThis.window = window
  globalThis.document = document
  globalThis.addEventListener = window.addEventListener
  globalThis.removeEventListener = window.removeEventListener
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: true } })
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: new MemoryStorage() })
  globalThis.IS_REACT_ACT_ENVIRONMENT = true

  return {
    listeners,
    documentListeners,
    createContainer: () => document.createElement('div'),
    restore() {
      if (previous.document === undefined) delete globalThis.document
      else globalThis.document = previous.document
      if (previous.window === undefined) delete globalThis.window
      else globalThis.window = previous.window
      if (previous.addEventListener) globalThis.addEventListener = previous.addEventListener
      else delete globalThis.addEventListener
      if (previous.removeEventListener) globalThis.removeEventListener = previous.removeEventListener
      else delete globalThis.removeEventListener
      if (previous.localStorage) Object.defineProperty(globalThis, 'localStorage', previous.localStorage)
      else delete globalThis.localStorage
      if (previous.navigator) Object.defineProperty(globalThis, 'navigator', previous.navigator)
      else delete globalThis.navigator
      if (previous.actEnvironment === undefined) delete globalThis.IS_REACT_ACT_ENVIRONMENT
      else globalThis.IS_REACT_ACT_ENVIRONMENT = previous.actEnvironment
    },
  }
}

async function loadHook() {
  return (await import('../src/lib/useCloudSync.js')).useCloudSync
}

test('mounts the real hook, follows navigation during deferred sync, deduplicates refreshes, and cleans listeners', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const gate = deferred()
  let fetchCalls = 0
  const api = {
    fetchSnapshot() { fetchCalls += 1; return gate.promise },
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async () => {},
    softDelete: async () => {},
  }
  const observed = { hook: null, updates: [] }
  const setState = (state) => { observed.updates.push(state) }
  const dependencies = { configured: true, api }
  function Harness({ state }) {
    observed.hook = useCloudSync(state, setState, dependencies)
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness, { state: { games: [], roster: [], activeGameId: 'g_before' } })) })
    await act(async () => { root.render(React.createElement(Harness, { state: { games: [], roster: [], activeGameId: 'g_after_navigation' } })) })
    browser.listeners.get('online')()
    browser.documentListeners.get('visibilitychange')()
    assert.equal(fetchCalls, 1)

    gate.resolve({ people: [], games: [], gamePlayers: [], rounds: [] })
    await act(async () => { await gate.promise })

    assert.equal(observed.updates.at(-1).activeGameId, 'g_after_navigation')
    assert.equal(browser.listeners.has('online'), true)
    assert.equal(browser.documentListeners.has('visibilitychange'), true)
  } finally {
    await act(async () => { root.unmount() })
    assert.equal(browser.listeners.has('online'), false)
    assert.equal(browser.documentListeners.has('visibilitychange'), false)
    browser.restore()
  }
})

test('returns explicit outcomes with the requested snapshot mode', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  let failSnapshot = false
  const api = {
    fetchSnapshot: async () => {
      if (failSnapshot) throw new Error('snapshot unavailable')
      return { people: [], games: [], gamePlayers: [], rounds: [] }
    },
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async () => {},
    softDelete: async () => {},
  }
  const observed = { hook: null }
  const setState = () => {}
  function Harness() {
    observed.hook = useCloudSync({ games: [], roster: [], activeGameId: null }, setState, { configured: true, api })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })

    let result
    await act(async () => { result = await observed.hook.syncNow({ initial: true }) })
    assert.deepEqual(result, { ok: true, fullSnapshot: true })

    globalThis.navigator.onLine = false
    await act(async () => { result = await observed.hook.syncNow({ initial: true }) })
    assert.deepEqual(result, { ok: false, reason: 'offline', fullSnapshot: true })

    globalThis.navigator.onLine = true
    failSnapshot = true
    await act(async () => { result = await observed.hook.syncNow({ initial: true }) })
    assert.deepEqual(result, { ok: false, reason: 'error', fullSnapshot: true })
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('retries an online initial snapshot failure with a steady full-snapshot timer', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const realSetTimeout = globalThis.setTimeout
  const realClearTimeout = globalThis.clearTimeout
  const timers = []
  let snapshotCalls = 0
  let shouldFail = true
  const api = {
    fetchSnapshot: async () => {
      snapshotCalls += 1
      if (shouldFail) throw new Error('initial snapshot unavailable')
      return { people: [], games: [], gamePlayers: [], rounds: [] }
    },
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async () => {},
    softDelete: async () => {},
  }
  const observed = { hook: null }
  const setState = () => {}
  function Harness() {
    observed.hook = useCloudSync({ games: [], roster: [], activeGameId: null }, setState, {
      configured: true,
      api,
    })
    return null
  }
  const root = createRoot(browser.createContainer())
  try {
    globalThis.setTimeout = (callback, delay) => {
      const timer = { callback: null, delay, cancelled: false, ran: false }
      timer.callback = () => {
        timer.ran = true
        callback()
      }
      timers.push(timer)
      return timer
    }
    globalThis.clearTimeout = (timer) => {
      if (timer) timer.cancelled = true
    }

    await act(async () => { root.render(React.createElement(Harness)); await Promise.resolve() })

    assert.equal(snapshotCalls, 1)
    assert.equal(timers.length, 1)
    assert.equal(timers[0].delay, 30_000)

    shouldFail = false
    timers[0].callback()
    await act(async () => { await Promise.resolve(); await Promise.resolve() })

    assert.equal(snapshotCalls, 2)
    assert.equal(timers.filter((timer) => !timer.cancelled && !timer.ran).length, 0)

    shouldFail = true
    await act(async () => { await observed.hook.syncNow({ initial: true }) })
    assert.equal(snapshotCalls, 3)
    assert.equal(timers.filter((timer) => !timer.cancelled && !timer.ran).length, 1)
    const retryTimer = timers.find((timer) => !timer.cancelled && !timer.ran)
    assert.equal(retryTimer.delay, 30_000)
    await act(async () => { root.unmount() })
    assert.equal(retryTimer.cancelled, true)
  } finally {
    await act(async () => { root.unmount() })
    globalThis.setTimeout = realSetTimeout
    globalThis.clearTimeout = realClearTimeout
    browser.restore()
  }
})

test('retries a failed incremental refresh without pending mutations', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const realSetTimeout = globalThis.setTimeout
  const realClearTimeout = globalThis.clearTimeout
  const timers = []
  let incrementalCalls = 0
  let shouldFail = true
  const api = {
    fetchSnapshot: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    fetchRowsUpdatedSince: async () => {
      incrementalCalls += 1
      if (shouldFail) throw new Error('incremental refresh unavailable')
      return {
        people: [{ id: 'p_refresh', name: 'Refresh', updated_at: '2026-01-03T00:00:00.000Z' }],
        games: [], gamePlayers: [], rounds: [],
      }
    },
    upsertRows: async () => {},
    softDelete: async () => {},
  }
  const observed = { hook: null }
  function Harness() {
    observed.hook = useCloudSync({ games: [], roster: [], activeGameId: null }, () => {}, {
      configured: true,
      api,
    })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    globalThis.setTimeout = (callback, delay) => {
      const timer = { callback: null, delay, cancelled: false, ran: false }
      timer.callback = () => {
        timer.ran = true
        callback()
      }
      timers.push(timer)
      return timer
    }
    globalThis.clearTimeout = (timer) => {
      if (timer) timer.cancelled = true
    }

    await act(async () => { root.render(React.createElement(Harness)); await Promise.resolve() })
    assert.equal(incrementalCalls, 0)

    await act(async () => { await observed.hook.syncNow() })

    assert.equal(incrementalCalls, 1)
    assert.equal(timers.length, 1)
    assert.equal(timers[0].delay, 50)

    shouldFail = false
    timers[0].callback()
    await act(async () => { await Promise.resolve(); await Promise.resolve() })

    assert.equal(incrementalCalls, 2)
    assert.deepEqual(loadSyncStore(globalThis.localStorage).cache.roster.map(({ id }) => id), ['p_refresh'])
    assert.equal(timers.filter((timer) => !timer.cancelled && !timer.ran).length, 0)
  } finally {
    await act(async () => { root.unmount() })
    globalThis.setTimeout = realSetTimeout
    globalThis.clearTimeout = realClearTimeout
    browser.restore()
  }
})

test('does not schedule an incremental refresh retry for a terminal conflict', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const realSetTimeout = globalThis.setTimeout
  const realClearTimeout = globalThis.clearTimeout
  const timers = []
  const api = {
    fetchSnapshot: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    fetchRowsUpdatedSince: async () => { throw new Error('incremental refresh unavailable') },
    upsertRows: async () => {},
    softDelete: async () => {},
  }
  const observed = { hook: null }
  function Harness() {
    observed.hook = useCloudSync({ games: [], roster: [], activeGameId: null }, () => {}, {
      configured: true,
      api,
    })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    globalThis.setTimeout = (callback, delay) => {
      const timer = { callback, delay, cancelled: false }
      timers.push(timer)
      return timer
    }
    globalThis.clearTimeout = (timer) => {
      if (timer) timer.cancelled = true
    }

    await act(async () => { root.render(React.createElement(Harness)); await Promise.resolve() })
    observed.hook.updateSyncStore((store) => ({
      ...store,
      outbox: [{
        id: 'm_terminal_conflict',
        status: 'conflict',
        operation: 'upsert',
        entity: 'people',
        payload: { rows: { people: [] } },
      }],
    }))

    await act(async () => { await observed.hook.syncNow() })

    assert.equal(timers.length, 0)
  } finally {
    await act(async () => { root.unmount() })
    globalThis.setTimeout = realSetTimeout
    globalThis.clearTimeout = realClearTimeout
    browser.restore()
  }
})

test('serializes a normal sync before an initial sync and preserves full snapshot results', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const initialGate = deferred()
  const normalGate = deferred()
  let snapshotCalls = 0
  let incrementalCalls = 0
  const api = {
    fetchSnapshot: async () => {
      snapshotCalls += 1
      if (snapshotCalls === 1) return initialGate.promise
      return { people: [], games: [], gamePlayers: [], rounds: [] }
    },
    fetchRowsUpdatedSince: async () => {
      incrementalCalls += 1
      return normalGate.promise
    },
    upsertRows: async () => {},
    softDelete: async () => {},
  }
  const observed = { hook: null }
  const setState = () => {}
  function Harness() {
    observed.hook = useCloudSync({ games: [], roster: [], activeGameId: null }, setState, { configured: true, api })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    assert.equal(snapshotCalls, 1)

    initialGate.resolve({ people: [], games: [], gamePlayers: [], rounds: [] })
    await act(async () => { await initialGate.promise })

    const normalPromise = observed.hook.syncNow()
    await act(async () => { await Promise.resolve() })
    assert.equal(incrementalCalls, 1)

    const initialPromise = observed.hook.syncNow({ initial: true })
    assert.notEqual(initialPromise, normalPromise)
    normalGate.resolve({ people: [], games: [], gamePlayers: [], rounds: [] })

    let normalResult
    let initialResult
    await act(async () => {
      ;[normalResult, initialResult] = await Promise.all([normalPromise, initialPromise])
    })
    assert.deepEqual(normalResult, { ok: true, fullSnapshot: false })
    assert.deepEqual(initialResult, { ok: true, fullSnapshot: true })
    assert.equal(snapshotCalls, 2)
    assert.equal(incrementalCalls, 1)
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('preserves existing tombstone metadata through an incremental sync merge', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const initialRows = {
    people: [{
      id: 'p_deleted', name: 'Deleted',
      updated_at: '2026-01-02T00:00:00.000Z', deleted_at: '2026-01-02T00:00:01.000Z',
    }],
    games: [], gamePlayers: [], rounds: [],
  }
  let incrementalCalls = 0
  const api = {
    fetchSnapshot: async () => initialRows,
    fetchRowsUpdatedSince: async () => {
      incrementalCalls += 1
      return {
        people: [{ id: 'p_new', name: 'New', updated_at: '2026-01-03T00:00:00.000Z' }],
        games: [], gamePlayers: [], rounds: [],
      }
    },
    upsertRows: async () => {},
    softDelete: async () => {},
  }
  const observed = { hook: null }
  function Harness() {
    observed.hook = useCloudSync({ games: [], roster: [], activeGameId: null }, () => {}, { configured: true, api })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    await act(async () => { await observed.hook.syncNow() })

    assert.equal(incrementalCalls, 1)
    const stored = loadSyncStore(globalThis.localStorage)
    assert.equal(stored.cache[Symbol.for('gamescorer.cloudMetadata')].roster[0].id, 'p_deleted')
    assert.equal(
      stored.cache[Symbol.for('gamescorer.cloudMetadata')].roster[0].updatedAt,
      Date.parse('2026-01-02T00:00:00.000Z'),
    )
    assert.deepEqual(stored.cache.roster.map(({ id }) => id), ['p_new'])
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('replays an earlier-round deletion before shifted live rows against the unique-position client', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const existingAt = '2026-08-04T00:00:00.000Z'
  const deletedAt = '2026-08-04T00:00:10.000Z'
  const parentUpdatedAt = '2026-08-04T00:00:20.000Z'
  const secondRoundUpdatedAt = '2026-08-04T00:00:30.000Z'
  const thirdRoundUpdatedAt = '2026-08-04T00:00:40.000Z'
  const initialRows = {
    people: [],
    games: [{
      id: 'g_order', game_id: 'farkle', created_at: existingAt, updated_at: existingAt,
      finished_at: null, settings: {}, deleted_at: null,
    }],
    gamePlayers: [],
    rounds: [
      { id: 'r_one', game_id: 'g_order', round_index: 0, entries: {}, updated_at: existingAt, deleted_at: null },
      { id: 'r_two', game_id: 'g_order', round_index: 1, entries: { score: 2 }, updated_at: existingAt, deleted_at: null },
      { id: 'r_three', game_id: 'g_order', round_index: 2, entries: { score: 3 }, updated_at: existingAt, deleted_at: null },
    ],
  }
  const client = mutableCloudClient(initialRows, { enforceLiveRoundPositions: true })
  const api = createCloudApi(client)
  const state = fromRemoteRows(initialRows, 'g_order')
  const shiftedRows = {
    people: [],
    games: [{ ...initialRows.games[0], updated_at: parentUpdatedAt }],
    gamePlayers: [],
    rounds: [
      { ...initialRows.rounds[1], round_index: 0, updated_at: secondRoundUpdatedAt },
      { ...initialRows.rounds[2], round_index: 1, updated_at: thirdRoundUpdatedAt },
    ],
  }
  const observed = { hook: null }
  function Harness() {
    observed.hook = useCloudSync(state, () => {}, { configured: true, api })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_delete_first', entity: 'rounds', entityId: 'r_one', operation: 'softDelete',
        updatedAt: deletedAt,
        payload: { gameId: 'g_order', roundIndex: 0, entries: {} },
      })
      observed.hook.enqueueStateMutation({
        id: 'm_shift_after_delete', entity: 'scorebook', operation: 'upsert',
        payload: { rows: shiftedRows },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    const writes = client.calls
      .filter((call) => ['games', 'rounds'].includes(call.table) && ['update', 'upsert'].includes(call.operation))
    assert.deepEqual(writes.map(({ table, operation }) => [table, operation]), [
      ['rounds', 'update'],
      ['games', 'upsert'],
      ['games', 'update'],
      ['rounds', 'upsert'],
      ['rounds', 'update'],
      ['rounds', 'upsert'],
      ['rounds', 'update'],
    ])
    const roundWrites = writes
      .filter((call) => call.table === 'rounds' && ['update', 'upsert'].includes(call.operation))
      .map((call) => ({ operation: call.operation, payload: call.payload }))
    assert.equal(roundWrites[0].operation, 'update')
    assert.deepEqual(roundWrites[0].payload, { deleted_at: deletedAt, updated_at: deletedAt })
    assert.deepEqual(roundWrites.slice(1).map((write) => write.operation), ['upsert', 'update', 'upsert', 'update'])
    assert.equal(observed.hook.error, null)
    assert.equal(observed.hook.pendingCount, 0)
    assert.deepEqual(client.rows('rounds').map(({ id, round_index, deleted_at }) => [id, round_index, deleted_at]), [
      ['r_one', 0, deletedAt],
      ['r_two', 0, null],
      ['r_three', 1, null],
    ])
    assert.deepEqual(loadSyncStore(globalThis.localStorage).outbox, [])
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('restores a round after a server-triggered delete with the canonical tombstone version', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const existingAt = '2026-08-04T00:00:00.000Z'
  const deletedAt = '2026-08-04T00:00:10.000Z'
  const serverAt = '2026-08-04T00:00:11.000Z'
  const shiftedTwoAt = '2026-08-04T00:00:20.000Z'
  const shiftedThreeAt = '2026-08-04T00:00:21.000Z'
  const restoreAt = '2026-08-04T00:00:30.000Z'
  const initialRows = {
    people: [],
    games: [{ id: 'g_restore', game_id: 'farkle', updated_at: existingAt, finished_at: null, settings: {}, deleted_at: null }],
    game_players: [],
    rounds: [
      { id: 'r_restore', game_id: 'g_restore', round_index: 0, entries: { p_one: { score: 12 } }, updated_at: existingAt, deleted_at: null },
      { id: 'r_two', game_id: 'g_restore', round_index: 1, entries: { p_one: { score: 22 } }, updated_at: existingAt, deleted_at: null },
      { id: 'r_three', game_id: 'g_restore', round_index: 2, entries: { p_one: { score: 32 } }, updated_at: existingAt, deleted_at: null },
    ],
  }
  const client = mutableCloudClient(initialRows, { enforceLiveRoundPositions: true,
    onUpdate(table, row, payload) {
      if (table === 'rounds' && payload.deleted_at === deletedAt) row.updated_at = serverAt
    },
  })
  const api = createCloudApi(client)
  const state = fromRemoteRows(initialRows, 'g_restore')
  const observed = { hook: null }
  function Harness() {
    observed.hook = useCloudSync(state, () => {}, { configured: true, api })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_server_delete', entity: 'rounds', entityId: 'r_restore', operation: 'softDelete',
        updatedAt: deletedAt,
        payload: { gameId: 'g_restore', roundIndex: 0, entries: { p_one: { score: 12 } } },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    const deletedStore = JSON.parse(globalThis.localStorage.getItem('gamescorer.cloud.v1'))
    assert.equal(deletedStore.cache.__cloudMetadata.rounds[0].updatedAt, Date.parse(serverAt))
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_shift', entity: 'scorebook', operation: 'upsert',
        payload: {
          rows: {
            people: [], games: [], gamePlayers: [],
            rounds: [
              { ...initialRows.rounds[1], round_index: 0, updated_at: shiftedTwoAt },
              { ...initialRows.rounds[2], round_index: 1, updated_at: shiftedThreeAt },
            ],
          },
        },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_restore', entity: 'scorebook', operation: 'restore',
        payload: {
          rows: {
            people: [], games: [], gamePlayers: [],
            rounds: [
              { ...initialRows.rounds[0], round_index: 0, updated_at: restoreAt, deleted_at: null },
              { ...initialRows.rounds[1], round_index: 1, updated_at: '2026-08-04T00:00:31.000Z', deleted_at: null },
              { ...initialRows.rounds[2], round_index: 2, updated_at: '2026-08-04T00:00:32.000Z', deleted_at: null },
            ],
          },
        },
        restore: {
          rounds: [{ id: 'r_restore', game_id: 'g_restore', updated_at: serverAt, deleted_at: deletedAt }],
        },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    assert.equal(observed.hook.error, null)
    assert.equal(observed.hook.pendingCount, 0)
    assert.deepEqual(client.rows('rounds').map(({ id, round_index, deleted_at }) => [id, round_index, deleted_at]), [
      ['r_restore', 0, null], ['r_two', 1, null], ['r_three', 2, null],
    ])
    assert.deepEqual(loadSyncStore(globalThis.localStorage).outbox, [])
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('offline delete followed by Undo is idempotent while the remote row is still live', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const existingAt = '2026-08-04T00:00:00.000Z'
  const deleteAt = '2026-08-04T00:00:10.000Z'
  const restoreAt = '2026-08-04T00:00:20.000Z'
  const initialRows = {
    people: [{ id: 'p_offline', name: 'Offline', updated_at: existingAt, deleted_at: null }],
    games: [{ id: 'g_offline', game_id: 'farkle', updated_at: existingAt, finished_at: null, settings: {}, deleted_at: null }],
    game_players: [],
    rounds: [{
      id: 'r_offline', game_id: 'g_offline', round_index: 0,
      entries: { p_offline: { score: 42 } }, updated_at: existingAt, deleted_at: null,
    }],
  }
  const client = mutableCloudClient(initialRows)
  const api = createCloudApi(client)
  const state = fromRemoteRows(initialRows, 'g_offline')
  const observed = { hook: null }
  function Harness() {
    observed.hook = useCloudSync(state, () => {}, { configured: true, api })
    return null
  }

  globalThis.navigator.onLine = false
  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_offline_delete', entity: 'rounds', entityId: 'r_offline',
        operation: 'softDelete', updatedAt: deleteAt,
        payload: { gameId: 'g_offline', roundIndex: 0, entries: { p_offline: { score: 42 } } },
      })
      observed.hook.cancelSyncMutations((mutation) => mutation.id === 'm_offline_delete')
      observed.hook.enqueueStateMutation({
        id: 'm_offline_restore', entity: 'scorebook', operation: 'restore',
        payload: {
          rows: {
            people: [], games: [], gamePlayers: [],
            rounds: [{
              ...initialRows.rounds[0], updated_at: restoreAt, deleted_at: null,
            }],
          },
        },
        restore: {
          rounds: [{ id: 'r_offline', game_id: 'g_offline', updated_at: deleteAt, deleted_at: deleteAt }],
        },
      })
    })

    globalThis.navigator.onLine = true
    await act(async () => { await observed.hook.syncNow() })

    assert.equal(observed.hook.error, null)
    assert.equal(observed.hook.pendingCount, 0)
    assert.deepEqual(loadSyncStore(globalThis.localStorage).outbox, [])
    assert.deepEqual(client.rows('rounds'), initialRows.rounds)
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('surfaces a conflict when a deleted round changes before Undo restore', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const existingAt = '2026-08-04T00:00:00.000Z'
  const deletedAt = '2026-08-04T00:00:10.000Z'
  const serverAt = '2026-08-04T00:00:11.000Z'
  const changedAt = '2026-08-04T00:00:12.000Z'
  const initialRows = {
    people: [],
    games: [{ id: 'g_restore_conflict', game_id: 'farkle', updated_at: existingAt, finished_at: null, settings: {}, deleted_at: null }],
    game_players: [],
    rounds: [{
      id: 'r_restore_conflict', game_id: 'g_restore_conflict', round_index: 2,
      entries: { p_one: { score: 12 } }, updated_at: existingAt, deleted_at: null,
    }],
  }
  const client = mutableCloudClient(initialRows, {
    onUpdate(table, row, payload) {
      if (table === 'rounds' && payload.deleted_at === deletedAt) row.updated_at = serverAt
    },
  })
  const api = createCloudApi(client)
  const state = fromRemoteRows(initialRows, 'g_restore_conflict')
  const observed = { hook: null }
  function Harness() {
    observed.hook = useCloudSync(state, () => {}, { configured: true, api })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_server_delete_conflict', entity: 'rounds', entityId: 'r_restore_conflict', operation: 'softDelete',
        updatedAt: deletedAt,
        payload: { gameId: 'g_restore_conflict', roundIndex: 2, entries: { p_one: { score: 12 } } },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    Object.assign(client.rows('rounds')[0], {
      entries: { p_one: { score: 99 } },
      updated_at: changedAt,
    })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_restore_conflict', entity: 'scorebook', operation: 'restore',
        payload: {
          rows: {
            people: [], games: [], gamePlayers: [],
            rounds: [{
              id: 'r_restore_conflict', game_id: 'g_restore_conflict', round_index: 2,
              entries: { p_one: { score: 12 } }, updated_at: changedAt, deleted_at: null,
            }],
          },
        },
        restore: {
          rounds: [{ id: 'r_restore_conflict', game_id: 'g_restore_conflict', updated_at: serverAt, deleted_at: deletedAt }],
        },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    const stored = loadSyncStore(globalThis.localStorage)
    assert.equal(observed.hook.error, 'Sync conflict; local changes kept. Please review the shared result.')
    assert.equal(stored.outbox[0].status, 'conflict')
    assert.equal(stored.outbox[0].error, 'Sync conflict; local changes kept. Please review the shared result.')
    assert.deepEqual(client.rows('rounds')[0].entries, { p_one: { score: 99 } })
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('restores a player membership after a server-triggered delete with the canonical tombstone version', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const existingAt = '2026-08-04T00:00:00.000Z'
  const deletedAt = '2026-08-04T00:00:10.000Z'
  const serverAt = '2026-08-04T00:00:11.000Z'
  const shiftedAt = '2026-08-04T00:00:20.000Z'
  const restoreAt = '2026-08-04T00:00:30.000Z'
  const initialRows = {
    people: [
      { id: 'p_one', name: 'One', updated_at: existingAt, deleted_at: null },
      { id: 'p_two', name: 'Two', updated_at: existingAt, deleted_at: null },
      { id: 'p_three', name: 'Three', updated_at: existingAt, deleted_at: null },
    ],
    games: [{ id: 'g_player_restore', game_id: 'farkle', updated_at: existingAt, finished_at: null, settings: {}, deleted_at: null }],
    game_players: [
      { game_id: 'g_player_restore', person_id: 'p_one', seat_order: 0, name_snapshot: 'One', updated_at: existingAt, deleted_at: null },
      { game_id: 'g_player_restore', person_id: 'p_two', seat_order: 1, name_snapshot: 'Two', updated_at: existingAt, deleted_at: null },
      { game_id: 'g_player_restore', person_id: 'p_three', seat_order: 2, name_snapshot: 'Three', updated_at: existingAt, deleted_at: null },
    ],
    rounds: [],
  }
  const client = mutableCloudClient(initialRows, {
    enforceLivePlayerPositions: true,
    onUpdate(table, row, payload) {
      if (table === 'game_players' && payload.deleted_at === deletedAt) row.updated_at = serverAt
    },
  })
  const api = createCloudApi(client)
  const state = fromRemoteRows({ ...initialRows, gamePlayers: initialRows.game_players }, 'g_player_restore')
  const observed = { hook: null }
  function Harness() {
    observed.hook = useCloudSync(state, () => {}, { configured: true, api })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_player_server_delete', entity: 'game_players',
        entityId: { gameId: 'g_player_restore', personId: 'p_two' },
        operation: 'softDelete', updatedAt: deletedAt,
        payload: { gameId: 'g_player_restore', personId: 'p_two', seatOrder: 1, nameSnapshot: 'Two' },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    const deletedStore = JSON.parse(globalThis.localStorage.getItem('gamescorer.cloud.v1'))
    assert.equal(deletedStore.cache.__cloudMetadata.gamePlayers[0].updatedAt, Date.parse(serverAt))
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_player_shift', entity: 'scorebook', operation: 'upsert',
        payload: {
          rows: {
            people: [], games: [],
            gamePlayers: [{
              ...initialRows.game_players[2], seat_order: 1, updated_at: shiftedAt,
            }],
            rounds: [],
          },
        },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_player_restore', entity: 'scorebook', operation: 'restore',
        payload: {
          rows: {
            people: [], games: [],
            gamePlayers: [
              { ...initialRows.game_players[1], seat_order: 1, updated_at: restoreAt, deleted_at: null },
              { ...initialRows.game_players[2], seat_order: 2, updated_at: '2026-08-04T00:00:31.000Z', deleted_at: null },
            ],
            rounds: [],
          },
        },
        restore: {
          gamePlayers: [{
            game_id: 'g_player_restore', person_id: 'p_two', updated_at: serverAt, deleted_at: deletedAt,
          }],
        },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    assert.equal(observed.hook.error, null)
    assert.equal(observed.hook.pendingCount, 0)
    assert.deepEqual(client.rows('game_players').map(({ person_id, seat_order, deleted_at }) => [person_id, seat_order, deleted_at]), [
      ['p_one', 0, null], ['p_two', 1, null], ['p_three', 2, null],
    ])
    assert.deepEqual(loadSyncStore(globalThis.localStorage).outbox, [])
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('surfaces a conflict when a deleted player membership changes before Undo restore', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const existingAt = '2026-08-04T00:00:00.000Z'
  const deletedAt = '2026-08-04T00:00:10.000Z'
  const serverAt = '2026-08-04T00:00:11.000Z'
  const changedAt = '2026-08-04T00:00:12.000Z'
  const initialRows = {
    people: [{ id: 'p_restore_conflict', name: 'Two', updated_at: existingAt, deleted_at: null }],
    games: [{ id: 'g_player_restore_conflict', game_id: 'farkle', updated_at: existingAt, finished_at: null, settings: {}, deleted_at: null }],
    game_players: [{
      game_id: 'g_player_restore_conflict', person_id: 'p_restore_conflict', seat_order: 0,
      name_snapshot: 'Two', updated_at: existingAt, deleted_at: null,
    }],
    rounds: [],
  }
  const client = mutableCloudClient(initialRows, {
    onUpdate(table, row, payload) {
      if (table === 'game_players' && payload.deleted_at === deletedAt) row.updated_at = serverAt
    },
  })
  const api = createCloudApi(client)
  const state = fromRemoteRows({ ...initialRows, gamePlayers: initialRows.game_players }, 'g_player_restore_conflict')
  const observed = { hook: null }
  function Harness() {
    observed.hook = useCloudSync(state, () => {}, { configured: true, api })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_player_delete_conflict', entity: 'game_players',
        entityId: { gameId: 'g_player_restore_conflict', personId: 'p_restore_conflict' },
        operation: 'softDelete', updatedAt: deletedAt,
        payload: { gameId: 'g_player_restore_conflict', personId: 'p_restore_conflict', seatOrder: 0, nameSnapshot: 'Two' },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    Object.assign(client.rows('game_players')[0], { name_snapshot: 'Another Device', updated_at: changedAt })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_player_restore_conflict', entity: 'scorebook', operation: 'restore',
        payload: {
          rows: {
            people: [], games: [], gamePlayers: [{
              ...initialRows.game_players[0], updated_at: changedAt, deleted_at: null,
            }], rounds: [],
          },
        },
        restore: {
          gamePlayers: [{
            game_id: 'g_player_restore_conflict', person_id: 'p_restore_conflict',
            updated_at: serverAt, deleted_at: deletedAt,
          }],
        },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    const stored = loadSyncStore(globalThis.localStorage)
    assert.equal(observed.hook.error, 'Sync conflict; local changes kept. Please review the shared result.')
    assert.equal(stored.outbox[0].status, 'conflict')
    assert.equal(stored.outbox[0].error, 'Sync conflict; local changes kept. Please review the shared result.')
    assert.equal(client.rows('game_players')[0].name_snapshot, 'Another Device')
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('keeps a soft-delete mutation pending when the API rejects a zero-row update', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const observed = { hook: null }
  const api = {
    fetchSnapshot: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async () => {},
    softDelete: async () => { throw new Error('Supabase rounds: no rows matched') },
  }
  const dependencies = { configured: true, api }
  function Harness() {
    observed.hook = useCloudSync({ games: [], roster: [], activeGameId: null }, () => {}, dependencies)
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_zero_row',
        entity: 'rounds',
        entityId: 'r_missing',
        operation: 'softDelete',
        updatedAt: '2026-01-03T00:00:00.000Z',
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    const stored = JSON.parse(globalThis.localStorage.getItem('gamescorer.cloud.v1'))
    assert.deepEqual(stored.outbox.map((mutation) => mutation.id), ['m_zero_row'])
    assert.equal(observed.hook.pendingCount, 1)
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('rebases a CAS conflict once and preserves the local game and player', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const serverUpdatedAt = '2026-01-04T00:00:00.000Z'
  const localState = {
    activeGameId: null,
    roster: [{ id: 'p_local', name: 'Local' }],
    games: [{
      id: 'g_conflict',
      gameId: 'farkle',
      createdAt: Date.parse('2026-01-01T00:00:00.000Z'),
      updatedAt: Date.parse('2026-01-03T00:00:00.000Z'),
      players: [{ id: 'p_local', name: 'Local', seatOrder: 0 }],
      rounds: [],
      settings: {},
      finishedAt: null,
    }],
  }
  let snapshotCalls = 0
  const sharedRows = {
    people: [{
      id: 'p_deleted',
      name: 'Deleted',
      updated_at: '2026-01-02T00:00:00.000Z',
      deleted_at: '2026-01-02T00:00:01.000Z',
    }],
    games: [{
      id: 'g_conflict',
      game_id: 'farkle',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: serverUpdatedAt,
      settings: {},
      finished_at: null,
      deleted_at: null,
    }],
    gamePlayers: [],
    rounds: [{
      id: 'r_deleted',
      game_id: 'g_conflict',
      updated_at: '2026-01-02T00:00:00.000Z',
      deleted_at: '2026-01-02T00:00:01.000Z',
    }],
  }
  const upsertPayloads = []
  const api = {
    fetchSnapshot: async () => { snapshotCalls += 1; return sharedRows },
    fetchRowsUpdatedSince: async () => sharedRows,
    upsertRows: async (rows) => {
      upsertPayloads.push(rows)
      if (upsertPayloads.length === 1) throw new Error('Supabase games: stale mutation; newer remote row exists')
      return rows
    },
    softDelete: async () => {},
  }
  const observed = { hook: null, state: null, updates: [] }
  function Harness() {
    observed.hook = useCloudSync(localState, (nextState) => {
      observed.state = nextState
      observed.updates.push(nextState)
    }, { configured: true, api })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_conflict',
        entity: 'scorebook',
        operation: 'upsert',
        payload: {
          rows: {
            people: [],
            games: [{
              id: 'g_conflict',
              game_id: 'farkle',
              created_at: '2026-01-01T00:00:00.000Z',
              updated_at: '2026-01-03T00:00:00.000Z',
              settings: {},
              finished_at: null,
              deleted_at: null,
            }],
            gamePlayers: [{
              game_id: 'g_conflict',
              person_id: 'p_local',
              seat_order: 0,
              name_snapshot: 'Local',
              updated_at: '2026-01-03T00:00:00.000Z',
              deleted_at: null,
            }],
            rounds: [],
          },
        },
        state: localState,
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    assert.ok(snapshotCalls >= 2)
    assert.equal(upsertPayloads.length, 2)
    assert.equal(upsertPayloads[0].games[0].updated_at, '2026-01-03T00:00:00.000Z')
    assert.ok(Date.parse(upsertPayloads[1].games[0].updated_at) > Date.parse(serverUpdatedAt))
    assert.ok(Date.parse(upsertPayloads[1].gamePlayers[0].updated_at) > Date.parse(serverUpdatedAt))
    assert.equal(observed.state.games[0].id, 'g_conflict')
    assert.equal(observed.state.games[0].players[0].id, 'p_local')
    assert.equal(observed.hook.pendingCount, 0)
    assert.equal(observed.hook.status, 'synced')
    const stored = JSON.parse(globalThis.localStorage.getItem('gamescorer.cloud.v1'))
    assert.deepEqual(stored.outbox, [])
    assert.equal(stored.cache.games[0].id, 'g_conflict')
    assert.equal(stored.cache.games[0].players[0].id, 'p_local')
    assert.equal(stored.cache.__cloudMetadata.roster[0].id, 'p_deleted')
    assert.equal(stored.cache.__cloudMetadata.rounds[0].id, 'r_deleted')
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('does not overwrite a row inserted remotely during initial migration', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const remoteWinner = {
    id: 'p_migration_race',
    name: 'Remote winner',
    updated_at: '2026-01-02T00:00:00.000Z',
    deleted_at: null,
  }
  const remoteRows = { people: [], games: [], gamePlayers: [], rounds: [] }
  const upsertPayloads = []
  const api = {
    fetchSnapshot: async () => remoteRows,
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async (rows) => {
      upsertPayloads.push(rows)
      if (upsertPayloads.length === 1) {
        remoteRows.people = [remoteWinner]
        throw new Error('Supabase people: stale mutation; newer remote row exists')
      }
      remoteRows.people = rows.people
      return rows
    },
    softDelete: async () => {},
  }
  const observed = { hook: null }
  function Harness() {
    observed.hook = useCloudSync({ games: [], roster: [], activeGameId: null }, () => {}, {
      configured: true,
      api,
    })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_initial_migration_race',
        entity: 'scorebook',
        operation: 'upsert',
        initialMigration: true,
        payload: {
          rows: {
            people: [{ ...remoteWinner, name: 'Stale local', updated_at: '2026-01-01T00:00:00.000Z' }],
            games: [],
            gamePlayers: [],
            rounds: [],
          },
        },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    assert.equal(upsertPayloads.length, 1)
    assert.deepEqual(remoteRows.people, [remoteWinner])
    assert.deepEqual(loadSyncStore(globalThis.localStorage).outbox, [])
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('uses additive writes for initial migration rows and preserves an older concurrent remote row', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const remoteWinner = {
    id: 'p_additive_race',
    name: 'Remote winner',
    updated_at: '2026-01-01T00:00:00.000Z',
    deleted_at: null,
  }
  const remoteRows = { people: [], games: [], gamePlayers: [], rounds: [] }
  const upsertCalls = []
  const api = {
    fetchSnapshot: async () => remoteRows,
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async (rows, options) => {
      upsertCalls.push({ rows, options })
      if (upsertCalls.length === 1) remoteRows.people = [remoteWinner]
      for (const [table, incomingRows] of Object.entries(rows)) {
        const existingRows = remoteRows[table]
        const keyFor = (row) => table === 'gamePlayers'
          ? `${row.game_id}:${row.person_id}`
          : row.id
        for (const row of incomingRows) {
          const existingIndex = existingRows.findIndex((candidate) => keyFor(candidate) === keyFor(row))
          if (existingIndex === -1) existingRows.push({ ...row })
        }
      }
      return remoteRows
    },
    softDelete: async () => {},
  }
  const observed = { hook: null }
  function Harness() {
    observed.hook = useCloudSync({ games: [], roster: [], activeGameId: null }, () => {}, {
      configured: true,
      api,
    })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_initial_migration_additive',
        entity: 'scorebook',
        operation: 'upsert',
        initialMigration: true,
        payload: {
          rows: {
            people: [
              { ...remoteWinner, name: 'Stale local', updated_at: '2026-01-03T00:00:00.000Z' },
              { id: 'p_additive_missing', name: 'Missing local', updated_at: '2026-01-03T00:00:00.000Z', deleted_at: null },
            ],
            games: [],
            gamePlayers: [],
            rounds: [],
          },
        },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    assert.deepEqual(upsertCalls[0].options, { additive: true })
    assert.deepEqual(remoteRows.people.find(({ id }) => id === remoteWinner.id), remoteWinner)
    assert.ok(remoteRows.people.some(({ id }) => id === 'p_additive_missing'))

    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_normal_cas',
        entity: 'scorebook',
        operation: 'upsert',
        payload: {
          rows: {
            people: [{ id: 'p_normal_cas', name: 'Normal', updated_at: '2026-01-04T00:00:00.000Z', deleted_at: null }],
            games: [],
            gamePlayers: [],
            rounds: [],
          },
        },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    assert.equal(upsertCalls[1].options, undefined)
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('rebases an entity-level upsert conflict with a fresh row timestamp', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const serverUpdatedAt = '2026-01-04T00:00:00.000Z'
  const sharedRows = {
    people: [],
    games: [{
      id: 'g_entity_conflict',
      game_id: 'farkle',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: serverUpdatedAt,
      settings: {},
      finished_at: null,
      deleted_at: null,
    }],
    gamePlayers: [],
    rounds: [],
  }
  const upsertPayloads = []
  const api = {
    fetchSnapshot: async () => sharedRows,
    fetchRowsUpdatedSince: async () => sharedRows,
    upsertRows: async (rows) => {
      upsertPayloads.push(rows)
      if (upsertPayloads.length === 1) throw new Error('Supabase games: stale mutation; newer remote row exists')
      return rows
    },
    softDelete: async () => {},
  }
  const observed = { hook: null }
  function Harness() {
    observed.hook = useCloudSync({ activeGameId: null, games: [], roster: [] }, () => {}, { configured: true, api })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_entity_conflict',
        entity: 'games',
        operation: 'upsert',
        payload: {
          row: {
            id: 'g_entity_conflict',
            game_id: 'farkle',
            created_at: '2026-01-01T00:00:00.000Z',
            updated_at: '2026-01-03T00:00:00.000Z',
            settings: {},
            finished_at: null,
            deleted_at: null,
          },
        },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    assert.equal(upsertPayloads.length, 2)
    assert.equal(upsertPayloads[0].games[0].updated_at, '2026-01-03T00:00:00.000Z')
    assert.ok(Date.parse(upsertPayloads[1].games[0].updated_at) > Date.parse(serverUpdatedAt))
    assert.deepEqual(JSON.parse(globalThis.localStorage.getItem('gamescorer.cloud.v1')).outbox, [])
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('retains a completed first row and rebases only the remaining rows after a second-row upsert conflict', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const upsertPayloads = []
  const emptyRows = { people: [], games: [], gamePlayers: [], rounds: [] }
  let snapshotRows = emptyRows
  const api = {
    fetchSnapshot: async () => snapshotRows,
    fetchRowsUpdatedSince: async () => emptyRows,
    upsertRows: async (rows) => {
      upsertPayloads.push(rows)
      if (upsertPayloads.length === 1) {
        const error = new Error('Supabase people: stale mutation; newer remote row exists')
        error.completedRows = {
          people: [{ ...rows.people[0], name: 'Canonical first' }],
          games: [], gamePlayers: [], rounds: [],
        }
        snapshotRows = error.completedRows
        throw error
      }
      return rows
    },
    softDelete: async () => {},
  }
  const observed = { hook: null }
  function Harness() {
    observed.hook = useCloudSync({ activeGameId: null, games: [], roster: [] }, () => {}, {
      configured: true, api,
    })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)); await Promise.resolve() })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_partial_upsert', entity: 'scorebook', operation: 'upsert',
        payload: { rows: {
          people: [
            { id: 'p_completed_first', name: 'First', updated_at: '2026-08-04T00:00:01.000Z' },
            { id: 'p_remaining_second', name: 'Second', updated_at: '2026-08-04T00:00:02.000Z' },
          ],
          games: [], gamePlayers: [], rounds: [],
        } },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    assert.equal(upsertPayloads.length, 2)
    assert.deepEqual(upsertPayloads[0].people.map(({ id }) => id), ['p_completed_first', 'p_remaining_second'])
    assert.deepEqual(upsertPayloads[1].people.map(({ id }) => id), ['p_remaining_second'])
    assert.deepEqual(loadSyncStore(globalThis.localStorage).cache.roster.map(({ id }) => id).sort(), [
      'p_completed_first', 'p_remaining_second',
    ])
    assert.deepEqual(loadSyncStore(globalThis.localStorage).reconciledCache.roster.map(({ id }) => id), [
      'p_completed_first',
    ])
    assert.deepEqual(loadSyncStore(globalThis.localStorage).outbox, [])
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('retains completed restore rows and leaves only the remaining row and tombstone in a terminal conflict', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const restoreCalls = []
  const api = {
    fetchSnapshot: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async () => {},
    restoreRows: async (rows, restore) => {
      restoreCalls.push({ rows, restore })
      const error = new Error('Supabase rounds: stale mutation; newer remote row exists')
      error.completedRows = {
        people: [], games: [], gamePlayers: [],
        rounds: [{ ...rows.rounds[0], entries: { p_one: { score: 11 } }, deleted_at: null }],
      }
      throw error
    },
    softDelete: async () => {},
  }
  const state = {
    activeGameId: 'g_restore_partial',
    roster: [{ id: 'p_one', name: 'One' }],
    games: [{
      id: 'g_restore_partial', gameId: 'farkle', createdAt: 1, updatedAt: 1,
      players: [{ id: 'p_one', name: 'One' }], settings: {},
      rounds: [
        { id: 'r_completed', entries: { p_one: { score: 1 } } },
        { id: 'r_remaining', entries: { p_one: { score: 2 } } },
      ], finishedAt: null,
    }],
  }
  const observed = { hook: null }
  function Harness() {
    observed.hook = useCloudSync(state, () => {}, { configured: true, api })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)); await Promise.resolve() })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_partial_restore', entity: 'scorebook', operation: 'restore',
        payload: { rows: {
          people: [], games: [], gamePlayers: [],
          rounds: [
            { id: 'r_completed', game_id: 'g_restore_partial', round_index: 0, entries: { p_one: { score: 1 } }, updated_at: '2026-08-04T00:00:01.000Z', deleted_at: null },
            { id: 'r_remaining', game_id: 'g_restore_partial', round_index: 1, entries: { p_one: { score: 2 } }, updated_at: '2026-08-04T00:00:02.000Z', deleted_at: null },
          ],
        } },
        restore: { rounds: [
          { id: 'r_completed', game_id: 'g_restore_partial', updated_at: '2026-08-03T00:00:01.000Z', deleted_at: '2026-08-03T00:00:01.000Z' },
          { id: 'r_remaining', game_id: 'g_restore_partial', updated_at: '2026-08-03T00:00:02.000Z', deleted_at: '2026-08-03T00:00:02.000Z' },
        ] },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    assert.equal(restoreCalls.length, 1)
    assert.deepEqual(restoreCalls[0].rows.rounds.map(({ id }) => id), ['r_completed', 'r_remaining'])
    const stored = loadSyncStore(globalThis.localStorage)
    assert.equal(stored.outbox[0].status, 'conflict')
    assert.deepEqual(stored.outbox[0].payload.rows.rounds.map(({ id }) => id), ['r_remaining'])
    assert.deepEqual(stored.outbox[0].restore.rounds.map(({ id }) => id), ['r_remaining'])
    assert.deepEqual(stored.cache.games[0].rounds.map(({ id }) => id), ['r_completed', 'r_remaining'])
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('retries nested local-state rows when the parent game completed during a CAS conflict', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const upsertPayloads = []
  let snapshotRows = { people: [], games: [], gamePlayers: [], rounds: [] }
  const api = {
    fetchSnapshot: async () => snapshotRows,
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async (rows) => {
      upsertPayloads.push(rows)
      if (upsertPayloads.length === 1) {
        const error = new Error('Supabase games: stale mutation; newer remote row exists')
        error.completedRows = {
          people: [],
          games: [rows.games[0]],
          gamePlayers: [],
          rounds: [],
        }
        snapshotRows = error.completedRows
        throw error
      }
      return rows
    },
    softDelete: async () => {},
  }
  const observed = { hook: null }
  function Harness() {
    observed.hook = useCloudSync({ activeGameId: null, games: [], roster: [] }, () => {}, {
      configured: true, api,
    })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)); await Promise.resolve() })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_nested_local_state_conflict',
        entity: 'scorebook',
        operation: 'upsert',
        payload: {
          roster: [{ id: 'p_nested', name: 'Nested', updatedAt: '2026-08-04T00:00:01.000Z' }],
          games: [{
            id: 'g_nested',
            gameId: 'farkle',
            createdAt: '2026-08-04T00:00:01.000Z',
            updatedAt: '2026-08-04T00:00:01.000Z',
            players: [{ id: 'p_nested', name: 'Nested', seatOrder: 0 }],
            rounds: [{ id: 'r_nested', roundIndex: 0, entries: { p_nested: { score: 7 } } }],
            settings: {},
          }],
        },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    assert.equal(upsertPayloads.length, 2)
    assert.deepEqual(upsertPayloads[0].games.map(({ id }) => id), ['g_nested'])
    assert.deepEqual(upsertPayloads[1].games, [])
    assert.deepEqual(upsertPayloads[1].gamePlayers.map(({ game_id, person_id }) => [game_id, person_id]), [
      ['g_nested', 'p_nested'],
    ])
    assert.deepEqual(upsertPayloads[1].rounds.map(({ game_id, id }) => [game_id, id]), [
      ['g_nested', 'r_nested'],
    ])
    assert.deepEqual(loadSyncStore(globalThis.localStorage).outbox, [])
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('filters restore tombstones when a local-state restore keeps nested rows after a parent conflict', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const restoreCalls = []
  const api = {
    fetchSnapshot: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async () => {},
    restoreRows: async (rows, restore) => {
      restoreCalls.push({ rows, restore })
      const error = new Error('Supabase games: stale mutation; newer remote row exists')
      error.completedRows = { people: [], games: [rows.games[0]], gamePlayers: [], rounds: [] }
      throw error
    },
    softDelete: async () => {},
  }
  const observed = { hook: null }
  function Harness() {
    observed.hook = useCloudSync({ activeGameId: null, games: [], roster: [] }, () => {}, {
      configured: true, api,
    })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)); await Promise.resolve() })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_nested_local_state_restore_conflict',
        entity: 'scorebook',
        operation: 'restore',
        payload: {
          roster: [{ id: 'p_restore_nested', name: 'Nested', updatedAt: '2026-08-04T00:00:01.000Z' }],
          games: [{
            id: 'g_restore_nested',
            gameId: 'farkle',
            createdAt: '2026-08-04T00:00:01.000Z',
            updatedAt: '2026-08-04T00:00:01.000Z',
            players: [{ id: 'p_restore_nested', name: 'Nested', seatOrder: 0 }],
            rounds: [{ id: 'r_restore_nested', roundIndex: 0, entries: { p_restore_nested: { score: 7 } } }],
            settings: {},
          }],
          restore: {
            games: [{ id: 'g_restore_nested', updated_at: '2026-08-03T00:00:01.000Z', deleted_at: '2026-08-03T00:00:01.000Z' }],
            rounds: [{ id: 'r_restore_nested', game_id: 'g_restore_nested', updated_at: '2026-08-03T00:00:02.000Z', deleted_at: '2026-08-03T00:00:02.000Z' }],
          },
        },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    assert.equal(restoreCalls.length, 1)
    const stored = loadSyncStore(globalThis.localStorage)
    assert.equal(stored.outbox[0].status, 'conflict')
    assert.deepEqual(stored.outbox[0].payload.rows.games, [])
    assert.deepEqual(stored.outbox[0].payload.rows.rounds.map(({ id }) => id), ['r_restore_nested'])
    assert.deepEqual(stored.outbox[0].payload.restore.games, [])
    assert.deepEqual(stored.outbox[0].payload.restore.rounds.map(({ id }) => id), ['r_restore_nested'])
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('continues replay after a local-state CAS conflict and retries nested rows', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const upsertPayloads = []
  const api = {
    fetchSnapshot: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async (rows) => {
      upsertPayloads.push(rows)
      if (upsertPayloads.length === 1) throw new Error('Supabase games: stale mutation; newer remote row exists')
      return rows
    },
    softDelete: async () => {},
  }
  const observed = { hook: null }
  function Harness() {
    observed.hook = useCloudSync({ activeGameId: null, games: [], roster: [] }, () => {}, { configured: true, api })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_conflict_first',
        entity: 'scorebook',
        operation: 'upsert',
        payload: {
          roster: [{ id: 'p_first', name: 'First', updatedAt: '2026-01-03T00:00:00.000Z' }],
          games: [{
            id: 'g_first',
            gameId: 'farkle',
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-03T00:00:00.000Z',
            players: [{ id: 'p_first', name: 'First', seatOrder: 0, updatedAt: '2026-01-03T00:00:00.000Z' }],
            rounds: [],
            settings: {},
          }],
        },
      })
      observed.hook.enqueueStateMutation({
        id: 'm_success_after_conflict',
        entity: 'scorebook',
        operation: 'upsert',
        payload: { rows: { people: [{ id: 'p_after', name: 'After', updated_at: '2026-01-04T00:00:00.000Z' }], games: [], gamePlayers: [], rounds: [] } },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    assert.equal(upsertPayloads.length, 3)
    assert.equal(upsertPayloads[1].people[0].id, 'p_after')
    assert.equal(upsertPayloads[2].games[0].id, 'g_first')
    assert.ok(Date.parse(upsertPayloads[2].gamePlayers[0].updated_at) > Date.parse('2026-01-04T00:00:00.000Z'))
    assert.equal(observed.hook.error, null)
    assert.equal(observed.hook.pendingCount, 0)
    const stored = loadSyncStore(globalThis.localStorage)
    assert.deepEqual(stored.outbox, [])
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('records a terminal conflict after one failed rebase retry without looping', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const localState = {
    activeGameId: null,
    roster: [{ id: 'p_local', name: 'Local' }],
    games: [{
      id: 'g_terminal_conflict',
      gameId: 'farkle',
      createdAt: Date.parse('2026-01-01T00:00:00.000Z'),
      updatedAt: Date.parse('2026-01-03T00:00:00.000Z'),
      players: [{ id: 'p_local', name: 'Local', seatOrder: 0 }],
      rounds: [],
      settings: {},
      finishedAt: null,
    }],
  }
  const sharedRows = {
    people: [{
      id: 'p_deleted_terminal',
      name: 'Deleted',
      updated_at: '2026-01-02T00:00:00.000Z',
      deleted_at: '2026-01-02T00:00:01.000Z',
    }],
    games: [{
      id: 'g_terminal_conflict',
      game_id: 'farkle',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-04T00:00:00.000Z',
      settings: {},
      finished_at: null,
      deleted_at: null,
    }],
    gamePlayers: [],
    rounds: [{
      id: 'r_deleted_terminal',
      game_id: 'g_terminal_conflict',
      updated_at: '2026-01-02T00:00:00.000Z',
      deleted_at: '2026-01-02T00:00:01.000Z',
    }],
  }
  const upsertPayloads = []
  const api = {
    fetchSnapshot: async () => sharedRows,
    fetchRowsUpdatedSince: async () => sharedRows,
    upsertRows: async (rows) => {
      upsertPayloads.push(rows)
      throw new Error('Supabase games: stale mutation; newer remote row exists')
    },
    softDelete: async () => {},
  }
  const observed = { hook: null, state: null }
  function Harness() {
    observed.hook = useCloudSync(localState, (nextState) => {
      observed.state = nextState
    }, { configured: true, api })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_terminal_conflict',
        entity: 'scorebook',
        operation: 'upsert',
        payload: {
          rows: {
            people: [],
            games: [{
              id: 'g_terminal_conflict',
              game_id: 'farkle',
              created_at: '2026-01-01T00:00:00.000Z',
              updated_at: '2026-01-03T00:00:00.000Z',
              settings: {},
              finished_at: null,
              deleted_at: null,
            }],
            gamePlayers: [{
              game_id: 'g_terminal_conflict',
              person_id: 'p_local',
              seat_order: 0,
              name_snapshot: 'Local',
              updated_at: '2026-01-03T00:00:00.000Z',
              deleted_at: null,
            }],
            rounds: [],
          },
        },
        state: localState,
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    assert.equal(upsertPayloads.length, 2)
    assert.equal(observed.hook.pendingCount, 0)
    assert.equal(observed.hook.status, 'conflict')
    assert.equal(observed.state.games[0].id, 'g_terminal_conflict')
    assert.equal(observed.state.games[0].players[0].id, 'p_local')
    const stored = loadSyncStore(globalThis.localStorage)
    assert.equal(stored.outbox.length, 1)
    assert.equal(stored.outbox[0].status, 'conflict')
    assert.equal(stored.outbox[0].conflictAttempts, 1)
    assert.equal(stored.outbox[0].error, 'Sync conflict; local changes kept. Please review the shared result.')
    assert.equal(stored.lastError, 'Sync conflict; local changes kept. Please review the shared result.')
    assert.equal(stored.cache[Symbol.for('gamescorer.cloudMetadata')].roster[0].id, 'p_deleted_terminal')
    assert.equal(stored.cache[Symbol.for('gamescorer.cloudMetadata')].rounds[0].id, 'r_deleted_terminal')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    assert.equal(upsertPayloads.length, 2)
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('merges concurrent edits to different rounds without a stale CAS write', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const players = [{ id: 'p_one', name: 'One' }, { id: 'p_two', name: 'Two' }]
  const previousGame = {
    id: 'g_round_merge',
    gameId: 'farkle',
    createdAt: 1,
    updatedAt: 900,
    players,
    settings: { target: 10000, opening: 0 },
    rounds: [
      { id: 'r_a', updatedAt: 100, entries: { p_one: { score: 100 }, p_two: { score: 50 } } },
      { id: 'r_b', updatedAt: 1100, entries: { p_one: { score: 200 }, p_two: { score: 75 } } },
    ],
    finishedAt: null,
  }
  const localGame = {
    ...previousGame,
    updatedAt: 1300,
    rounds: [
      { id: 'r_a', updatedAt: 1300, entries: { p_one: { score: 900 }, p_two: { score: 50 } } },
      previousGame.rounds[1],
    ],
  }
  const remoteGame = {
    ...previousGame,
    updatedAt: 1400,
    finishedAt: 1500,
    rounds: [
      previousGame.rounds[0],
      { id: 'r_b', updatedAt: 1400, entries: { p_one: { score: 800 }, p_two: { score: 75 } } },
    ],
  }
  const remoteRows = () => toRemoteRows({ roster: players, games: [remoteGame] })
  const server = mutableCloudClient(remoteRows())
  const cloudApi = createCloudApi(server)
  const upsertPayloads = []
  const api = {
    fetchSnapshot: async () => remoteRows(),
    fetchRowsUpdatedSince: async () => remoteRows(),
    upsertRows: async (rows) => {
      upsertPayloads.push(rows)
      return cloudApi.upsertRows(rows)
    },
    softDelete: async (...args) => cloudApi.softDelete(...args),
  }
  const mutationRows = toRemoteRowsDelta(
    { roster: players, games: [localGame] },
    { roster: players, games: [previousGame] },
    { gameId: 'g_round_merge', includeGame: false, playerIds: [], roundIds: ['r_a'] },
  )
  const observed = { hook: null, updates: [] }
  function Harness() {
    observed.hook = useCloudSync({ activeGameId: null, roster: players, games: [localGame] }, (nextState) => {
      observed.updates.push(nextState)
    }, { configured: true, api })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_round_merge',
        entity: 'scorebook',
        operation: 'upsert',
        payload: { rows: mutationRows },
        state: { activeGameId: null, roster: players, games: [localGame] },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    assert.equal(upsertPayloads.length, 1)
    assert.deepEqual(upsertPayloads[0].games, [])
    assert.deepEqual(upsertPayloads[0].rounds.map((round) => round.id), ['r_a'])
    assert.equal(observed.hook.error, null)
    assert.equal(observed.hook.pendingCount, 0)
    assert.deepEqual(server.rows('rounds').find((round) => round.id === 'r_a').entries, localGame.rounds[0].entries)
    assert.deepEqual(server.rows('rounds').find((round) => round.id === 'r_b').entries, remoteGame.rounds[1].entries)
    const merged = observed.updates.at(-1).games[0]
    assert.deepEqual(merged.rounds.map((round) => [round.id, round.entries]).sort(([left], [right]) => left.localeCompare(right)), [
      ['r_a', localGame.rounds[0].entries],
      ['r_b', remoteGame.rounds[1].entries],
    ])
    assert.equal(merged.finishedAt, 1500)
    const stored = loadSyncStore(globalThis.localStorage)
    assert.deepEqual(stored.reconciledCache.games[0].rounds.find((round) => round.id === 'r_a').entries, localGame.rounds[0].entries)
    assert.deepEqual(toRemoteRows(stored.reconciledCache).rounds.find((round) => round.id === 'r_a').entries, localGame.rounds[0].entries)
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('keeps a successful local delete tombstoned after remote merge and replay', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const gate = deferred()
  const updates = []
  let deleted = 0
  const clientUpdatedAt = '2026-01-03T00:00:00.000Z'
  const serverUpdatedAt = '2026-01-03T00:00:01.000Z'
  const api = {
    fetchSnapshot: async () => gate.promise,
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async () => {},
    softDelete: async () => {
      deleted += 1
      return { id: 'g_delete', updated_at: serverUpdatedAt, deleted_at: clientUpdatedAt }
    },
  }
  const dependencies = { configured: true, api }
  const observed = { value: null }
  const setState = (nextState) => { updates.push(nextState) }
  function Harness({ state }) {
    observed.value = useCloudSync(state, setState, dependencies)
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness, {
      state: {
        activeGameId: 'g_delete',
        roster: [{ id: 'p_one', name: 'One' }],
        games: [{ id: 'g_delete', gameId: 'farkle', players: [], rounds: [], settings: {} }],
      },
    })) })
    await act(async () => { root.render(React.createElement(Harness, {
      state: { activeGameId: null, roster: [{ id: 'p_one', name: 'One' }], games: [] },
    })) })
    await act(async () => {
      observed.value.enqueueStateMutation({
        id: 'm_delete', entity: 'games', entityId: 'g_delete', operation: 'softDelete',
        updatedAt: clientUpdatedAt,
      })
    })

    gate.resolve({
      people: [{ id: 'p_one', name: 'One', updated_at: '2026-01-01T00:00:00.000Z' }],
      games: [{ id: 'g_delete', game_id: 'farkle', updated_at: '2026-01-01T00:00:00.000Z', settings: {} }],
      gamePlayers: [], rounds: [],
    })
    await act(async () => { await gate.promise; await new Promise((resolve) => setTimeout(resolve, 0)) })

    assert.equal(deleted, 1)
    assert.deepEqual(updates.at(-1).games, [])
    const stored = JSON.parse(globalThis.localStorage.getItem('gamescorer.cloud.v1'))
    assert.equal(stored.cache.__cloudMetadata.games[0].id, 'g_delete')
    assert.equal(stored.cache.__cloudMetadata.games[0].updatedAt, Date.parse(serverUpdatedAt))
    assert.equal(stored.cache.__cloudMetadata.games[0].deletedAt, clientUpdatedAt)
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('applies canonical upsert response metadata to local state immediately', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const updates = []
  const clientUpdatedAt = '2026-01-03T00:00:00.000Z'
  const serverUpdatedAt = '2026-01-03T00:00:01.000Z'
  const api = {
    fetchSnapshot: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async () => ({
      people: [{ id: 'p_server', name: 'Server Name', updated_at: serverUpdatedAt, deleted_at: null }],
      games: [], gamePlayers: [], rounds: [],
    }),
    softDelete: async () => {},
  }
  const observed = { hook: null }
  const setState = (state) => { updates.push(state) }
  function Harness() {
    observed.hook = useCloudSync({
      activeGameId: 'g_active',
      roster: [{ id: 'p_server', name: 'Server Name', updatedAt: Date.parse(clientUpdatedAt) }],
      games: [],
    }, setState, { configured: true, api })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_server_timestamp', operation: 'upsert', entity: 'people',
        payload: { rows: { people: [{
          id: 'p_server', name: 'Server Name', updated_at: clientUpdatedAt, deleted_at: null,
        }] } },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    assert.equal(updates.at(-1).activeGameId, 'g_active')
    assert.equal(updates.at(-1).roster[0].updatedAt, Date.parse(serverUpdatedAt))
    assert.equal(JSON.parse(globalThis.localStorage.getItem('gamescorer.cloud.v1')).outbox.length, 0)
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('merges a canonical round-only response into the reconciled parent game', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const serverUpdatedAt = '2026-01-04T00:00:00.000Z'
  const localState = {
    activeGameId: 'g_round_response',
    roster: [],
    games: [{
      id: 'g_round_response',
      gameId: 'farkle',
      createdAt: 1,
      updatedAt: 100,
      players: [],
      settings: {},
      rounds: [{ id: 'r_response', updatedAt: 200, entries: { p_one: { score: 10 } } }],
      finishedAt: null,
    }],
  }
  const api = {
    fetchSnapshot: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async () => ({
      people: [],
      games: [],
      gamePlayers: [],
      rounds: [{
        id: 'r_response',
        game_id: 'g_round_response',
        round_index: 0,
        entries: { p_one: { score: 42 } },
        updated_at: serverUpdatedAt,
        deleted_at: null,
      }],
    }),
    softDelete: async () => {},
  }
  const observed = { hook: null, updates: [] }
  function Harness() {
    observed.hook = useCloudSync(localState, (nextState) => observed.updates.push(nextState), { configured: true, api })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_round_response',
        entity: 'scorebook',
        operation: 'upsert',
        state: localState,
        payload: { rows: { people: [], games: [], gamePlayers: [], rounds: [] } },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    assert.equal(observed.updates.at(-1).games[0].rounds[0].entries.p_one.score, 42)
    const stored = loadSyncStore(globalThis.localStorage)
    assert.equal(stored.reconciledCache.games[0].id, 'g_round_response')
    assert.equal(stored.reconciledCache.games[0].rounds[0].entries.p_one.score, 42)
    assert.equal(toRemoteRows(stored.reconciledCache).rounds[0].entries.p_one.score, 42)
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('automatically retries a failed replay with bounded backoff', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const firstReplayStarted = deferred()
  const releaseFirstReplay = deferred()
  let upsertCalls = 0
  const api = {
    fetchSnapshot: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async () => {
      upsertCalls += 1
      if (upsertCalls === 1) {
        firstReplayStarted.resolve()
        await releaseFirstReplay.promise
        throw new Error('temporary network failure')
      }
      return { people: [], games: [], gamePlayers: [], rounds: [] }
    },
    softDelete: async () => {},
  }
  const observed = { hook: null }
  const setState = () => {}
  function Harness() {
    observed.hook = useCloudSync({ games: [], roster: [], activeGameId: null }, setState, {
      configured: true, api,
    })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_retry', operation: 'upsert', entity: 'people',
        payload: { rows: { people: [{ id: 'p_retry', name: 'Retry', updated_at: '2026-01-03T00:00:00.000Z' }] } },
      })
      await firstReplayStarted.promise
    })
    releaseFirstReplay.resolve()
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)) })
    assert.equal(upsertCalls, 1)
    const failedStore = JSON.parse(globalThis.localStorage.getItem('gamescorer.cloud.v1'))
    assert.equal(failedStore.outbox.length, 1)
    assert.equal(failedStore.lastError, 'temporary network failure')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 150)) })

    assert.equal(upsertCalls, 2)
    assert.equal(observed.hook.pendingCount, 0)
    assert.equal(JSON.parse(globalThis.localStorage.getItem('gamescorer.cloud.v1')).outbox.length, 0)
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('continues pending retries at a steady delay and resets after success', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const realSetTimeout = globalThis.setTimeout
  const realClearTimeout = globalThis.clearTimeout
  const timers = []
  let upsertCalls = 0
  let shouldFail = true
  const api = {
    fetchSnapshot: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async () => {
      upsertCalls += 1
      if (shouldFail) throw new Error('temporary network failure')
      return { people: [], games: [], gamePlayers: [], rounds: [] }
    },
    softDelete: async () => {},
  }
  const observed = { hook: null }
  const flush = () => new Promise((resolve) => realSetTimeout(resolve, 0))
  const activeTimers = () => timers.filter((timer) => !timer.cancelled && !timer.ran)
  const runNextTimer = async () => {
    const timer = activeTimers()[0]
    assert.ok(timer)
    timer.ran = true
    timer.callback()
    await act(async () => { await flush() })
    return timer
  }
  function Harness() {
    observed.hook = useCloudSync({ games: [], roster: [], activeGameId: null }, () => {}, {
      configured: true, api,
    })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => {
      root.render(React.createElement(Harness))
      await flush()
    })

    globalThis.setTimeout = (callback, delay) => {
      const timer = { callback, delay, cancelled: false, ran: false }
      timers.push(timer)
      return timer
    }
    globalThis.clearTimeout = (timer) => { if (timer) timer.cancelled = true }

    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_steady_retry', operation: 'upsert', entity: 'people',
        payload: { rows: { people: [{ id: 'p_steady', name: 'Steady', updated_at: '2026-01-03T00:00:00.000Z' }] } },
      })
      await flush()
    })

    assert.equal(activeTimers()[0].delay, 50)
    for (let attempt = 0; attempt < 5; attempt += 1) await runNextTimer()
    assert.ok(upsertCalls >= 6)
    assert.equal(activeTimers()[0].delay, 30_000)

    shouldFail = false
    await runNextTimer()
    assert.equal(observed.hook.pendingCount, 0)
    assert.equal(activeTimers().length, 0)

    await act(async () => {
      shouldFail = true
      observed.hook.enqueueStateMutation({
        id: 'm_reset_retry', operation: 'upsert', entity: 'people',
        payload: { rows: { people: [{ id: 'p_reset', name: 'Reset', updated_at: '2026-01-04T00:00:00.000Z' }] } },
      })
      await flush()
    })
    assert.ok(upsertCalls >= 8)
    assert.equal(activeTimers()[0].delay, 50)
  } finally {
    await act(async () => { root.unmount() })
    globalThis.setTimeout = realSetTimeout
    globalThis.clearTimeout = realClearTimeout
    browser.restore()
  }
})

test('cancels a scheduled retry timer when the hook unmounts', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const realSetTimeout = globalThis.setTimeout
  const realClearTimeout = globalThis.clearTimeout
  const timers = []
  const clearedTimers = []
  const api = {
    fetchSnapshot: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async () => { throw new Error('temporary network failure') },
    softDelete: async () => {},
  }
  const observed = { hook: null }
  const flush = () => new Promise((resolve) => realSetTimeout(resolve, 0))
  function Harness() {
    observed.hook = useCloudSync({ games: [], roster: [], activeGameId: null }, () => {}, {
      configured: true, api,
    })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => {
      root.render(React.createElement(Harness))
      await flush()
    })

    globalThis.setTimeout = (callback, delay) => {
      const timer = { callback, delay, cancelled: false }
      timers.push(timer)
      return timer
    }
    globalThis.clearTimeout = (timer) => {
      if (timer) {
        timer.cancelled = true
        clearedTimers.push(timer)
      }
    }

    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_unmount_retry', operation: 'upsert', entity: 'people',
        payload: { rows: { people: [{ id: 'p_unmount', name: 'Unmount', updated_at: '2026-01-03T00:00:00.000Z' }] } },
      })
      await flush()
    })

    const retryTimer = timers[0]
    assert.ok(retryTimer)
    assert.equal(retryTimer.delay, 50)
    await act(async () => { root.unmount() })
    assert.deepEqual(clearedTimers, timers)
    assert.ok(timers.every((timer) => timer.cancelled))
  } finally {
    await act(async () => { root.unmount() })
    globalThis.setTimeout = realSetTimeout
    globalThis.clearTimeout = realClearTimeout
    browser.restore()
  }
})

test('schedules one follow-up replay for a mutation added during replay', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const firstReplay = deferred()
  const replayStarted = deferred()
  const rowsSent = []
  const api = {
    fetchSnapshot: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async (rows) => {
      rowsSent.push(rows)
      if (rowsSent.length === 1) {
        replayStarted.resolve()
        await firstReplay.promise
      }
    },
    softDelete: async () => {},
  }
  const observed = { value: null }
  const setState = () => {}
  const dependencies = { configured: true, api }
  function Harness() {
    observed.value = useCloudSync({ games: [], roster: [], activeGameId: null }, setState, dependencies)
    return null
  }
  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => {
      observed.value.enqueueStateMutation({
        id: 'm_first', operation: 'upsert', entity: 'people',
        payload: { rows: { people: [{ id: 'p_first', name: 'First', updated_at: '2026-01-01T00:00:00.000Z' }] } },
      })
      await replayStarted.promise
    })
    assert.equal(rowsSent.length, 1)
    await act(async () => {
      observed.value.enqueueStateMutation({
        id: 'm_second', operation: 'upsert', entity: 'people',
        payload: { rows: { people: [{ id: 'p_second', name: 'Second', updated_at: '2026-01-02T00:00:00.000Z' }] } },
      })
    })
    firstReplay.resolve()
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 75)) })

    assert.equal(rowsSent.length, 2)
    assert.equal(rowsSent[1].people[0].id, 'p_second')
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('keeps a scalar round tombstone after local removal and successful replay', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const gate = deferred()
  const updates = []
  let deleteArgs = null
  const api = {
    fetchSnapshot: async () => gate.promise,
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async () => {},
    softDelete: async (...args) => {
      deleteArgs = args
      return {
        id: 'r_removed', game_id: 'g_round', round_index: 0,
        entries: { p_one: { score: 1 } },
        updated_at: '2026-01-04T00:00:00.000Z',
        deleted_at: '2026-01-03T00:00:00.000Z',
      }
    },
  }
  const dependencies = { configured: true, api }
  const observed = { value: null }
  const setState = (nextState) => { updates.push(nextState) }
  function Harness({ state }) {
    observed.value = useCloudSync(state, setState, dependencies)
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness, {
      state: {
        activeGameId: 'g_round', roster: [], games: [{
          id: 'g_round', gameId: 'farkle', players: [], settings: {},
          rounds: [{ id: 'r_removed', roundIndex: 0, entries: { p_one: { score: 1 } } }],
        }],
      },
    })) })
    await act(async () => { root.render(React.createElement(Harness, {
      state: {
        activeGameId: 'g_round', roster: [], games: [{
          id: 'g_round', gameId: 'farkle', players: [], settings: {}, rounds: [],
        }],
      },
    })) })
    await act(async () => {
      observed.value.enqueueStateMutation({
        id: 'm_round_delete', entity: 'rounds', entityId: 'r_removed', operation: 'softDelete',
        updatedAt: '2026-01-03T00:00:00.000Z',
        payload: {
          gameId: 'g_round', roundIndex: 0, entries: { p_one: { score: 1 } },
        },
      })
    })

    gate.resolve({
      people: [],
      games: [{ id: 'g_round', game_id: 'farkle', updated_at: '2026-01-01T00:00:00.000Z', settings: {} }],
      gamePlayers: [],
      rounds: [{
        id: 'r_removed', game_id: 'g_round', round_index: 0, entries: { p_one: { score: 1 } },
        updated_at: '2026-01-01T00:00:00.000Z',
      }],
    })
    await act(async () => { await gate.promise; await new Promise((resolve) => setTimeout(resolve, 0)) })

    assert.deepEqual(updates.at(-1).games[0].rounds, [])
    assert.deepEqual(deleteArgs.slice(0, 2), ['rounds', 'r_removed'])
    const stored = JSON.parse(globalThis.localStorage.getItem('gamescorer.cloud.v1'))
    assert.equal(stored.cache.__cloudMetadata.rounds[0].id, 'r_removed')
    assert.equal(stored.cache.__cloudMetadata.rounds[0].gameId, 'g_round')
    assert.equal(stored.cache.__cloudMetadata.rounds[0].roundIndex, 0)
    assert.deepEqual(stored.cache.__cloudMetadata.rounds[0].entries, { p_one: { score: 1 } })
    assert.deepEqual(toRemoteRows(loadSyncStore(globalThis.localStorage).cache).rounds, [{
      id: 'r_removed', game_id: 'g_round', round_index: 0, entries: { p_one: { score: 1 } },
      updated_at: '2026-01-04T00:00:00.000Z', deleted_at: '2026-01-03T00:00:00.000Z',
    }])
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('replays a composite game player tombstone through cloudApi and persists cache metadata', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const updatedAt = '2026-01-03T00:00:00.000Z'
  const existingUpdatedAt = '2026-01-01T00:00:00.000Z'
  const client = mutableCloudClient({
    people: [
      { id: 'p_keep', name: 'Keep', updated_at: existingUpdatedAt, deleted_at: null },
      { id: 'p_remove', name: 'Remove', updated_at: existingUpdatedAt, deleted_at: null },
    ],
    games: [{
      id: 'g_players', game_id: 'farkle', created_at: existingUpdatedAt,
      updated_at: existingUpdatedAt, finished_at: null, settings: {}, deleted_at: null,
    }],
    game_players: [
      { game_id: 'g_players', person_id: 'p_keep', seat_order: 0, name_snapshot: 'Keep', updated_at: existingUpdatedAt, deleted_at: null },
      { game_id: 'g_players', person_id: 'p_remove', seat_order: 1, name_snapshot: 'Remove', updated_at: existingUpdatedAt, deleted_at: null },
    ],
    rounds: [],
  })
  const api = createCloudApi(client)
  const updates = []
  const observed = { hook: null }
  const state = {
    activeGameId: 'g_players',
    roster: [{ id: 'p_keep', name: 'Keep' }, { id: 'p_remove', name: 'Remove' }],
    games: [{
      id: 'g_players', gameId: 'farkle', createdAt: Date.parse(existingUpdatedAt),
      updatedAt: Date.parse(existingUpdatedAt),
      players: [{ id: 'p_keep', name: 'Keep' }, { id: 'p_remove', name: 'Remove' }],
      settings: {}, rounds: [], finishedAt: null,
    }],
  }
  function Harness() {
    observed.hook = useCloudSync(state, (nextState) => updates.push(nextState), { configured: true, api })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })

    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_player_remove',
        entity: 'game_players',
        entityId: { gameId: 'g_players', personId: 'p_remove' },
        operation: 'softDelete',
        updatedAt,
        payload: {
          gameId: 'g_players',
          personId: 'p_remove',
          seatOrder: 1,
          nameSnapshot: 'Remove',
        },
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    const playerEqCalls = client.calls
      .filter((call) => call.table === 'game_players' && call.operation === 'eq')
      .map((call) => [call.column, call.value])
    assert.deepEqual(playerEqCalls, [
      ['game_id', 'g_players'],
      ['person_id', 'p_remove'],
      ['game_id', 'g_players'],
      ['person_id', 'p_remove'],
      ['updated_at', existingUpdatedAt],
    ])
    assert.deepEqual(client.calls.find((call) => call.table === 'game_players' && call.operation === 'update'), {
      table: 'game_players',
      operation: 'update',
      payload: { deleted_at: updatedAt, updated_at: updatedAt },
    })
    assert.deepEqual(client.rows('game_players').find((row) => row.person_id === 'p_remove'), {
      game_id: 'g_players',
      person_id: 'p_remove',
      seat_order: 1,
      name_snapshot: 'Remove',
      updated_at: updatedAt,
      deleted_at: updatedAt,
    })

    const stored = JSON.parse(globalThis.localStorage.getItem('gamescorer.cloud.v1'))
    assert.deepEqual(stored.outbox, [])
    assert.deepEqual(stored.cache.games[0].players, [{ id: 'p_keep', name: 'Keep' }])
    assert.deepEqual(stored.cache.__cloudMetadata.gamePlayers, [{
      gameId: 'g_players',
      id: 'p_remove',
      seatOrder: 1,
      nameSnapshot: 'Remove',
      updatedAt: Date.parse(updatedAt),
      deletedAt: updatedAt,
    }])
    assert.equal(loadSyncStore(globalThis.localStorage).outbox.length, 0)
    assert.equal(updates.at(-1).games[0].players.some((player) => player.id === 'p_remove'), false)
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('mounts the hook safely in local mode when cloud is not configured', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  let hook
  function Harness() {
    hook = useCloudSync({ games: [], roster: [], activeGameId: null }, () => {})
    return null
  }
  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    assert.equal(hook.status, 'local')
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('caches an immediately queued next state before React renders it', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const gate = deferred()
  const observed = { hook: null }
  const api = {
    fetchSnapshot: async () => gate.promise,
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async () => {},
    softDelete: async () => {},
  }
  function Harness() {
    observed.hook = useCloudSync({ games: [], roster: [], activeGameId: null }, () => {}, {
      configured: true,
      api,
    })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    const nextState = {
      activeGameId: 'g_local',
      roster: [{ id: 'p_one', name: 'One' }],
      games: [],
    }
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_next_state',
        entity: 'scorebook',
        operation: 'upsert',
        state: nextState,
        payload: { rows: toRemoteRows(nextState) },
      })
      // Check the synchronous write before act flushes the next render.
      const stored = JSON.parse(globalThis.localStorage.getItem('gamescorer.cloud.v1'))
      assert.deepEqual(stored.cache.roster, nextState.roster)
      assert.equal(stored.cache.activeGameId, 'g_local')
    })

    gate.resolve({ people: [], games: [], gamePlayers: [], rounds: [] })
    await act(async () => { await gate.promise })
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('merges newer legacy state with a stale cloud cache during first hydration', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const staleCloudCache = fromRemoteRows({
    people: [
      { id: 'p_cloud', name: 'Cloud Person', updated_at: '2026-01-01T00:00:00.000Z' },
      {
        id: 'p_deleted', name: 'Deleted Person', updated_at: '2026-01-01T00:00:01.000Z',
        deleted_at: '2026-01-01T00:00:02.000Z',
      },
    ],
    games: [{ id: 'g_cloud', game_id: 'farkle', updated_at: '2026-01-01T00:00:00.000Z', settings: {} }],
    gamePlayers: [],
    rounds: [],
  })
  saveSyncStore({
    cache: staleCloudCache,
    reconciledCache: staleCloudCache,
    outbox: [],
    lastSyncAt: null,
  }, globalThis.localStorage)

  const legacyState = {
    activeGameId: 'g_local',
    roster: [{ id: 'p_local', name: 'Local Person', createdAt: 2000, updatedAt: 3000 }],
    games: [{
      id: 'g_local', gameId: 'farkle', createdAt: 2000, updatedAt: 3000,
      players: [{ id: 'p_local', name: 'Local Person', updatedAt: 3000 }],
      settings: {}, rounds: [], finishedAt: null,
    }],
  }
  const observed = { updates: [] }
  const api = {
    fetchSnapshot: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async () => {},
    softDelete: async () => {},
  }
  function Harness() {
    useCloudSync(legacyState, (state) => observed.updates.push(state), { configured: true, api })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })

    const hydrated = observed.updates.at(-1)
    assert.deepEqual(hydrated.games.map(({ id }) => id).sort(), ['g_cloud', 'g_local'])
    assert.deepEqual(hydrated.roster.map(({ id }) => id).sort(), ['p_cloud', 'p_local'])
    const stored = loadSyncStore(globalThis.localStorage)
    assert.equal(stored.cache[Symbol.for('gamescorer.cloudMetadata')].roster[0].id, 'p_deleted')
    const publishableRows = toRemoteRows(stored.cache)
    assert.deepEqual(publishableRows.games.map(({ id }) => id).sort(), ['g_cloud', 'g_local'])
    assert.deepEqual(publishableRows.gamePlayers.map(({ person_id }) => person_id), ['p_local'])
    assert.deepEqual(publishableRows.people.map(({ id }) => id).sort(), ['p_cloud', 'p_deleted', 'p_local'])
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('retains migration completion when a later mutation commits the store', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const replayGate = deferred()
  const observed = { hook: null }
  const api = {
    fetchSnapshot: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async () => replayGate.promise,
    softDelete: async () => {},
  }
  function Harness() {
    observed.hook = useCloudSync({ games: [], roster: [], activeGameId: null }, () => {}, {
      configured: true,
      api,
    })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => {
      observed.hook.updateSyncStore({ initialMigrationCompleted: true })
      observed.hook.enqueueStateMutation({
        id: 'm_after_migration',
        entity: 'scorebook',
        operation: 'upsert',
        state: { games: [], roster: [{ id: 'p_one', name: 'One' }], activeGameId: null },
        payload: { rows: { people: [], games: [], gamePlayers: [], rounds: [] } },
      })
    })

    assert.equal(loadSyncStore(globalThis.localStorage).initialMigrationCompleted, true)
    replayGate.resolve({ people: [], games: [], gamePlayers: [], rounds: [] })
    await act(async () => { await replayGate.promise })
    assert.equal(loadSyncStore(globalThis.localStorage).initialMigrationCompleted, true)
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('keeps cloud backup state reconciled while an optimistic mutation is pending', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const replayStarted = deferred()
  const replayGate = deferred()
  const remoteRows = {
    people: [],
    games: [{
      id: 'g_remote',
      game_id: 'farkle',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      settings: {},
    }],
    gamePlayers: [],
    rounds: [],
  }
  const optimisticState = {
    activeGameId: null,
    roster: [],
    games: [
      { id: 'g_remote', gameId: 'farkle', createdAt: Date.parse('2026-01-01T00:00:00.000Z'), updatedAt: Date.parse('2026-01-01T00:00:00.000Z'), players: [], settings: {}, rounds: [], finishedAt: null },
      { id: 'g_local', gameId: 'farkle', createdAt: Date.now(), updatedAt: Date.now(), players: [], settings: {}, rounds: [], finishedAt: null },
    ],
  }
  const observed = { hook: null }
  const api = {
    fetchSnapshot: async () => remoteRows,
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async () => {
      replayStarted.resolve()
      return replayGate.promise
    },
    softDelete: async () => {},
  }
  function Harness() {
    observed.hook = useCloudSync({ games: [], roster: [], activeGameId: null }, () => {}, {
      configured: true,
      api,
    })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_optimistic_backup',
        entity: 'scorebook',
        operation: 'upsert',
        state: optimisticState,
        payload: { rows: toRemoteRows(optimisticState) },
      })
    })
    await act(async () => { await replayStarted.promise })

    const stored = loadSyncStore(globalThis.localStorage)
    assert.deepEqual(stored.cache.games.map((game) => game.id).sort(), ['g_local', 'g_remote'])
    assert.deepEqual(stored.reconciledCache.games.map((game) => game.id), ['g_remote'])
    replayGate.resolve({ people: [], games: [], gamePlayers: [], rounds: [] })
    await act(async () => { await replayGate.promise })
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('cancels pending migration mutations before keeping local history', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const replayGate = deferred()
  const observed = { hook: null }
  const api = {
    fetchSnapshot: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    fetchRowsUpdatedSince: async () => ({ people: [], games: [], gamePlayers: [], rounds: [] }),
    upsertRows: async () => replayGate.promise,
    softDelete: async () => {},
  }
  function Harness() {
    observed.hook = useCloudSync({ games: [], roster: [], activeGameId: null }, () => {}, {
      configured: true,
      api,
    })
    return null
  }

  const root = createRoot(browser.createContainer())
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => {
      observed.hook.enqueueStateMutation({
        id: 'm_initial_migration',
        entity: 'scorebook',
        operation: 'upsert',
        initialMigration: true,
        payload: { rows: { people: [], games: [], gamePlayers: [], rounds: [] } },
      })
      observed.hook.cancelSyncMutations((mutation) => mutation.initialMigration)
      observed.hook.updateSyncStore({ initialMigrationCompleted: true })
    })

    const stored = loadSyncStore(globalThis.localStorage)
    assert.deepEqual(stored.outbox, [])
    assert.equal(stored.initialMigrationCompleted, true)
    replayGate.resolve({ people: [], games: [], gamePlayers: [], rounds: [] })
    await act(async () => { await replayGate.promise })
    assert.deepEqual(loadSyncStore(globalThis.localStorage).outbox, [])
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

for (const mismatch of ['PGRST205', '23514', '23503']) {
  test(`schema ${mismatch} defers unsupported games, replays later legacy edits and retries after upgrade`, async () => {
    const browser = browserHarness()
    const useCloudSync = await loadHook()
    const empty = () => ({ games: [], gamePlayers: [], people: [], rounds: [] })
    const games = ['custom', 'farkle', 'yacht'].map((gameId, index) => ({
      id: 'g' + index, gameId, settings: {}, createdAt: 1, updatedAt: 2,
      players: [{ id: 'p' + index, name: 'Player ' + index }],
      rounds: [{ id: 'r' + index, entries: {} }],
    }))
    const state = { games, roster: [], activeGameId: 'g0' }
    const rows = toRemoteRows(state)
    const writes = []
    let upgraded = false
    let probes = 0
    const api = {
      fetchSnapshot: async () => empty(),
      fetchRowsUpdatedSince: async () => empty(),
      fetchGameTypes: async ({ refresh }) => {
        probes += 1
        if (upgraded) assert.ok(refresh)
        if (mismatch === 'PGRST205' && !upgraded) {
          throw Object.assign(new Error('missing scorebook_game_types'), { code: 'PGRST205' })
        }
        return ['farkle', 'dutch-blitz', 'three-thirteen', 'custom', 'yacht']
      },
      upsertRows: async (payload) => {
        if (!upgraded && payload.games.some((game) => game.game_id !== 'farkle')) {
          assert.notEqual(mismatch, 'PGRST205')
          const error = Object.assign(new Error('unsupported type'), {
            code: mismatch,
            constraint: mismatch === '23514' ? 'games_game_id_check' : 'games_game_id_supported_fkey',
            completedRows: { ...empty(), people: payload.people },
          })
          throw error
        }
        writes.push(payload)
        return payload
      },
    }
    const root = createRoot(browser.createContainer())
    let hook
    const update = () => {}
    function Harness() {
      hook = useCloudSync(state, update, { configured: true, api })
      return null
    }
    saveSyncStore({
      cache: state,
      outbox: [
        { id: 'mixed', operation: 'upsert', entity: 'scorebook', payload: { rows }, initialMigration: true },
        { id: 'edit', operation: 'upsert', entity: 'scorebook', payload: { rows: { ...empty(), rounds: [rows.rounds[1]] } } },
      ],
    })
    try {
      await act(async () => { root.render(React.createElement(Harness)) })
      const store = loadSyncStore()
      assert.equal(hook.pendingCount, 1)
      assert.equal(hook.status, 'pending')
      assert.match(hook.error, /saved locally/i)
      assert.equal(store.initialMigrationCompleted, false)
      assert.equal(store.outbox[0].status, 'schema_update_needed')
      const pending = store.outbox[0].payload.rows
      assert.deepEqual(pending.games.map((row) => row.game_id), ['custom', 'yacht'])
      assert.deepEqual(pending.gamePlayers.map((row) => row.game_id), ['g0', 'g2'])
      assert.deepEqual(pending.rounds.map((row) => row.id), ['r0', 'r2'])
      assert.equal(writes.length, 2)
      assert.deepEqual(writes[0].games.map((row) => row.game_id), ['farkle'])
      assert.deepEqual(writes[1].rounds.map((row) => row.id), ['r1'])
      if (mismatch !== 'PGRST205') {
        assert.deepEqual(writes[0].people, [])
        assert.deepEqual(pending.people, [])
        assert.equal(store.reconciledCache.roster.length, rows.people.length)
      }
      upgraded = true
      await act(async () => { await hook.syncNow() })
      assert.equal(hook.status, 'synced')
      assert.equal(hook.pendingCount, 0)
      assert.equal(hook.error, null)
      assert.equal(probes, 2)
      assert.equal(writes.length, 3)
      assert.deepEqual(writes[2], pending)
      assert.equal(loadSyncStore().initialMigrationCompleted, true)
      assert.equal(loadSyncStore().reconciledCache.games.length, 3)
    } finally {
      await act(async () => { root.unmount() })
      browser.restore()
    }
  })
}

test('the hook preserves other tabs’ queued writes and does not resurrect their acknowledged mutations', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const root = createRoot(browser.createContainer())
  const state = { games: [], roster: [], activeGameId: null }
  let hook
  const update = () => {}
  const api = {}
  function Harness() {
    hook = useCloudSync(state, update, { configured: true, api })
    return null
  }
  const mutation = (id) => ({ id, operation: 'upsert', entity: 'people', payload: { row: { id, name: id } } })
  globalThis.navigator.onLine = false
  try {
    saveSyncStore({ cache: state, outbox: [mutation('completed')] })
    await act(async () => { root.render(React.createElement(Harness)) })
    saveSyncStore({ cache: state, outbox: [mutation('other')], initialMigrationCompleted: true })
    await act(async () => { hook.enqueueStateMutation(mutation('local')) })
    assert.deepEqual(loadSyncStore().outbox.map(({ id }) => id).sort(), ['local', 'other'])
    assert.equal(loadSyncStore().initialMigrationCompleted, true)
    assert.equal(hook.pendingCount, 2)
    await act(async () => { hook.cancelSyncMutations((row) => row.id === 'local') })
    assert.deepEqual(loadSyncStore().outbox.map(({ id }) => id), ['other'])
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('a browser that blocks storage keeps in-flight mutations in memory', async () => {
  const browser = browserHarness()
  const useCloudSync = await loadHook()
  const root = createRoot(browser.createContainer())
  const update = () => {}
  const state = { games: [], roster: [], activeGameId: null }
  const writes = []
  const api = { fetchSnapshot: async () => ({}), upsertRows: async (rows) => { writes.push(rows) } }
  let hook
  function Harness() {
    hook = useCloudSync(state, update, { configured: true, api })
    return null
  }
  globalThis.navigator.onLine = false
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('disabled') } })
  try {
    await act(async () => { root.render(React.createElement(Harness)) })
    await act(async () => {
      for (const id of ['a', 'b']) hook.enqueueStateMutation({ id, operation: 'upsert', entity: 'people', payload: { row: { id } } })
    })
    assert.equal(hook.pendingCount, 2)
    globalThis.navigator.onLine = true
    await act(async () => { await hook.syncNow() })
    assert.deepEqual(writes.map((rows) => rows.people[0].id), ['a', 'b'])
    assert.equal(hook.pendingCount, 0)
  } finally {
    await act(async () => { root.unmount() })
    browser.restore()
  }
})

test('the real lobby hook survives Strict Mode, receives external snapshots and disconnects on unmount', async () => {
  const browser = browserHarness()
  const { useLobby } = await import('../src/lib/lobby/useLobby.js')
  const { createLobbySession } = await import('../src/lib/lobby/session.js')
  const options = { transportKind: 'local', probeMs: 15, timeoutMs: 1500, storage: new MemoryStorage() }
  const root = createRoot(browser.createContainer())
  const guest = createLobbySession({ ...options, storage: new MemoryStorage() })
  let lobby
  function Harness() {
    lobby = useLobby(options)
    return null
  }
  try {
    await act(async () => { root.render(React.createElement(React.StrictMode, {}, React.createElement(Harness))) })
    const stableActions = lobby.actions
    await act(async () => {
      await lobby.actions.createRoom({ gameId: 'custom', players: [{ id: 'a', name: 'Bo' }] })
    })
    assert.equal(lobby.role, 'host')
    assert.equal(lobby.status, 'live')
    await act(async () => { await guest.actions.joinRoom(lobby.room.code, { spectator: true }) })
    assert.equal(lobby.spectators, 1)
    assert.equal(lobby.actions, stableActions)
    await act(async () => { await guest.actions.leave() })
    assert.equal(lobby.spectators, 0)
  } finally {
    await act(async () => { root.unmount() })
    await guest.destroy()
    browser.restore()
  }
})
