import { useEffect, useRef } from 'react'

/**
 * Ten-second Undo window. The draining bar is a pure CSS animation timed to
 * `durationMs`, so it stays in lockstep with the expiry timer below.
 */
export default function UndoToast({ message, onUndo, onExpire, durationMs = 10_000 }) {
  const expireRef = useRef(onExpire)
  expireRef.current = onExpire

  useEffect(() => {
    const timer = setTimeout(() => expireRef.current?.(), durationMs)
    return () => clearTimeout(timer)
  }, [durationMs])

  return (
    <div className="undo-toast" role="status" aria-live="polite" style={{ '--undo-ms': `${durationMs}ms` }}>
      <span className="undo-message">{message}</span>
      <button type="button" className="btn ghost undo-btn" onClick={onUndo}>Undo</button>
      <span className="undo-drain" aria-hidden="true" />
    </div>
  )
}
