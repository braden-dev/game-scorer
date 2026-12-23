/** Circular win-rate gauge. `rate` is 0–1; the label sits in the middle. */
export default function WinRing({ rate = 0, size = 64, stroke = 6, label, sub, className = '' }) {
  const clamped = Math.max(0, Math.min(1, Number(rate) || 0))
  const radius = (size - stroke) / 2
  const circumference = 2 * Math.PI * radius
  const center = size / 2
  return (
    <span
      className={`win-ring ${className}`.trim()}
      style={{ '--ring-size': `${size}px` }}
      role="img"
      aria-label={`${Math.round(clamped * 100)}% win rate${sub ? ` ${sub}` : ''}`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle className="win-ring-track" cx={center} cy={center} r={radius} strokeWidth={stroke} fill="none" />
        <circle
          className="win-ring-fill"
          cx={center}
          cy={center}
          r={radius}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - clamped)}
          transform={`rotate(-90 ${center} ${center})`}
        />
      </svg>
      <span className="win-ring-label" aria-hidden="true">
        <strong>{label ?? `${Math.round(clamped * 100)}%`}</strong>
        {sub && <small>{sub}</small>}
      </span>
    </span>
  )
}
