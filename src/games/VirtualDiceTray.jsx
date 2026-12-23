import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Dices, Flame, Sparkles } from '../ui/icons.js'
import { buzz, playSound } from '../fx/index.js'
import Odometer from '../ui/Odometer.jsx'
import Stamp from '../ui/Stamp.jsx'
import DieFace from './DieFace.jsx'
import { bustProbability, formatOdds, riskBand } from './farkleOdds.js'
import {
  applyRollToTurn,
  createTurnState,
  DEFAULT_VIRTUAL_SETTINGS,
  evaluateRollSelection,
  lockSelectedDice,
  rollDice,
  toggleTurnDie,
} from './virtualFarkleEngine.js'

const TILTS = [-3.5, 2.5, -2, 3, -1.5, 2]

function RiskMini({ probability, diceCount }) {
  const band = riskBand(probability)
  const pct = probability ?? 0
  const radius = 26
  const length = Math.PI * radius
  return (
    <div className={`risk-arc risk-${band}`} aria-label={`Bust risk ${formatOdds(probability)} rolling ${diceCount} dice`}>
      <svg viewBox="0 0 64 38" width="84" height="48" aria-hidden="true">
        <path d="M6 34 A26 26 0 0 1 58 34" className="risk-track" />
        <path
          d="M6 34 A26 26 0 0 1 58 34"
          className="risk-fill"
          style={{ strokeDasharray: `${length}`, strokeDashoffset: `${length * (1 - pct)}` }}
        />
      </svg>
      <span className="risk-value">{formatOdds(probability)}</span>
      <span className="risk-label">{diceCount} {diceCount === 1 ? 'die' : 'dice'} risk</span>
    </div>
  )
}

/**
 * Reusable tactile Virtual Farkle dice tray — used both in the full
 * VirtualFarkle game AND embedded inline inside Farkle's scorekeeper EntryFields.
 */
export function VirtualDiceTray({
  settings = DEFAULT_VIRTUAL_SETTINGS,
  playerName = 'You',
  onBoard = true,
  isBot = false,
  botActionNote = null,
  turn,
  setTurn,
  rolling,
  onTriggerRoll,
  onKeepAndRoll,
  onBank,
  onContinueFarkle,
  moment,
  compact = false,
}) {
  const evalResult = useMemo(
    () => evaluateRollSelection(turn.rolled, turn.selected, settings),
    [turn.rolled, turn.selected, settings],
  )
  const totalIfBanked = turn.turnPoints + (evalResult.validSelection ? evalResult.selectedScore : 0)
  const riskDice = turn.phase === 'rolled' && evalResult.validSelection
    ? evalResult.nextDiceCount
    : turn.diceAvailable
  const risk = bustProbability(riskDice, settings)
  const opening = settings.opening ?? 500
  const belowOpening = !onBoard && opening > 0 && totalIfBanked < opening
  const canBank = !isBot && !rolling && totalIfBanked > 0
    && (turn.phase === 'ready' || (turn.phase === 'rolled' && evalResult.validSelection))

  const selectAllScoring = () => {
    if (isBot || rolling || turn.phase !== 'rolled' || !evalResult.bestAutoIndices.length) return
    playSound('clack')
    buzz('die')
    setTurn((prev) => ({ ...prev, selected: evalResult.bestAutoIndices }))
  }

  return (
    <div
      className={`vf-tray${compact ? ' vf-inline' : ''}${turn.phase === 'farkled' ? ' farkled' : ''}${moment?.kind === 'hot' ? ' hot' : ''}`}
    >
      <div className="vf-tray-top">
        <div className="vf-turn-hero">
          <span className="vf-turn-who">
            {isBot ? <Sparkles size={13} aria-hidden="true" /> : <Dices size={13} aria-hidden="true" />}
            {playerName === 'You' ? 'Your turn' : `${playerName}\u2019s turn`}
            {turn.hotStreak > 0 && (
              <span className="badge live" style={{ marginLeft: 4 }}>
                <Flame size={11} aria-hidden="true" /> Hot ×{turn.hotStreak}
              </span>
            )}
          </span>
          <span className="vf-turn-total">
            <Odometer value={turn.turnPoints} />
            {evalResult.validSelection && (
              <span className="vf-turn-pending">+{evalResult.selectedScore.toLocaleString()}</span>
            )}
          </span>
        </div>
        <RiskMini probability={risk} diceCount={riskDice} />
      </div>

      {turn.keptGroups.length > 0 && (
        <div className="vf-kept-rail" aria-label="Kept dice this turn">
          <span className="vf-kept-label">Kept</span>
          {turn.keptGroups.map((group, gi) => (
            <span key={gi} className="vf-kept-group">
              {group.faces.map((f, fi) => (
                <span key={fi} className="vf-mini-die">{f}</span>
              ))}
              <span>+{group.score.toLocaleString()}</span>
            </span>
          ))}
        </div>
      )}

      <div className="vf-dice-stage">
        {turn.phase === 'ready' && !rolling && (
          <div className="vf-ready-prompt">
            <div className="vf-ready-dice-ghost" aria-hidden="true">
              {Array.from({ length: turn.diceAvailable }, (_, i) => <span key={i} />)}
            </div>
            <span>
              {turn.rollNumber === 0
                ? `Ready to roll ${turn.diceAvailable} dice`
                : `Roll ${turn.diceAvailable} remaining ${turn.diceAvailable === 1 ? 'die' : 'dice'} or bank ${turn.turnPoints.toLocaleString()}`}
            </span>
          </div>
        )}

        {(turn.rolled.length > 0) && turn.rolled.map((face, idx) => {
          const isSelected = turn.selected.includes(idx)
          return (
            <button
              key={`${turn.rollNumber}-${idx}`}
              type="button"
              className={`vf-die${isSelected ? ' selected' : ''}${rolling ? ' rolling' : ''}${turn.phase === 'farkled' && !rolling ? ' farkled-die' : ''}`}
              data-face={face}
              style={{ '--tilt': `${TILTS[idx % TILTS.length]}deg`, animationDelay: `${idx * 28}ms` }}
              disabled={isBot || rolling || turn.phase !== 'rolled'}
              aria-pressed={isSelected}
              aria-label={`Die ${idx + 1}, showing ${face}${isSelected ? ', selected' : ''}`}
              onClick={() => {
                playSound(isSelected ? 'flick' : 'clack')
                buzz('die')
                setTurn((prev) => toggleTurnDie(prev, idx))
              }}
            >
              <DieFace face={face} />
              {isSelected && <span className="vf-die-badge" aria-hidden="true"><Check size={12} /></span>}
            </button>
          )
        })}
      </div>

      {moment && (
        <div className="vf-moment-overlay" key={moment.key}>
          <Stamp kind={moment.kind} label={moment.label} sublabel={moment.sub} />
        </div>
      )}

      <div className="vf-feedback" aria-live="polite">
        <div className="vf-feedback-left">
          {botActionNote ? (
            <span>{botActionNote}</span>
          ) : rolling ? (
            <span>Rolling {turn.diceAvailable} {turn.diceAvailable === 1 ? 'die' : 'dice'}…</span>
          ) : turn.phase === 'farkled' ? (
            <span className="vf-feedback-error">
              Farkle! No scoring dice{turn.turnPoints > 0 ? ` — lost ${turn.turnPoints.toLocaleString()} points` : ''}.
            </span>
          ) : turn.phase === 'rolled' ? (
            evalResult.hasStraySelection ? (
              <span className="vf-feedback-error">Remove non-scoring dice to keep or bank.</span>
            ) : evalResult.validSelection ? (
              <>
                <span className="vf-feedback-score">+{evalResult.selectedScore.toLocaleString()}</span>
                <span>
                  {evalResult.breakdown.filter((b) => b.points > 0).map((b) => b.label).join(' + ')}
                </span>
                {evalResult.triggersHotDice && (
                  <span className="badge live">Hot dice!</span>
                )}
              </>
            ) : (
              <span>Tap scoring dice to set aside (best in roll: +{evalResult.rollBest.score.toLocaleString()})</span>
            )
          ) : belowOpening && turn.turnPoints > 0 ? (
            <span>Need {opening.toLocaleString()}+ in one turn to get on the board.</span>
          ) : (
            <span>
              {!onBoard && opening > 0
                ? `Not on board yet · need ${opening.toLocaleString()}+ in one turn`
                : 'Roll to start building your turn'}
            </span>
          )}
        </div>
        {!isBot && !rolling && turn.phase === 'rolled' && evalResult.bestAutoIndices.length > 0 && (
          <button type="button" className="chip" onClick={selectAllScoring}>
            Select scoring (+{evalResult.rollBest.score.toLocaleString()})
          </button>
        )}
      </div>

      {!isBot && (
        <div className="vf-controls">
          {turn.phase === 'ready' && (
            <>
              <button
                type="button"
                className={`btn primary vf-roll-btn${turn.turnPoints === 0 ? ' vf-full' : ''}`}
                disabled={rolling}
                onClick={onTriggerRoll}
              >
                <Dices size={20} aria-hidden="true" />
                Roll {turn.diceAvailable} {turn.diceAvailable === 1 ? 'die' : 'dice'}
              </button>
              {turn.turnPoints > 0 && (
                <button
                  type="button"
                  className="btn brass vf-roll-btn"
                  disabled={!canBank}
                  onClick={onBank}
                >
                  Bank {totalIfBanked.toLocaleString()}
                </button>
              )}
            </>
          )}

          {turn.phase === 'rolled' && (
            <>
              <button
                type="button"
                className="btn primary vf-roll-btn"
                disabled={rolling || !evalResult.validSelection}
                onClick={onKeepAndRoll}
              >
                {evalResult.triggersHotDice ? (
                  <><Flame size={19} aria-hidden="true" /> Hot Dice · Roll 6!</>
                ) : (
                  <><Dices size={19} aria-hidden="true" /> Keep &amp; Roll {evalResult.nextDiceCount}</>
                )}
              </button>
              <button
                type="button"
                className="btn brass vf-roll-btn"
                disabled={!canBank}
                onClick={onBank}
              >
                {belowOpening
                  ? `End (${totalIfBanked.toLocaleString()} < ${opening})`
                  : `Bank ${totalIfBanked.toLocaleString()}`}
              </button>
            </>
          )}

          {turn.phase === 'farkled' && (
            <button
              type="button"
              className="btn primary vf-roll-btn vf-full"
              disabled={rolling}
              onClick={onContinueFarkle}
            >
              Next turn →
            </button>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Embedded Virtual Dice Roller for Farkle's scorebook / Live Table EntryFields.
 */
export function InlineVirtualRoller({ settings, onBoard = true, playerName = 'You', onBank, onFarkle, onTick }) {
  const [turn, setTurn] = useState(() => createTurnState())
  const [rolling, setRolling] = useState(false)
  const [moment, setMoment] = useState(null)
  const rollTimer = useRef(null)

  useEffect(() => () => { if (rollTimer.current) clearTimeout(rollTimer.current) }, [])

  const runRoll = (baseTurn) => {
    setRolling(true)
    setMoment(null)
    const count = baseTurn.diceAvailable || 6
    for (let i = 0; i < Math.min(count, 4); i += 1) {
      setTimeout(() => playSound('clack'), i * 55)
    }
    buzz('die')
    setTurn((prev) => ({ ...prev, phase: 'rolled', rolled: rollDice(count), selected: [] }))
    rollTimer.current = setTimeout(() => {
      const next = applyRollToTurn(baseTurn, settings)
      setTurn(next)
      setRolling(false)
      if (next.phase === 'farkled') {
        setMoment({ kind: 'farkle', label: 'Farkle!', sub: next.turnPoints ? `−${next.turnPoints.toLocaleString()} lost` : null, key: Date.now() })
        playSound('womp')
        buzz('bust')
        onTick?.({ points: 0, diceLeft: count, hotDice: next.hotStreak, status: 'farkled', bustRisk: null })
      } else {
        onTick?.({ points: next.turnPoints, diceLeft: next.rolled.length, hotDice: next.hotStreak, status: 'rolling', bustRisk: bustProbability(next.rolled.length, settings) })
      }
    }, 340)
  }

  const handleKeepAndRoll = () => {
    const locked = lockSelectedDice(turn, settings)
    if (!locked.ok) return
    if (locked.hot) {
      setMoment({ kind: 'hot', label: 'Hot Dice!', sub: `${locked.turn.hotStreak}× · roll all six`, key: Date.now() })
      playSound('hot')
      buzz('hot')
    } else {
      playSound('ting')
    }
    setTurn(locked.turn)
    runRoll(locked.turn)
  }

  const handleBank = () => {
    let finalPoints = turn.turnPoints
    let finalHot = turn.hotStreak
    if (turn.phase === 'rolled' && turn.selected.length > 0) {
      const locked = lockSelectedDice(turn, settings)
      if (!locked.ok) return
      finalPoints = locked.turn.turnPoints
      finalHot = locked.turn.hotStreak
    }
    playSound('bank')
    buzz('crown')
    onTick?.({ points: finalPoints, diceLeft: turn.diceAvailable, hotDice: finalHot, status: 'banked', bustRisk: null })
    onBank(finalPoints)
    setTurn(createTurnState())
  }

  const handleFarkleDone = () => {
    onFarkle()
    setTurn(createTurnState())
    setMoment(null)
  }

  return (
    <VirtualDiceTray
      settings={settings}
      playerName={playerName}
      onBoard={onBoard}
      turn={turn}
      setTurn={setTurn}
      rolling={rolling}
      onTriggerRoll={() => runRoll(turn)}
      onKeepAndRoll={handleKeepAndRoll}
      onBank={handleBank}
      onContinueFarkle={handleFarkleDone}
      moment={moment}
      compact
    />
  )
}
