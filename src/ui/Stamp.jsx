/**
 * Kinetic slam stamp for earned tabletop moments (FARKLE, HOT DICE, BLITZ!, OUT!, BANK, YACHT!).
 */
export default function Stamp({ kind = 'bank', label, sublabel = null, className = '' }) {
  if (!label) return null
  return (
    <span className={`stamp stamp-${kind} ${className}`.trim()} role="status" aria-live="polite">
      <span className="stamp-label">{label}</span>
      {sublabel && <span className="stamp-sub">{sublabel}</span>}
    </span>
  )
}
