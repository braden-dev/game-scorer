import { monotonePath, scaleLinear } from './chartMath.js'

/**
 * Tiny inline trend line. Pass `values` for one line, or `series`
 * ([{ values, color, emphasis }]) for a few. `invert` flips the y-axis for
 * low-score-wins games so "up" always means "doing well".
 */
export default function Sparkline({
  values,
  series,
  width = 88,
  height = 28,
  invert = false,
  color = 'var(--accent)',
  strokeWidth = 2,
  showDot = true,
  className = '',
  ariaLabel,
}) {
  const lines = series?.length
    ? series
    : [{ values: Array.isArray(values) ? values : [], color, emphasis: true }]
  const all = lines.flatMap((line) => line.values).filter(Number.isFinite)
  if (all.length < 2) {
    return <span className={`sparkline sparkline-empty ${className}`.trim()} style={{ width, height }} aria-hidden="true" />
  }
  const pad = strokeWidth + 2
  const min = Math.min(...all)
  const max = Math.max(...all)
  const longest = Math.max(...lines.map((line) => line.values.length))
  const x = scaleLinear([0, Math.max(1, longest - 1)], [pad, width - pad])
  const y = scaleLinear([min, max === min ? min + 1 : max], invert ? [pad, height - pad] : [height - pad, pad])

  return (
    <svg
      className={`sparkline ${className}`.trim()}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role={ariaLabel ? 'img' : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : 'true'}
    >
      {lines.map((line, index) => {
        const points = line.values.map((v, i) => [x(i), y(v)])
        const last = points.at(-1)
        return (
          <g key={index} className={line.emphasis === false ? 'spark-dim' : 'spark-main'}>
            <path
              d={monotonePath(points)}
              fill="none"
              stroke={line.color || color}
              strokeWidth={line.emphasis === false ? Math.max(1, strokeWidth - 0.75) : strokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {showDot && line.emphasis !== false && last && (
              <circle cx={last[0]} cy={last[1]} r={strokeWidth + 0.75} fill={line.color || color} />
            )}
          </g>
        )
      })}
    </svg>
  )
}
