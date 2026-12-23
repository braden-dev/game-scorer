/**
 * Deterministic painted-wood player token derived from personId (color + shape).
 * Backward compatible with `PlayerChip({ player, index, size })`.
 */

import { initials, playerToken } from '../lib/util.js'

export default function PlayerToken({
  player,
  personId,
  name,
  index = 0,
  takenColors,
  size = 'md',
  presence = null, // 'here' | 'idle' | 'away' | null
  ready = false,
  className = '',
}) {
  const resolvedId = personId ?? player?.id ?? null
  const resolvedName = name ?? player?.name ?? '?'
  const token = playerToken(resolvedId, index, takenColors)

  return (
    <span
      className={`avatar token token-${token.shape} ${size}${presence ? ` presence-${presence}` : ''}${ready ? ' is-ready' : ''} ${className}`.trim()}
      style={{ '--chip': token.color, '--token-color': token.color }}
      data-shape={token.shape}
      title={resolvedName}
    >
      <span className="token-initials">{initials(resolvedName)}</span>
      {presence && <span className="token-presence-dot" aria-hidden="true" />}
      {ready && <span className="token-ready-check" aria-hidden="true">✓</span>}
    </span>
  )
}
