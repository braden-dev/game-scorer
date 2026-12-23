/**
 * Zero-dependency chart helpers shared by Sparkline, ScoreRace, and the TV view.
 */

/** Linear scale from `domain` [d0, d1] to `range` [r0, r1]. */
export function scaleLinear([d0, d1], [r0, r1]) {
  const span = d1 - d0 || 1
  return (value) => r0 + ((value - d0) / span) * (r1 - r0)
}

/**
 * Monotone cubic (Fritsch–Carlson) SVG path through `points` = [[x, y], …].
 * Never overshoots, so a score line never dips below a total it never had.
 */
export function monotonePath(points) {
  const n = points.length
  if (n === 0) return ''
  if (n === 1) return `M${points[0][0]},${points[0][1]}`
  if (n === 2) return `M${points[0][0]},${points[0][1]}L${points[1][0]},${points[1][1]}`

  const dx = []
  const slope = []
  for (let i = 0; i < n - 1; i += 1) {
    dx[i] = points[i + 1][0] - points[i][0] || 1e-6
    slope[i] = (points[i + 1][1] - points[i][1]) / dx[i]
  }
  const tangent = [slope[0]]
  for (let i = 1; i < n - 1; i += 1) {
    if (slope[i - 1] * slope[i] <= 0) tangent[i] = 0
    else {
      const w1 = 2 * dx[i] + dx[i - 1]
      const w2 = dx[i] + 2 * dx[i - 1]
      tangent[i] = (w1 + w2) / (w1 / slope[i - 1] + w2 / slope[i])
    }
  }
  tangent[n - 1] = slope[n - 2]

  let d = `M${round(points[0][0])},${round(points[0][1])}`
  for (let i = 0; i < n - 1; i += 1) {
    const [x0, y0] = points[i]
    const [x1, y1] = points[i + 1]
    const h = dx[i] / 3
    d += `C${round(x0 + h)},${round(y0 + h * tangent[i])} ${round(x1 - h)},${round(y1 - h * tangent[i + 1])} ${round(x1)},${round(y1)}`
  }
  return d
}

function round(value) {
  return Math.round(value * 100) / 100
}

/** Roughly `count` human-friendly tick values covering [min, max]. */
export function niceTicks(min, max, count = 4) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return []
  if (min === max) return [min]
  const span = max - min
  const raw = span / Math.max(1, count)
  const magnitude = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => span / s <= count) ?? magnitude * 10
  const start = Math.ceil(min / step) * step
  const ticks = []
  for (let v = start; v <= max + step * 1e-6; v += step) ticks.push(Math.round(v * 1e6) / 1e6)
  return ticks
}

/**
 * Pushes end labels apart so they never overlap. `items` = [{ y, … }];
 * returns copies with `labelY`, kept inside [top, bottom].
 */
export function spreadLabels(items, gap, top, bottom) {
  const sorted = items.map((item) => ({ ...item, labelY: item.y })).sort((a, b) => a.labelY - b.labelY)
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].labelY - sorted[i - 1].labelY < gap) sorted[i].labelY = sorted[i - 1].labelY + gap
  }
  const overflow = sorted.length ? sorted.at(-1).labelY - bottom : 0
  if (overflow > 0) {
    for (const item of sorted) item.labelY -= overflow
  }
  for (let i = sorted.length - 2; i >= 0; i -= 1) {
    if (sorted[i + 1].labelY - sorted[i].labelY < gap) sorted[i].labelY = sorted[i + 1].labelY - gap
  }
  for (const item of sorted) item.labelY = Math.max(top, item.labelY)
  return sorted
}

export function compactNumber(value) {
  const n = Number(value) || 0
  const abs = Math.abs(n)
  const sign = n < 0 ? '−' : ''
  if (abs >= 10000) return `${sign}${Math.round(abs / 100) / 10}k`
  return `${sign}${abs.toLocaleString()}`
}
