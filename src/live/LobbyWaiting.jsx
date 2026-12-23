import { useState } from 'react'
import { Check, ChevronDown, ChevronUp, Crown, Eye, LogOut, Play, UserPlus } from 'lucide-react'
import { getGameDef, normalizeGameSettings, resolveGameConfig } from '../games/index.js'
import { SCORING_MODES } from '../lib/lobby/contract.js'
import { uid } from '../lib/util.js'
import { buzz, playSound } from '../fx/index.js'
import { GameGlyph } from '../ui/glyphs/index.jsx'
import PlayerToken from '../ui/PlayerToken.jsx'
import { Segmented, Toggle } from '../components/fields.jsx'
import RoomTicket from './RoomTicket.jsx'
import ConnectionBanner from './ConnectionBanner.jsx'
import { buildJoinUrl, transportLabel } from './links.js'

const SCORING_OPTIONS = [
  { value: SCORING_MODES.SELF, label: 'Own phones' },
  { value: SCORING_MODES.HOST, label: 'Host scores' },
  { value: SCORING_MODES.OPEN, label: 'Anyone' },
]

const SCORING_HINTS = {
  [SCORING_MODES.SELF]: 'Everyone enters their own score; the round reveals when all are in.',
  [SCORING_MODES.HOST]: 'Only the host enters scores — everyone else watches it update live.',
  [SCORING_MODES.OPEN]: 'Anyone at the table can enter or fix any score.',
}

/** Run a lobby action without letting a rejected promise escape to the console. */
export function runAction(action, ...args) {
  try {
    return Promise.resolve(action?.(...args)).catch(() => null)
  } catch {
    return Promise.resolve(null)
  }
}

function seatedCount(seats) {
  return seats.filter((seat) => seat.claimedBy).length
}

/**
 * The waiting room: share the ticket, take a seat, ready up, and (for the host)
 * set the table rules before dealing everyone in.
 */
export default function LobbyWaiting({ lobby, roster = [], shareUrl, onAddPerson, onExit }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const { room, seats = [], me, actions = {}, role } = lobby
  const def = getGameDef(room.gameId) || getGameDef('custom')
  const settings = normalizeGameSettings(def.id, room.settings)
  const config = resolveGameConfig(def, settings)
  const isHost = role === 'host' || room.hostMemberId === me?.memberId
  const mySeat = seats.find((seat) => seat.seatId === me?.seatId) || seats.find((seat) => seat.claimedBy && seat.claimedBy === me?.memberId) || null
  const ordered = [...seats].sort((a, b) => a.order - b.order)
  const seated = seatedCount(seats)
  const ready = seats.filter((seat) => seat.claimedBy && seat.ready).length
  const seatedPersonIds = new Set(seats.map((seat) => seat.personId))
  const quickPicks = roster.filter((person) => person && !person.deletedAt && !person.deleted_at && !seatedPersonIds.has(person.id)).slice(0, 8)
  const canStart = isHost && ordered.length >= def.minPlayers
  const url = shareUrl || buildJoinUrl(room.code)

  const act = async (fn, ...args) => {
    setBusy(true)
    await runAction(fn, ...args)
    setBusy(false)
  }

  const sitAs = (person) => {
    playSound('knock')
    buzz('snap')
    act(actions.addAndClaimSeat, { id: person.id, name: person.name })
  }

  const addMe = (event) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    const existing = roster.find((person) => person && !person.deletedAt && person.name.trim().toLowerCase() === trimmed.toLowerCase())
    const person = existing || onAddPerson?.(trimmed) || { id: uid('p'), name: trimmed }
    setName('')
    sitAs(person)
  }

  const move = (index, delta) => {
    const target = index + delta
    if (target < 0 || target >= ordered.length) return
    const ids = ordered.map((seat) => seat.seatId)
    ;[ids[index], ids[target]] = [ids[target], ids[index]]
    buzz('tap')
    runAction(actions.reorderSeats, ids)
  }

  return (
    <div className="lobby-waiting live-page" data-game={def.id}>
      <header className="live-head">
        <span className="live-head-glyph" aria-hidden="true"><GameGlyph gameId={def.id} size={34} /></span>
        <div className="live-head-title">
          <p className="eyebrow">
            {room.virtualDice ? 'Live 3D Virtual Farkle' : 'Live table'} · {transportLabel(lobby.transportKind)}
          </p>
          <h1>{config.displayName}</h1>
        </div>
        <button type="button" className="icon-btn" onClick={() => { runAction(actions.leave); onExit?.() }} aria-label="Leave table">
          <LogOut size={19} aria-hidden="true" />
        </button>
      </header>

      <ConnectionBanner lobby={lobby} />

      <RoomTicket code={room.code} transportKind={lobby.transportKind} url={url} title="Join this table" />

      <section className="panel lobby-seats" aria-label="Seats">
        <h2 className="section-title">
          Seats
          <small>{seated} seated · {ready} ready{lobby.spectators ? ` · ` : ''}{lobby.spectators ? <span className="spectators"><Eye size={13} aria-hidden="true" /> {lobby.spectators} watching</span> : null}</small>
        </h2>
        <ol className="seat-list">
          {ordered.map((seat, index) => {
            const mine = mySeat?.seatId === seat.seatId
            const host = seat.claimedBy && seat.claimedBy === room.hostMemberId
            return (
              <li key={seat.seatId} className={`seat${mine ? ' mine' : ''}${seat.claimedBy ? ' claimed' : ' open'}${seat.ready ? ' ready' : ''}`} style={{ '--i': index }}>
                <span className="turn-num">{index + 1}</span>
                <PlayerToken personId={seat.personId} name={seat.name} index={index} presence={seat.claimedBy ? seat.presence : null} ready={seat.ready} size="md" />
                <span className="seat-name">
                  <strong>{seat.name}</strong>
                  <span>
                    {host && <><Crown size={12} aria-hidden="true" /> Host · </>}
                    {mine ? 'You' : seat.claimedBy ? (seat.presence === 'away' ? 'Stepped away' : seat.presence === 'idle' ? 'Idle' : 'Here') : 'Open seat'}
                  </span>
                </span>
                {seat.claimedBy && (
                  <span className={`ready-pill${seat.ready ? ' on' : ''}`}>{seat.ready ? <><Check size={13} aria-hidden="true" /> Ready</> : 'Not ready'}</span>
                )}
                {!seat.claimedBy && !mySeat && (
                  <button type="button" className="btn small" disabled={busy} onClick={() => { buzz('snap'); act(actions.claimSeat, seat.seatId) }}>That's me</button>
                )}
                {isHost && (
                  <span className="turn-actions">
                    <button type="button" className="icon-btn" onClick={() => move(index, -1)} disabled={index === 0} aria-label={`Move ${seat.name} up`}><ChevronUp size={16} aria-hidden="true" /></button>
                    <button type="button" className="icon-btn" onClick={() => move(index, 1)} disabled={index === ordered.length - 1} aria-label={`Move ${seat.name} down`}><ChevronDown size={16} aria-hidden="true" /></button>
                  </span>
                )}
              </li>
            )
          })}
        </ol>

        {!mySeat && (
          <div className="take-seat">
            <p className="hint">Not on the list? Take a seat:</p>
            {quickPicks.length > 0 && (
              <div className="roster">
                {quickPicks.map((person) => (
                  <span key={person.id} className="roster-chip">
                    <button type="button" disabled={busy} onClick={() => sitAs(person)}>{person.name}</button>
                  </span>
                ))}
              </div>
            )}
            <form className="add-player" onSubmit={addMe}>
              <input type="text" value={name} maxLength={24} placeholder="Your name" aria-label="Your name" onChange={(event) => setName(event.target.value)} />
              <button type="submit" className="btn primary" disabled={!name.trim() || busy}><UserPlus size={16} aria-hidden="true" /> Sit down</button>
            </form>
          </div>
        )}

        {mySeat && (
          <div className="my-seat-actions">
            <Toggle checked={Boolean(mySeat.ready)} onChange={(value) => { buzz(value ? 'snap' : 'tap'); if (value) playSound('ting'); runAction(actions.setReady, value) }}>
              I'm ready
            </Toggle>
            <button type="button" className="link-btn" onClick={() => runAction(actions.releaseSeat, mySeat.seatId)}>Leave seat</button>
          </div>
        )}
      </section>

      {isHost ? (
        <section className="panel lobby-host">
          <h2 className="section-title">Table rules <small>only the host can change these</small></h2>
          {room.gameId === 'farkle' && (
            <>
              <Toggle checked={Boolean(room.virtualDice)} onChange={(value) => runAction(actions.setVirtualDice, value)}>
                Virtual 3D Dice (everyone rolls &amp; watches live on their phones)
              </Toggle>
              {room.virtualDice && (
                <Toggle checked={room.piggyback !== false} onChange={(value) => runAction(actions.setPiggyback, value)}>
                  Allow piggybacking (roll previous player’s remaining dice if on the board)
                </Toggle>
              )}
            </>
          )}
          {!room.virtualDice && (
            <>
              <div className="setting-row">
                <span className="setting-label">Who enters scores</span>
                <Segmented
                  label="Who enters scores"
                  value={room.scoringMode}
                  onChange={(mode) => runAction(actions.setScoringMode, mode)}
                  options={SCORING_OPTIONS}
                />
                <p className="hint">{SCORING_HINTS[room.scoringMode] ?? ''}</p>
              </div>
              <Toggle checked={Boolean(room.hideUntilLock)} onChange={(value) => runAction(actions.setHideUntilLock, value)}>
                Hide scores until the round locks
              </Toggle>
            </>
          )}
          <Toggle checked={Boolean(room.quiet)} onChange={(value) => runAction(actions.setQuiet, value)}>
            Quiet table (no sounds or floating reactions)
          </Toggle>
        </section>
      ) : (
        <section className="panel lobby-rules">
          <p className="hint">
            {room.virtualDice
              ? `Virtual 3D Farkle — everyone watches and rolls 3D dice from their own phone on their turn.${room.piggyback !== false ? ' Piggybacking is on.' : ''}`
              : (
                <>
                  {SCORING_HINTS[room.scoringMode] ?? ''}
                  {room.hideUntilLock ? ' Scores stay hidden until each round locks.' : ''}
                </>
              )}
          </p>
        </section>
      )}

      <div className="sticky-actions">
        {isHost ? (
          <button
            type="button"
            className="btn primary big"
            disabled={!canStart || busy}
            onClick={() => { playSound('bank'); buzz('crown'); act(actions.start) }}
          >
            <Play size={18} aria-hidden="true" />
            {ordered.length < def.minPlayers ? `Needs ${def.minPlayers} seat${def.minPlayers === 1 ? '' : 's'}` : `Deal in ${ordered.length} player${ordered.length === 1 ? '' : 's'}`}
          </button>
        ) : (
          <p className="waiting-note" role="status">
            <span className="pulse-dot" aria-hidden="true" />
            Waiting for the host to start{ready < seated ? ` · ${ready} of ${seated} ready` : ''}
          </p>
        )}
      </div>
    </div>
  )
}
