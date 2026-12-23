import { LOBBY_PROTOCOL_VERSION as v } from '../contract.js'
import { createAcknowledgements, errorResult, isNewerOrEqual } from '../protocol.js'

export function createWorkerTransport({
  workerUrl, fetch: request = globalThis.fetch, WebSocket: Socket = globalThis.WebSocket,
  timeoutMs = 10000, heartbeatMs = 20000, backoffMs = 500, maxBackoffMs = 15000,
} = {}) {
  if (!workerUrl || !Socket || !request) throw new Error('The lobby Worker is not configured.')
  const base = new URL(workerUrl)
  if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password
    || (base.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname))) {
    throw new Error('Use HTTPS for the lobby Worker, or HTTP on localhost.')
  }
  let params
  let handle
  let view
  let socket
  let controller
  let attempt = 0
  let generation = 0
  let closed = false
  let reconnect
  let timeout
  let heartbeat
  let finish
  const requests = createAcknowledgements(timeoutMs)

  function disconnect() {
    generation++
    clearTimeout(timeout)
    clearTimeout(reconnect)
    clearInterval(heartbeat)
    requests.clear()
    controller?.abort()
    if (socket) {
      socket.onmessage = socket.onclose = socket.onerror = null
      if (socket.readyState < 2) socket.close()
      socket = null
    }
  }

  function failure(error, terminal = false) {
    if (closed) return
    disconnect()
    if (terminal || (!view && !handle)) {
      params.onStatus('error', error.message)
      finish?.(errorResult(error))
      finish = null
      return
    }
    if (!view && attempt >= 3) {
      finish?.(errorResult(error))
      finish = null
      return
    }
    params.onStatus('reconnecting')
    const delay = Math.min(maxBackoffMs, backoffMs * (2 ** attempt++))
    reconnect = setTimeout(connectSocket, delay)
  }

  function receive(data) {
    if (data === 'pong') return
    let frame
    try { frame = JSON.parse(data) } catch { return }
    if (frame?.v !== v) return
    if (frame.type === 'error') {
      failure(new Error(frame.error || 'The table closed.'), true)
      return
    }
    if (frame.type !== 'update') return
    if (frame.view) {
      const next = frame.view
      if (next.room?.roomId !== handle.roomId || next.me?.memberId !== handle.memberId
        || !isNewerOrEqual(view?.room, next.room)) return
      clearTimeout(timeout)
      attempt = 0
      view = next
      params.onSnapshot(view)
      params.onStatus('live')
      finish?.({ ok: true, code: handle.code, room: view.room, memberId: handle.memberId })
      finish = null
    }
    for (const event of frame.events ?? []) params.onEvent(event)
    if (frame.ack) requests.settle(frame.ack.id, frame.ack)
  }

  async function connectSocket() {
    if (closed) return
    const current = ++generation
    controller = new AbortController()
    timeout = setTimeout(() => failure(new Error('The lobby Worker timed out.')), timeoutMs)
    const { options, code } = params
    const create = params.mode === 'create' && !handle
    const endpoint = create ? '/v1/rooms' : `/v1/rooms/${code}/join`
    const body = create ? { ...options, code } : {
      name: options.name, spectator: Boolean(options.spectator || options.role === 'spectator' || options.view === 'tv'),
      resume: handle,
    }
    try {
      const response = await request(new URL(endpoint, base).href, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        signal: controller.signal, credentials: 'omit', cache: 'no-store',
      })
      const data = await response.json()
      if (current !== generation || closed) return
      if (!response.ok || !data.ok) {
        const error = Object.assign(new Error(data.error || 'Could not open the table.'), { code: data.code })
        return failure(error, response.status >= 400 && response.status < 500 && response.status !== 429)
      }
      if (data.code !== code || !data.ticket || !data.memberId || !data.token || !data.roomId) {
        return failure(new Error('Invalid Worker response.'), true)
      }
      handle = { code, roomId: data.roomId, memberId: data.memberId, token: data.token }
      params.onResume(handle)
      params.onStatus('syncing')
      const wsUrl = new URL(`/v1/rooms/${code}/ws`, base)
      wsUrl.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:'
      wsUrl.searchParams.set('ticket', data.ticket)
      socket = new Socket(wsUrl.href)
      let lastMessage = Date.now()
      socket.onmessage = (event) => {
        if (current !== generation) return
        lastMessage = Date.now()
        receive(event.data)
      }
      socket.onerror = () => { if (current === generation) failure(new Error('WebSocket connection failed.')) }
      socket.onclose = (event) => {
        if (current === generation) failure(new Error(event.reason || 'Connection closed.'), [4001, 4003, 4004].includes(event.code))
      }
      heartbeat = setInterval(() => {
        if (Date.now() - lastMessage > heartbeatMs * 2.5) failure(new Error('Connection lost.'))
        else if (socket?.readyState === 1) socket.send('ping')
      }, heartbeatMs)
    } catch (error) {
      if (current === generation) failure(error)
    }
  }

  return {
    kind: 'worker',
    connect(config) {
      params = config
      handle = config.resume
      return new Promise((resolve) => {
        finish = resolve
        void connectSocket()
      })
    },
    async send(command) {
      if (!view || socket?.readyState !== 1) return { ok: false, error: 'The table is reconnecting.' }
      return requests.wait(command.id, () => socket.send(JSON.stringify(command)))
    },
    async close() {
      closed = true
      disconnect()
      finish?.({ ok: false, code: 'closed', error: 'Table closed.' })
      finish = null
    },
  }
}
