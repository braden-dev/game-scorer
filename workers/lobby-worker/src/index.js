import { DurableObject } from 'cloudflare:workers'
import { generateLobbyCode, randomId } from '../../../src/lib/lobby/codes.js'
import { LOBBY_PROTOCOL_VERSION as v, normalizeLobbyCode, transportKindForCode } from '../../../src/lib/lobby/contract.js'
import {
  acknowledgement, byteSize, HOST_GRACE_MS, isId, isRecord, makeCommand,
  MAX_COMMAND_BYTES, MAX_MEMBERS, ROOM_TTL_MS,
} from '../../../src/lib/lobby/protocol.js'
import {
  createLobbyState, joinLobby, promoteAfterGrace, reduceLobby, setMemberPresence, snapshotForMember,
} from '../../../src/lib/lobby/reducer.js'

const TICKET_MS = 30000
const noStore = { 'Cache-Control': 'no-store' }

function json(data, status = 200) {
  return Response.json(data, { status, headers: noStore })
}

function reject(status, code, error) {
  return json({ ok: false, code, error }, status)
}

function allowOrigin(origin, env) {
  if (!origin || origin === 'null' || origin === '*') return false
  return (env.ALLOWED_ORIGINS ?? '').split(',').some((allowed) => allowed.trim() === origin)
}

function cors(response, origin) {
  if (response.status === 101 || !origin) return response
  const headers = new Headers(response.headers)
  headers.set('Access-Control-Allow-Origin', origin)
  headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  headers.set('Access-Control-Allow-Headers', 'Content-Type')
  headers.set('Access-Control-Max-Age', '600')
  headers.set('Vary', 'Origin')
  return new Response(response.body, { status: response.status, headers })
}

async function readBody(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') ?? '')) return null
  if (!request.body || Number(request.headers.get('Content-Length')) > MAX_COMMAND_BYTES) return null
  const decoder = new TextDecoder()
  let bytes = 0
  let source = ''
  for await (const chunk of request.body) {
    bytes += chunk.byteLength
    if (bytes > MAX_COMMAND_BYTES) return null
    source += decoder.decode(chunk, { stream: true })
  }
  try {
    const body = JSON.parse(source + decoder.decode())
    return isRecord(body) ? body : null
  } catch { return null }
}

async function route(request, env) {
  const { pathname } = new URL(request.url)
  const health = pathname === '/v1/health'
  const create = pathname === '/v1/rooms'
  const match = pathname.match(/^\/v1\/rooms\/([a-z0-9]{6})\/(join|ws)$/i)
  if (!health && !create && !match) return reject(404, 'not_found', 'Unknown endpoint.')
  const socket = match?.[2] === 'ws'
  const method = health || socket ? 'GET' : 'POST'
  if (request.method === 'OPTIONS') {
    const requested = request.headers.get('Access-Control-Request-Method')
    if (requested && requested !== method) return reject(405, 'method', 'Unsupported method.')
    return new Response(null, { status: 204 })
  }
  if (request.method !== method) return reject(405, 'method', 'Unsupported method.')
  if (health) return json({ ok: true, version: v })
  if (socket && request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
    return reject(426, 'upgrade', 'WebSocket upgrade required.')
  }
  const body = socket ? null : await readBody(request)
  if (!socket && !body) return reject(400, 'body', 'Expected a small JSON object.')
  for (let attempt = 0; attempt < 4; attempt++) {
    const code = normalizeLobbyCode(create ? (body.code ?? generateLobbyCode('worker')) : match[1])
    if (transportKindForCode(code) !== 'worker') return reject(400, 'bad_code', 'Invalid Worker room code.')
    const stub = env.LOBBIES.getByName('v1:' + code)
    if (socket) return stub.fetch(request)
    const response = await stub.fetch(new Request(request.url, {
      method, headers: request.headers, body: JSON.stringify({ ...body, code }),
    }))
    if (response.status !== 409 || !create || body.code) return response
  }
  return reject(503, 'busy', 'Try creating another room.')
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin')
    if (!origin && request.method === 'GET' && new URL(request.url).pathname === '/v1/health') {
      return json({ ok: true, version: v })
    }
    if (!allowOrigin(origin, env)) return reject(403, 'origin', 'Origin is not allowed.')
    try {
      return cors(await route(request, env), origin)
    } catch {
      return cors(reject(500, 'unavailable', 'Lobby service unavailable.'), origin)
    }
  },
}

function send(socket, payload) {
  try { socket.send(JSON.stringify({ v, type: 'update', ...payload })) } catch { /* A close event cleans up. */ }
}

function close(socket, code, reason) {
  try { socket.close(code, reason) } catch { /* Already closed. */ }
}

export class GameLobbyDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.ttl = Number(env.ROOM_TTL_MS) || ROOM_TTL_MS
    this.grace = Number(env.HOST_GRACE_MS) || HOST_GRACE_MS
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS lobby (
        id INTEGER PRIMARY KEY CHECK (id = 1), state TEXT NOT NULL,
        expires INTEGER NOT NULL, grace INTEGER
      );
      CREATE TABLE IF NOT EXISTS members (
        id TEXT PRIMARY KEY, token TEXT NOT NULL, name TEXT NOT NULL,
        spectator INTEGER NOT NULL, pending_until INTEGER
      );
      CREATE TABLE IF NOT EXISTS tickets (
        ticket TEXT PRIMARY KEY, member TEXT NOT NULL UNIQUE REFERENCES members(id) ON DELETE CASCADE,
        origin TEXT NOT NULL, expires INTEGER NOT NULL
      );
    `)
  }

  read() {
    const [row] = this.sql.exec('SELECT * FROM lobby WHERE id = 1').toArray()
    return row ? { ...row, state: JSON.parse(row.state) } : null
  }

  write(room) {
    // The turn ticker is deliberately transient. A wake only needs the scorecard and current draft state.
    const serialized = JSON.stringify({ ...room.state, turn: null })
    this.sql.exec('INSERT OR REPLACE INTO lobby (id, state, expires, grace) VALUES (1, ?, ?, ?)',
      serialized, room.expires, room.grace)
  }

  schedule(room) {
    const [row] = this.sql.exec('SELECT min(expires) AS expiry FROM tickets').toArray()
    const deadlines = [room.expires, room.grace, room.state.round?.lockAt, row?.expiry].filter(Number.isFinite)
    return this.ctx.storage.setAlarm(Math.min(...deadlines))
  }

  purge(now) {
    this.sql.exec('DELETE FROM tickets WHERE expires <= ?', now)
    this.sql.exec('DELETE FROM members WHERE pending_until <= ?', now)
  }

  expire() {
    this.sql.exec('DELETE FROM tickets; DELETE FROM members; DELETE FROM lobby;')
    for (const socket of this.ctx.getWebSockets()) close(socket, 4001, 'Room expired.')
  }

  // All reads, identity checks and writes in these callbacks are synchronous,
  // including ticket consumption. No request can interleave with a commit.
  async fetch(request) {
    const url = new URL(request.url)
    const origin = request.headers.get('Origin')
    if (!allowOrigin(origin, this.env)) return reject(403, 'origin', 'Origin is not allowed.')
    if (url.pathname.endsWith('/ws')) return this.upgrade(url.searchParams.get('ticket'), origin)
    const body = await request.json()
    const create = url.pathname === '/v1/rooms'
    const now = Date.now()
    let room
    let response
    try {
      response = this.ctx.storage.transactionSync(() => {
        room = this.read()
        if (room && room.expires <= now) {
          this.expire()
          room = null
        }
        if (create && room) return reject(409, 'code_in_use', 'Room code in use.')
        if (!create && !room) return reject(404, 'expired', 'Room not found or expired.')
        this.purge(now)
        let member
        if (create) {
          const id = randomId('mem')
          const state = createLobbyState({
            ...body, hostMemberId: id, roomId: randomId('rm'), matchId: undefined, now,
          })
          room = { state: setMemberPresence(state, id, 'away'), expires: now + this.ttl, grace: now + this.grace }
          member = { id, name: state.members[0].name, spectator: false, token: randomId('resume') }
          this.write(room)
        } else if (body.resume) {
          const { roomId, memberId, token } = body.resume
          if (roomId !== room.state.room.roomId || !isId(memberId) || !isId(token)) {
            return reject(403, 'expired', 'This seat expired. Join again.')
          }
          ;[member] = this.sql.exec('SELECT * FROM members WHERE id = ? AND token = ?', memberId, token).toArray()
          if (!member) return reject(403, 'expired', 'This seat expired. Join again.')
        } else {
          if (this.sql.exec('SELECT count(*) AS total FROM members').one().total >= MAX_MEMBERS) {
            return reject(409, 'full', 'This room is full.')
          }
          const name = body.name ?? 'Guest'
          if (typeof name !== 'string' || !name.trim() || [...name.trim()].length > 80) {
            return reject(400, 'name', 'Enter a valid name.')
          }
          member = { id: randomId('mem'), name: name.trim(), spectator: body.spectator === true, token: randomId('resume') }
        }
        if (create || !body.resume) {
          this.sql.exec('INSERT INTO members VALUES (?, ?, ?, ?, ?)',
            member.id, member.token, member.name, Number(member.spectator), create ? null : now + TICKET_MS)
        } else {
          this.sql.exec('UPDATE members SET pending_until = ? WHERE id = ? AND pending_until IS NOT NULL',
            now + TICKET_MS, member.id)
        }
        const ticket = randomId('ticket')
        this.sql.exec('INSERT OR REPLACE INTO tickets VALUES (?, ?, ?, ?)', ticket, member.id, origin, now + TICKET_MS)
        return json({
          ok: true, code: room.state.room.code, roomId: room.state.room.roomId,
          memberId: member.id, token: member.token, ticket,
        }, create ? 201 : 200)
      })
    } catch (error) {
      if (error.code === 'invalid') return reject(400, error.code, error.message)
      throw error
    }
    if (room) await this.schedule(room)
    return response
  }

  async upgrade(ticket, origin) {
    if (!isId(ticket)) return reject(403, 'ticket', 'A single-use ticket is required.')
    const now = Date.now()
    const connection = this.ctx.storage.transactionSync(() => {
      const room = this.read()
      if (!room || room.expires <= now) return null
      const [member] = this.sql.exec(`
        SELECT m.* FROM tickets t JOIN members m ON m.id = t.member
        WHERE t.ticket = ? AND t.origin = ? AND t.expires > ?`, ticket, origin, now).toArray()
      if (!member) return null
      this.sql.exec('DELETE FROM tickets WHERE ticket = ?', ticket)
      if (member.pending_until != null) {
        room.state = joinLobby(room.state, {
          memberId: member.id, name: member.name, spectator: Boolean(member.spectator),
        })
        this.sql.exec('UPDATE members SET pending_until = NULL WHERE id = ?', member.id)
      } else {
        room.state = setMemberPresence(room.state, member.id, 'here')
      }
      if (member.id === room.state.room.hostMemberId) room.grace = null
      else if (room.state.members.some((m) => m.memberId === room.state.room.hostMemberId && m.presence === 'away')) {
        room.grace ??= now + this.grace
      }
      room.expires = now + this.ttl
      this.write(room)
      return { room, memberId: member.id }
    })
    if (!connection) return reject(403, 'ticket', 'Ticket expired or already used.')
    const { room, memberId } = connection
    for (const old of this.ctx.getWebSockets(memberId)) {
      old.serializeAttachment(null)
      close(old, 4003, 'Resumed on another connection.')
    }
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server, [memberId])
    server.serializeAttachment({ memberId, roomId: room.state.room.roomId, at: now, requests: 0 })
    this.broadcast(room.state)
    await this.schedule(room)
    return new Response(null, { status: 101, webSocket: client })
  }

  broadcast(state, events = [], sender, ack, includeState = true) {
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = socket.deserializeAttachment()
      if (attachment?.roomId !== state.room.roomId) continue
      const { memberId } = attachment
      const present = state.members.some((item) => item.memberId === memberId)
      if (!present && socket !== sender) continue
      send(socket, {
        view: present && includeState ? snapshotForMember(state, memberId) : undefined,
        events, ack: socket === sender ? ack : undefined,
      })
    }
  }

  async webSocketMessage(socket, message) {
    const info = socket.deserializeAttachment()
    if (!info) return close(socket, 4003, 'Session expired.')
    if (typeof message !== 'string' || byteSize(message) > MAX_COMMAND_BYTES) return close(socket, 1009, 'Invalid message size.')
    const now = Date.now()
    if (now - info.at >= 1000) { info.at = now; info.requests = 0 }
    if (++info.requests > 50) return close(socket, 1008, 'Too many requests.')
    socket.serializeAttachment(info)
    let command
    try { command = JSON.parse(message) } catch { return close(socket, 1007, 'Invalid JSON.') }
    if (!isRecord(command) || !isId(command.id)) return close(socket, 1007, 'Invalid command.')
    const room = this.read()
    if (!room || room.expires <= now || info.roomId !== room.state.room.roomId) return close(socket, 4001, 'Room expired.')
    const result = reduceLobby(room.state, command, { memberId: info.memberId, now })
    const ack = acknowledgement(command, result)
    if (!result.ok || result.duplicate) {
      send(socket, { ack, view: snapshotForMember(room.state, info.memberId) })
      return
    }
    if (result.ephemeral) {
      this.broadcast(result.state, result.events, socket, ack, false)
      return
    }
    room.state = result.state
    room.expires = now + this.ttl
    this.ctx.storage.transactionSync(() => {
      if (command.type === 'leave') this.sql.exec('DELETE FROM members WHERE id = ?', info.memberId)
      this.write(room)
    })
    this.broadcast(room.state, result.events, socket, ack)
    if (command.type === 'leave') {
      socket.serializeAttachment(null)
      close(socket, 4004, 'Left the table.')
    }
    await this.schedule(room)
  }

  async disconnected(socket) {
    const info = socket.deserializeAttachment()
    if (!info) return
    socket.serializeAttachment(null)
    const room = this.read()
    if (!room || room.state.room.roomId !== info.roomId
      || !room.state.members.some((item) => item.memberId === info.memberId)) return
    room.state = setMemberPresence(room.state, info.memberId, 'away')
    if (room.state.room.hostMemberId === info.memberId) room.grace = Date.now() + this.grace
    this.ctx.storage.transactionSync(() => this.write(room))
    this.broadcast(room.state)
    await this.schedule(room)
  }

  webSocketClose(socket) { return this.disconnected(socket) }
  webSocketError(socket) {
    close(socket, 1011, 'WebSocket error.')
    return this.disconnected(socket)
  }

  async alarm() {
    const now = Date.now()
    const room = this.read()
    if (!room) return
    if (room.expires <= now) {
      this.ctx.storage.transactionSync(() => this.expire())
      return
    }
    const before = room.state
    const events = []
    if (room.grace != null && room.grace <= now) {
      const promotion = promoteAfterGrace(room.state)
      room.state = promotion.state
      room.grace = null
      events.push(...promotion.events)
    }
    if (room.state.round?.lockAt && room.state.round.lockAt <= now) {
      const context = { memberId: room.state.room.hostMemberId, now }
      let result = reduceLobby(room.state, makeCommand(room.state, 'lockRound'), context)
      if (!result.ok) result = reduceLobby(room.state, makeCommand(room.state, 'cancelAutoLock'), context)
      room.state = result.state
      events.push(...result.events)
    }
    this.ctx.storage.transactionSync(() => {
      this.purge(now)
      this.write(room)
    })
    if (room.state !== before) this.broadcast(room.state, events)
    await this.schedule(room)
  }
}
