import { useState } from 'react'
import { Keyboard, ListOrdered, Rows3 } from 'lucide-react'
import { ChevronLeft, ChevronRight } from '../ui/icons.js'
import { buzz, playSound } from '../fx/index.js'
import ScorePad from '../ui/ScorePad.jsx'
import Modal from './Modal.jsx'
import PlayerChip from './PlayerChip.jsx'
import { gameTokenColors } from './tokenColors.js'
import { Segmented } from './fields.jsx'

const MODE_KEY = 'gamescorer.sheetMode'
const PAD_KEY = 'gamescorer.scorePad'

function readPref(key, fallback) {
  try {
    const value = globalThis.localStorage?.getItem(key)
    return value === null || value === undefined ? fallback : value
  } catch {
    return fallback
  }
}

function writePref(key, value) {
  try {
    globalThis.localStorage?.setItem(key, value)
  } catch {
    // Preference only; ignore storage denial.
  }
}

const MODE_OPTIONS = [
  { value: 'one', label: 'One by one', icon: ListOrdered },
  { value: 'all', label: 'All players', icon: Rows3 },
]

export default function RoundSheet({ game, def, config, roundIndex, existing, seed, totals, onSave, onDelete, onClose, title, subtitle, saveLabel }) {
  const [entries, setEntries] = useState(() => {
    const initial = {}
    for (const p of game.players) {
      const prefill = existing?.entries?.[p.id] ?? seed?.[p.id]
      initial[p.id] = prefill ? { ...prefill } : def.blankEntry()
    }
    return initial
  })
  const [mode, setModeState] = useState(() => {
    const saved = readPref(MODE_KEY, null)
    if (saved === 'one' || saved === 'all') return saved
    return game.players.length >= 3 ? 'one' : 'all'
  })
  const [focus, setFocus] = useState(0)
  const [padOpen, setPadOpen] = useState(() => Boolean(def.scorePad) && readPref(PAD_KEY, '0') === '1')

  // Some games have rules that span the whole round — 3-13 allows only one
  // player to go out first — so the game gets a chance to reconcile the others.
  const setEntry = (playerId, entry) =>
    setEntries((prev) => {
      const next = { ...prev, [playerId]: entry }
      return def.normalizeEntries ? def.normalizeEntries(next, playerId, game.players) : next
    })

  const setMode = (value) => {
    setModeState(value)
    writePref(MODE_KEY, value)
    buzz('snap')
  }
  const togglePad = () => {
    setPadOpen((open) => {
      writePref(PAD_KEY, open ? '0' : '1')
      return !open
    })
  }

  const noun = (config?.roundNoun ?? def.roundNoun).toLowerCase()
  const tokenColors = gameTokenColors(game.players)
  const isEdit = Boolean(existing)
  const warning = def.roundWarning?.(entries, game.players, game.settings)
  const blank = JSON.stringify(def.blankEntry())
  const isFilled = (playerId) => JSON.stringify(entries[playerId]) !== blank
  const count = game.players.length
  const current = Math.min(focus, count - 1)
  const currentPlayer = game.players[current]
  const last = current === count - 1
  const pad = def.scorePad

  const go = (index) => {
    const next = Math.max(0, Math.min(count - 1, index))
    if (next !== current) {
      playSound('flick')
      buzz('tap')
    }
    setFocus(next)
  }

  const padValue = pad && currentPlayer ? String(entries[currentPlayer.id]?.[pad.field] ?? '') : ''
  const padChange = (value) => {
    if (!pad || !currentPlayer) return
    const entry = entries[currentPlayer.id]
    setEntry(currentPlayer.id, pad.apply ? pad.apply(entry, value) : { ...entry, [pad.field]: value })
  }

  const renderEntry = (player, i, { focused = false } = {}) => (
    <div
      className={`round-entry${focused ? ' focused' : ''}${isFilled(player.id) ? ' filled' : ''}`}
      key={player.id}
      onFocusCapture={mode === 'all' ? () => setFocus(i) : undefined}
    >
      <div className="round-entry-head">
        <PlayerChip player={player} index={i} size={mode === 'one' ? 'md' : 'sm'} takenColors={tokenColors[player.id]?.taken} />
        <span className="round-entry-name">{player.name}</span>
        <span className="round-entry-total">
          {totals[player.id]?.total?.toLocaleString() ?? 0}
          <small> total</small>
        </span>
      </div>
      <def.EntryFields
        entry={entries[player.id]}
        setEntry={(e) => setEntry(player.id, e)}
        settings={game.settings}
        totals={totals}
        player={player}
        roundIndex={roundIndex}
      />
    </div>
  )

  return (
    <Modal
      wide
      className="round-sheet"
      title={title ?? def.roundTitle(roundIndex, game.settings)}
      subtitle={subtitle ?? (isEdit ? 'Editing a saved round' : `Enter every player's score for this ${noun}`)}
      onClose={onClose}
      headerExtra={pad ? (
        <button
          type="button"
          className={`icon-btn${padOpen ? ' active' : ''}`}
          onClick={togglePad}
          aria-pressed={padOpen}
          aria-label={padOpen ? 'Hide score keypad' : 'Show score keypad'}
        >
          <Keyboard size={18} aria-hidden="true" />
        </button>
      ) : null}
      footer={
        <>
          {isEdit && onDelete && (
            <button type="button" className="btn danger-ghost" onClick={onDelete}>
              Delete {noun}
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" onClick={() => onSave(entries)}>
            {saveLabel ?? (isEdit ? 'Save changes' : `Save ${noun}`)}
          </button>
        </>
      }
    >
      {count > 1 && (
        <Segmented className="sheet-mode" label="Entry layout" value={mode} options={MODE_OPTIONS} onChange={setMode} size="sm" />
      )}

      {mode === 'one' && count > 1 ? (
        <div className="one-by-one">
          <div className="pager-dots" role="tablist" aria-label="Players">
            {game.players.map((player, i) => (
              <button
                key={player.id}
                type="button"
                role="tab"
                aria-selected={i === current}
                aria-label={`${player.name}${isFilled(player.id) ? ' (entered)' : ''}`}
                className={`pager-dot${i === current ? ' current' : ''}${isFilled(player.id) ? ' done' : ''}`}
                onClick={() => go(i)}
              />
            ))}
            <span className="pager-count">{current + 1} / {count}</span>
          </div>
          <div className="pager-card" key={currentPlayer.id}>
            {renderEntry(currentPlayer, current, { focused: true })}
          </div>
          <div className="pager-nav">
            <button type="button" className="btn ghost" onClick={() => go(current - 1)} disabled={current === 0}>
              <ChevronLeft size={18} aria-hidden="true" /> {current > 0 ? game.players[current - 1].name : 'Prev'}
            </button>
            {last ? (
              <button type="button" className="btn primary" onClick={() => onSave(entries)}>
                {saveLabel ?? (isEdit ? 'Save changes' : `Save ${noun}`)}
              </button>
            ) : (
              <button type="button" className="btn" onClick={() => go(current + 1)}>
                {game.players[current + 1].name} <ChevronRight size={18} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="round-entries">
          {game.players.map((player, i) => renderEntry(player, i, { focused: padOpen && i === current }))}
        </div>
      )}

      {pad && padOpen && currentPlayer && (
        <div className="pad-drawer" aria-label={`Keypad for ${currentPlayer.name}`}>
          <p className="pad-for">Typing for <strong>{currentPlayer.name}</strong></p>
          <ScorePad
            value={padValue}
            onChange={padChange}
            allowNegative={Boolean(pad.allowNegative?.(game.settings))}
            quickAdds={pad.quickAdds ?? []}
            onDone={mode === 'one' && !last ? () => go(current + 1) : null}
            doneLabel={!last ? `Next · ${game.players[current + 1]?.name ?? ''}` : 'Done'}
          />
        </div>
      )}

      {warning && <p className="round-warning">{warning}</p>}
    </Modal>
  )
}
