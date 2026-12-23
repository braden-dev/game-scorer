import { useEffect, useRef, useState } from 'react'
import { GAMES, getGameDef } from '../games/index.js'
import { defaultTransportKind, useLobby } from '../lib/lobby/index.js'
import { hrefForRoute, navigate } from '../lib/router.js'
import { buzz, playSound } from '../fx/index.js'
import { GameGlyph } from '../ui/glyphs/index.jsx'
import { ArrowLeft, Dices, Plus, Radio, Users } from '../ui/icons.js'
import PlayerChip from '../components/PlayerChip.jsx'
import { filterPeople } from '../components/People.jsx'
import JoinTableModal from './JoinTableModal.jsx'
import LiveTableShell from './LiveTableShell.jsx'

export default function LobbyBoundary({
  route,
  roster = [],
  crews = [],
  pendingCreate = null,
  onClearPendingCreate,
  onPublishGame,
  onAddPerson,
  onExit,
}) {
  const lobby = useLobby({
    route,
    autoJoin: Boolean(route?.code),
    onPublishGame,
  })
  const [selectedGameId, setSelectedGameId] = useState(pendingCreate?.gameId || 'farkle')
  const [virtualDice, setVirtualDice] = useState(Boolean(pendingCreate?.virtualDice))
  const [piggyback, setPiggyback] = useState(pendingCreate?.piggyback !== false)
  const [hostName, setHostName] = useState('')
  const [selectedIds, setSelectedIds] = useState([])
  const [localDemo, setLocalDemo] = useState(() => defaultTransportKind() === 'local')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState(null)
  const [joinOpen, setJoinOpen] = useState(false)
  const pendingFiredRef = useRef(false)

  const launchRoom = async (spec) => {
    setCreating(true)
    setCreateError(null)
    try {
      const def = getGameDef(spec.gameId) || GAMES[0]
      const players = Array.isArray(spec.players) && spec.players.length > 0
        ? spec.players
        : [{ id: spec.hostPersonId || `p_host_${Date.now().toString(36)}`, name: spec.hostName || 'Host' }]
      const host = players[0]
      const result = await lobby.actions.createRoom({
        gameId: def.id,
        settings: spec.settings ?? { ...def.defaultSettings },
        virtualDice: def.id === 'farkle' ? Boolean(spec.virtualDice) : false,
        piggyback: spec.piggyback !== false,
        players,
        hostPersonId: host.id,
        hostName: host.name,
        transportKind: spec.transportKind ?? (localDemo ? 'local' : undefined),
        publishToScorebook: spec.transportKind === 'local' ? false : (spec.publishToScorebook ?? !localDemo),
      })
      if (result?.ok === false) {
        setCreateError(result.error || 'Could not open a live table right now.')
        return
      }
      const code = result?.code || lobby.room?.code
      if (code) {
        playSound('knock')
        buzz('tap')
        navigate({ type: 'lobby', code })
      }
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Could not open a live table right now.')
    } finally {
      setCreating(false)
    }
  }

  useEffect(() => {
    if (!pendingCreate || pendingFiredRef.current) return
    pendingFiredRef.current = true
    const spec = pendingCreate
    onClearPendingCreate?.()
    void launchRoom(spec)
  }, [pendingCreate])

  const activeCode = lobby.room?.code || route?.code
  if (activeCode || lobby.room) {
    const origin = typeof globalThis.window !== 'undefined' ? globalThis.window.location?.origin : ''
    const shareUrl = activeCode
      ? hrefForRoute({ type: 'lobby', code: activeCode }, { origin: origin || undefined })
      : undefined
    const localOnly = lobby.transportKind === 'local'
    return (
      <LiveTableShell
        lobby={lobby}
        roster={roster}
        view={route?.view}
        shareUrl={shareUrl}
        onAddPerson={localOnly
          ? (name) => ({ id: `p_demo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`, name })
          : onAddPerson}
        onExit={async () => {
          try { await lobby.actions.leave() } catch {}
          onExit?.()
        }}
      />
    )
  }

  const activeRoster = filterPeople(roster)
  const togglePerson = (personId) => {
    setSelectedIds((prev) => (prev.includes(personId) ? prev.filter((id) => id !== personId) : [...prev, personId]))
  }

  const handleOpenTable = (e) => {
    e.preventDefault()
    const picked = selectedIds
      .map((id) => activeRoster.find((p) => p.id === id))
      .filter(Boolean)
    let players = picked
    const trimmed = hostName.trim()
    if (trimmed) {
      const existing = activeRoster.find((p) => p.name.trim().toLowerCase() === trimmed.toLowerCase())
      const host = localDemo
        ? { id: `p_demo_${Date.now().toString(36)}`, name: trimmed }
        : (existing || onAddPerson?.(trimmed) || { id: `p_host_${Date.now().toString(36)}`, name: trimmed })
      if (!players.some((p) => p.id === host.id)) players = [host, ...players]
    } else if (players.length === 0) {
      players = [{ id: `p_host_${Date.now().toString(36)}`, name: 'Host' }]
    }
    void launchRoom({
      gameId: selectedGameId,
      virtualDice: selectedGameId === 'farkle' && virtualDice,
      piggyback,
      players,
      transportKind: localDemo ? 'local' : undefined,
      publishToScorebook: !localDemo,
    })
  }

  const defaultKind = defaultTransportKind()

  return (
    <main className="live-page live-setup view-page">
      <header className="view-head">
        <button type="button" className="icon-btn" onClick={onExit} aria-label="Back to home">
          <ArrowLeft size={20} aria-hidden="true" />
        </button>
        <div>
          <h1>Open a live table</h1>
          <p className="view-sub">Share a code or QR so everyone scores together from their own phone.</p>
        </div>
      </header>

      <form className="panel" onSubmit={handleOpenTable}>
        <h2 className="section-title" style={{ marginTop: 0 }}>1. Pick a game</h2>
        <div className="game-picker">
          {GAMES.map((g) => (
            <button
              key={g.id}
              type="button"
              className={`game-tile${selectedGameId === g.id ? ' selected' : ''}`}
              data-game={g.id}
              aria-pressed={selectedGameId === g.id}
              onClick={() => { playSound('flick'); buzz('tap'); setSelectedGameId(g.id) }}
              style={selectedGameId === g.id ? { borderColor: 'var(--accent)', boxShadow: '0 0 0 2px color-mix(in srgb, var(--accent) 45%, transparent)' } : undefined}
            >
              <span className="tile-icon"><GameGlyph gameId={g.id} size={30} /></span>
              <span className="tile-name">{g.name}</span>
              <span className="tile-tag">{g.tagline}</span>
            </button>
          ))}
        </div>

        {selectedGameId === 'farkle' && (
          <>
            <h2 className="section-title">Dice mode</h2>
            <div className="filter-chips" role="radiogroup" aria-label="Farkle dice mode">
              <button
                type="button"
                className={`chip${virtualDice ? ' active' : ''}`}
                onClick={() => { playSound('flick'); buzz('tap'); setVirtualDice(true) }}
              >
                <Dices size={15} aria-hidden="true" /> Virtual 3D Dice (on phones)
              </button>
              <button
                type="button"
                className={`chip${!virtualDice ? ' active' : ''}`}
                onClick={() => { playSound('flick'); buzz('tap'); setVirtualDice(false) }}
              >
                Physical dice (scorekeeper)
              </button>
            </div>
            <p className="hint">
              {virtualDice
                ? 'Everyone sees and rolls the same 3D dice live from their own phone (with optional piggybacking).'
                : 'Roll real dice on your table and enter scores together from everyone’s phones.'}
            </p>
          </>
        )}

        <h2 className="section-title">2. Your name &amp; optional seats</h2>
        <div className="add-player" style={{ marginTop: 0 }}>
          <input
            type="text"
            value={hostName}
            onChange={(e) => setHostName(e.target.value)}
            placeholder="Your name (or tap someone below)…"
            maxLength={24}
          />
        </div>

        {crews.length > 0 && (
          <div className="crew-quickbar" aria-label="Saved crews" style={{ marginBottom: 10 }}>
            {crews.map((crew) => {
              const members = (crew.memberIds || []).filter((id) => activeRoster.some((p) => p.id === id))
              if (!members.length) return null
              return (
                <button
                  key={crew.id}
                  type="button"
                  className="crew-pill"
                  onClick={() => { buzz('snap'); setSelectedIds(members) }}
                >
                  <Users size={13} aria-hidden="true" />
                  <span>{crew.name}</span>
                  <small>{members.length}</small>
                </button>
              )
            })}
          </div>
        )}

        {activeRoster.length > 0 && (
          <>
            <p className="hint">Tap players already at the table (friends can also add themselves after joining):</p>
            <div className="roster">
              {activeRoster.slice(0, 12).map((person, index) => {
                const picked = selectedIds.includes(person.id)
                return (
                  <button
                    key={person.id}
                    type="button"
                    className={`chip${picked ? ' active' : ''}`}
                    onClick={() => togglePerson(person.id)}
                  >
                    <PlayerChip player={person} index={index} size="sm" />
                    {person.name}
                  </button>
                )
              })}
            </div>
          </>
        )}

        <h2 className="section-title">3. Connection mode</h2>
        <div className="filter-chips" role="radiogroup" aria-label="Live table connection mode">
          {defaultKind !== 'local' && (
            <button
              type="button"
              className={`chip${!localDemo ? ' active' : ''}`}
              onClick={() => setLocalDemo(false)}
            >
              <Radio size={15} aria-hidden="true" /> {defaultKind === 'worker' ? 'Edge room (Cloudflare)' : 'Live cloud (Phones)'}
            </button>
          )}
          <button
            type="button"
            className={`chip${localDemo ? ' active' : ''}`}
            onClick={() => setLocalDemo(true)}
          >
            <Users size={15} aria-hidden="true" /> Local multi-tab demo
          </button>
        </div>
        <p className="hint">
          {localDemo
            ? 'Demo mode syncs live between browser tabs on this device with zero setup and never writes to the cloud scorebook.'
            : 'Phone-to-phone mode generates a room code and QR so friends can join from any browser.'}
        </p>

        {createError && <p className="warn" role="alert">{createError}</p>}

        <div className="data-actions" style={{ marginTop: 18 }}>
          <button type="submit" className="btn primary big" disabled={creating}>
            <Plus size={18} aria-hidden="true" /> {creating ? 'Opening table…' : 'Open live table'}
          </button>
          <button type="button" className="btn ghost big" onClick={() => setJoinOpen(true)}>
            Join with code
          </button>
        </div>
      </form>

      {joinOpen && (
        <JoinTableModal
          onClose={() => setJoinOpen(false)}
          onJoin={(code) => {
            setJoinOpen(false)
            navigate({ type: 'lobby', code })
          }}
          onStartDemo={() => {
            setJoinOpen(false)
            void launchRoom({
              gameId: selectedGameId,
              players: [
                { id: 'p_demo_host', name: 'Sam' },
                { id: 'p_demo_guest', name: 'Jo' },
              ],
              transportKind: 'local',
              publishToScorebook: false,
            })
          }}
        />
      )}
    </main>
  )
}
