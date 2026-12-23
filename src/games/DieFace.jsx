/** Shared bone-die pip layouts (3×3 grid coordinates) for Farkle and Yacht Dice. */
export const DIE_PIPS = Object.freeze({
  1: [[1, 1]],
  2: [[0, 0], [2, 2]],
  3: [[0, 0], [1, 1], [2, 2]],
  4: [[0, 0], [0, 2], [2, 0], [2, 2]],
  5: [[0, 0], [0, 2], [1, 1], [2, 0], [2, 2]],
  6: [[0, 0], [0, 1], [0, 2], [2, 0], [2, 1], [2, 2]],
})

export default function DieFace({ face, className = '' }) {
  const pips = DIE_PIPS[face] || []
  return (
    <span className={`die-face ${className}`.trim()} aria-hidden="true">
      {pips.map(([r, c], i) => (
        <span key={i} className="pip" style={{ gridRow: r + 1, gridColumn: c + 1 }} />
      ))}
    </span>
  )
}
