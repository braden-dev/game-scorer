import { useEffect, useMemo, useState } from 'react'
import { m } from 'motion/react'
import { Crown, Eye, Timer, X } from 'lucide-react'
import { LIVE_EVENTS, formatLobbyCode } from '../lib/lobby/contract.js'
import { buildProgression, lastRoundDeltas } from '../lib/progression.js'
import { GameGlyph } from '../ui/glyphs/index.jsx'
import MotionRoot from '../ui/MotionRoot.jsx'
import Odometer from '../ui/Odometer.jsx'
import PlayerToken from '../ui/PlayerToken.jsx'
import Stamp from '../ui/Stamp.jsx'
import Podium from '../components/Podium.jsx'
import ScoreRace from '../components/ScoreRace.jsx'
import { gameTokenColors } from '../components/tokenColors.js'
import ReactionsOverlay from './ReactionsOverlay.jsx'
import RoomTicket from './RoomTicket.jsx'
import { buildJoinUrl } from './links.js'
import { deriveLiveTable, turnTickerText } from './LiveTableView.jsx'

const ROW_SPRING = { type: 'spring', stiffness: 380, damping: 36 }
const STATUS_LABEL = { empty: 'Waiting', editing: 'Entering…', submitted: 'In ✓' }

function useLockCountdown(lockAt) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!lockAt) return undefined
    const id = setInterval(() => setNow(Date.now()), 200)
    return () => clearInterval(id)
  }, [lockAt])
  return lockAt ? Math.max(0, lockAt - now) : 0
}

/**
 * Landscape "TV" display for a laptop or cast screen: giant odometer
 * scoreboard, the full-size score race, and a live status strip. Read-only —
 * it never sends reactions or scores.
 */
export default function TvSpectatorView({ lobby, shareUrl, onExit }) {
  const [locked, setLocked] = useState(null)
  const table = deriveLiveTable(lobby)
  const { room, def, game, evaluated, seats, seatByPerson, statuses, submitted } = table
  const progression = useMemo(() => {
    try {
      return game && game.rounds.length ? buildProgression(game) : null
    } catch {
      return null
    }
  }, [lobby.game])
  const remaining = useLockCountdown(lobby.round?.lockAt ?? null)

  useEffect(() => {
    if (!lobby.onEvent) return undefined
    let timer = null
    const unsubscribe = lobby.onEvent((event) => {
      if (event?.type !== LIVE_EVENTS.ROUND_LOCKED) return
      setLocked({ id: Date.now(), index: Number(event.payload?.roundIndex ?? 0) })
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => setLocked(null), 1800)
    })
    return () => {
      if (timer) clearTimeout(timer)
      if (typeof unsubscribe === 'function') unsubscribe()
    }
  }, [lobby.onEvent])

  if (!room) return null
  const url = shareUrl || buildJoinUrl(room.code)
  const phase = room.phase
  const finished = phase === 'finished' || Boolean(evaluated?.status.finished)

  if (phase === 'waiting' || !game || !evaluated) {
    return (
      <div className="tv-view tv-waiting" data-game={def.id}>
        <div className="tv-waiting-copy">
          <GameGlyph gameId={def.id} size={72} />
          <p className="eyebrow">Live table</p>
          <h1>{def.name}</h1>
          <p className="tv-join-line">Scan to join, or enter <strong>{formatLobbyCode(room.code)}</strong></p>
          <ul className="tv-seats">
            {seats.map((seat, index) => (
              <li key={seat.seatId} className={seat.ready ? 'ready' : ''}>
                <PlayerToken personId={seat.personId} name={seat.name} index={index} size="lg" presence={seat.claimedBy ? seat.presence : null} ready={seat.ready} />
                <span>{seat.name}</span>
              </li>
            ))}
          </ul>
        </div>
        <RoomTicket code={room.code} transportKind={lobby.transportKind} url={url} title="Join this table" className="tv-ticket" />
        {onExit && <button type="button" className="icon-btn tv-exit" onClick={onExit} aria-label="Exit TV view"><X size={20} aria-hidden="true" /></button>}
      </div>
    )
  }

  const { config, standings } = evaluated
  const deltas = progression ? lastRoundDeltas(progression) : null
  const turnSeat = lobby.turn ? seats.find((seat) => seat.seatId === lobby.turn.seatId) : null
  const leaderStarted = game.rounds.length > 0
  const tokenColors = gameTokenColors(game.players)

  if (finished) {
    const podium = standings.slice(0, 3).map((row) => ({
      id: row.player.id,
      name: row.player.name,
      rank: row.rank,
      index: row.index,
      value: (row.total ?? 0).toLocaleString(),
    }))
    const winners = standings.filter((row) => row.rank === 1).map((row) => row.player.name)
    return (
      <div className="tv-view tv-finished" data-game={def.id}>
        <p className="eyebrow">Final · {config.displayName}</p>
        <h1 className="tv-winner">{winners.join(' & ')} {winners.length === 1 ? 'wins' : 'win'}!</h1>
        <Podium entries={podium} size="lg" />
        {progression && <ScoreRace game={game} progression={progression} target={config.target} roundNoun={config.roundNoun} size="lg" className="tv-race" />}
        <ReactionsOverlay lobby={lobby} gameId={def.id} showTray={false} />
        {onExit && <button type="button" className="icon-btn tv-exit" onClick={onExit} aria-label="Exit TV view"><X size={20} aria-hidden="true" /></button>}
      </div>
    )
  }

  return (
    <div className="tv-view tv-playing" data-game={def.id}>
      <header className="tv-head">
        <GameGlyph gameId={def.id} size={40} />
        <h1>{config.displayName}</h1>
        <span className="tv-round">{def.roundTitle(table.roundIndex, game.settings)}</span>
        <span className="tv-code">{formatLobbyCode(room.code)}</span>
        {lobby.spectators > 0 && <span className="spectators"><Eye size={18} aria-hidden="true" /> {lobby.spectators}</span>}
      </header>

      <MotionRoot>
        <ol className="tv-board felt-mat">
          {standings.map((row) => {
            const seat = seatByPerson.get(row.player.id)
            const delta = deltas?.[row.player.id] ?? 0
            const good = config.betterIs === 'low' ? delta < 0 : delta > 0
            const state = statuses[row.player.id]
            return (
              <m.li key={row.player.id} layout="position" transition={ROW_SPRING} className={`tv-row${leaderStarted && row.rank === 1 ? ' leader' : ''}`}>
                <span className="tv-rank">{row.rank}</span>
                {leaderStarted && row.rank === 1 && (
                  <m.span layoutId="tv-leader-crown" className="tv-crown" aria-hidden="true"><Crown size={30} /></m.span>
                )}
                <PlayerToken player={row.player} index={row.index} takenColors={tokenColors[row.player.id]?.taken} size="lg" presence={seat?.claimedBy ? seat.presence : seat ? 'away' : null} />
                <span className="tv-name">{row.player.name}</span>
                {state && <span className={`status-pill ${state}`}>{STATUS_LABEL[state] ?? state}</span>}
                {delta !== 0 && <span key={game.rounds.length} className={`delta-chip ${good ? 'good' : 'bad'}`}>{delta > 0 ? '+' : '−'}{Math.abs(delta).toLocaleString()}</span>}
                <Odometer value={row.total ?? 0} className="tv-total" ariaLabel={`${row.player.name} ${row.total ?? 0}`} />
              </m.li>
            )
          })}
        </ol>
      </MotionRoot>

      <section className="tv-race-wrap">
        {progression
          ? <ScoreRace game={game} progression={progression} target={config.target} roundNoun={config.roundNoun} size="lg" />
          : <p className="tv-race-empty">The race chart starts after the first {config.roundNoun.toLowerCase()}.</p>}
      </section>

      <footer className="tv-strip" role="status" aria-live="polite">
        {lobby.round && <span className="tv-strip-count">{submitted} of {seats.length} in</span>}
        {lobby.round?.lockAt && <span className="tv-strip-lock"><Timer size={18} aria-hidden="true" /> Revealing in {Math.max(1, Math.ceil(remaining / 1000))}…</span>}
        {def.id === 'farkle' && lobby.turn && turnSeat && <span className="tv-strip-turn">{turnTickerText(lobby.turn, turnSeat.name, game.settings)}</span>}
        <span className="tv-strip-join">Join: {url.replace(/^https?:\/\//, '')}</span>
      </footer>

      {locked && (
        <div className="lock-flash tv-lock" key={locked.id}><Stamp kind="bank" label={`${config.roundNoun} ${locked.index + 1} locked`} /></div>
      )}

      <ReactionsOverlay lobby={lobby} gameId={def.id} showTray={false} />
      {onExit && <button type="button" className="icon-btn tv-exit" onClick={onExit} aria-label="Exit TV view"><X size={20} aria-hidden="true" /></button>}
    </div>
  )
}
