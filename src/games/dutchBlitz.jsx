import { useEffect, useState } from 'react'
import { num } from '../lib/util.js'
import { NumberField } from '../components/fields.jsx'
import { buzz, playSound } from '../fx/index.js'
import Odometer from '../ui/Odometer.jsx'

const BLITZ_PILE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
const DECK_KEY = 'gamescorer.blitzDecks'
export const DECK_COLORS = Object.freeze([
  { id: 'red', label: 'Red', color: '#D9483B' },
  { id: 'blue', label: 'Blue', color: '#3F7FD9' },
  { id: 'green', label: 'Green', color: '#3E9E5C' },
  { id: 'yellow', label: 'Yellow', color: '#E5B52C' },
])

/*
 * Device-local memory of which deck colour each person plays with. People
 * tend to grab the same deck every night, so it carries across games without
 * touching the shared scorebook.
 */
const deckListeners = new Set()
function readDecks() {
  try {
    const parsed = JSON.parse(globalThis.localStorage?.getItem(DECK_KEY) || '{}')
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}
export function getDeckColor(personId) {
  const id = readDecks()[personId]
  return DECK_COLORS.find((deck) => deck.id === id) || null
}
function setDeckColor(personId, deckId) {
  const decks = readDecks()
  if (deckId) decks[personId] = deckId
  else delete decks[personId]
  try {
    globalThis.localStorage?.setItem(DECK_KEY, JSON.stringify(decks))
  } catch {
    // Ignore storage denial for a cosmetic preference.
  }
  for (const listener of deckListeners) listener()
}
function useDeckColor(personId) {
  const [deck, setDeck] = useState(() => getDeckColor(personId))
  useEffect(() => {
    const listener = () => setDeck(getDeckColor(personId))
    deckListeners.add(listener)
    return () => { deckListeners.delete(listener) }
  }, [personId])
  return deck
}

function DeckPicker({ personId }) {
  const deck = useDeckColor(personId)
  return (
    <div className="deck-picker" role="radiogroup" aria-label="Deck colour">
      {DECK_COLORS.map((option) => (
        <button
          key={option.id}
          type="button"
          role="radio"
          aria-checked={deck?.id === option.id}
          aria-label={`${option.label} deck`}
          className={`deck-swatch${deck?.id === option.id ? ' selected' : ''}`}
          style={{ '--deck': option.color }}
          onClick={() => setDeckColor(personId, deck?.id === option.id ? null : option.id)}
        />
      ))}
    </div>
  )
}

/** Full-screen tap counter: every tap anywhere is one card into the Dutch piles. */
function PileCounter({ start, playerName, onDone, onCancel }) {
  const [count, setCount] = useState(start)
  const [pulse, setPulse] = useState(0)
  useEffect(() => {
    // Capture phase so Escape closes only the counter, not the round sheet behind it.
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onCancel()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onCancel])

  const tap = () => {
    setCount((n) => n + 1)
    setPulse((n) => n + 1)
    playSound('flick')
    buzz('card')
  }

  return (
    <div className="pile-counter" role="dialog" aria-modal="true" aria-label={`Count ${playerName}'s Dutch pile cards`}>
      <button type="button" className="pile-counter-surface" onClick={tap} aria-label="Count one card">
        <span className="pile-counter-who">{playerName}</span>
        <span className="pile-counter-value" key={pulse}>{count}</span>
        <span className="pile-counter-hint">Tap anywhere for each card</span>
      </button>
      <div className="pile-counter-actions">
        <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>
        <button type="button" className="btn" onClick={() => setCount((n) => Math.max(0, n - 1))} disabled={count === 0}>−1</button>
        <button type="button" className="btn primary big" onClick={() => { playSound('ting'); onDone(count) }}>Use {count}</button>
      </div>
    </div>
  )
}

function EntryFields({ entry, setEntry, settings, player }) {
  const [counting, setCounting] = useState(false)
  const dutch = num(entry.dutch)
  const blitz = num(entry.blitz)
  const score = dutch - settings.blitzPenalty * blitz
  const blitzKnown = entry.blitz !== '' && entry.blitz !== undefined

  const setDutch = (next) => {
    const clamped = Math.max(0, next)
    setEntry({ ...entry, dutch: String(clamped) })
  }
  const bumpDutch = (delta) => {
    playSound(delta > 0 ? 'clack' : 'flick')
    buzz('tap')
    setDutch(dutch + delta)
  }
  const setBlitzPile = (cards) => {
    if (cards === 0) {
      playSound('slam')
      buzz('slam')
      setEntry({ ...entry, blitz: '0', blitzed: true })
    } else {
      playSound('tick')
      buzz('snap')
      setEntry({ ...entry, blitz: String(cards), blitzed: false })
    }
  }

  return (
    <div className="entry-fields blitz-entry">
      {player?.id && <DeckPicker personId={player.id} />}

      <div className="blitz-dutch">
        <span className="blitz-label">Dutch pile cards <small>+1 each</small></span>
        <div className="blitz-counter">
          <button type="button" className="blitz-minus" onClick={() => bumpDutch(-1)} disabled={dutch <= 0} aria-label="Minus one card">−1</button>
          <button type="button" className="blitz-plus" onClick={() => bumpDutch(1)} aria-label="Plus one card">
            <Odometer value={dutch} format="plain" className="blitz-plus-value" />
            <span className="blitz-plus-hint">+1</span>
          </button>
          <button type="button" className="chip blitz-five" onClick={() => bumpDutch(5)}>+5</button>
        </div>
        <div className="entry-main wrap">
          <NumberField
            value={entry.dutch}
            onChange={(v) => setEntry({ ...entry, dutch: v })}
            suffix="cards"
            ariaLabel="Dutch pile cards"
          />
          <button type="button" className="chip" onClick={() => setCounting(true)}>Count my pile</button>
        </div>
      </div>

      <div className="blitz-pile">
        <span className="blitz-label">
          Blitz pile left <small>−{settings.blitzPenalty} each</small>
        </span>
        <div className="blitz-rail" role="radiogroup" aria-label="Cards left in Blitz pile">
          {BLITZ_PILE.map((cards) => (
            <button
              key={cards}
              type="button"
              role="radio"
              aria-checked={blitzKnown && blitz === cards}
              className={`blitz-seg${blitzKnown && blitz === cards ? ' selected' : ''}${cards === 0 ? ' zero' : ''}`}
              onClick={() => setBlitzPile(cards)}
            >
              {cards === 0 ? '⚡0' : cards}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`chip blitz-call${entry.blitzed ? ' active' : ''}`}
          onClick={() =>
            entry.blitzed
              ? setEntry({ ...entry, blitzed: false })
              : setBlitzPile(0)
          }
          title="Called Blitz — emptied their Blitz pile"
        >
          ⚡ Blitz!
        </button>
      </div>

      <p className={`entry-note blitz-formula${score >= 0 ? ' good' : ' bad'}`}>
        <span>{dutch}</span>
        <span className="op">−</span>
        <span>({settings.blitzPenalty} × {blitz})</span>
        <span className="op">=</span>
        <strong><Odometer value={score} signed format="plain" /></strong>
        <span className="muted">this round</span>
      </p>

      {counting && (
        <PileCounter
          start={dutch}
          playerName={player?.name || 'Player'}
          onCancel={() => setCounting(false)}
          onDone={(count) => {
            setDutch(count)
            setCounting(false)
          }}
        />
      )}
    </div>
  )
}

function Rules({ settings }) {
  return (
    <div className="rules">
      <h4>How to play</h4>
      <p>
        Everyone plays at once, no turns. Each player has their own 40-card deck in one of four colours: a{' '}
        <strong>Blitz pile</strong> of 10 cards, three <strong>Post piles</strong>, and a Wood pile in hand.
        Race to play cards to the shared <strong>Dutch piles</strong> in the middle — those start with a 1 of any
        colour and build up to 10 in the same colour.
      </p>
      <p>
        Post piles build down in alternating colours (Dutch Blitz colours alternate boy/girl), and you flip your
        Wood pile three cards at a time. The round ends the instant someone empties their Blitz pile and shouts{' '}
        <strong>“Blitz!”</strong>
      </p>
      <h4>Scoring</h4>
      <ul>
        <li>Every card you played into a Dutch pile: <strong>+1</strong></li>
        <li>Every card left in your Blitz pile: <strong>−{settings.blitzPenalty}</strong></li>
      </ul>
      <p>Sort the middle piles by colour to count each player's contribution — the Count my pile button turns the phone into a tap counter.</p>
      <h4>Winning</h4>
      <p>Keep playing rounds until someone reaches {settings.target} points. Highest score wins.</p>
    </div>
  )
}

export default {
  id: 'dutch-blitz',
  name: 'Dutch Blitz',
  tagline: 'A vonderful goot game — fast and loud',
  icon: '⚡',
  accent: '#E9B52F',
  minPlayers: 2,
  maxPlayers: 4,
  betterIs: 'high',
  roundNoun: 'Round',
  roundTitle: (i) => `Round ${i + 1}`,
  maxRounds: () => null,
  defaultSettings: {
    target: 75,
    blitzPenalty: 2,
  },
  settingsFields: [
    { key: 'target', label: 'Target score', type: 'number', min: 10, step: 5 },
    { key: 'blitzPenalty', label: 'Penalty per Blitz card left', type: 'number', min: 0, step: 1 },
  ],
  blankEntry: () => ({ dutch: '', blitz: '', blitzed: false }),
  entryScore: (entry, settings) => num(entry.dutch) - settings.blitzPenalty * num(entry.blitz),
  entrySummary: (entry, settings) => {
    const s = num(entry.dutch) - settings.blitzPenalty * num(entry.blitz)
    return `${s > 0 ? '+' : ''}${s}${entry.blitzed ? ' ⚡' : ''}`
  },
  scorePad: { field: 'dutch', allowNegative: () => false, quickAdds: [1, 5, 10] },
  EntryFields,
  Rules,

  computeTotals(game) {
    const totals = {}
    for (const p of game.players) totals[p.id] = { total: 0, blitzes: 0 }
    for (const round of game.rounds) {
      for (const p of game.players) {
        const entry = round.entries[p.id]
        if (!entry) continue
        totals[p.id].total += num(entry.dutch) - game.settings.blitzPenalty * num(entry.blitz)
        if (entry.blitzed) totals[p.id].blitzes += 1
      }
    }
    for (const p of game.players) {
      const b = totals[p.id].blitzes
      totals[p.id].note = b ? `${b} blitz${b > 1 ? 'es' : ''}` : null
    }
    return totals
  },

  checkStatus(game, totals) {
    const leaders = game.players
      .map((p) => ({ id: p.id, total: totals[p.id].total }))
      .sort((a, b) => b.total - a.total)
    const top = leaders[0]
    if (game.rounds.length > 0 && top && top.total >= game.settings.target) {
      return { finished: true, winnerId: top.id }
    }
    return { finished: false, winnerId: null }
  },
}
