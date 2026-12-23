import { createPeerTransport } from './peer.js'

export function createSupabaseTransport({ supabase, ...options } = {}) {
  if (!supabase?.channel) throw new Error('Supabase Realtime is not configured.')
  return createPeerTransport('supabase', ({ code, id, onMessage, onReconnect, onStatus, onPresence }) => {
    let active = true
    let subscribed = false
    const channel = supabase.channel('gs:v1:' + code, {
      config: { broadcast: { self: false, ack: true }, presence: { key: id, enabled: true } },
    })
    channel.on('broadcast', { event: 'lobby' }, ({ payload }) => onMessage(payload))
    channel.on('presence', { event: 'sync' }, () => {
      if (active) onPresence(new Set(Object.keys(channel.presenceState())))
    })
    const ready = new Promise((resolve, reject) => {
      channel.subscribe(async (status, error) => {
        if (!active) return
        if (status === 'SUBSCRIBED') {
          try {
            await channel.track({ id })
            if (!active) return
            if (subscribed) onReconnect()
            else {
              subscribed = true
              resolve()
            }
          } catch (failure) {
            if (!subscribed) reject(failure)
            else onStatus('reconnecting')
          }
        } else if (['TIMED_OUT', 'CHANNEL_ERROR', 'CLOSED'].includes(status)) {
          if (subscribed) onStatus('reconnecting')
          else reject(error ?? new Error('Could not connect to Supabase Realtime.'))
        }
      })
    })
    return {
      ready,
      async send(payload) {
        const status = await channel.send({ type: 'broadcast', event: 'lobby', payload })
        if (status !== 'ok') throw new Error('Supabase could not deliver the lobby message.')
      },
      async close() {
        active = false
        try { if (subscribed) await channel.untrack?.() } finally { await supabase.removeChannel(channel) }
      },
    }
  }, options)
}
