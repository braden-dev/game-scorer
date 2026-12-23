/**
 * Lazy-loaded Three.js 3D Dice Tray canvas component.
 * Automatically falls back cleanly if WebGL is unavailable or reduced motion is active.
 */

import { useEffect, useRef, useState } from 'react'
import { buzz, isReducedMotion, playSound, resolveTheme, getPrefs } from '../fx/index.js'

export default function DiceTray3D({
  faces = [],
  diceAvailable = 6,
  phase = 'ready',
  rollNumber = 0,
  selected = [],
  moment = null,
  disabled = false,
  compact = false,
  onToggleDie,
  onSwipeRoll,
  onRollSettled,
  onUnavailable,
}) {
  const wrapRef = useRef(null)
  const canvasRef = useRef(null)
  const ctrlRef = useRef(null)
  const pointerStartRef = useRef(null)
  const lastRollRef = useRef(0)
  const onSelectRef = useRef(onToggleDie)
  const onSwipeRef = useRef(onSwipeRoll)
  const onSettledRef = useRef(onRollSettled)
  const [ready, setReady] = useState(false)

  onSelectRef.current = onToggleDie
  onSwipeRef.current = onSwipeRoll
  onSettledRef.current = onRollSettled

  useEffect(() => {
    if (typeof globalThis.window === 'undefined' || isReducedMotion()) {
      onUnavailable?.()
      return undefined
    }
    const canvas = canvasRef.current
    const wrap = wrapRef.current
    if (!canvas || !wrap) return undefined

    let cancelled = false
    let observer = null

    import('./dice3dScene.js')
      .then(({ createDice3DController }) => {
        if (cancelled) return
        try {
          const ctrl = createDice3DController(canvas, {
            theme: resolveTheme(getPrefs().theme),
            onBounce: () => {
              playSound('clack')
              buzz('snap')
            },
            onRollSettled: () => onSettledRef.current?.(),
          })
          ctrlRef.current = ctrl
          const syncSize = () => {
            const rect = wrap.getBoundingClientRect()
            ctrl.resize(Math.max(240, rect.width), Math.max(170, rect.height))
          }
          syncSize()
          if (typeof ResizeObserver !== 'undefined') {
            observer = new ResizeObserver(syncSize)
            observer.observe(wrap)
          }
          if (faces.length > 0) {
            ctrl.syncFacesStatic(faces)
            ctrl.setSelectedIndices(selected)
          } else {
            ctrl.showIdleDice(diceAvailable)
          }
          setReady(true)
        } catch {
          onUnavailable?.()
        }
      })
      .catch(() => {
        if (!cancelled) onUnavailable?.()
      })

    return () => {
      cancelled = true
      observer?.disconnect()
      ctrlRef.current?.dispose()
      ctrlRef.current = null
    }
  }, [])

  // Trigger 3D physics roll whenever rollNumber increments with real rolled faces
  useEffect(() => {
    const ctrl = ctrlRef.current
    if (!ctrl || !ready) return
    if (rollNumber > 0 && rollNumber !== lastRollRef.current && faces.length > 0) {
      lastRollRef.current = rollNumber
      ctrl.rollToFaces(faces)
    } else if (phase === 'ready' && faces.length === 0) {
      lastRollRef.current = rollNumber
      ctrl.showIdleDice(diceAvailable)
    } else if (faces.length > 0 && rollNumber === lastRollRef.current) {
      ctrl.syncFacesStatic(faces)
    }
  }, [ready, rollNumber, faces, phase, diceAvailable])

  // Sync selected dice levitation & ember halos
  useEffect(() => {
    ctrlRef.current?.setSelectedIndices(selected)
  }, [ready, selected])

  // Trigger 3D FX moments (farkle shake/red dip, hot dice / bank sparks)
  useEffect(() => {
    if (!moment?.kind) return
    ctrlRef.current?.triggerMoment(moment.kind)
  }, [moment?.key])

  const handlePointerDown = (e) => {
    pointerStartRef.current = { x: e.clientX, y: e.clientY, t: Date.now() }
  }

  const handlePointerUp = (e) => {
    const start = pointerStartRef.current
    pointerStartRef.current = null
    if (!start || disabled) return

    const dx = e.clientX - start.x
    const dy = e.clientY - start.y
    const dist = Math.hypot(dx, dy)

    // Swipe upward on the tray to throw dice!
    if (dist > 42 && dy < -28 && phase === 'ready' && onSwipeRef.current) {
      onSwipeRef.current({ vx: dx * 0.02, vz: dy * 0.03 })
      return
    }

    // Tap directly on a 3D die to select/deselect it!
    if (dist < 18 && phase === 'rolled' && ctrlRef.current) {
      const hitIndex = ctrlRef.current.pickDieAtClientPoint(e.clientX, e.clientY)
      if (hitIndex >= 0) {
        onSelectRef.current?.(hitIndex)
      }
    }
  }

  return (
    <div
      ref={wrapRef}
      className={`vf-3d-stage${compact ? ' compact' : ''}${ready ? ' is-ready' : ''}`}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      role="region"
      aria-label="3D Dice Tray — tap any die to select it, or swipe up to roll"
    >
      <canvas ref={canvasRef} className="vf-3d-canvas" />
      {phase === 'ready' && ready && !disabled && (
        <span className="vf-3d-hint" aria-hidden="true">Swipe up or tap Roll</span>
      )}
      {phase === 'rolled' && ready && !disabled && (
        <span className="vf-3d-hint" aria-hidden="true">Tap 3D dice to keep</span>
      )}
    </div>
  )
}
