import { createPeerTransport } from './peer.js'

export function createLocalTransport(options = {}) {
  return createPeerTransport('local', ({ code, onMessage }) => {
    const Channel = options.BroadcastChannel ?? globalThis.BroadcastChannel
    if (!Channel) throw new Error('This browser does not support local multiplayer tabs.')
    const channel = new Channel('gs:v1:' + code)
    channel.onmessage = ({ data }) => onMessage(data)
    return {
      async send(frame) { channel.postMessage(frame) },
      close() {
        channel.onmessage = null
        channel.close()
      },
    }
  }, options)
}
