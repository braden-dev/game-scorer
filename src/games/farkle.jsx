import { useEffect, useMemo, useRef, useState } from 'react'
import { num } from '../lib/util.js'
import { NumberField } from '../components/fields.jsx'
import { buzz, playSound } from '../fx/index.js'
import Stamp from '../ui/Stamp.jsx'
import Odometer from '../ui/Odometer.jsx'
import DieFace from './DieFace.jsx'
import { scoreDice, describeDice } from './farkleScoring.js'
import { bustProbability, formatOdds, riskBand } from './farkleOdds.js'
import { InlineVirtualRoller } from './VirtualDiceTray.jsx'

const FACES = [1, 2, 3, 4, 5, 6]
const EMPTY = [0, 0, 0, 0, 0, 0, 0]
const LONG_PRESS_MS = 450

function sumCounts(counts) {
  return counts.reduce((a, b) => a + b, 0)
}

/**
 * One tappable die with three ways to take a die back: right-click,
 * long-press, or tapping its count badge.
 */
function Die({ face, count, onAdd, onRemove, disabled }) {
  const timer = useRef(null)
  const longPressed = useRef(false)
  const clear = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => clear, [])

  return (
    <span className={`die-wrap${count > 0 ? ' active' : ''}`}>
      <button
        type="button"
        className={`die${count > 0 ? ' active' : ''}`}
        aria-label={`Add a ${face}${count ? ` (${count} selected)` : ''}`}
        disabled={disabled && count === 0}
        onClick={() => {
          if (longPressed.current) {
            longPressed.current = false
            return
          }
          if (!disabled) onAdd()
        }}
        onContextMenu={(e) => {
          e.preventDefault()
          if (longPressed.current) return
          clear()
          if (count > 0) onRemove()
        }}
        onPointerDown={(e) => {
          longPressed.current = false
          clear()
          if (count > 0 && (e.button === 0 || e.button === undefined)) {
            timer.current = setTimeout(() => {
              longPressed.current = true
              onRemove()
            }, LONG_PRESS_MS)
          }
        }}
        onPointerUp={clear}
        onPointerLeave={clear}
        onPointerCancel={clear}
      >
        <DieFace face={face} />
      </button>
      {count > 0 && (
        <button
          type="button"
          className="die-count"
          onClick={onRemove}
          aria-label={`Remove a ${face}`}
        >
          {count}
        </button>
      )}
    </span>
  )
}

/** Dice picker shared by the turn tracker. `max` caps how many dice can be selected. */
function DicePicker({ counts, setCounts, max = 6 }) {
  const used = sumCounts(counts)
  const bump = (face, delta) => {
    setCounts((prev) => {
      const total = sumCounts(prev)
      if (delta > 0 && total >= max) return prev
      const next = prev.slice()
      next[face] = Math.max(0, next[face] + delta)
      return next
    })
    if (delta > 0) {
      playSound('clack')
      buzz('die')
    } else {
      playSound('flick')
    }
  }
  return (
    <>
      <div className="dice-row">
        {FACES.map((face) => (
          <Die
            key={face}
            face={face}
            count={counts[face]}
            disabled={used >= max}
            onAdd={() => bump(face, 1)}
            onRemove={() => bump(face, -1)}
          />
        ))}
      </div>
      <div className="dice-row subtle">
        {FACES.map((face) => (
          <button
            key={face}
            type="button"
            className="minus"
            onClick={() => bump(face, -1)}
            disabled={!counts[face]}
            aria-label={`Remove a ${face}`}
          >
            −{face}
          </button>
        ))}
      </div>
    </>
  )
}

function RiskArc({ probability, diceLeft }) {
  const band = riskBand(probability)
  const pct = probability === null ? 0 : probability
  const radius = 30
  const length = Math.PI * radius
  return (
    <div className={`risk-arc risk-${band}`} role="img" aria-label={`Bust risk ${formatOdds(probability)} rolling ${diceLeft} dice`}>
      <svg viewBox="0 0 72 42" width="96" height="56" aria-hidden="true">
        <path d="M6 38 A30 30 0 0 1 66 38" className="risk-track" />
        <path
          d="M6 38 A30 30 0 0 1 66 38"
          className="risk-fill"
          style={{ strokeDasharray: `${length}`, strokeDashoffset: `${length * (1 - pct)}` }}
        />
      </svg>
      <span className="risk-value">{formatOdds(probability)}</span>
      <span className="risk-label">bust risk · {diceLeft} {diceLeft === 1 ? 'die' : 'dice'}</span>
    </div>
  )
}

/**
 * Live turn tracker: set aside scoring dice keep by keep, watch the bust odds
 * for the dice still in hand, then Bank or Farkle.
 */
export function TurnTracker({ settings, onBank, onFarkle, onTick, opening = 0, onBoard = true }) {
  const [keeps, setKeeps] = useState([])
  const [diceLeft, setDiceLeft] = useState(6)
  const [hotStreak, setHotStreak] = useState(0)
  const [counts, setCounts] = useState(EMPTY)
  const [moment, setMoment] = useState(null) // { kind, label, sub, key }

  const selection = useMemo(() => scoreDice(counts, settings), [counts, settings])
  const selected = sumCounts(counts)
  const breakdown = useMemo(() => (selected ? describeDice(counts, settings) : []), [counts, settings, selected])
  const turnPoints = keeps.reduce((sum, keep) => sum + keep.score, 0)
  const risk = bustProbability(diceLeft, settings)
  const strayDice = selected > 0 && selection.dice < selected
  const canKeep = selected > 0 && selection.score > 0 && !strayDice
  const belowOpening = !onBoard && opening > 0 && turnPoints < opening

  const tick = (patch) => {
    onTick?.({
      points: turnPoints,
      diceLeft,
      hotDice: hotStreak,
      status: 'rolling',
      bustRisk: risk,
      ...patch,
    })
  }

  const keep = () => {
    if (!canKeep) return
    const remaining = diceLeft - selection.dice
    const nextPoints = turnPoints + selection.score
    setKeeps((prev) => [...prev, { score: selection.score, dice: selection.dice, before: diceLeft, hot: remaining <= 0 }])
    setCounts(EMPTY)
    if (remaining <= 0) {
      setDiceLeft(6)
      setHotStreak((n) => n + 1)
      setMoment({ kind: 'hot', label: 'Hot dice', sub: `${hotStreak + 1}× · roll all six`, key: Date.now() })
      playSound('hot')
      buzz('hot')
      tick({ points: nextPoints, diceLeft: 6, hotDice: hotStreak + 1, bustRisk: bustProbability(6, settings) })
    } else {
      setDiceLeft(remaining)
      playSound('ting')
      buzz('snap')
      tick({ points: nextPoints, diceLeft: remaining, bustRisk: bustProbability(remaining, settings) })
    }
  }

  const undoKeep = () => {
    const last = keeps.at(-1)
    if (!last) return
    setKeeps((prev) => prev.slice(0, -1))
    setDiceLeft(last.before)
    if (last.hot) setHotStreak((n) => Math.max(0, n - 1))
    playSound('flick')
  }

  const reset = () => {
    setKeeps([])
    setDiceLeft(6)
    setHotStreak(0)
    setCounts(EMPTY)
  }

  const bank = () => {
    if (turnPoints <= 0) return
    setMoment({ kind: 'bank', label: 'Bank', sub: `+${turnPoints.toLocaleString()}`, key: Date.now() })
    playSound('bank')
    buzz('crown')
    onTick?.({ points: turnPoints, diceLeft, hotDice: hotStreak, status: 'banked', bustRisk: null })
    onBank(turnPoints)
    reset()
  }

  const farkle = () => {
    setMoment({ kind: 'farkle', label: 'Farkle', sub: turnPoints ? `−${turnPoints.toLocaleString()} lost` : null, key: Date.now() })
    playSound('womp')
    buzz('bust')
    onTick?.({ points: 0, diceLeft, hotDice: hotStreak, status: 'farkled', bustRisk: null })
    onFarkle()
    reset()
  }

  return (
    <div className={`turn-tracker${moment?.kind === 'farkle' ? ' shake' : ''}`} key={moment?.kind === 'farkle' ? moment.key : 'tracker'}>
      <div className="turn-head">
        <div className="turn-points">
          <span className="turn-points-label">This turn</span>
          <Odometer value={turnPoints} className="turn-points-value" />
          {hotStreak > 0 && (
            <span className="hot-streak" aria-label={`${hotStreak} hot dice this turn`}>
              {Array.from({ length: Math.min(hotStreak, 5) }, (_, i) => <span key={i} className="flame">🔥</span>)}
            </span>
          )}
        </div>
        <RiskArc probability={risk} diceLeft={diceLeft} />
      </div>

      <div className="dice-left" aria-label={`${diceLeft} dice left to roll`}>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <span key={i} className={`dice-left-pip${i < diceLeft ? ' live' : ''}`} />
        ))}
        <span className="dice-left-label">{diceLeft} to roll</span>
      </div>

      {moment && (
        <div className="turn-moment" key={moment.key}>
          <Stamp kind={moment.kind} label={moment.label} sublabel={moment.sub} />
        </div>
      )}

      <p className="calc-hint">Tap the scoring dice you set aside ({diceLeft - selected} of {diceLeft} left). Long-press, right-click, or tap a badge to take one back.</p>
      <DicePicker counts={counts} setCounts={setCounts} max={diceLeft} />

      <div className="calc-result">
        <div className="calc-total">
          <span className="calc-total-value">{selection.score.toLocaleString()}</span>
          <span className="calc-total-label">this keep</span>
        </div>
        <ul className="calc-breakdown">
          {breakdown.length === 0 && <li className="muted">Pick the dice you are keeping.</li>}
          {breakdown.map((b, i) => (
            <li key={i} className={b.points === 0 ? 'muted' : ''}>
              <span>{b.label}</span>
              <span>{b.points ? b.points.toLocaleString() : '—'}</span>
            </li>
          ))}
        </ul>
      </div>
      {strayDice && <p className="calc-flag farkle">Only set aside dice that score.</p>}
      {keeps.length > 0 && (
        <ol className="keep-trail" aria-label="Kept so far">
          {keeps.map((k, i) => <li key={i}>+{k.score.toLocaleString()}</li>)}
        </ol>
      )}
      {belowOpening && turnPoints > 0 && (
        <p className="entry-note">Needs {opening.toLocaleString()}+ this turn to get on the board.</p>
      )}

      <div className="turn-actions">
        <button type="button" className="btn ghost" onClick={undoKeep} disabled={!keeps.length}>Undo keep</button>
        <button type="button" className="btn" onClick={keep} disabled={!canKeep}>
          Keep {canKeep ? selection.score.toLocaleString() : ''}
        </button>
        <button type="button" className="btn danger-ghost farkle-btn" onClick={farkle}>Farkle</button>
        <button type="button" className="btn primary bank-btn" onClick={bank} disabled={turnPoints <= 0}>
          Bank {turnPoints > 0 ? turnPoints.toLocaleString() : ''}
        </button>
      </div>
    </div>
  )
}

function EntryFields({ entry, setEntry, settings, totals, player, onTurnTick }) {
  const [mode, setMode] = useState('none') // 'none' | 'track' | 'roll'
  const [bust, setBust] = useState(0)
  const onBoard = totals?.[player.id]?.onBoard
  const value = num(entry.score)
  const wouldBank = onBoard || value >= settings.opening
  const isFarkle = entry.score !== '' && value === 0

  return (
    <div className="entry-fields farkle-entry">
      <div className="entry-main wrap">
        <NumberField
          value={entry.score}
          onChange={(v) => setEntry({ ...entry, score: v })}
          placeholder="0"
          suffix="pts"
        />
        <button
          type="button"
          className={`chip danger farkle-chip${isFarkle ? ' active' : ''}`}
          key={`farkle-${bust}`}
          onClick={() => {
            setBust((n) => n + 1)
            playSound('womp')
            buzz('bust')
            setEntry({ ...entry, score: '0' })
          }}
        >
          Farkle
        </button>
        <button
          type="button"
          className={`chip${mode === 'roll' ? ' active' : ''}`}
          onClick={() => setMode((m) => (m === 'roll' ? 'none' : 'roll'))}
          aria-expanded={mode === 'roll'}
        >
          {mode === 'roll' ? 'Hide dice' : 'Roll dice'}
        </button>
        <button
          type="button"
          className={`chip${mode === 'track' ? ' active' : ''}`}
          onClick={() => setMode((m) => (m === 'track' ? 'none' : 'track'))}
          aria-expanded={mode === 'track'}
        >
          {mode === 'track' ? 'Hide tracker' : 'Track turn'}
        </button>
      </div>
      {!onBoard && settings.opening > 0 && (
        <p className={`entry-note${wouldBank ? ' good' : ''}`}>
          {wouldBank
            ? `Gets on the board (needs ${settings.opening.toLocaleString()}+)`
            : `Not on the board yet — needs ${settings.opening.toLocaleString()}+ in one turn to bank`}
        </p>
      )}
      {mode === 'roll' && (
        <InlineVirtualRoller
          settings={settings}
          onBoard={Boolean(onBoard)}
          playerName={player?.name || 'You'}
          onTick={onTurnTick}
          onBank={(points) => { setEntry({ ...entry, score: String(points) }); setMode('none') }}
          onFarkle={() => { setEntry({ ...entry, score: '0' }); setMode('none') }}
        />
      )}
      {mode === 'track' && (
        <TurnTracker
          settings={settings}
          opening={settings.opening}
          onBoard={Boolean(onBoard)}
          onTick={onTurnTick}
          onBank={(points) => setEntry({ ...entry, score: String(points) })}
          onFarkle={() => setEntry({ ...entry, score: '0' })}
        />
      )}
    </div>
  )
}

/** GameView header accent: whose turn is it and how close is the finish line. */
function HeaderAccent({ game, standings, config }) {
  const turn = game.rounds.length + 1
  const leader = standings[0]
  const second = standings[1]
  const target = config?.target ?? game.settings.target
  const offBoard = standings.filter((row) => row.onBoard === false)
  const toGo = leader ? Math.max(0, target - leader.total) : target
  const finalStretch = leader && leader.total > 0 && toGo > 0 && toGo <= Math.max(1000, target * 0.1)
  return (
    <div className={`turn-spotlight${finalStretch ? ' final' : ''}`} aria-live="polite">
      <span className="spotlight-turn">
        <small>Turn</small>
        <strong>{turn}</strong>
      </span>
      <span className="spotlight-copy">
        {leader && leader.total > 0 ? (
          <>
            <strong>{leader.player.name}</strong>
            {second && leader.total > second.total
              ? ` leads by ${(leader.total - second.total).toLocaleString()}`
              : second ? ' is tied for the lead' : ' is on the board'}
            {` · ${toGo.toLocaleString()} to ${target.toLocaleString()}`}
          </>
        ) : (
          <>Everyone starts at zero · first to {target.toLocaleString()}</>
        )}
        {offBoard.length > 0 && game.settings.opening > 0 && (
          <small>
            {offBoard.length === standings.length
              ? `Bank ${game.settings.opening.toLocaleString()}+ in one turn to get on the board`
              : `${offBoard.map((row) => row.player.name).join(', ')} still need${offBoard.length === 1 ? 's' : ''} ${game.settings.opening.toLocaleString()}+ to get on the board`}
          </small>
        )}
      </span>
      {finalStretch && <span className="badge live">Final stretch</span>}
    </div>
  )
}

function Rules({ settings }) {
  const s = settings
  const odds = [6, 5, 4, 3, 2, 1].map((n) => ({ n, p: bustProbability(n, s) }))
  return (
    <div className="rules">
      <h4>How to play</h4>
      <p>
        Roll six dice. Set aside at least one scoring die, then choose to bank your points or re-roll the
        remaining dice for more. If a roll produces no scoring dice at all, you <strong>Farkle</strong> and lose
        everything you accumulated that turn. If all six dice score, you have <strong>hot dice</strong> — roll all
        six again and keep building.
      </p>
      <h4>Scoring</h4>
      <table className="rules-table">
        <tbody>
          <tr><td>Single 1</td><td>100</td></tr>
          <tr><td>Single 5</td><td>50</td></tr>
          <tr><td>Three 1s</td><td>1,000</td></tr>
          <tr><td>Three 2s / 3s / 4s / 5s / 6s</td><td>200 / 300 / 400 / 500 / 600</td></tr>
          <tr>
            <td>Four / five / six of a kind</td>
            <td>{s.multiRule === 'double' ? 'Triple value doubled per extra die' : '1,000 / 2,000 / 3,000'}</td>
          </tr>
          <tr><td>Straight 1-2-3-4-5-6</td><td>{s.straight ? s.straight.toLocaleString() : 'off'}</td></tr>
          <tr><td>Three pairs</td><td>{s.threePairs ? s.threePairs.toLocaleString() : 'off'}</td></tr>
          <tr><td>Two triplets</td><td>{s.twoTriplets ? s.twoTriplets.toLocaleString() : 'off'}</td></tr>
        </tbody>
      </table>
      <h4>Odds of farkling</h4>
      <table className="rules-table">
        <tbody>
          {odds.map(({ n, p }) => (
            <tr key={n}><td>Rolling {n} {n === 1 ? 'die' : 'dice'}</td><td>{formatOdds(p)}</td></tr>
          ))}
        </tbody>
      </table>
      {s.piggyback && (
        <>
          <h4>Piggybacking (High Stakes)</h4>
          <p>
            If you are already on the board and the previous player banked points, you may <strong>piggyback</strong> on
            their banked total by rolling their remaining dice (or all six if they ended on Hot Dice). You must roll and
            score at least once to claim the carried points — if you Farkle, you score 0 while the previous player keeps
            what they banked.
          </p>
        </>
      )}
      <h4>Winning</h4>
      <p>
        {s.opening > 0 && <>You must bank {s.opening.toLocaleString()}+ points in a single turn to get on the board. </>}
        First to {s.target.toLocaleString()} points wins — everyone finishes the round so all players get the same
        number of turns.
      </p>
    </div>
  )
}

export default {
  id: 'farkle',
  name: 'Farkle',
  tagline: 'Push your luck with six dice',
  icon: '🎲',
  accent: '#F0743A',
  minPlayers: 2,
  maxPlayers: 12,
  betterIs: 'high',
  roundNoun: 'Turn',
  roundTitle: (i) => `Turn ${i + 1}`,
  maxRounds: () => null,
  defaultSettings: {
    target: 10000,
    opening: 500,
    straight: 1500,
    threePairs: 1500,
    twoTriplets: 2500,
    multiRule: 'fixed',
  },
  settingsFields: [
    { key: 'target', label: 'Target score', type: 'number', min: 500, step: 500 },
    { key: 'opening', label: 'Points to get on the board', type: 'number', min: 0, step: 50, help: 'Set to 0 to let players bank from their first turn.' },
    { key: 'straight', label: 'Straight (1-6)', type: 'number', min: 0, step: 100 },
    { key: 'threePairs', label: 'Three pairs', type: 'number', min: 0, step: 100 },
    { key: 'twoTriplets', label: 'Two triplets', type: 'number', min: 0, step: 100, help: '0 disables this combination.' },
    {
      key: 'multiRule',
      label: '4 / 5 / 6 of a kind',
      type: 'select',
      options: [
        { value: 'fixed', label: 'Flat 1,000 / 2,000 / 3,000' },
        { value: 'double', label: 'Double the triple per extra die' },
      ],
    },
  ],
  blankEntry: () => ({ score: '' }),
  entryScore: (entry) => num(entry.score),
  entrySummary: (entry) => {
    const v = num(entry.score)
    return v === 0 ? 'Farkle' : `${v.toLocaleString()}`
  },
  scorePad: { field: 'score', allowNegative: () => false, quickAdds: [50, 100, 500, 1000] },
  EntryFields,
  HeaderAccent,
  Rules,

  computeTotals(game) {
    const totals = {}
    for (const p of game.players) totals[p.id] = { total: 0, onBoard: game.settings.opening <= 0 }
    for (const round of game.rounds) {
      for (const p of game.players) {
        const entry = round.entries[p.id]
        if (!entry) continue
        const value = num(entry.score)
        const t = totals[p.id]
        if (!t.onBoard) {
          if (value >= game.settings.opening) {
            t.onBoard = true
            t.total += value
          }
          // Otherwise nothing banks — the player stays off the board.
        } else {
          t.total += value
        }
      }
    }
    for (const p of game.players) {
      const t = totals[p.id]
      t.note = t.onBoard ? null : 'not on board'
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
