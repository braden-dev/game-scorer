import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Bell, Check, CircleHelp, Crown, Eye, LogOut, QrCode, RotateCcw,
  Trophy, Volume2, VolumeX,
} from '../ui/icons.js'
import { buzz, getPrefs, playSound, setPrefs } from '../fx/index.js'
import { GameGlyph } from '../ui/glyphs/index.jsx'
import Odometer from '../ui/Odometer.jsx'
import PlayerToken from '../ui/PlayerToken.jsx'
import Modal from '../components/Modal.jsx'
import VictoryStage from '../components/VictoryStage.jsx'
import farkleDef from '../games/farkle.jsx'
import { VirtualDiceTray } from '../games/VirtualDiceTray.jsx'
import { getPiggybackEligibility, toScorebookGame } from '../games/virtualFarkleEngine.js'
import { formatLobbyCode, PUBLICATION_STATES, SCORING_MODES } from '../lib/lobby/contract.js'
import ConnectionBanner from './ConnectionBanner.jsx'
import ReactionsOverlay from './ReactionsOverlay.jsx'
import { TicketFullscreen } from './RoomTicket.jsx'
import { buildJoinUrl } from './links.js'
import { runAction } from './LobbyWaiting.jsx'

/**
 * Live multiplayer Virtual 3D Farkle table synced across everyone's phones
 * (and optional TV spectator displays) via the authoritative lobby engine.
 */
export default function LiveVirtualFarkleView({ lobby, shareUrl, tv = false, onExit }) {
  const [ticketOpen, setTicketOpen] = useState(false)
  const [showRules, setShowRules] = useState(false)
  const [dismissVictory, setDismissVictory] = useState(false)
  const [muted, setMuted] = useState(() => getPrefs().sound === 'off')
  const [rolling, setRolling] = useState(false)
  const [localMoment, setLocalMoment] = useState(null)

  const lastSeqRef = useRef(0)
  const lastMomentSeqRef = useRef(0)
  const safetyRef = useRef(null)

  const room = lobby?.room ?? null
  const seats = useMemo(() => [...(lobby?.seats ?? [])].sort((a, b) => a.order - b.order), [lobby?.seats])
  const me = lobby?.me ?? null
  const actions = lobby?.actions ?? {}
  const virtual = lobby?.virtual ?? null
  const vGame = virtual?.game ?? null
  const turn = virtual?.turn ?? null
  const rollSeq = virtual?.rollSeq ?? 0
  const quiet = Boolean(room?.quiet)

  const mySeat = useMemo(
    () => seats.find((s) => s.seatId === me?.seatId)
      || seats.find((s) => s.claimedBy && s.claimedBy === me?.memberId)
      || null,
    [seats, me],
  )
  const isHost = lobby?.role === 'host' || Boolean(room?.hostMemberId && room.hostMemberId === me?.memberId)
  const activePlayer = vGame && !vGame.finished ? vGame.players[vGame.currentPlayerIndex] : null
  const activeSeat = activePlayer ? seats.find((s) => s.personId === activePlayer.id) : null
  const isMyTurn = !tv && Boolean(activeSeat && mySeat && activeSeat.seatId === mySeat.seatId)
  const hostCanCover = !tv && isHost && Boolean(activeSeat && (!activeSeat.claimedBy || activeSeat.presence === 'away'))
  const openCanAct = !tv && room?.scoringMode === SCORING_MODES.OPEN && Boolean(mySeat)
  const canControlTurn = Boolean(activePlayer && (isMyTurn || hostCanCover || openCanAct))

  const piggybackInfo = useMemo(() => getPiggybackEligibility(vGame), [vGame])
  const url = shareUrl || (room ? buildJoinUrl(room.code) : '')

  // Cleanup roll safety timer on unmount
  useEffect(() => () => { if (safetyRef.current) clearTimeout(safetyRef.current) }, [])

  // Trigger synchronized 3D dice toss on EVERY connected phone whenever rollSeq advances with rolled dice
  useEffect(() => {
    if (!virtual || !turn) return
    if (rollSeq !== lastSeqRef.current) {
      lastSeqRef.current = rollSeq
      if (safetyRef.current) clearTimeout(safetyRef.current)
      if (turn.rolled && turn.rolled.length > 0 && turn.rollNumber > 0) {
        setRolling(true)
        setLocalMoment(null)
        if (!quiet) buzz('die')
        safetyRef.current = setTimeout(() => {
          safetyRef.current = null
          setRolling(false)
        }, 980)
      } else {
        setRolling(false)
      }
    }
  }, [rollSeq, turn?.rolled?.length, turn?.rollNumber, quiet])

  // Play contextual SFX & show Stamp moments when roll settles or someone banks
  useEffect(() => {
    const m = virtual?.moment
    if (!m || rolling) return
    if (m.seq && m.seq === lastMomentSeqRef.current) return
    lastMomentSeqRef.current = m.seq || Date.now()
    setLocalMoment({ kind: m.kind, label: m.label, sub: m.sub, key: `${m.kind}-${m.seq || Date.now()}` })
    if (!quiet) {
      if (m.kind === 'farkle') { playSound('womp'); buzz('bust') }
      else if (m.kind === 'hot') { playSound('hot'); buzz('hot') }
      else if (m.kind === 'bank') { playSound('bank'); buzz('crown') }
    }
  }, [virtual?.moment, rolling, quiet])

  const handleRollSettled = () => {
    if (safetyRef.current) clearTimeout(safetyRef.current)
    safetyRef.current = null
    setRolling(false)
  }

  const toggleMute = () => {
    const next = !muted
    setMuted(next)
    setPrefs({ sound: next ? 'off' : 'moments' })
  }

  if (!room || !vGame || !turn) return null

  const sortedStandings = [...vGame.players]
    .map((p, index) => ({
      player: { id: p.id, name: p.name },
      index,
      total: p.total,
      note: p.onBoard ? (p.hotDice ? `${p.hotDice} hot dice` : null) : 'not on board',
    }))
    .sort((a, b) => b.total - a.total)

  let rank = 0
  let prevTotal = null
  sortedStandings.forEach((row, i) => {
    if (prevTotal === null || row.total !== prevTotal) rank = i + 1
    prevTotal = row.total
    row.rank = rank
  })

  const topScore = sortedStandings[0]?.total ?? 0
  const winners = sortedStandings.filter((r) => r.rank === 1)
  const winnerNames = winners.map((r) => r.player.name)
  const winnerLabel = winnerNames.length === 1
    ? `${winnerNames[0]} wins!`
    : `${winnerNames.slice(0, -1).join(', ')} and ${winnerNames.at(-1)} win!`

  const watcherNote = !canControlTurn && activePlayer
    ? (rolling
      ? `${activePlayer.name} is rolling ${turn.diceAvailable} ${turn.diceAvailable === 1 ? 'die' : 'dice'}…`
      : turn.phase === 'farkled'
        ? `${activePlayer.name} Farkled — waiting to advance…`
        : turn.phase === 'rolled'
          ? (turn.selected.length > 0
            ? `${activePlayer.name} is deciding whether to roll or bank…`
            : `Watching ${activePlayer.name} pick dice on their phone…`)
          : `Waiting for ${activePlayer.name} to roll…`)
    : null

  const pubState = lobby.publication?.state

  return (
    <main className={`vf-page live-page view-page${tv ? ' tv-virtual-farkle' : ''}`} data-game="farkle">
      <header className="view-head">
        {onExit && (
          <button type="button" className="icon-btn" onClick={onExit} aria-label="Leave live table">
            <LogOut size={19} aria-hidden="true" />
          </button>
        )}
        <div style={{ minWidth: 0, flex: 1 }}>
          <h1><GameGlyph gameId="farkle" size={24} /> Virtual Farkle</h1>
          <p className="view-sub vf-live-sub">
            <button
              type="button"
              className="vf-code-pill"
              onClick={() => setTicketOpen(true)}
              aria-label={`Room code ${room.code}, show QR ticket`}
            >
              <QrCode size={12} aria-hidden="true" />
              {formatLobbyCode(room.code)}
            </button>
            <span>Round {vGame.roundNumber} · to {vGame.settings.target.toLocaleString()}</span>
            {lobby.spectators > 0 && <span>· {lobby.spectators} watching</span>}
          </p>
        </div>
        <div className="head-actions">
          <button type="button" className="icon-btn" onClick={toggleMute} aria-label={muted ? 'Unmute sound' : 'Mute sound'}>
            {muted ? <VolumeX size={18} aria-hidden="true" /> : <Volume2 size={18} aria-hidden="true" />}
          </button>
          <button type="button" className="icon-btn" onClick={() => setShowRules(true)} aria-label="Rules">
            <CircleHelp size={18} aria-hidden="true" />
          </button>
        </div>
      </header>

      <ConnectionBanner lobby={lobby} />
      <ReactionsOverlay lobby={lobby} quiet={quiet} />

      {vGame.finalRoundTriggeredBy && !vGame.finished && (
        <div className="vf-final-banner" role="status">
          <Trophy size={18} aria-hidden="true" />
          <span>
            Final Round! Beat {topScore.toLocaleString()} — {vGame.finalRoundRemaining}{' '}
            {vGame.finalRoundRemaining === 1 ? 'player' : 'players'} left.
          </span>
        </div>
      )}

      {/* Synced player strip with live presence & turn highlight */}
      <div className="vf-strip" aria-label="Live player standings">
        {vGame.players.map((p, i) => {
          const seat = seats.find((s) => s.personId === p.id)
          const isActive = !vGame.finished && i === vGame.currentPlayerIndex
          const isLeader = topScore > 0 && p.total === topScore
          const isMe = Boolean(mySeat && seat && mySeat.seatId === seat.seatId)
          const pct = Math.max(0, Math.min(100, Math.round((p.total / vGame.settings.target) * 100)))
          return (
            <div key={p.id} className={`vf-seat${isActive ? ' active' : ''}${isLeader ? ' leader' : ''}`}>
              <div className="vf-seat-head">
                <PlayerToken
                  personId={p.id}
                  name={p.name}
                  index={i}
                  presence={seat?.claimedBy ? seat.presence : null}
                  size="sm"
                />
                <span className="vf-seat-name">
                  {p.name}{isMe ? ' (You)' : ''}
                </span>
                {isLeader && <Crown size={14} style={{ color: 'var(--brass)', flex: 'none' }} aria-hidden="true" />}
              </div>
              <div className="vf-seat-score">
                <Odometer value={p.total} />
                <span className="vf-seat-meta">
                  {!p.onBoard && vGame.settings.opening > 0 ? `need ${vGame.settings.opening}` : `${pct}%`}
                </span>
              </div>
              <div className="vf-seat-bar"><span style={{ width: `${pct}%` }} /></div>
            </div>
          )
        })}
      </div>

      {vGame.lastTurnSummary && (
        <div className="vf-last-turn">
          Last turn: <strong>{vGame.lastTurnSummary.playerName}</strong>{' '}
          {vGame.lastTurnSummary.piggybackedFrom ? `piggybacked on ${vGame.lastTurnSummary.piggybackedFrom} and ` : ''}
          {vGame.lastTurnSummary.farkled
            ? 'Farkled (0 pts)'
            : vGame.lastTurnSummary.stayedOffBoard
              ? `rolled ${vGame.lastTurnSummary.rawPoints.toLocaleString()} (below ${vGame.settings.opening} opening)`
              : `banked +${vGame.lastTurnSummary.banked.toLocaleString()}${vGame.lastTurnSummary.gotOnBoard ? ' · on the board!' : ''}`}
        </div>
      )}

      {!vGame.finished && activePlayer && hostCanCover && !isMyTurn && (
        <div className="vf-last-turn" role="status">
          You’re rolling for <strong>{activePlayer.name}</strong> ({activeSeat?.claimedBy ? 'stepped away' : 'unclaimed seat'}).
        </div>
      )}

      {!vGame.finished && activePlayer && (
        <VirtualDiceTray
          settings={vGame.settings}
          playerName={isMyTurn ? 'You' : activePlayer.name}
          onBoard={activePlayer.onBoard}
          isBot={false}
          readOnly={!canControlTurn}
          botActionNote={watcherNote}
          turn={turn}
          rolling={rolling}
          rollKey={rollSeq}
          piggybackInfo={canControlTurn ? piggybackInfo : null}
          onPiggybackRoll={() => {
            if (!quiet) { playSound('ting'); buzz('snap') }
            runAction(actions.vfPiggyback)
          }}
          onTriggerRoll={() => runAction(actions.vfRoll)}
          onToggleDie={(idx) => runAction(actions.vfToggleDie, idx)}
          onSelectIndices={(indices) => runAction(actions.vfSelectDice, indices)}
          onKeepAndRoll={() => {
            if (!quiet) { playSound('ting'); buzz('snap') }
            runAction(actions.vfKeepAndRoll)
          }}
          onBank={() => runAction(actions.vfBank)}
          onContinueFarkle={() => runAction(actions.vfContinueFarkle)}
          onRollSettled={handleRollSettled}
          moment={localMoment}
        />
      )}

      {!vGame.finished && !tv && ((isHost && activeSeat && !isMyTurn && activeSeat.claimedBy && activeSeat.presence !== 'away') || !mySeat) && (
        <div className="vf-live-footer">
          {isHost && activeSeat && !isMyTurn && activeSeat.claimedBy && activeSeat.presence !== 'away' && (
            <button
              type="button"
              className="chip"
              onClick={() => { buzz('tap'); runAction(actions.nudge, activeSeat.seatId) }}
            >
              <Bell size={14} aria-hidden="true" /> Nudge {activeSeat.name}
            </button>
          )}
          {!mySeat && (
            <span className="hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Eye size={14} aria-hidden="true" /> Watching live
            </span>
          )}
        </div>
      )}

      {vGame.finished && (
        <section className="panel" style={{ textAlign: 'center', display: 'grid', gap: 12 }}>
          <div className="winner-banner" style={{ marginBottom: 0 }}>
            <span className="trophy"><Trophy size={26} aria-hidden="true" /></span>
            <div style={{ textAlign: 'left' }}>
              <strong>{winnerLabel}</strong>
              <span>{topScore.toLocaleString()} points in {vGame.roundNumber} {vGame.roundNumber === 1 ? 'round' : 'rounds'}</span>
            </div>
          </div>
          <div className="data-actions" style={{ justifyContent: 'center' }}>
            {isHost && (
              <button type="button" className="btn primary" onClick={() => runAction(actions.rematch)}>
                <RotateCcw size={16} aria-hidden="true" /> Play again (same room)
              </button>
            )}
            {pubState === PUBLICATION_STATES.PUBLISHED && (
              <span className="badge done" style={{ alignSelf: 'center', padding: '8px 14px' }}>
                <Check size={14} aria-hidden="true" /> Saved to Scorebook
              </span>
            )}
            {isHost && (pubState === PUBLICATION_STATES.CONFLICT || pubState === PUBLICATION_STATES.SCHEMA_UPDATE_NEEDED) && (
              <button type="button" className="btn brass" onClick={() => runAction(actions.retryPublication)}>
                Retry saving to Scorebook
              </button>
            )}
          </div>
        </section>
      )}

      {vGame.finished && !dismissVictory && (
        <VictoryStage
          game={toScorebookGame(vGame)}
          def={farkleDef}
          config={{ displayName: 'Virtual Farkle', betterIs: 'high', roundNoun: 'Turn' }}
          standings={sortedStandings}
          winners={winners}
          winnerLabel={winnerLabel}
          onRematch={isHost ? () => runAction(actions.rematch) : undefined}
          onClose={() => setDismissVictory(true)}
        />
      )}

      {ticketOpen && (
        <TicketFullscreen
          code={room.code}
          transportKind={lobby.transportKind}
          url={url}
          onClose={() => setTicketOpen(false)}
        />
      )}

      {showRules && (
        <Modal title="Farkle rules" onClose={() => setShowRules(false)} wide>
          <farkleDef.Rules settings={vGame.settings} />
        </Modal>
      )}
    </main>
  )
}
