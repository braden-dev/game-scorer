import { useEffect, useRef, useState } from 'react'
import { buzz } from '../fx/index.js'

/**
 * Press-and-hold confirm for loud, irreversible table calls (BLITZ!, I'm out!).
 * A quick tap only primes it; holding for `holdMs` fires `onConfirm`.
 * Space/Enter hold works the same for keyboard users.
 */
export default function HoldButton({ onConfirm, holdMs = 400, className = '', disabled = false, children, label }) {
  const [holding, setHolding] = useState(false)
  const timer = useRef(null)

  const cancel = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    setHolding(false)
  }
  const start = () => {
    if (disabled || timer.current) return
    buzz('tap')
    setHolding(true)
    timer.current = setTimeout(() => {
      timer.current = null
      setHolding(false)
      buzz('slam')
      onConfirm?.()
    }, holdMs)
  }

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  return (
    <button
      type="button"
      className={`hold-btn${holding ? ' holding' : ''} ${className}`.trim()}
      style={{ '--hold-ms': `${holdMs}ms` }}
      disabled={disabled}
      aria-label={label}
      onPointerDown={(event) => { if (event.button === 0 || event.pointerType !== 'mouse') start() }}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) {
          event.preventDefault()
          start()
        }
      }}
      onKeyUp={(event) => { if (event.key === ' ' || event.key === 'Enter') cancel() }}
      onBlur={cancel}
    >
      <span className="hold-fill" aria-hidden="true" />
      <span className="hold-label">{children}</span>
      <span className="hold-hint" aria-hidden="true">{holding ? 'Keep holding…' : 'Hold'}</span>
    </button>
  )
}
