import { m } from 'motion/react'
import MotionRoot from '../ui/MotionRoot.jsx'
import Odometer from '../ui/Odometer.jsx'
import { Crown } from '../ui/icons.js'
import PlayerChip from './PlayerChip.jsx'
import { gameTokenColors } from './tokenColors.js'

const ROW_SPRING = { type: 'spring', stiffness: 520, damping: 38, mass: 0.9 }
const STATUS_LABEL = {
  empty: 'Waiting',
  waiting: 'Waiting',
  editing: 'Entering…',
  submitted: 'Submitted ✓',
}

function DeltaChip({ delta, betterIs, roundKey }) {
  if (!delta) return null
  const good = betterIs === 'low' ? delta < 0 : delta > 0
  return (
    <span className={`delta-chip ${good ? 'good' : 'bad'}`} key={roundKey} aria-label={`${delta > 0 ? 'up' : 'down'} ${Math.abs(delta)} last round`}>
      {delta > 0 ? '+' : '−'}{Math.abs(delta).toLocaleString()}
    </span>
  )
}

/**
 * Felt-mat scoreboard. Rows glide to their new rank (FLIP via `layout`), the
 * brass crown travels to the new leader, and each row floats last round's
 * delta. Live tables pass `presence` and `statuses` keyed by player id.
 */
export default function Scoreboard({
  game,
  def,
  standings,
  target,
  config,
  deltas = null,
  presence = null,
  statuses = null,
  compact = false,
}) {
  const betterIs = config?.betterIs ?? def.betterIs
  const best = standings[0]
  const roundKey = game?.rounds?.length ?? 0
  const started = roundKey > 0
  const scale = (total) => {
    if (!target) return 0
    return Math.max(0, Math.min(100, Math.round((total / target) * 100)))
  }
  let crownGiven = false
  const tokenColors = gameTokenColors(game?.players ?? standings.map((row) => row.player))

  return (
    <MotionRoot>
      <div className={`felt-mat scoreboard-mat${compact ? ' compact' : ''}`}>
        <ol className="scoreboard">
          {standings.map((row) => {
            const isLeader = started && row.rank === 1
            const crownId = isLeader && !crownGiven ? 'leader-crown' : undefined
            if (crownId) crownGiven = true
            const status = statuses?.[row.player.id]
            return (
              <m.li
                layout="position"
                transition={{ layout: ROW_SPRING }}
                key={row.player.id}
                className={`score-row${isLeader ? ' leader' : ''}`}
              >
                <span className="rank">
                  {isLeader ? (
                    <m.span className="crown" layoutId={crownId} transition={ROW_SPRING} aria-label="Leader">
                      <Crown size={18} strokeWidth={2.2} aria-hidden="true" />
                    </m.span>
                  ) : row.rank}
                </span>
                <PlayerChip player={row.player} index={row.index} presence={presence?.[row.player.id] ?? null} takenColors={tokenColors[row.player.id]?.taken} />
                <span className="score-name">
                  <span className="score-name-text">{row.player.name}</span>
                  {row.note && <small className="score-note">{row.note}</small>}
                  {status && <span className={`status-pill ${status}`}>{STATUS_LABEL[status] ?? status}</span>}
                </span>
                <span className="score-value">
                  <span className="score-number">
                    <Odometer value={row.total} />
                    <DeltaChip delta={deltas?.[row.player.id]} betterIs={betterIs} roundKey={`${roundKey}-${row.player.id}`} />
                  </span>
                  {target && betterIs === 'high' && (
                    <small className="score-gap">
                      {row.total >= target
                        ? 'target reached'
                        : `${(target - row.total).toLocaleString()} to go`}
                    </small>
                  )}
                  {betterIs === 'low' && best && row !== best && (
                    <small className="score-gap">+{(row.total - best.total).toLocaleString()}</small>
                  )}
                </span>
                {target && betterIs === 'high' && (
                  <span className="score-bar"><span style={{ width: `${scale(row.total)}%` }} /></span>
                )}
              </m.li>
            )
          })}
        </ol>
      </div>
    </MotionRoot>
  )
}
