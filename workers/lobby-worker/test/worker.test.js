import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import test from 'node:test'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import WebSocket from 'ws'
import { generateLobbyCode } from '../../../src/lib/lobby/codes.js'
import { makeCommand } from '../../../src/lib/lobby/protocol.js'
import { createWorkerTransport } from '../../../src/lib/lobby/transports/worker.js'

const origin = 'https://score.example'
const secondOrigin = 'https://other.example'
const options = {
  gameId: 'farkle', hostPersonId: 'a', settings: { target: 500 },
  players: [{ id: 'a', name: 'Jo' }, { id: 'b', name: 'Sam' }],
}

async function until(predicate, timeout = 3000) {
  const end = Date.now() + timeout
  while (!predicate()) {
    if (Date.now() > end) assert.fail('Timed out waiting for ' + predicate)
    await pause(10)
  }
}

async function setup(t, bindings = {}) {
  const mf = new Miniflare(convertV4MiniflareOptions({
    name: 'lobby', modules: true, scriptPath: 'dist/index.js', compatibilityDate: '2026-12-01',
    unsafeInspectDurableObjects: true,
    durableObjects: { LOBBIES: { className: 'GameLobbyDO', useSQLite: true } },
    bindings: { ALLOWED_ORIGINS: origin + ', ' + secondOrigin, ...bindings },
  }))
  const clients = []
  t.after(async () => {
    for (const client of clients) await client.close()
    await mf.dispose()
  })
  const base = (await mf.ready).origin
  const post = (path, input, source = origin) => mf.dispatchFetch(base + path, {
    method: 'POST', headers: { Origin: source, 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  })
  const upgrade = (code, ticket, source = origin) => mf.dispatchFetch(base + `/v1/rooms/${code}/ws?ticket=${ticket}`, {
    headers: { Origin: source, Upgrade: 'websocket' },
  })
  async function client(mode, code, input = {}, resume) {
    const current = { statuses: [], events: [], sockets: [] }
    const transport = createWorkerTransport({
      workerUrl: base, timeoutMs: 2000, backoffMs: 25, heartbeatMs: 250,
      fetch: (url, opts) => fetch(url, { ...opts, headers: { ...opts.headers, Origin: origin } }),
      WebSocket: class extends WebSocket {
        constructor(url) {
          super(url, { origin })
          current.sockets.push(this)
        }
      },
    })
    clients.push(transport)
    const connected = await transport.connect({
      mode, code, options: input, resume,
      onResume: (handle) => { current.handle = handle },
      onSnapshot: (view) => { current.view = view },
      onEvent: (event) => { current.events.push(event) },
      onStatus: (status) => { current.statuses.push(status) },
    })
    assert.equal(connected.ok, true, connected.error)
    current.transport = transport
    current.send = (type, payload) => transport.send(makeCommand(current.view, type, payload))
    return current
  }
  return { mf, base, post, upgrade, client }
}

test('routes enforce exact CORS origins, methods, JSON bounds, code partition and room uniqueness', async (t) => {
  const { mf, base, post } = await setup(t)
  const health = await mf.dispatchFetch(base + '/v1/health')
  assert.deepEqual(await health.json(), { ok: true, version: 1 })
  const preflight = await mf.dispatchFetch(base + '/v1/rooms', {
    method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' },
  })
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin)
  assert.equal(preflight.headers.get('Vary'), 'Origin')
  for (const wrong of ['https://score.example.bad', 'null', '*', 'http://score.example']) {
    const denied = await post('/v1/rooms', options, wrong)
    assert.equal(denied.status, 403)
    assert.equal(denied.headers.get('Access-Control-Allow-Origin'), null)
  }
  assert.equal((await mf.dispatchFetch(base + '/v1/rooms', { method: 'POST' })).status, 403)
  assert.equal((await mf.dispatchFetch(base + '/v1/rooms', { headers: { Origin: origin } })).status, 405)
  assert.equal((await post('/v1/rooms', { ...options, code: '8Q7M4P' })).status, 400)
  assert.equal((await post('/v1/rooms', { ...options, gameId: 'other' })).status, 400)
  assert.equal((await post('/v1/rooms', { name: 'a'.repeat(40000) })).status, 400)
  assert.equal((await post('/v1/rooms/SFFFFF/join', {})).status, 404)
  const response = await post('/v1/rooms', options)
  const { code } = await response.json()
  assert.equal(response.status, 201)
  assert.equal(response.headers.get('Cache-Control'), 'no-store')
  assert.equal((await post('/v1/rooms', { ...options, code })).status, 409)
})

test('one-use tickets are origin-bound and a client cannot claim host using a member id', async (t) => {
  const { post, upgrade } = await setup(t)
  const { code, roomId, memberId, ticket } = await (await post('/v1/rooms', options)).json()
  assert.equal((await upgrade(code, ticket, secondOrigin)).status, 403)
  assert.equal((await upgrade(code, ticket, 'https://bad.example')).status, 403)
  const joined = await upgrade(code, ticket)
  assert.equal(joined.status, 101)
  joined.webSocket.accept()
  assert.equal((await upgrade(code, ticket)).status, 403)
  const forged = await post(`/v1/rooms/${code}/join`, { resume: { roomId, memberId, token: 'invalid' } })
  assert.equal(forged.status, 403)
  const guest = await (await post(`/v1/rooms/${code}/join`, { memberId, role: 'host' })).json()
  assert.notEqual(guest.memberId, memberId)
  joined.webSocket.close()
})

test('real WebSockets retain authority through hibernation, mask scores and catch up after a disconnect', async (t) => {
  const { mf, client } = await setup(t)
  const code = generateLobbyCode('worker')
  const host = await client('create', code, options)
  const guest = await client('join', code, { name: 'Sam' })
  const watcher = await client('join', code, { spectator: true })
  assert.equal(watcher.view.role, 'spectator')
  assert.ok((await guest.send('claimSeat', { seatId: 'seat_2' })).ok)
  assert.equal((await guest.send('start')).code, 'forbidden')
  assert.ok((await host.send('start')).ok)
  await until(() => guest.view.round && watcher.view.round)
  const stale = makeCommand(guest.view, 'submitEntry', { seatId: 'seat_2', entry: { score: 50 } })
  const command = makeCommand(guest.view, 'submitEntry', { seatId: 'seat_2', entry: { score: 700 } })
  assert.ok((await guest.transport.send(command)).ok)
  await until(() => watcher.view.round.drafts.seat_2.state === 'submitted'
    && host.view.round.drafts.seat_2.state === 'submitted')
  assert.equal('entry' in watcher.view.round.drafts.seat_2, false)
  assert.equal(host.view.round.drafts.seat_2.entry.score, 700)
  const rev = guest.view.room.rev
  await mf.unsafeEvictDurableObject('lobby', 'GameLobbyDO', { name: 'v1:' + code, webSockets: 'hibernate' })
  assert.ok((await guest.transport.send(command)).ok)
  assert.equal(guest.view.room.rev, rev)
  assert.equal((await guest.transport.send(stale)).code, 'stale')
  const memberId = guest.view.me.memberId
  guest.sockets.at(-1).terminate()
  await until(() => guest.statuses.includes('reconnecting'))
  assert.ok((await host.send('lockRound', { substitutes: { seat_1: { score: 500 } } })).ok)
  await until(() => guest.statuses.at(-1) === 'live' && guest.view.game.rounds.length === 1)
  assert.equal(guest.sockets.length, 2)
  assert.equal(guest.view.me.memberId, memberId)
  assert.equal(guest.view.room.phase, 'finished')
  assert.equal(guest.view.game.rounds[0].entries.b.score, 700)
  assert.equal(host.events.at(-1).type, 'game-finished')
  assert.ok((await host.send('transferHost', { targetMemberId: memberId })).ok)
  await until(() => guest.view.role === 'host')
  assert.equal(guest.view.room.term, 2)
  assert.ok((await guest.send('rematch')).ok)
  await until(() => host.view.game.rounds.length === 0)
  assert.equal(host.view.role, 'player')
})

test('host reconnect cancels grace, then the next host inherits only after the deadline', async (t) => {
  const { client } = await setup(t, { HOST_GRACE_MS: '400' })
  const code = generateLobbyCode('worker')
  const host = await client('create', code, options)
  const guest = await client('join', code)
  await host.transport.close()
  const resumed = await client('join', code, {}, host.handle)
  await pause(550)
  assert.equal(resumed.view.role, 'host')
  assert.equal(guest.view.room.term, 1)
  await resumed.transport.close()
  assert.equal(guest.view.role, 'player')
  await until(() => guest.view.role === 'host')
  assert.equal(guest.view.room.term, 2)
  assert.equal(guest.events.at(-1).type, 'host-changed')
})

test('expiry invalidates room state and tickets before code reuse', async (t) => {
  const { client, post } = await setup(t, { ROOM_TTL_MS: '350' })
  const code = generateLobbyCode('worker')
  const host = await client('create', code, options)
  await until(() => host.statuses.includes('error'))
  assert.equal((await post(`/v1/rooms/${code}/join`, {})).status, 404)
  const fresh = await post('/v1/rooms', { ...options, code })
  assert.equal(fresh.status, 201)
  assert.notEqual((await fresh.json()).roomId, host.handle.roomId)
})

test('a dormant room auto-locks a complete round with a single durable commit', async (t) => {
  const { mf, client } = await setup(t)
  const code = generateLobbyCode('worker')
  const host = await client('create', code, options)
  const player = await client('join', code)
  assert.ok((await player.send('claimSeat', { seatId: 'seat_2' })).ok)
  await host.send('start')
  await until(() => player.view.round)
  await host.send('submitEntry', { seatId: 'seat_1', entry: { score: 500 } })
  await player.send('submitEntry', { seatId: 'seat_2', entry: { score: 600 } })
  await until(() => host.view.round?.lockAt != null)
  await host.send('cancelAutoLock')
  assert.equal(host.view.round.lockAt, null)
  await player.send('withdrawEntry', { seatId: 'seat_2' })
  await player.send('submitEntry', { seatId: 'seat_2', entry: { score: 650 } })
  await until(() => host.view.round?.lockAt != null)
  await mf.unsafeEvictDurableObject('lobby', 'GameLobbyDO', { name: 'v1:' + code, webSockets: 'hibernate' })
  await until(() => host.view.room.phase === 'finished' && player.view.room.phase === 'finished', 7500)
  assert.equal(host.view.game.rounds.length, 1)
  assert.equal(host.view.game.rounds[0].entries.b.score, 650)
  assert.deepEqual(host.events.map(({ type }) => type), ['round-locked', 'game-finished'])
  const sql = await mf.unsafeGetDurableObjectStorage('lobby', 'GameLobbyDO', { name: 'v1:' + code })
  const [row] = await sql.exec('SELECT state FROM lobby')
  assert.deepEqual(JSON.parse(row.state).game, host.view.game)
})

test('Virtual 3D Farkle syncs server-rolled dice, selections, and turn handoff over real WebSockets', async (t) => {
  const { mf, client } = await setup(t)
  const code = generateLobbyCode('worker')
  const host = await client('create', code, {
    ...options,
    settings: { target: 2000, opening: 0 },
    virtualDice: true,
    piggyback: true,
  })
  const guest = await client('join', code, { name: 'Sam' })
  assert.ok((await guest.send('claimSeat', { seatId: 'seat_2' })).ok)
  assert.ok((await host.send('start')).ok)
  await until(() => guest.view.room.phase === 'playing' && guest.view.virtual?.turn)
  assert.equal(guest.view.room.virtualDice, true)

  // Guest cannot roll out of turn
  assert.equal((await guest.send('vfRoll')).ok, false)

  // Host rolls authoritative dice -> guest receives exact same faces over WebSocket
  assert.ok((await host.send('vfRoll')).ok)
  await until(() => guest.view.virtual.rollSeq === 1 && guest.view.virtual.turn.rolled.length === 6)
  assert.deepEqual(guest.view.virtual.turn.rolled, host.view.virtual.turn.rolled)

  // SQLite storage persists the live virtual dice state across hibernation
  await mf.unsafeEvictDurableObject('lobby', 'GameLobbyDO', { name: 'v1:' + code, webSockets: 'hibernate' })
  const sql = await mf.unsafeGetDurableObjectStorage('lobby', 'GameLobbyDO', { name: 'v1:' + code })
  const [row] = await sql.exec('SELECT state FROM lobby')
  const persisted = JSON.parse(row.state)
  assert.deepEqual(persisted.virtual.turn.rolled, host.view.virtual.turn.rolled)
})
