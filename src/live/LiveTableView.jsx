import { useEffect, useMemo, useRef, useState } from 'react'
import { BellRing, Check, Eye, Flag, Lock, LogOut, Pencil, QrCode, Send, Timer, Trophy, VolumeX } from 'lucide-react'
import { evaluate, getGameDef, normalizeGameSettings } from '../games/index.js'
import { bustProbability, formatOdds, riskBand } from '../games/farkleOdds.js'
import { LIVE_EVENTS, PUBLICATION_STATES, SCORING_MODES, formatLobbyCode } from '../lib/lobby/contract.js'
import { buildProgression, lastRoundDeltas } from '../lib/progression.js'
import { buzz, playSound } from '../fx/index.js'
import { GameGlyph } from '../ui/glyphs/index.jsx'
import Stamp from '../ui/Stamp.jsx'
import Scoreboard from '../components/Scoreboard.jsx'
import RoundSheet from '../components/RoundSheet.jsx'
import VictoryStage from '../components/VictoryStage.jsx'
import PlayerChip from '../components/PlayerChip.jsx'
import { gameTokenColors } from '../components/tokenColors.js'
import ConnectionBanner from './ConnectionBanner.jsx'
import HoldButton from './HoldButton.jsx'
import ReactionsOverlay from './ReactionsOverlay.jsx'
import { TicketFullscreen } from './RoomTicket.jsx'
import { buildJoinUrl } from './links.js'
import { runAction } from './LobbyWaiting.jsx'

const TOAST_MS = 3200
const NUDGE_COOLDOWN_MS = 8000

/** Shape the live view-model into the pieces every live screen renders. */
export function deriveLiveTable(lobby) {
  const room = lobby?.room ?? null
  const rawGame = lobby?.game ?? null
  const def = getGameDef(rawGame?.gameId ?? room?.gameId) || getGameDef('custom')
  const game = rawGame
    ? { ...rawGame, rounds: rawGame.rounds ?? [], players: rawGame.players ?? [], settings: normalizeGameSettings(def.id, rawGame.settings ?? room?.settings) }
    : null
  const evaluated = game ? evaluate({ ...game, gameId: def.id }) : null
  const seats = [...(lobby?.seats ?? [])].sort((a, b) => a.order - b.order)
  const seatByPerson = new Map(seats.map((seat) => [seat.personId, seat]))
  const me = lobby?.me ?? null
  const mySeat = seats.find((seat) => seat.seatId === me?.seatId)
    || seats.find((seat) => seat.claimedBy && seat.claimedBy === me?.memberId)
    || null
  const isHost = lobby?.role === 'host' || (room?.hostMemberId && room.hostMemberId === me?.memberId)
  const drafts = lobby?.round?.drafts ?? {}
  const playing = room?.phase === 'playing'
  const presence = {}
  const statuses = {}
  for (const seat of seats) {
    presence[seat.personId] = seat.claimedBy ? seat.presence : 'away'
    if (playing && lobby?.round) statuses[seat.personId] = drafts[seat.seatId]?.state ?? 'empty'
  }
  const waiting = playing && lobby?.round
    ? seats.filter((seat) => (drafts[seat.seatId]?.state ?? 'empty') !== 'submitted')
    : []
  const submitted = playing && lobby?.round ? seats.length - waiting.length : 0
  return {
    room,
    def,
    game,
    evaluated,
    seats,
    seatByPerson,
    mySeat,
    isHost: Boolean(isHost),
    drafts,
    presence,
    statuses,
    waiting,
    submitted,
    roundIndex: lobby?.round?.index ?? game?.rounds.length ?? 0,
  }
}

/** Who may type scores for a seat under the room's scoring mode. */
export function canScoreSeat({ scoringMode, isHost, mySeat, seat }) {
  if (scoringMode === SCORING_MODES.HOST) return isHost
  if (scoringMode === SCORING_MODES.OPEN) return isHost || Boolean(mySeat)
  return Boolean(mySeat && seat && mySeat.seatId === seat.seatId)
}

/** "Sam · 650 on 3 dice · bust risk 28%" */
export function turnTickerText(turn, seatName, settings) {
  if (!turn) return ''
  const risk = turn.bustRisk ?? bustProbability(turn.diceLeft, settings)
  if (turn.status === 'farkled') return `${seatName} farkled`
  if (turn.status === 'banked') return `${seatName} banked ${Number(turn.points || 0).toLocaleString()}`
  const dice = `${turn.diceLeft} ${turn.diceLeft === 1 ? 'die' : 'dice'}`
  return `${seatName} · ${Number(turn.points || 0).toLocaleString()} on ${dice} · bust risk ${formatOdds(risk)}`
}

function TurnTicker({ turn, seat, settings }) {
  if (!turn || !seat) return null
  const risk = turn.bustRisk ?? bustProbability(turn.diceLeft, settings)
  const band = turn.status === 'rolling' ? riskBand(risk) : turn.status
  return (
    <div className={`turn-ticker ${band}`} role="status" aria-live="polite">
      <span className="turn-ticker-dot" aria-hidden="true" />
      <span>{turnTickerText(turn, seat.name, settings)}</span>
      {turn.hotDice > 0 && turn.status === 'rolling' && <span className="hot-tag">🔥 ×{turn.hotDice}</span>}
    </div>
  )
}

/**
 * The seat-holder's own entry for this round. Keyed by round so it resets
 * itself when the table moves on.
 */
function MyEntryCard({ lobby, def, game, totals, seat, draft, roundIndex, waitingNames, isHost }) {
  const [entry, setEntryState] = useState(() => (draft?.entry ? { ...draft.entry } : def.blankEntry()))
  const [sending, setSending] = useState(false)
  const editingSent = useRef(false)
  const actions = lobby.actions ?? {}
  const player = game.players.find((p) => p.id === seat.personId) || { id: seat.personId, name: seat.name }
  const submittedState = draft?.state === 'submitted'

  const setEntry = (next) => {
    setEntryState(next)
    if (!editingSent.current) {
      editingSent.current = true
      runAction(actions.setEditing, true)
    }
  }

  const submit = async () => {
    setSending(true)
    playSound('ting')
    buzz('snap')
    await runAction(actions.submitEntry, seat.seatId, entry)
    setSending(false)
  }

  const edit = () => {
    buzz('tap')
    editingSent.current = true
    runAction(actions.withdrawEntry, seat.seatId)
    runAction(actions.setEditing, true)
  }

  const shown = submittedState && draft?.entry ? draft.entry : entry

  return (
    <section className={`my-entry panel${submittedState ? ' submitted' : ''}`} aria-label="Your entry">
      <header className="my-entry-head">
        <PlayerChip player={player} index={seat.order} size="sm" />
        <span className="my-entry-title">
          <strong>{def.roundTitle(roundIndex, game.settings)}</strong>
          <small>{submittedState ? 'Submitted — waiting on the table' : `Your score for this ${def.roundNoun.toLowerCase()}`}</small>
        </span>
        {submittedState && <span className="status-pill submitted"><Check size={13} aria-hidden="true" /> Submitted</span>}
      </header>

      {submittedState ? (
        <div className="my-entry-done">
          <p className="my-entry-summary">{def.entrySummary(shown, game.settings)}</p>
          {waitingNames.length > 0 && <p className="hint">Waiting on {waitingNames.join(', ')}</p>}
          <button type="button" className="btn ghost" onClick={edit}><Pencil size={15} aria-hidden="true" /> Edit my entry</button>
        </div>
      ) : (
        <>
          <def.EntryFields
            entry={entry}
            setEntry={setEntry}
            settings={game.settings}
            totals={totals}
            player={player}
            roundIndex={roundIndex}
            onTurnTick={def.id === 'farkle'
              ? (tick) => runAction(actions.broadcastTurn, { seatId: seat.seatId, ...tick })
              : undefined}
          />
          <div className="my-entry-actions">
            <button type="button" className="btn primary big" disabled={sending} onClick={submit}>
              <Send size={17} aria-hidden="true" /> Submit {def.roundNoun.toLowerCase()}
            </button>
            {isHost && <p className="hint">You can lock the round once everyone is in.</p>}
          </div>
        </>
      )}
    </section>
  )
}

function useNow(active, interval = 200) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return undefined
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), interval)
    return () => clearInterval(id)
  }, [active, interval])
  return now
}

/**
 * The shared table during play: sticky live bar, felt scoreboard with presence
 * and entry status, your own entry card, host lock/nudge controls, the reveal
 * countdown, call buttons, and the synced victory stage.
 */
export default function LiveTableView({ lobby, shareUrl, onExit }) {
  const [ticketOpen, setTicketOpen] = useState(false)
  const [sheet, setSheet] = useState(null) // { mode: 'commit'|'lock'|'correct', roundIndex, existing }
  const [toast, setToast] = useState(null)
  const [flash, setFlash] = useState(null)
  const [victoryDismissed, setVictoryDismissed] = useState(false)
  const [nudged, setNudged] = useState({})
  const toastTimer = useRef(null)
  const flashTimer = useRef(null)

  const table = deriveLiveTable(lobby)
  const { room, def, game, evaluated, seats, mySeat, isHost, drafts, presence, statuses, waiting, submitted, roundIndex } = table
  const actions = lobby.actions ?? {}
  const progression = useMemo(() => {
    try {
      return game ? buildProgression(game) : null
    } catch {
      return null
    }
  }, [lobby.game])
  const lockAt = lobby.round?.lockAt ?? null
  const now = useNow(Boolean(lockAt))
  const quiet = Boolean(room?.quiet)
  const mySeatId = mySeat?.seatId ?? null

  const showToast = (message) => {
    setToast(message)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS)
  }

  useEffect(() => {
    if (!lobby.onEvent) return undefined
    const unsubscribe = lobby.onEvent((event) => {
      const payload = event?.payload || {}
      if (event?.type === LIVE_EVENTS.ROUND_LOCKED) {
        buzz('slam')
        if (!quiet) playSound('slam')
        const label = `${def.roundNoun} ${Number(payload.roundIndex ?? 0) + 1} locked`
        setFlash({ id: Date.now(), label })
        if (flashTimer.current) clearTimeout(flashTimer.current)
        flashTimer.current = setTimeout(() => setFlash(null), 1600)
      } else if (event?.type === LIVE_EVENTS.NUDGE && payload.targetSeatId && payload.targetSeatId === mySeatId) {
        buzz('hot')
        if (!quiet) playSound('knock')
        showToast(`${payload.playerName || 'The table'} nudged you — your score is up.`)
      } else if (event?.type === LIVE_EVENTS.HOST_CHANGED) {
        showToast(`${payload.hostName || 'Someone new'} is now the host.`)
      }
    })
    return () => { if (typeof unsubscribe === 'function') unsubscribe() }
  }, [lobby.onEvent, mySeatId, quiet, def.roundNoun])

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current)
    if (flashTimer.current) clearTimeout(flashTimer.current)
  }, [])

  if (!room || !game || !evaluated) return null

  const { config, totals, standings, status } = evaluated
  const settings = game.settings
  const finished = room.phase === 'finished' || status.finished
  const playing = room.phase === 'playing' && !finished
  const scoringMode = room.scoringMode ?? SCORING_MODES.SELF
  const deltas = progression ? lastRoundDeltas(progression) : null
  const target = config.target
  const url = shareUrl || buildJoinUrl(room.code)
  const myDraft = mySeat ? drafts[mySeat.seatId] : null
  const waitingNames = waiting.filter((seat) => seat.seatId !== mySeatId).map((seat) => seat.name)
  const remaining = lockAt ? Math.max(0, lockAt - now) : 0
  const turnSeat = lobby.turn ? seats.find((seat) => seat.seatId === lobby.turn.seatId) : null
  const selfScoring = scoringMode === SCORING_MODES.SELF
  const iCanCommit = canScoreSeat({ scoringMode, isHost, mySeat, seat: null }) && !selfScoring
  const winners = standings.filter((row) => row.rank === 1)
  const winnerLabel = winners.length === 1
    ? `${winners[0].player.name} wins!`
    : `${winners.slice(0, -1).map((row) => row.player.name).join(', ')} and ${winners.at(-1)?.player.name} win!`
  const tokenColors = gameTokenColors(game.players)
  const publication = lobby.publication ?? { state: PUBLICATION_STATES.IDLE }

  const submittedEntries = () => {
    const entries = {}
    for (const seat of seats) {
      const draft = drafts[seat.seatId]
      if (draft?.state === 'submitted' && draft.entry) entries[seat.personId] = draft.entry
    }
    return entries
  }

  const lockNow = () => {
    if (waiting.length === 0) {
      buzz('slam')
      runAction(actions.lockRound)
      return
    }
    // Someone is missing: the host fills in the gaps before locking.
    setSheet({ mode: 'lock', roundIndex, seed: submittedEntries() })
  }

  const nudge = (seat) => {
    buzz('tap')
    setNudged((prev) => ({ ...prev, [seat.seatId]: Date.now() }))
    runAction(actions.nudge, seat.seatId)
    showToast(`Nudged ${seat.name}`)
  }

  const saveSheet = (entries) => {
    const current = sheet
    setSheet(null)
    playSound('bank')
    buzz('snap')
    if (current?.mode === 'correct') {
      runAction(actions.correctRound, current.existing.id, entries, 'Fixed at the table')
    } else if (current?.mode === 'lock') {
      const substitutes = {}
      for (const seat of waiting) {
        if (entries[seat.personId]) substitutes[seat.seatId] = entries[seat.personId]
      }
      runAction(actions.lockRound, substitutes)
    } else {
      runAction(actions.commitRound, entries)
    }
  }

  const canCorrect = isHost || scoringMode === SCORING_MODES.OPEN
  const callKind = def.id === 'dutch-blitz' ? 'blitz' : def.id === 'three-thirteen' ? 'out' : null
  const callLabel = callKind === 'blitz' ? 'BLITZ!' : "I'm out!"

  return (
    <div className="live-table live-page" data-game={def.id}>
      {sheet && (
        <RoundSheet
          game={game}
          def={def}
          config={config}
          roundIndex={sheet.roundIndex}
          existing={sheet.mode === 'correct' ? sheet.existing : undefined}
          seed={sheet.seed}
          subtitle={sheet.mode === 'lock'
            ? 'Fill in anyone still missing, then lock the round for everyone'
            : sheet.mode === 'correct' ? 'Fixing a locked round — everyone sees the change' : undefined}
          saveLabel={sheet.mode === 'lock' ? 'Lock round' : sheet.mode === 'correct' ? 'Save fix' : undefined}
          totals={totals}
          onSave={saveSheet}
          onClose={() => setSheet(null)}
        />
      )}

      <header className="live-table-bar">
        <button type="button" className="live-code" onClick={() => setTicketOpen(true)} aria-label={`Table code ${formatLobbyCode(room.code)} — show QR`}>
          <span className={`conn-dot ${lobby.status}`} aria-hidden="true" />
          <span className="live-code-text">{formatLobbyCode(room.code)}</span>
          <QrCode size={15} aria-hidden="true" />
        </button>
        <span className="live-table-bar-title">
          <GameGlyph gameId={def.id} size={20} />
          <span>{finished ? 'Final' : def.roundTitle(roundIndex, settings)}</span>
        </span>
        <span className="live-table-bar-meta">
          {quiet && <VolumeX size={15} aria-label="Quiet table" />}
          {lobby.spectators > 0 && <span className="spectators"><Eye size={14} aria-hidden="true" /> {lobby.spectators}</span>}
        </span>
        <button type="button" className="icon-btn" onClick={() => { runAction(actions.leave); onExit?.() }} aria-label="Leave table">
          <LogOut size={18} aria-hidden="true" />
        </button>
      </header>

      <ConnectionBanner lobby={lobby} compact />
      {lobby.round?.conflict && <p className="conn-banner warn" role="alert">{lobby.round.conflict}</p>}

      {def.HeaderAccent && !finished && (
        <def.HeaderAccent game={game} totals={totals} standings={standings} status={status} config={config} />
      )}

      {def.id === 'farkle' && playing && <TurnTicker turn={lobby.turn} seat={turnSeat} settings={settings} />}

      {lockAt && playing && (
        <div className="reveal-countdown" role="status" aria-live="assertive">
          <Timer size={18} aria-hidden="true" />
          <span>Everyone's in — revealing in <strong>{Math.max(1, Math.ceil(remaining / 1000))}</strong>…</span>
          {isHost && <button type="button" className="btn small ghost" onClick={() => runAction(actions.cancelAutoLock)}>Wait</button>}
        </div>
      )}

      {flash && (
        <div className="lock-flash" key={flash.id}><Stamp kind="bank" label={flash.label} /></div>
      )}

      <Scoreboard
        game={game}
        def={def}
        standings={standings}
        target={target}
        config={config}
        deltas={deltas}
        presence={presence}
        statuses={playing ? statuses : null}
      />

      {playing && lobby.round && (
        <div className="round-status" aria-label="Round status">
          <span className="round-status-count">{submitted} of {seats.length} in</span>
          <span className="round-status-bar" style={{ '--progress': seats.length ? submitted / seats.length : 0 }} aria-hidden="true"><span /></span>
        </div>
      )}

      {playing && callKind && mySeat && (
        <HoldButton className={`call-btn call-${callKind}`} label={`Hold to call ${callLabel}`} onConfirm={() => runAction(actions.call, callKind, mySeat.seatId)}>
          {callLabel}
        </HoldButton>
      )}

      {playing && selfScoring && mySeat && (
        <MyEntryCard
          key={`${roundIndex}:${mySeat.seatId}`}
          lobby={lobby}
          def={def}
          game={game}
          totals={totals}
          seat={mySeat}
          draft={myDraft}
          roundIndex={roundIndex}
          waitingNames={waitingNames}
          isHost={isHost}
        />
      )}

      {playing && !mySeat && lobby.role === 'spectator' && (
        <p className="hint watching-note"><Eye size={14} aria-hidden="true" /> You're watching this table.</p>
      )}

      {playing && (
        <div className="live-actions">
          {iCanCommit && (
            <button type="button" className="btn primary big" onClick={() => setSheet({ mode: 'commit', roundIndex, seed: submittedEntries() })}>
              Score {def.roundNoun.toLowerCase()} {roundIndex + 1}
            </button>
          )}
          {isHost && selfScoring && (
            <button type="button" className="btn brass" disabled={submitted === 0} onClick={lockNow}>
              <Lock size={16} aria-hidden="true" />
              {waiting.length === 0 ? 'Lock round' : `Fill in ${waiting.length} & lock`}
            </button>
          )}
          {isHost && game.rounds.length > 0 && (
            <button type="button" className="btn ghost" onClick={() => runAction(actions.finishGame)}>
              <Flag size={16} aria-hidden="true" /> Finish game
            </button>
          )}
        </div>
      )}

      {playing && waiting.length > 0 && (mySeat || isHost) && (
        <ul className="waiting-list" aria-label="Still entering">
          {waiting.filter((seat) => seat.seatId !== mySeatId).map((seat) => {
            const draftState = drafts[seat.seatId]?.state ?? 'empty'
            const cooling = nudged[seat.seatId] && Date.now() - nudged[seat.seatId] < NUDGE_COOLDOWN_MS
            return (
              <li key={seat.seatId}>
                <PlayerChip player={{ id: seat.personId, name: seat.name }} index={seat.order} size="sm" presence={seat.claimedBy ? seat.presence : 'away'} />
                <span>{seat.name}</span>
                <span className={`status-pill ${draftState}`}>{draftState === 'editing' ? 'Entering…' : 'Waiting'}</span>
                {seat.claimedBy && (
                  <button type="button" className="btn small ghost" disabled={cooling} onClick={() => nudge(seat)} aria-label={`Nudge ${seat.name}`}>
                    <BellRing size={14} aria-hidden="true" /> Nudge
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {finished && victoryDismissed && (
        <div className="winner-banner live-winner">
          <Trophy size={20} aria-hidden="true" />
          <strong>{winnerLabel}</strong>
          {isHost
            ? <button type="button" className="btn primary" onClick={() => runAction(actions.rematch)}>Rematch at this table</button>
            : <span className="hint">Waiting for the host to call a rematch…</span>}
        </div>
      )}

      {game.rounds.length > 0 && (
        <section className="history">
          <h2 className="section-title">History {canCorrect && <small>tap a row to fix it</small>}</h2>
          <div className="table-scroll">
            <table className="history-table">
              <thead>
                <tr>
                  <th className="sticky-col">{config.roundNoun}</th>
                  {game.players.map((p, i) => (
                    <th key={p.id}><PlayerChip player={p} index={i} size="sm" takenColors={tokenColors[p.id]?.taken} /><span>{p.name}</span></th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {game.rounds.map((round, i) => (
                  <tr
                    key={round.id ?? i}
                    {...(canCorrect ? {
                      role: 'button',
                      tabIndex: 0,
                      'aria-label': `Fix ${config.roundNoun.toLowerCase()} ${i + 1}`,
                      onClick: () => setSheet({ mode: 'correct', roundIndex: i, existing: round }),
                      onKeyDown: (event) => {
                        if (event.key !== 'Enter' && event.key !== ' ') return
                        event.preventDefault()
                        setSheet({ mode: 'correct', roundIndex: i, existing: round })
                      },
                    } : {})}
                  >
                    <th className="sticky-col">{i + 1}</th>
                    {game.players.map((p) => (
                      <td key={p.id}>{round.entries?.[p.id] ? def.entrySummary(round.entries[p.id], settings) : '–'}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th className="sticky-col">Total</th>
                  {game.players.map((p) => <td key={p.id}><strong>{(totals[p.id]?.total ?? 0).toLocaleString()}</strong></td>)}
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      )}

      {toast && <div className="live-toast" role="status">{toast}</div>}

      <ReactionsOverlay lobby={lobby} gameId={def.id} />

      {ticketOpen && <TicketFullscreen code={room.code} url={url} onClose={() => setTicketOpen(false)} />}

      {finished && !victoryDismissed && winners.length > 0 && (
        <VictoryStage
          game={game}
          def={def}
          config={config}
          standings={standings}
          winnerLabel={winnerLabel}
          onDismiss={() => setVictoryDismissed(true)}
          onRematch={isHost ? () => runAction(actions.rematch) : undefined}
          rematchLabel="Rematch at this table"
          publication={publication}
          onRetryPublication={actions.retryPublication ? () => runAction(actions.retryPublication) : undefined}
        />
      )}
    </div>
  )
}
