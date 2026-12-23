import { useEffect, useRef, useSyncExternalStore } from 'react'
import { normalizeLobbyCode } from './contract.js'
import { createLobbySession } from './session.js'

export function useLobby(options = {}) {
  const ref = useRef(null)
  if (!ref.current) ref.current = createLobbySession(options)
  const session = ref.current
  session.setOptions(options)
  const view = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot)
  const code = normalizeLobbyCode(options.code ?? options.route?.code)
  const display = options.view ?? options.route?.view
  useEffect(() => () => { void session.destroy() }, [session])
  useEffect(() => {
    if (code && options.autoJoin !== false && (options.autoJoin || display === 'tv' || session.hasResume(code))) {
      void session.actions.joinRoom(code, { view: display })
    }
  }, [session, code, display, options.autoJoin])
  return view
}

export default useLobby
