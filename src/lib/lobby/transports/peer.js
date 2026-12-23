import { randomId } from '../codes.js'
import { LOBBY_PROTOCOL_VERSION as v } from '../contract.js'
import {
  createLobbyState, joinLobby, reduceLobby, setMemberPresence, snapshotForMember,
} from '../reducer.js'
import {
  acknowledgement, createAcknowledgements, errorResult, isNewerOrEqual, makeCommand,
} from '../protocol.js'
import { createPeerChannel } from './channel.js'

/** The browser host is the only writer. Both shared-channel transports use this protocol. */
export function createPeerTransport(kind, openBus, {
  heartbeatMs = 5000, probeMs = kind === 'local' ? 100 : 1200, timeoutMs = 8000,
} = {}) {
  let bus
  let channel
  let params
  let authority
  let handle
  let view
  let host
  let closed = false
  let probing = false
  let lastBeacon = 0
  let lastJoin = 0
  let heartbeat
  let autoLock
  let probeTimer
  let joinTimer
  let retryProbe
  let resolveConnection
  let tail = Promise.resolve()
  const peers = new Map()
  const requests = createAcknowledgements(timeoutMs)

  function serial(work) {
    const result = tail.then(() => closed ? undefined : work())
    tail = result.catch(() => {})
    return result
  }

  function complete(result) {
    if (!resolveConnection) return
    clearTimeout(joinTimer)
    clearInterval(retryProbe)
    clearTimeout(probeTimer)
    probing = false
    resolveConnection(result)
    resolveConnection = null
  }

  function announce() {
    if (!authority) return
    const { roomId, rev, term } = authority.state.room
    return bus.send({ v, from: channel.id, type: 'beacon', roomId, rev, term })
  }

  function probe() {
    return bus.send({ v, from: channel.id, type: 'probe', creating: params.mode === 'create' && probing })
  }

  async function direct(to, data) {
    const frame = await channel.pack(to, data)
    if (!closed) await bus.send(frame)
  }

  function snapshot(next, resume) {
    if (closed || !isNewerOrEqual(view?.room, next.room)) return
    view = next
    if (resume) {
      handle = resume
      params.onResume(handle)
    }
    params.onSnapshot(view)
    params.onStatus('live')
    complete({ ok: true, code: view.room.code, room: view.room, memberId: view.me.memberId })
  }

  function saveAuthority() {
    clearTimeout(autoLock)
    const { state } = authority
    params.onCheckpoint({ ...authority, state: { ...state, turn: null } })
    const lockAt = state.round?.lockAt
    if (lockAt) {
      const cmd = makeCommand(state, 'lockRound')
      autoLock = setTimeout(() => {
        void serial(() => {
          if (authority?.state.round?.lockAt === lockAt) return apply(handle.memberId, cmd)
        })
      }, Math.max(0, lockAt - Date.now()))
    }
  }

  function rememberPeer(memberId, id) {
    peers.set(memberId, { id, seen: Date.now() })
  }

  function resumeFor(memberId) {
    const { state, tokens } = authority
    return { code: params.code, roomId: state.room.roomId, memberId, token: tokens[memberId] }
  }

  async function distribute({ events = [], actor, ack, includeState = true } = {}) {
    const { state } = authority
    const successor = state.room.hostMemberId
    const handingOver = successor !== handle.memberId
    const nextHost = handingOver ? peers.get(successor)?.id : null
    if (handingOver && !nextHost) throw new Error('The new host is no longer connected.')
    if (includeState && !handingOver) saveAuthority()

    const targets = [...peers].filter(([id]) => state.members.some((member) => member.memberId === id))
    const send = async ([id, peer]) => {
      const data = { type: 'update', events, ack: actor === id ? ack : undefined }
      if (includeState) data.view = snapshotForMember(state, id)
      if (actor === id && !ack) data.resume = resumeFor(id)
      if (handingOver) {
        data.host = nextHost
        if (id === successor) {
          data.authority = authority
          data.peers = targets.filter(([key]) => key !== id).map(([key, value]) => [key, value.id])
          if (state.members.some((member) => member.memberId === handle.memberId)) {
            data.peers.push([handle.memberId, channel.id])
          }
        }
      }
      await direct(peer.id, data)
    }
    if (handingOver) await send([successor, peers.get(successor)])
    const deliveries = targets.filter(([id]) => id !== successor).map(send)
    if (handingOver) {
      clearTimeout(autoLock)
      host = nextHost
      lastBeacon = Date.now()
      authority = null
      peers.clear()
      params.onCheckpoint(null)
    }
    if (includeState && state.members.some((member) => member.memberId === handle.memberId)) {
      snapshot(snapshotForMember(state, handle.memberId))
    }
    for (const event of events) params.onEvent(event)
    // A dropped recipient catches up from the next revision beacon.
    await Promise.allSettled(deliveries)
  }

  async function apply(actor, command) {
    const old = authority.state
    const result = reduceLobby(old, command, { memberId: actor, now: Date.now() })
    const ack = acknowledgement(command, result)
    const sender = peers.get(actor)
    if (!result.ok || result.duplicate) {
      if (sender) await direct(sender.id, { type: 'update', ack, view: snapshotForMember(old, actor) })
      return ack
    }
    authority.state = result.state
    if (command.type === 'leave') {
      delete authority.tokens[actor]
      peers.delete(actor)
      if (sender) await direct(sender.id, { type: 'update', ack }).catch(() => {})
    }
    try {
      await distribute({ actor, ack, events: result.events, includeState: !result.ephemeral })
    } catch (error) {
      if (authority) authority.state = old
      throw error
    }
    return ack
  }

  async function requestJoin(to) {
    lastJoin = Date.now()
    host = to
    const { name, spectator, role, view: requestedView } = params.options
    await direct(to, {
      type: 'join', resume: handle,
      name: name || 'Guest', spectator: Boolean(spectator || role === 'spectator' || requestedView === 'tv'),
    })
  }

  async function acceptJoin(from, request) {
    const { tokens, state } = authority
    const active = [...peers].find(([, peer]) => peer.id === from)
    let memberId = active?.[0]
    if (!memberId && request.resume) {
      const resume = request.resume
      if (resume.roomId !== state.room.roomId || !Object.hasOwn(tokens, resume.memberId)
        || !tokens[resume.memberId] || tokens[resume.memberId] !== resume.token
        || resume.memberId === state.room.hostMemberId) {
        return direct(from, { type: 'error', code: 'expired', error: 'This seat expired. Join again.' })
      }
      memberId = resume.memberId
    }
    if (memberId) authority.state = setMemberPresence(state, memberId, 'here')
    else {
      memberId = randomId('mem')
      authority.state = joinLobby(state, { memberId, name: request.name, spectator: request.spectator })
      tokens[memberId] = randomId('resume')
    }
    rememberPeer(memberId, from)
    await distribute({ actor: memberId })
  }

  async function receiveFromMember(from, data) {
    if (data.type === 'join') {
      try { await acceptJoin(from, data) } catch (error) {
        await direct(from, { ...errorResult(error), type: 'error' })
      }
      return
    }
    const found = [...peers].find(([, peer]) => peer.id === from)
    if (!found) return
    const [memberId, peer] = found
    peer.seen = Date.now()
    const old = authority.state
    authority.state = setMemberPresence(old, memberId, data.type === 'bye' ? 'away' : 'here')
    if (data.type === 'bye') peers.delete(memberId)
    if (authority.state !== old) await distribute()
    if (data.type === 'command') await apply(memberId, data.command)
    if (data.type === 'pulse' && data.rev !== authority.state.room.rev) {
      await direct(from, { type: 'update', view: snapshotForMember(authority.state, memberId) })
    }
  }

  async function receiveFromHost(data) {
    lastBeacon = Date.now()
    if (data.type === 'error') return complete({ ok: false, error: data.error, code: data.code })
    if (data.type !== 'update') return
    if (data.view && !isNewerOrEqual(view?.room, data.view.room)) return
    if (data.host) host = data.host
    if (data.authority && data.host === channel.id && data.authority.state.room.hostMemberId === handle?.memberId) {
      authority = data.authority
      peers.clear()
      for (const [memberId, id] of data.peers) rememberPeer(memberId, id)
      saveAuthority()
      await announce()
    }
    if (data.view) snapshot(data.view, data.resume)
    for (const event of data.events ?? []) params.onEvent(event)
    if (data.ack) requests.settle(data.ack.id, data.ack)
  }

  async function receive(frame) {
    if (frame?.v !== v || typeof frame.from !== 'string' || frame.from.length > 128 || frame.from === channel.id) return
    if (frame.type === 'probe') {
      if (authority) return announce()
      if (probing && frame.creating) {
        // Deterministic collision resolution when two creators probe at once.
        if (frame.from < channel.id) return complete({ ok: false, code: 'code_in_use', error: 'Room code in use.' })
        return bus.send({ v, from: channel.id, type: 'busy', to: frame.from })
      }
      return
    }
    if (frame.type === 'busy' && frame.to === channel.id && probing) {
      return complete({ ok: false, code: 'code_in_use', error: 'Room code in use.' })
    }
    if (frame.type === 'beacon') {
      if (authority) return
      if (probing) {
        if (params.mode === 'create') return complete({ ok: false, code: 'code_in_use', error: 'Room code in use.' })
        probing = false
        clearTimeout(probeTimer)
      }
      if (handle && handle.roomId !== frame.roomId) return complete({ ok: false, code: 'expired', error: 'This room expired.' })
      if (host && frame.from !== host && Date.now() - lastBeacon < heartbeatMs * 2) return
      if (view && !isNewerOrEqual(view.room, frame)) return
      lastBeacon = Date.now()
      if (host !== frame.from || !view) {
        if (host !== frame.from || Date.now() - lastJoin >= 500) await requestJoin(frame.from)
      } else {
        params.onStatus('live')
        if (frame.rev !== view.room.rev) await direct(host, { type: 'pulse', rev: view.room.rev })
      }
      return
    }
    if (frame.to !== channel.id || (!authority && frame.from !== host)) return
    const data = await channel.unpack(frame)
    if (authority) await receiveFromMember(frame.from, data)
    else await receiveFromHost(data)
  }

  async function tick() {
    if (authority) {
      const old = authority.state
      for (const [id, peer] of peers) {
        const elapsed = Date.now() - peer.seen
        if (elapsed > heartbeatMs * 2) {
          authority.state = setMemberPresence(authority.state, id, elapsed > heartbeatMs * 4 ? 'away' : 'idle')
        }
      }
      if (authority.state !== old) await distribute()
      await announce()
    } else if (host && view) {
      if (Date.now() - lastBeacon > heartbeatMs * 3) {
        params.onStatus('reconnecting')
        await probe()
      }
      await direct(host, { type: 'pulse', rev: view.room.rev })
    }
  }

  async function becomeHost() {
    probing = false
    if (params.mode === 'create') {
      const memberId = randomId('mem')
      const state = createLobbyState({
        ...params.options, code: params.code, hostMemberId: memberId, roomId: randomId('rm'),
        matchId: undefined, now: Date.now(),
      })
      authority = { state, tokens: { [memberId]: randomId('resume') } }
      handle = resumeFor(memberId)
    } else {
      authority = structuredClone(params.checkpoint)
      for (const member of authority.state.members) {
        if (member.memberId !== handle.memberId) authority.state = setMemberPresence(authority.state, member.memberId, 'away')
      }
    }
    host = channel.id
    saveAuthority()
    snapshot(snapshotForMember(authority.state, handle.memberId), handle)
    await announce()
  }

  return {
    kind,
    async connect(config) {
      params = config
      handle = params.resume
      channel = await createPeerChannel(kind)
      if (closed) throw new Error('Table closed.')
      const ready = new Promise((resolve) => { resolveConnection = resolve })
      const canRestore = handle && params.checkpoint?.state?.room.hostMemberId === handle.memberId
        && params.checkpoint?.tokens?.[handle.memberId] === handle.token
      probing = params.mode === 'create' || Boolean(canRestore)
      const fail = (error) => complete(errorResult(error))
      bus = openBus({
        code: params.code, id: channel.id,
        onMessage(frame) { void serial(() => receive(frame)).catch(() => {}) },
        onReconnect() {
          if (closed) return
          params.onStatus('syncing')
          void serial(() => authority ? distribute().then(announce) : host ? requestJoin(host) : probe()).catch(fail)
        },
        onStatus(status) { if (!closed) params.onStatus(status) },
        onPresence(online) {
          if (!authority || closed) return
          for (const peer of peers.values()) {
            if (!online.has(peer.id)) peer.seen = Math.min(peer.seen, Date.now() - heartbeatMs * 2)
          }
        },
      })
      joinTimer = setTimeout(() => complete({ ok: false, code: 'timeout', error: 'No host found. Check the code and try again.' }), timeoutMs)
      Promise.resolve(bus.ready).then(async () => {
        if (closed || !resolveConnection) return
        params.onStatus('syncing')
        // Realtime can deliver the host's snapshot before acknowledging the probe.
        heartbeat = setInterval(() => { void serial(tick).catch(() => params.onStatus('reconnecting')) }, heartbeatMs)
        await probe()
        if (closed || !resolveConnection) return
        if (probing) probeTimer = setTimeout(() => {
          void serial(() => probing && becomeHost()).catch(fail)
        }, probeMs)
        else retryProbe = setInterval(() => { void probe().catch(fail) }, Math.min(1000, heartbeatMs))
      }).catch(fail)
      return ready
    },
    async send(command) {
      if (closed || !view) return { ok: false, error: 'Join a table first.' }
      if (authority) return serial(() => apply(handle.memberId, command))
      return requests.wait(command.id, () => direct(host, { type: 'command', command }))
    },
    async close() {
      if (closed) return
      closed = true
      clearInterval(heartbeat)
      clearTimeout(autoLock)
      complete({ ok: false, code: 'closed', error: 'Table closed.' })
      requests.clear()
      if (!authority && host && bus) {
        try { await bus.send(await channel.pack(host, { type: 'bye' })) } catch { /* Heartbeat will time out. */ }
      }
      await bus?.close()
    },
  }
}
