import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as pause } from 'node:timers/promises'
import {
  createFixtureLobbySession, createLobbySession, defaultTransportKind, generateLobbyCode, transportKindForCode,
} from '../src/lib/lobby/index.js'

const config = { probeMs: 25, heartbeatMs: 100, timeoutMs: 2000, storage: null }
const players = [{ id: 'a', name: 'Jo' }, { id: 'b', name: 'Kim' }]
const create = { gameId: 'farkle', players, hostPersonId: 'a' }

function memoryStorage() {
  const values = new Map()
  return { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) }
}

function session(t, options = {}) {
  const client = createLobbySession({ ...config, ...options })
  t.after(() => client.destroy())
  return client
}

async function observe(client, predicate, timeout = 3000) {
  if (predicate(client.getSnapshot())) return client.getSnapshot()
  return new Promise((resolve, reject) => {
    const unsubscribe = client.subscribe(() => {
      const view = client.getSnapshot()
      if (!predicate(view)) return
      unsubscribe()
      clearTimeout(timer)
      resolve(view)
    })
    const timer = setTimeout(() => {
      unsubscribe()
      reject(new Error(`Timed out waiting for ${predicate}. Last state ${JSON.stringify(client.getSnapshot())}`))
    }, timeout)
  })
}

function fakeRealtime({ delayGuestProbe = 0 } = {}) {
  const channels = new Set()
  const messages = []
  const removed = []
  const subscribers = (name) => [...channels].filter((candidate) => candidate.name === name)
  const sync = (name) => subscribers(name).forEach((client) => client.handlers.presence?.())
  return {
    channels, messages, removed,
    channel(name, options) {
      const channel = {
        name, options, handlers: {}, trackCount: 0,
        on(type, filter, fn) {
          assert.equal(filter.event, type === 'broadcast' ? 'lobby' : 'sync')
          this.handlers[type] = fn
          return this
        },
        subscribe(fn) {
          this.status = fn
          channels.add(this)
          queueMicrotask(() => fn('SUBSCRIBED'))
          return this
        },
        async track(info) { this.trackCount++; this.tracked = info; sync(name) },
        async untrack() { this.tracked = null; sync(name) },
        presenceState() {
          return Object.fromEntries(subscribers(name).filter((c) => c.tracked).map((c) => [c.tracked.id, [c.tracked]]))
        },
        async send(message) {
          assert.equal(message.type, 'broadcast')
          messages.push(message.payload)
          for (const other of subscribers(name)) {
            if (other !== this && !other.drop) queueMicrotask(() => other.handlers.broadcast(structuredClone(message)))
          }
          if (delayGuestProbe && message.payload.type === 'probe' && !message.payload.creating) await pause(delayGuestProbe)
          return 'ok'
        },
      }
      return channel
    },
    async removeChannel(channel) {
      removed.push(channel)
      channels.delete(channel)
      sync(channel.name)
    },
  }
}

test('defaults honor deployment configuration and explicit local demo, with the exact fixture API', async (t) => {
  assert.equal(defaultTransportKind({ env: {}, cloudConfigured: () => false }), 'local')
  assert.equal(defaultTransportKind({ env: {}, cloudConfigured: () => true }), 'supabase')
  const env = { VITE_LOBBY_DEFAULT: 'worker', VITE_LOBBY_WORKER_URL: 'https://lobby.example' }
  assert.equal(defaultTransportKind({ env, cloudConfigured: () => true }), 'worker')
  assert.equal(defaultTransportKind({ env, transportKind: 'local' }), 'local')
  const client = session(t, { env, transportKind: 'local' })
  const fixture = createFixtureLobbySession()
  const view = client.getSnapshot()
  assert.deepEqual(Object.keys(view).sort(), Object.keys(fixture).filter((key) => key !== 'emitTestEvent').sort())
  assert.deepEqual(Object.keys(view.actions).sort(), Object.keys(fixture.actions).sort())
  assert.equal((await client.actions.joinRoom('not valid')).ok, false)
  const result = await client.actions.createRoom(create)
  assert.equal(transportKindForCode(result.code), 'local')
  assert.deepEqual(Object.keys(client.getSnapshot().room).sort(), Object.keys(fixture.room).sort())
})

for (const kind of ['local', 'supabase']) {
  test(`${kind} serves private snapshots, spectator joins, a live round, events, handoff and rematch`, async (t) => {
    const supabase = kind === 'supabase' ? fakeRealtime() : null
    const published = []
    const host = session(t, { transportKind: kind, supabase, onPublishGame: (game) => published.push(game) })
    const guest = session(t, { transportKind: 'worker', supabase, onPublishGame: () => assert.fail('guest published') })
    const tv = session(t, { supabase })
    const { code } = await host.actions.createRoom({ ...create, settings: { target: 500 }, publishToScorebook: true })
    assert.equal(transportKindForCode(code), kind)
    const guestJoin = await guest.actions.joinRoom(code.toLowerCase(), { name: 'Kim' })
    assert.ok(guestJoin.ok, guestJoin.error)
    assert.equal(guest.getSnapshot().transportKind, kind)
    assert.ok((await tv.actions.joinRoom(code, { spectator: true })).ok)
    assert.equal(tv.getSnapshot().role, 'spectator')
    assert.equal((await tv.actions.claimSeat('seat_2')).ok, false)
    assert.ok((await guest.actions.claimSeat('seat_2')).ok)
    assert.ok((await guest.actions.setReady(true)).ok)
    const events = []
    const off = tv.onEvent((event) => events.push(event.type))
    assert.ok((await host.actions.start()).ok)
    await observe(guest, (view) => view.round?.index === 0)
    await guest.actions.broadcastTurn({ points: 300, diceLeft: 3, rolls: [[1, 2]] })
    await observe(tv, (view) => view.turn?.points === 300)
    await host.actions.react('👏')
    await guest.actions.call('out')
    await host.actions.nudge('seat_2')
    assert.ok((await guest.actions.submitEntry('seat_2', { score: '54321' })).ok)
    const other = await observe(tv, (view) => view.round?.drafts.seat_2.state === 'submitted')
    assert.equal('entry' in other.round.drafts.seat_2, false)
    assert.deepEqual(host.getSnapshot().round.drafts.seat_2.entry, { score: '54321' })
    if (supabase) assert.doesNotMatch(JSON.stringify(supabase.messages), /54321|resume_|submittedBy/)
    assert.ok((await host.actions.submitEntry('seat_1', { score: '500' })).ok)
    assert.ok((await host.actions.lockRound()).ok)
    await observe(tv, (view) => view.publication.state === 'published')
    assert.equal(published.length, 1)
    assert.equal(published[0].rounds[0].entries.b.score, '54321')
    assert.equal((await guest.actions.retryPublication()).ok, false)
    await host.actions.retryPublication()
    assert.equal(published.length, 1)
    assert.ok((await host.actions.transferHost(guestJoin.memberId)).ok)
    await observe(guest, (view) => view.role === 'host')
    await observe(tv, (view) => view.room.term === 2)
    assert.equal(host.getSnapshot().role, 'player')
    assert.equal((await host.actions.rematch()).ok, false)
    assert.ok((await guest.actions.rematch()).ok)
    await observe(host, (view) => view.room.phase === 'waiting')
    assert.ok((await host.actions.setReady(true)).ok)
    await observe(guest, (view) => view.seats[0].ready)
    off()
    for (const name of ['turn-tick', 'call', 'reaction', 'nudge', 'round-locked', 'game-finished', 'host-changed']) {
      assert.ok(events.includes(name), name)
    }
    await tv.actions.leave()
    await observe(guest, (view) => view.spectators === 0)
    await host.destroy()
    await guest.destroy()
    if (supabase) {
      assert.equal(supabase.channels.size, 0)
      assert.equal(supabase.removed.length, 3)
      assert.ok(supabase.removed.every((ch) => ch.name === 'gs:v1:' + code && ch.trackCount >= 1))
    }
  })
}

test('local room survives host refresh and a guest can recover its private unsent draft and leave', async (t) => {
  const hostStorage = memoryStorage()
  const guestStorage = memoryStorage()
  const host = session(t, { storage: hostStorage, transportKind: 'local' })
  const guest = session(t, { storage: guestStorage })
  const { code, room } = await host.actions.createRoom(create)
  const { memberId } = await guest.actions.joinRoom(code, { name: 'Kim' })
  await guest.actions.claimSeat('seat_2')
  await host.actions.start()
  await observe(guest, (view) => view.round)
  await guest.actions.setEditing(true, { score: '600' })
  await guest.destroy()
  await host.destroy()
  const restored = session(t, { storage: hostStorage })
  const player = session(t, { storage: guestStorage })
  assert.ok((await restored.actions.joinRoom(code)).ok)
  assert.equal(restored.getSnapshot().room.roomId, room.roomId)
  assert.equal(restored.getSnapshot().role, 'host')
  assert.ok((await player.actions.joinRoom(code)).ok)
  assert.equal(player.getSnapshot().me.memberId, memberId)
  assert.equal(player.getSnapshot().me.seatId, 'seat_2')
  assert.deepEqual(player.getSnapshot().round.drafts.seat_2.entry, { score: '600' })
  assert.ok((await player.actions.submitEntry('seat_2', { score: '600' })).ok)
  await player.actions.reconnect()
  assert.equal(player.getSnapshot().round.drafts.seat_2.state, 'submitted')
  await player.actions.leave()
  assert.equal(player.hasResume(code), false)
  assert.equal(restored.getSnapshot().seats[1].claimedBy, null)
})

test('Supabase probes before creating, catches a lost broadcast and requests a full snapshot on resubscription', async (t) => {
  const supabase = fakeRealtime()
  const host = session(t, { supabase })
  const guest = session(t, { supabase })
  const collision = session(t, { supabase })
  const code = generateLobbyCode('supabase')
  await host.actions.createRoom({ ...create, code })
  const refused = await collision.actions.createRoom({ ...create, code })
  assert.equal(refused.code, 'code_in_use')
  await guest.actions.joinRoom(code)
  const guestChannel = [...supabase.channels].at(-1)
  guestChannel.drop = true
  await host.actions.setQuiet(true)
  assert.equal(guest.getSnapshot().room.quiet, false)
  guestChannel.drop = false
  await observe(guest, (view) => view.room.quiet)
  guestChannel.drop = true
  await host.actions.start()
  guestChannel.status('CHANNEL_ERROR')
  assert.equal(guest.getSnapshot().status, 'reconnecting')
  guestChannel.drop = false
  await guestChannel.status('SUBSCRIBED')
  await observe(guest, (view) => view.status === 'live' && view.round?.index === 0)
  assert.equal(guestChannel.trackCount, 2)
  assert.ok(supabase.messages.some((message) => message.type === 'beacon' && message.rev >= 2))
})

test('a local guest disappears, returns as the same member and the host sees presence again', async (t) => {
  const host = session(t, { transportKind: 'local' })
  const storage = memoryStorage()
  const guest = session(t, { storage })
  const { code } = await host.actions.createRoom(create)
  await guest.actions.joinRoom(code)
  await guest.actions.claimSeat('seat_2')
  await guest.destroy()
  await observe(host, (view) => view.seats[1].presence === 'away')
  const restored = session(t, { storage })
  await restored.actions.joinRoom(code)
  await observe(host, (view) => view.seats[1].presence === 'here')
  await pause(5)
  assert.equal(host.getSnapshot().seats[1].claimedBy, restored.getSnapshot().me.memberId)
})

test('host publication failures are visible and concurrent retries share a single save', async (t) => {
  const attempts = []
  let allow
  const gate = new Promise((resolve) => { allow = resolve })
  const host = session(t, {
    transportKind: 'local',
    onPublishGame: async (game) => {
      attempts.push(game)
      if (attempts.length === 1) throw new Error('Offline')
      await gate
    },
  })
  await host.actions.createRoom({ ...create, gameId: 'custom', settings: { endBy: 'manual' }, publishToScorebook: true })
  await host.actions.start()
  await host.actions.commitRound({ a: { score: '5' }, b: { score: '10' } })
  await host.actions.finishGame()
  const failed = await observe(host, (view) => view.publication.state === 'conflict')
  assert.equal(failed.publication.message, 'Offline')
  const first = host.actions.retryPublication()
  const second = host.actions.retryPublication()
  assert.equal(first, second)
  allow()
  assert.ok((await first).ok)
  assert.equal(attempts.length, 2)
  assert.deepEqual(attempts[0], attempts[1])
  assert.equal(host.getSnapshot().publication.publishedGameId, failed.game.id)
})

test('worker codes use HTTP and WSS, reconnect with a new ticket, and replace the entire snapshot', async (t) => {
  const calls = []
  const sockets = []
  const code = generateLobbyCode('worker')
  const fixture = createFixtureLobbySession()
  const mock = class {
    constructor(url) {
      this.url = url
      this.readyState = 1
      sockets.push(this)
      const { room, game, seats, me, role, spectators, round, turn, publication } = fixture
      const view = { room: { ...room, code, rev: sockets.length }, game, seats, me, role, spectators, round, turn, publication }
      queueMicrotask(() => this.onmessage({ data: JSON.stringify({ v: 1, type: 'update', view }) }))
    }
    close() { this.readyState = 3 }
  }
  const fetch = async (url, opts) => {
    calls.push({ url, body: JSON.parse(opts.body), method: opts.method })
    if (calls.length === 2) throw new Error('temporary network failure')
    return { ok: true, json: async () => ({
      ok: true, code, ticket: 'once' + calls.length, token: 'private_token', memberId: fixture.me.memberId, roomId: fixture.room.roomId,
    }) }
  }
  const client = session(t, { transportKind: 'local', workerUrl: 'https://lobby.example', fetch, WebSocket: mock, backoffMs: 5 })
  const result = await client.actions.joinRoom(code)
  assert.equal(result.ok, true)
  assert.equal(calls[0].url, `https://lobby.example/v1/rooms/${code}/join`)
  assert.equal(calls[0].method, 'POST')
  assert.equal(sockets[0].url, `wss://lobby.example/v1/rooms/${code}/ws?ticket=once1`)
  sockets[0].onclose({ code: 1006 })
  assert.equal(client.getSnapshot().status, 'reconnecting')
  await observe(client, (view) => view.room?.rev === 2 && view.status === 'live')
  assert.equal(calls.length, 3)
  assert.equal(calls[2].body.resume.token, 'private_token')
  assert.ok(sockets[1].url.endsWith('ticket=once3'))
  await client.destroy()
  assert.equal(sockets[1].readyState, 3)
  assert.equal(client.getSnapshot().status, 'closed')
})

test('cancelled joins release resources and a late connection cannot replace the new room', async (t) => {
  const client = session(t, { transportKind: 'local' })
  const pending = client.actions.joinRoom(generateLobbyCode('local'))
  await pause(5)
  const result = await client.actions.createRoom(create)
  assert.ok(result.ok)
  assert.equal((await pending).ok, false)
  assert.equal(client.getSnapshot().room.code, result.code)
  assert.equal((await client.actions.createRoom({ ...create, code: generateLobbyCode('supabase') })).ok, false)
  assert.equal(client.getSnapshot().room.code, result.code)
})

test('a snapshot delivered before Supabase acknowledges discovery still starts guest heartbeats', async (t) => {
  const supabase = fakeRealtime({ delayGuestProbe: 120 })
  const host = session(t, { supabase, heartbeatMs: 50 })
  const guest = session(t, { supabase, heartbeatMs: 50 })
  const { code } = await host.actions.createRoom(create)
  await guest.actions.joinRoom(code)
  await guest.actions.claimSeat('seat_2')
  await pause(350)
  assert.equal(host.getSnapshot().seats[1].presence, 'here')
  const guestId = [...supabase.channels].at(-1).tracked.id
  assert.ok(supabase.messages.filter((message) => message.from === guestId && message.to).length >= 4)
})

test('a departing host hands authority to an unseated guest', async (t) => {
  const host = session(t, { transportKind: 'local' })
  const guest = session(t)
  const { code } = await host.actions.createRoom(create)
  await guest.actions.joinRoom(code)
  await host.actions.leave()
  await observe(guest, (view) => view.role === 'host')
  assert.equal(guest.getSnapshot().seats[0].claimedBy, null)
  assert.ok((await guest.actions.start()).ok)
})

test('a TV tab with a copy of the host session never resumes the host or replaces the host handle', async (t) => {
  const storage = memoryStorage()
  const host = session(t, { transportKind: 'local', storage })
  const { code, memberId } = await host.actions.createRoom(create)
  const display = session(t, { storage })
  const joined = await display.actions.joinRoom(code, { view: 'tv' })
  assert.ok(joined.ok, joined.error)
  assert.equal(display.getSnapshot().role, 'spectator')
  assert.notEqual(joined.memberId, memberId)
  await display.destroy()
  const refreshed = session(t, { storage })
  const resumed = await refreshed.actions.joinRoom(code, { view: 'tv' })
  assert.equal(resumed.memberId, joined.memberId)
  await refreshed.actions.leave()
  await host.destroy()
  const restored = session(t, { storage })
  assert.equal((await restored.actions.joinRoom(code)).memberId, memberId)
  assert.equal(restored.getSnapshot().role, 'host')
})

test('a spectator refreshing a plain invite keeps their read-only membership', async (t) => {
  const storage = memoryStorage()
  const host = session(t, { transportKind: 'local' })
  const { code } = await host.actions.createRoom(create)
  const spectator = session(t, { storage })
  const joined = await spectator.actions.joinRoom(code, { spectator: true })
  await spectator.destroy()
  const refreshed = session(t, { storage })
  assert.ok(refreshed.hasResume(code))
  assert.equal((await refreshed.actions.joinRoom(code)).memberId, joined.memberId)
  assert.equal(refreshed.getSnapshot().role, 'spectator')
  assert.equal((await refreshed.actions.claimSeat('seat_2')).code, 'forbidden')
})
