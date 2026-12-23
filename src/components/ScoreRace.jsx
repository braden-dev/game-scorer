import { useEffect, useMemo, useRef, useState } from 'react'
import { buildProgression, leadChanges } from '../lib/progression.js'
import { gameTokenColors } from './tokenColors.js'
import { playerToken } from '../lib/util.js'
import { compactNumber, monotonePath, niceTicks, scaleLinear, spreadLabels } from './chartMath.js'

const SIZES = {
  md: { padL: 34, padR: 92, padT: 14, padB: 24, font: 11, stroke: 2.5, gap: 14, label: 9 },
  lg: { padL: 56, padR: 190, padT: 24, padB: 40, font: 20, stroke: 5, gap: 26, label: 14 },
}

function shortName(name, max) {
  const text = String(name || '')
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function CrownMark({ x, y, scale = 1 }) {
  return (
    <g className="race-crown" transform={`translate(${x} ${y}) scale(${scale})`}>
      <circle r="7" />
      <path d="M-4 2.2 L-4.2 -2.6 L-1.8 -0.6 L0 -3.6 L1.8 -0.6 L4.2 -2.6 L4 2.2 Z" />
    </g>
  )
}

/**
 * Interactive score-race chart: one monotone line per player, labels at the
 * line ends, brass crowns where the lead changed hands, and a scrubber that
 * shows the standings at any round. Low-score games flip the y-axis so the
 * leader is always on top.
 */
export default function ScoreRace({
  game,
  progression: givenProgression,
  target = null,
  roundNoun = 'Round',
  height,
  size = 'md',
  className = '',
}) {
  const progression = useMemo(() => givenProgression ?? buildProgression(game), [givenProgression, game])
  const wrapRef = useRef(null)
  const [width, setWidth] = useState(size === 'lg' ? 960 : 360)
  const [scrub, setScrub] = useState(null)
  const [focusId, setFocusId] = useState(null)

  useEffect(() => {
    const el = wrapRef.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.round(entry.contentRect.width)
      if (next > 0) setWidth(next)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  if (!progression || progression.steps.length < 2) return null

  const dims = SIZES[size] || SIZES.md
  const h = height ?? (size === 'lg' ? 420 : 210)
  const rounds = progression.steps.length - 1
  const low = progression.betterIs === 'low'
  const values = progression.series.flatMap((s) => s.values)
  let min = Math.min(0, ...values)
  let max = Math.max(0, ...values)
  const showTarget = Number.isFinite(target) && target > 0 && !low && max >= target * 0.6
  if (showTarget) max = Math.max(max, target)
  if (min === max) max = min + 1
  const pad = (max - min) * 0.06
  min -= low ? pad : 0
  max += low ? 0 : pad

  const plotRight = width - dims.padR
  const x = scaleLinear([0, rounds], [dims.padL, plotRight])
  const y = scaleLinear([min, max], low ? [dims.padT, h - dims.padB] : [h - dims.padB, dims.padT])
  const ticks = niceTicks(min, max, 4)
  const roundStep = Math.max(1, Math.ceil(rounds / (size === 'lg' ? 12 : 7)))

  const finalTotals = progression.steps[rounds].totals
  const ranked = progression.players
    .slice()
    .sort((a, b) => (low ? finalTotals[a.id] - finalTotals[b.id] : finalTotals[b.id] - finalTotals[a.id]))
  const leaderId = progression.steps[rounds].leaderIds.length === 1 ? progression.steps[rounds].leaderIds[0] : null
  const many = progression.players.length >= 6
  const focus = focusId ?? (many ? leaderId ?? ranked[0]?.id : null)
  const changes = leadChanges(progression)

  const tokenColors = gameTokenColors(progression.players)
  const colors = Object.fromEntries(progression.players.map((p) => [p.id, tokenColors[p.id]?.color ?? playerToken(p.id, p.index).color]))
  const labels = spreadLabels(
    progression.series.map((s) => ({ id: s.id, name: s.name, total: s.values.at(-1), y: y(s.values.at(-1)) })),
    dims.gap,
    dims.padT,
    h - dims.padB,
  )

  const roundFromEvent = (event) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const px = ((event.clientX - rect.left) / Math.max(1, rect.width)) * width
    const r = Math.round(((px - dims.padL) / Math.max(1, plotRight - dims.padL)) * rounds)
    return Math.max(0, Math.min(rounds, r))
  }

  const scrubStep = scrub === null ? null : progression.steps[scrub]
  const scrubRows = scrubStep
    ? progression.players
      .map((p) => ({ ...p, total: scrubStep.totals[p.id], delta: scrubStep.deltas[p.id] }))
      .sort((a, b) => (low ? a.total - b.total : b.total - a.total))
    : []
  const tipLeft = scrub === null ? 0 : Math.max(8, Math.min(width - 168, x(scrub) + 12))
  const leader = ranked[0]

  return (
    <div className={`score-race score-race-${size} ${className}`.trim()} ref={wrapRef}>
      <svg
        className="score-race-svg"
        width="100%"
        height={h}
        viewBox={`0 0 ${width} ${h}`}
        role="img"
        tabIndex={0}
        aria-label={`Score race over ${rounds} ${roundNoun.toLowerCase()}${rounds === 1 ? '' : 's'}. ${leader ? `${leader.name} leads with ${finalTotals[leader.id].toLocaleString()}.` : ''} Use the arrow keys to step through ${roundNoun.toLowerCase()}s.`}
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault()
            const step = event.key === 'ArrowLeft' ? -1 : 1
            setScrub((current) => Math.max(0, Math.min(rounds, (current ?? rounds) + step)))
          }
          if (event.key === 'Escape') setScrub(null)
        }}
        onBlur={() => setScrub(null)}
      >
        <g className="race-grid">
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={dims.padL} x2={plotRight} y1={y(tick)} y2={y(tick)} />
              <text x={dims.padL - 6} y={y(tick) + dims.font * 0.35} textAnchor="end" style={{ fontSize: dims.label }}>{compactNumber(tick)}</text>
            </g>
          ))}
          {progression.steps.map((step) => (step.round % roundStep === 0 || step.round === rounds) && step.round > 0 ? (
            <text key={step.round} x={x(step.round)} y={h - dims.padB + dims.label + 6} textAnchor="middle" style={{ fontSize: dims.label }}>{step.round}</text>
          ) : null)}
        </g>

        {showTarget && (
          <g className="race-target">
            <line x1={dims.padL} x2={plotRight} y1={y(target)} y2={y(target)} />
            <text x={plotRight} y={y(target) - 5} textAnchor="end" style={{ fontSize: dims.label }}>{compactNumber(target)}</text>
          </g>
        )}

        {progression.series.map((series) => {
          const dimmed = focus && focus !== series.id
          return (
            <path
              key={series.id}
              className={`race-line${dimmed ? ' dim' : ''}${focus === series.id ? ' focus' : ''}`}
              d={monotonePath(series.values.map((v, i) => [x(i), y(v)]))}
              stroke={colors[series.id]}
              strokeWidth={focus === series.id ? dims.stroke + 1 : dims.stroke}
            />
          )
        })}

        {changes.map((change) => (
          <CrownMark
            key={`${change.round}-${change.leaderId}`}
            x={x(change.round)}
            y={y(progression.steps[change.round].totals[change.leaderId])}
            scale={size === 'lg' ? 1.8 : 1}
          />
        ))}

        {labels.map((label) => {
          const dimmed = focus && focus !== label.id
          return (
            <g key={label.id} className={`race-label${dimmed ? ' dim' : ''}`}>
              <circle cx={plotRight} cy={label.y} r={dims.stroke + 1} fill={colors[label.id]} />
              <text x={plotRight + 8} y={label.labelY + dims.font * 0.36} style={{ fontSize: dims.font }}>
                <tspan className="race-label-name" fill={colors[label.id]}>{shortName(label.name, size === 'lg' ? 12 : 8)}</tspan>
                <tspan className="race-label-total" dx="4">{compactNumber(label.total)}</tspan>
              </text>
            </g>
          )
        })}

        {scrub !== null && (
          <g className="race-scrub">
            <line x1={x(scrub)} x2={x(scrub)} y1={dims.padT} y2={h - dims.padB} />
            {progression.series.map((series) => (
              <circle key={series.id} cx={x(scrub)} cy={y(series.values[scrub])} r={dims.stroke + 1.5} fill={colors[series.id]} />
            ))}
          </g>
        )}

        <rect
          className="race-hit"
          x={dims.padL - 8}
          y={0}
          width={Math.max(0, plotRight - dims.padL + 16)}
          height={h}
          onPointerDown={(e) => setScrub(roundFromEvent(e))}
          onPointerMove={(e) => { if (e.pointerType === 'mouse' || e.buttons) setScrub(roundFromEvent(e)) }}
          onPointerLeave={() => setScrub(null)}
        />
      </svg>

      {scrubStep && (
        <div className="race-tip" style={{ left: tipLeft }} role="status" aria-live="polite">
          <strong>{scrub === 0 ? 'Start' : `${roundNoun} ${scrub}`}</strong>
          <ol>
            {scrubRows.map((row) => (
              <li key={row.id}>
                <span className="race-dot" style={{ background: colors[row.id] }} />
                <span className="race-tip-name">{row.name}</span>
                <span className="race-tip-total">{row.total.toLocaleString()}</span>
                {scrub > 0 && row.delta !== 0 && (
                  <small className={row.delta > 0 ? 'up' : 'down'}>{row.delta > 0 ? '+' : '−'}{Math.abs(row.delta).toLocaleString()}</small>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}

      {(many || progression.players.length > 2) && (
        <div className="race-legend" role="group" aria-label="Focus on a player">
          {ranked.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`race-chip${focus === p.id ? ' active' : ''}`}
              aria-pressed={focus === p.id}
              onClick={() => setFocusId((current) => (current === p.id ? (many ? p.id : null) : p.id))}
            >
              <span className="race-dot" style={{ background: colors[p.id] }} />
              {p.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
