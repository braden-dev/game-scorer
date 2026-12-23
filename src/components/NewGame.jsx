import { useState } from 'react'
import { getGameDef, resolveGameConfig } from '../games/index.js'
import { GameGlyph } from '../ui/glyphs/index.jsx'
import { ArrowLeft, ChevronDown, ChevronUp, Dices, Play, Radio, X } from '../ui/icons.js'
import { navigate } from '../lib/router.js'
import { buzz, playSound } from '../fx/index.js'
import { filterPeople } from './People.jsx'
import { SettingsForm, Toggle } from './fields.jsx'
import PlayerChip from './PlayerChip.jsx'

export default function NewGame({ gameId, roster, onCancel, onStart, onAddToRoster, onRemoveFromRoster, onStartLive }) {
  const def = getGameDef(gameId)
  const [selected, setSelected] = useState([])
  const [name, setName] = useState('')
  const [settings, setSettings] = useState({ ...def.defaultSettings })
  const [showSettings, setShowSettings] = useState(() => Boolean(def.SetupPanel))
  const [live, setLive] = useState(false)

  const toggle = (personId) => {
    playSound('flick')
    buzz('tap')
    setSelected((prev) =>
      prev.includes(personId) ? prev.filter((x) => x !== personId) : [...prev, personId])
  }

  const addPerson = (e) => {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    const existing = filterPeople(roster).find((p) => p.name.trim().toLowerCase() === trimmed.toLowerCase())
    if (existing) {
      toggle(existing.id)
      setName('')
      return
    }
    createPerson(trimmed)
  }

  const createPerson = (personName) => {
    const person = onAddToRoster(personName)
    setSelected((prev) => [...prev, person.id])
    setName('')
  }

  const searchMatches = filterPeople(roster, name).filter((person) => !selected.includes(person.id))
  const exactMatch = searchMatches.find((person) => person.name.trim().toLowerCase() === name.trim().toLowerCase())
  const availableRoster = filterPeople(roster).filter((person) => !selected.includes(person.id))

  const move = (index, delta) => {
    setSelected((prev) => {
      const next = prev.slice()
      const target = index + delta
      if (target < 0 || target >= next.length) return prev
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  const players = selected.map((id) => roster.find((p) => p.id === id)).filter(Boolean)
  const enough = players.length >= def.minPlayers
  const tooMany = players.length > def.maxPlayers
  const liveMode = Boolean(onStartLive) && live
  const config = resolveGameConfig(def, settings)
  const title = def.SetupPanel ? config.displayName : def.name

  return (
    <div className="newgame" data-game={def.id}>
      <header className="view-head newgame-head">
        <button type="button" className="icon-btn" onClick={onCancel} aria-label="Back"><ArrowLeft size={20} aria-hidden="true" /></button>
        <span className="newgame-glyph" aria-hidden="true"><GameGlyph gameId={def.id} size={36} /></span>
        <div>
          <h1>New {title}</h1>
          <p className="view-sub">{def.tagline}</p>
        </div>
      </header>

      {def.id === 'farkle' && (
        <section className="panel" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Dices size={22} style={{ color: 'var(--accent)', flex: 'none' }} aria-hidden="true" />
            <div>
              <strong style={{ display: 'block', fontSize: 14.5 }}>No physical dice?</strong>
              <span className="muted" style={{ fontSize: 12.5 }}>Play Virtual 3D Farkle — live across phones, pass &amp; play, solo, or vs. bots.</span>
            </div>
          </div>
          <button type="button" className="chip active" onClick={() => navigate({ type: 'play', gameId: 'farkle' })}>
            Play Virtual 3D Farkle →
          </button>
        </section>
      )}

      <section className="panel">
        <h2 className="section-title">Who's playing? <small>{players.length ? `${players.length} seated · tap arrows to set turn order` : 'add people in turn order'}</small></h2>
        {players.length > 0 && (
          <ol className="turn-order">
            {players.map((p, i) => (
              <li key={p.id}>
                <span className="turn-num">{i + 1}</span>
                <PlayerChip player={p} index={i} size="sm" />
                <span className="turn-name">{p.name}</span>
                <span className="turn-actions">
                  <button type="button" className="icon-btn" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up"><ChevronUp size={17} aria-hidden="true" /></button>
                  <button type="button" className="icon-btn" onClick={() => move(i, 1)} disabled={i === players.length - 1} aria-label="Move down"><ChevronDown size={17} aria-hidden="true" /></button>
                  <button type="button" className="icon-btn" onClick={() => toggle(p.id)} aria-label="Remove"><X size={16} aria-hidden="true" /></button>
                </span>
              </li>
            ))}
          </ol>
        )}

        <form className="add-player" onSubmit={addPerson}>
          <input
            type="text"
            value={name}
            placeholder="Add a player…"
            onChange={(e) => setName(e.target.value)}
            maxLength={24}
          />
          <button type="submit" className="btn primary" disabled={!name.trim()}>Add</button>
        </form>

        {name.trim() && (
          <div className="person-search-results" aria-label="People search results">
            {searchMatches.map((person) => (
              <button key={person.id} type="button" className="person-search-result" onClick={() => { toggle(person.id); setName('') }}>
                Use existing <strong>{person.name}</strong>
              </button>
            ))}
            <button type="button" className="person-search-result create" onClick={() => createPerson(name.trim())}>
              Create new person “{name.trim()}”
            </button>
            {exactMatch && <p className="hint">Choose whether this is the existing person or a deliberately separate entry.</p>}
          </div>
        )}

        {availableRoster.length > 0 && (
          <>
            <p className="hint">Tap to add someone you've played with before:</p>
            <div className="roster">
              {availableRoster.map((p) => (
                <span key={p.id} className="roster-chip">
                  <button type="button" onClick={() => toggle(p.id)}>{p.name}</button>
                  <button
                    type="button"
                    className="roster-x"
                    onClick={() => onRemoveFromRoster(p.id)}
                    aria-label={`Forget ${p.name}`}
                  >✕</button>
                </span>
              ))}
            </div>
          </>
        )}

        {!enough && !liveMode && (
          <p className="warn">
            Needs at least {def.minPlayers} player{def.minPlayers === 1 ? '' : 's'}.
          </p>
        )}
        {tooMany && <p className="warn">{def.name} plays best with up to {def.maxPlayers} players — you have {players.length}.</p>}
      </section>

      {def.SetupPanel && (
        <section className="panel">
          <def.SetupPanel settings={settings} onChange={(next) => setSettings(next)} />
        </section>
      )}

      <section className="panel">
        <button type="button" className="disclosure" onClick={() => setShowSettings((s) => !s)} aria-expanded={showSettings}>
          <span>House rules</span>
          <span className="disclosure-arrow">{showSettings ? '▾' : '▸'}</span>
        </button>
        {showSettings && (
          <SettingsForm
            fields={def.settingsFields}
            settings={settings}
            onChange={(key, value) => setSettings((prev) => ({ ...prev, [key]: value }))}
          />
        )}
      </section>

      {onStartLive && (
        <section className={`panel live-toggle${live ? ' on' : ''}`}>
          <Toggle checked={live} onChange={(value) => { setLive(value); buzz('snap') }}>
            <Radio size={15} aria-hidden="true" /> Play live on everyone&rsquo;s phones
          </Toggle>
          <p className="hint">
            {live
              ? 'You host a live table: friends join with a code or QR and enter their own scores.'
              : 'Keep score on this phone, or turn this on to open a live table everyone can join.'}
          </p>
        </section>
      )}

      <div className="sticky-actions">
        <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>
        <button
          type="button"
          className="btn primary big"
          disabled={liveMode ? players.length < 1 : !enough}
          onClick={() => {
            playSound('bank')
            buzz('crown')
            if (liveMode) onStartLive(players, settings)
            else onStart(players, settings)
          }}
        >
          {liveMode ? <Radio size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}
          {liveMode ? 'Open live table' : 'Start game'}
        </button>
      </div>
    </div>
  )
}
