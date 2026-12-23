import { useEffect, useRef, useState } from 'react'
import { Smile, X } from 'lucide-react'
import { LIVE_EVENTS } from '../lib/lobby/contract.js'
import { buzz, playSound } from '../fx/index.js'
import { isReducedMotion } from '../fx/prefs.js'
import Stamp from '../ui/Stamp.jsx'

/** Reaction trays tuned to the moments each game actually produces. */
export const REACTION_SETS = Object.freeze({
  farkle: [
    { emoji: '🎲', label: 'Roll it' },
    { emoji: '🔥', label: 'Hot dice' },
    { emoji: '😬', label: 'Risky' },
    { emoji: '💀', label: 'Farkled' },
    { emoji: '🏦', label: 'Bank it' },
    { emoji: '👏', label: 'Nice' },
  ],
  'dutch-blitz': [
    { emoji: '⚡', label: 'Fast hands' },
    { emoji: '🏃', label: 'Go go go' },
    { emoji: '😤', label: 'So close' },
    { emoji: '🤯', label: 'No way' },
    { emoji: '🫠', label: 'Buried' },
    { emoji: '👏', label: 'Nice' },
  ],
  'three-thirteen': [
    { emoji: '🃏', label: 'Wild!' },
    { emoji: '👑', label: 'Kings round' },
    { emoji: '😏', label: 'Sneaky' },
    { emoji: '🙃', label: 'Ouch' },
    { emoji: '🤞', label: 'Come on' },
    { emoji: '👏', label: 'Nice' },
  ],
  yacht: [
    { emoji: '⛵', label: 'Yacht!' },
    { emoji: '🎯', label: 'Called it' },
    { emoji: '🤩', label: 'Big roll' },
    { emoji: '😩', label: 'Scratch' },
    { emoji: '🎲', label: 'Reroll' },
    { emoji: '👏', label: 'Nice' },
  ],
  custom: [
    { emoji: '👏', label: 'Nice' },
    { emoji: '🔥', label: 'On fire' },
    { emoji: '😂', label: 'Ha' },
    { emoji: '😮', label: 'Whoa' },
    { emoji: '💯', label: 'Perfect' },
    { emoji: '🙌', label: 'Yes' },
  ],
})

const CALL_COPY = {
  blitz: { label: 'BLITZ!', kind: 'slam' },
  out: { label: 'OUT!', kind: 'bank' },
}

const BUBBLE_MS = 2600
const STAMP_MS = 2200
const SEND_GAP_MS = 650
const MAX_BUBBLES = 14

let bubbleSeq = 0

/**
 * Floating reactions plus BLITZ!/OUT! call stamps for a live table. Pass
 * `showTray={false}` on displays (the TV view) that only watch.
 * Quiet tables keep reactions but drop sounds and collapse bubbles into a
 * small ticker; reduced motion swaps the float for a fade.
 */
export default function ReactionsOverlay({ lobby, gameId, showTray = true, quiet: quietProp }) {
  const [bubbles, setBubbles] = useState([])
  const [stamp, setStamp] = useState(null)
  const [trayOpen, setTrayOpen] = useState(false)
  const lastSent = useRef(0)
  const timers = useRef(new Set())
  const quiet = quietProp ?? Boolean(lobby?.room?.quiet)
  const quietRef = useRef(quiet)
  quietRef.current = quiet
  const set = REACTION_SETS[gameId ?? lobby?.room?.gameId] ?? REACTION_SETS.custom

  useEffect(() => {
    if (!lobby?.onEvent) return undefined
    const later = (fn, ms) => {
      const id = setTimeout(() => {
        timers.current.delete(id)
        fn()
      }, ms)
      timers.current.add(id)
    }
    const unsubscribe = lobby.onEvent((event) => {
      if (!event) return
      const payload = event.payload || {}
      if (event.type === LIVE_EVENTS.REACTION && payload.emoji) {
        bubbleSeq += 1
        const bubble = {
          id: `b${bubbleSeq}`,
          emoji: String(payload.emoji).slice(0, 8),
          name: payload.playerName || payload.name || null,
          x: 8 + Math.random() * 74,
          drift: Math.round((Math.random() - 0.5) * 60),
        }
        setBubbles((list) => [...list.slice(-(MAX_BUBBLES - 1)), bubble])
        if (!quietRef.current) playSound('tick')
        later(() => setBubbles((list) => list.filter((item) => item.id !== bubble.id)), BUBBLE_MS)
      } else if (event.type === LIVE_EVENTS.CALL) {
        const copy = CALL_COPY[payload.kind] ?? CALL_COPY.out
        const next = { id: `s${Date.now()}`, ...copy, name: payload.playerName || null }
        setStamp(next)
        buzz('slam')
        if (!quietRef.current) playSound('slam')
        later(() => setStamp((current) => (current?.id === next.id ? null : current)), STAMP_MS)
      }
    })
    const pending = timers.current
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe()
      for (const id of pending) clearTimeout(id)
      pending.clear()
    }
  }, [lobby?.onEvent])

  const send = (reaction) => {
    const now = Date.now()
    if (now - lastSent.current < SEND_GAP_MS) return
    lastSent.current = now
    buzz('tap')
    Promise.resolve(lobby?.actions?.react?.(reaction.emoji, reaction.label)).catch(() => {})
  }

  const still = isReducedMotion()

  return (
    <div className={`reactions-overlay${quiet ? ' quiet' : ''}${still ? ' still' : ''}`}>
      <div className="reaction-field" aria-hidden="true">
        {bubbles.map((bubble) => (
          <span
            key={bubble.id}
            className="reaction-bubble"
            style={{ '--x': `${bubble.x}%`, '--drift': `${bubble.drift}px`, '--life': `${BUBBLE_MS}ms` }}
          >
            <span className="reaction-emoji">{bubble.emoji}</span>
            {bubble.name && <span className="reaction-name">{bubble.name}</span>}
          </span>
        ))}
      </div>

      {stamp && (
        <div className="call-stamp" key={stamp.id}>
          <Stamp kind={stamp.kind} label={stamp.label} sublabel={stamp.name} />
        </div>
      )}

      {showTray && (
        <div className={`reaction-tray${trayOpen ? ' open' : ''}`}>
          {trayOpen && (
            <div className="reaction-options" role="group" aria-label="Send a reaction">
              {set.map((reaction) => (
                <button key={reaction.emoji} type="button" className="reaction-option" onClick={() => send(reaction)} aria-label={reaction.label} title={reaction.label}>
                  {reaction.emoji}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            className="reaction-toggle"
            onClick={() => { buzz('tap'); setTrayOpen((open) => !open) }}
            aria-label={trayOpen ? 'Close reactions' : 'Send a reaction'}
            aria-expanded={trayOpen}
          >
            {trayOpen ? <X size={20} aria-hidden="true" /> : <Smile size={21} aria-hidden="true" />}
          </button>
        </div>
      )}
    </div>
  )
}
