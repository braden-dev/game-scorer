/**
 * Pure zero-hook rolling odometer for numeric scores.
 * Safe in all esbuild unit tests (no hooks, pure CSS transform transitions).
 */

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]

function formatNumber(value, { format = 'grouped', signed = false } = {}) {
  const n = Number.isFinite(Number(value)) ? Number(value) : 0
  const absText = format === 'grouped' ? Math.abs(n).toLocaleString() : String(Math.abs(n))
  if (n < 0) return `−${absText}`
  if (signed && n > 0) return `+${absText}`
  return absText
}

export default function Odometer({
  value = 0,
  format = 'grouped',
  signed = false,
  className = '',
  ariaLabel,
}) {
  const formatted = formatNumber(value, { format, signed })
  const chars = [...formatted]

  return (
    <span className={`odometer ${className}`.trim()} aria-label={ariaLabel ?? formatted}>
      <span className="odometer-sr">{formatted}</span>
      <span className="odometer-visual" aria-hidden="true">
        {chars.map((ch, idx) => {
          const isDigit = ch >= '0' && ch <= '9'
          if (!isDigit) {
            return (
              <span key={`sep-${idx}-${ch}`} className="odometer-sep">
                {ch}
              </span>
            )
          }
          const digit = Number(ch)
          const fromRight = chars.length - 1 - idx
          return (
            <span
              key={`col-${fromRight}`}
              className="odometer-col"
              style={{ '--digit': digit, '--stagger': `${Math.min(fromRight, 5) * 28}ms` }}
            >
              <span className="odometer-ribbon">
                {DIGITS.map((d) => (
                  <span key={d} className="odometer-digit">{d}</span>
                ))}
              </span>
            </span>
          )
        })}
      </span>
    </span>
  )
}
