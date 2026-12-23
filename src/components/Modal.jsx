import { useEffect, useRef, useState } from 'react'
import { X } from '../ui/icons.js'

let openModals = 0
const DISMISS_DISTANCE = 110

/**
 * Bottom sheet on phones, centered card on wider screens. Escape, the close
 * button, a backdrop tap, or dragging the handle down all dismiss it.
 */
export default function Modal({ title, subtitle, onClose, children, footer, wide, className = '', headerExtra = null }) {
  const sheetRef = useRef(null)
  const dragRef = useRef(null)
  const [drag, setDrag] = useState(0)

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    openModals += 1
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      openModals = Math.max(0, openModals - 1)
      if (openModals === 0) document.body.style.overflow = ''
    }
  }, [onClose])

  // Move focus into the sheet on open and give it back on close.
  useEffect(() => {
    const previous = document.activeElement
    sheetRef.current?.focus?.({ preventScroll: true })
    return () => {
      if (previous && typeof previous.focus === 'function' && document.contains?.(previous)) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [])

  const startDrag = (e) => {
    if (e.button !== undefined && e.button !== 0) return
    dragRef.current = { y: e.clientY, id: e.pointerId }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  const moveDrag = (e) => {
    if (!dragRef.current) return
    setDrag(Math.max(0, e.clientY - dragRef.current.y))
  }
  const endDrag = () => {
    if (!dragRef.current) return
    dragRef.current = null
    if (drag > DISMISS_DISTANCE) onClose()
    else setDrag(0)
  }

  return (
    <div
      className={`modal-backdrop${drag ? ' dragging' : ''}`}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div
        ref={sheetRef}
        className={`modal${wide ? ' wide' : ''} ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        style={drag ? { transform: `translateY(${drag}px)`, transition: 'none' } : undefined}
      >
        <div
          className="sheet-grip"
          onPointerDown={startDrag}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          aria-hidden="true"
        >
          <span className="sheet-handle" />
        </div>
        <header className="modal-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p className="modal-sub">{subtitle}</p>}
          </div>
          {headerExtra}
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} aria-hidden="true" /></button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  )
}
