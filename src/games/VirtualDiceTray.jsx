import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Dices, Flame, Sparkles } from '../ui/icons.js'
import { buzz, isReducedMotion, playSound } from '../fx/index.js'
import Odometer from '../ui/Odometer.jsx'
import Stamp from '../ui/Stamp.jsx'
import DieFace from './DieFace.jsx'
import DiceTray3D from './DiceTray3D.jsx'
import { bustProbability, formatOdds, riskBand } from './farkleOdds.js'
import {
  applyRollToTurn,
  createTurnState,
  DEFAULT_VIRTUAL_SETTINGS,
  evaluateRollSelection,
  lockSelectedDice,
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
 * Reusable tactile Virtual Farkle dice tray — renders the real Three.js 3D
 * physics dice tray (with automatic 2D fallback when WebGL / motion is off).
 */
export function VirtualDiceTray({
  settings = DEFAULT_VIRTUAL_SETTINGS,
  playerName = 'You',
  onBoard = true,
  isBot = false,
  readOnly = false,
  botActionNote = null,
  turn,
  setTurn,
  rolling,
  rollKey = null,
  piggybackInfo = null,
  onPiggybackRoll = null,
  onToggleDie = null,
  onSelectIndices = null,
  onTriggerRoll,
  onKeepAndRoll,
  onBank,
  onContinueFarkle,
  onRollSettled,
  moment,
  compact = false,
}) {
  const [use3D, setUse3D] = useState(() => !isReducedMotion())
  const lockedView = isBot || readOnly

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
  const mustRollFirst = Boolean(turn.piggyback && turn.rollNumber === 0)
  const canBank = !lockedView && !rolling && !mustRollFirst && totalIfBanked > 0
    && (turn.phase === 'ready' || (turn.phase === 'rolled' && evalResult.validSelection))
  const showPiggybackOffer = !lockedView && !rolling && turn.phase === 'ready' && turn.rollNumber === 0
    && !turn.piggyback && Boolean(piggybackInfo?.eligible && piggybackInfo?.offer && onPiggybackRoll)
  const piggybackRisk = showPiggybackOffer
    ? bustProbability(piggybackInfo.offer.diceRemaining, settings)
    : null

  const handleToggleDie = (idx) => {
    if (lockedView || rolling || turn.phase !== 'rolled') return
    const isSelected = turn.selected.includes(idx)
    playSound(isSelected ? 'flick' : 'clack')
    buzz('die')
    if (onToggleDie) onToggleDie(idx)
    else setTurn?.((prev) => toggleTurnDie(prev, idx))
  }

  const selectAllScoring = () => {
    if (lockedView || rolling || turn.phase !== 'rolled' || !evalResult.bestAutoIndices.length) return
    playSound('clack')
    buzz('die')
    if (onSelectIndices) onSelectIndices(evalResult.bestAutoIndices)
    else setTurn?.((prev) => ({ ...prev, selected: evalResult.bestAutoIndices }))
  }

  return (
    <div
      className={`vf-tray${compact ? ' vf-inline' : ''}${!rolling && turn.phase === 'farkled' ? ' farkled' : ''}${moment?.kind === 'hot' ? ' hot' : ''}`}
    >
      <div className="vf-tray-top">
        <div className="vf-turn-hero">
          <span className="vf-turn-who">
            {isBot ? <Sparkles size={13} aria-hidden="true" /> : <Dices size={13} aria-hidden="true" />}
            {playerName === 'You' ? 'Your turn' : `${playerName}\u2019s turn`}
            {turn.piggyback && (
              <span className="vf-piggyback-badge" title={`Piggybacking on ${turn.piggyback.fromPlayerName}`}>
                Piggyback
              </span>
            )}
            {turn.hotStreak > 0 && (
              <span className="badge live" style={{ marginLeft: 4 }}>
                <Flame size={11} aria-hidden="true" /> Hot ×{turn.hotStreak}
              </span>
            )}
          </span>
          <span className="vf-turn-total">
            <Odometer value={turn.turnPoints} />
            {!rolling && evalResult.validSelection && (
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
            <span key={gi} className={`vf-kept-group${group.piggybackFrom ? ' piggyback' : ''}`}>
              {group.piggybackFrom ? (
                <span className="vf-kept-piggy-tag">From {group.piggybackFrom}</span>
              ) : (
                group.faces.map((f, fi) => (
                  <span key={fi} className="vf-mini-die">{f}</span>
                ))
              )}
              <span>+{group.score.toLocaleString()}</span>
            </span>
          ))}
        </div>
      )}

      {use3D ? (
        <div className="vf-3d-wrap">
          <DiceTray3D
            faces={turn.rolled}
            diceAvailable={turn.diceAvailable}
            phase={rolling ? 'rolling' : turn.phase}
            rollNumber={rollKey ?? turn.rollNumber}
            selected={turn.selected}
            moment={moment}
            disabled={lockedView || rolling}
            compact={compact}
            onToggleDie={handleToggleDie}
            onSwipeRoll={onTriggerRoll}
            onRollSettled={onRollSettled}
            onUnavailable={() => setUse3D(false)}
          />
          {!rolling && turn.rolled.length > 0 && (
            <div className="vf-3d-pills" role="group" aria-label="Rolled dice quick toggles">
              {turn.rolled.map((face, idx) => {
                const isSelected = turn.selected.includes(idx)
                return (
                  <button
                    key={`${rollKey ?? turn.rollNumber}-pill-${idx}`}
                    type="button"
                    className={`vf-pill-die${isSelected ? ' selected' : ''}${turn.phase === 'farkled' ? ' farkled-die' : ''}`}
                    data-face={face}
                    disabled={lockedView || turn.phase !== 'rolled'}
                    aria-pressed={isSelected}
                    aria-label={`Die ${idx + 1}, showing ${face}${isSelected ? ', selected' : ''}`}
                    onClick={() => handleToggleDie(idx)}
                  >
                    <DieFace face={face} />
                    {isSelected && <span className="vf-pill-check" aria-hidden="true"><Check size={10} /></span>}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      ) : (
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

          {turn.rolled.length > 0 && turn.rolled.map((face, idx) => {
            const isSelected = turn.selected.includes(idx)
            return (
                  <button
                    key={`${rollKey ?? turn.rollNumber}-${idx}`}
                    type="button"
                    className={`vf-die${isSelected ? ' selected' : ''}${rolling ? ' rolling' : ''}${turn.phase === 'farkled' && !rolling ? ' farkled-die' : ''}`}
                    data-face={face}
                    style={{ '--tilt': `${TILTS[idx % TILTS.length]}deg`, animationDelay: `${idx * 28}ms` }}
                    disabled={lockedView || rolling || turn.phase !== 'rolled'}
                    aria-pressed={isSelected}
                    aria-label={`Die ${idx + 1}, showing ${face}${isSelected ? ', selected' : ''}`}
                    onClick={() => handleToggleDie(idx)}
                  >
                <DieFace face={face} />
                {isSelected && <span className="vf-die-badge" aria-hidden="true"><Check size={12} /></span>}
              </button>
            )
          })}
        </div>
      )}

      {!rolling && moment && (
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
              <span>Tap scoring dice to keep (best in roll: +{evalResult.rollBest.score.toLocaleString()})</span>
            )
          ) : showPiggybackOffer ? (
            <span>
              Piggyback on <strong>{piggybackInfo.offer.playerName}</strong> (+{piggybackInfo.offer.points.toLocaleString()} with{' '}
              {piggybackInfo.offer.diceRemaining} {piggybackInfo.offer.diceRemaining === 1 ? 'die' : 'dice'},{' '}
              {formatOdds(piggybackRisk)} bust risk) or roll 6 fresh dice.
            </span>
          ) : piggybackInfo?.reason === 'not-on-board' && piggybackInfo.offer && turn.phase === 'ready' && turn.rollNumber === 0 ? (
            <span>
              Not on board yet · reach {opening.toLocaleString()}+ in one turn to unlock piggybacking (
              {piggybackInfo.offer.playerName} left +{piggybackInfo.offer.points.toLocaleString()}).
            </span>
          ) : belowOpening && turn.turnPoints > 0 ? (
            <span>Need {opening.toLocaleString()}+ in one turn to get on the board.</span>
          ) : (
            <span>
              {!onBoard && opening > 0
                ? `Not on board yet · need ${opening.toLocaleString()}+ in one turn`
                : 'Swipe up on the felt or tap Roll'}
            </span>
          )}
        </div>
        {!lockedView && !rolling && turn.phase === 'rolled' && evalResult.bestAutoIndices.length > 0 && (
          <button type="button" className="chip" onClick={selectAllScoring}>
            Select scoring (+{evalResult.rollBest.score.toLocaleString()})
          </button>
        )}
      </div>

      {!lockedView && (
        <div className="vf-controls">
          {turn.phase === 'ready' && showPiggybackOffer && (
            <>
              <button
                type="button"
                className="btn brass vf-roll-btn vf-piggyback-btn vf-full"
                disabled={rolling}
                onClick={onPiggybackRoll}
              >
                <Flame size={18} aria-hidden="true" />
                <span>
                  Piggyback +{piggybackInfo.offer.points.toLocaleString()} · Roll {piggybackInfo.offer.diceRemaining}{' '}
                  {piggybackInfo.offer.diceRemaining === 1 ? 'die' : 'dice'}
                </span>
              </button>
              <button
                type="button"
                className="btn primary vf-roll-btn vf-full"
                disabled={rolling}
                onClick={onTriggerRoll}
              >
                <Dices size={19} aria-hidden="true" />
                Fresh turn · Roll 6 dice
              </button>
            </>
          )}

          {turn.phase === 'ready' && !showPiggybackOffer && (
            <>
              <button
                type="button"
                className={`btn primary vf-roll-btn${turn.turnPoints === 0 || mustRollFirst ? ' vf-full' : ''}`}
                disabled={rolling}
                onClick={onTriggerRoll}
              >
                <Dices size={19} aria-hidden="true" />
                Roll {turn.diceAvailable} {turn.diceAvailable === 1 ? 'die' : 'dice'}
              </button>
              {turn.turnPoints > 0 && !mustRollFirst && (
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
                  <><Flame size={18} aria-hidden="true" /> Hot Dice · Roll 6!</>
                ) : (
                  <><Dices size={18} aria-hidden="true" /> Keep &amp; Roll {evalResult.nextDiceCount}</>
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

          {turn.phase === 'farkled' && !rolling && (
            <button
              type="button"
              className="btn primary vf-roll-btn vf-full"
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
  const pendingTurnRef = useRef(null)
  const safetyTimerRef = useRef(null)

  useEffect(() => () => { if (safetyTimerRef.current) clearTimeout(safetyTimerRef.current) }, [])

  const settleRoll = () => {
    if (safetyTimerRef.current) clearTimeout(safetyTimerRef.current)
    safetyTimerRef.current = null
    const next = pendingTurnRef.current
    if (!next) {
      setRolling(false)
      return
    }
    pendingTurnRef.current = null
    setRolling(false)
    if (next.phase === 'farkled') {
      setMoment({ kind: 'farkle', label: 'Farkle!', sub: next.turnPoints ? `−${next.turnPoints.toLocaleString()} lost` : null, key: Date.now() })
      playSound('womp')
      buzz('bust')
      onTick?.({ points: 0, diceLeft: next.rolled.length, hotDice: next.hotStreak, status: 'farkled', bustRisk: null })
    } else {
      onTick?.({ points: next.turnPoints, diceLeft: next.rolled.length, hotDice: next.hotStreak, status: 'rolling', bustRisk: bustProbability(next.rolled.length, settings) })
    }
  }

  const runRoll = (baseTurn) => {
    if (safetyTimerRef.current) clearTimeout(safetyTimerRef.current)
    const next = applyRollToTurn(baseTurn, settings)
    pendingTurnRef.current = next
    setRolling(true)
    setMoment(null)
    buzz('die')
    setTurn(next)
    safetyTimerRef.current = setTimeout(settleRoll, 960)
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
    setMoment({ kind: 'bank', label: 'Banked', sub: `+${finalPoints.toLocaleString()}`, key: Date.now() })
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
      onRollSettled={settleRoll}
      moment={moment}
      compact
    />
  )
}
