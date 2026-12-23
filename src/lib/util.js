import { parseTimestamp } from './time.js'

export function uid(prefix = 'id') {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-4)}`
}

export function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n))
}

/** Parse a possibly-empty text field into a number, falling back to 0. */
export function num(value, fallback = 0) {
  if (value === '' || value === null || value === undefined) return fallback
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

export function formatSigned(n) {
  return n > 0 ? `+${n}` : `${n}`
}

export function relativeDate(ts) {
  const timestamp = parseTimestamp(ts)
  if (timestamp === null) return 'unknown time'
  const diff = Date.now() - timestamp
  const mins = Math.round(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days}d ago`
  return new Date(timestamp).toLocaleDateString()
}

/** Painted-wood tabletop token palette (all >= 6.7:1 against #1A120B initials). */
export const TOKEN_COLORS = Object.freeze([
  '#F08A4B', // Ember
  '#6FB7E8', // Sky
  '#B79AF2', // Plum
  '#6FCB8E', // Clover
  '#F28DB2', // Rose
  '#EBC248', // Mustard
  '#F2766B', // Coral
  '#4CC9C0', // Lagoon
  '#D49AE6', // Lilac
  '#A9D46A', // Lime
  '#F4B06A', // Apricot
  '#8FA6F5', // Cornflower
])

export const TOKEN_SHAPES = Object.freeze([
  'circle',
  'rounded',
  'hex',
  'diamond',
  'shield',
  'star',
])

function fnv1a(str) {
  let hash = 2166136261
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

export function playerColor(index) {
  const safe = Number.isFinite(index) ? Math.abs(Math.trunc(index)) : 0
  return TOKEN_COLORS[safe % TOKEN_COLORS.length]
}

/**
 * Deterministic color + shape token derived from stable personId, with
 * optional collision-probing against already taken colors in the same game.
 */
export function playerToken(personId, fallbackIndex = 0, takenColors = null) {
  const key = typeof personId === 'string' && personId.trim() ? personId.trim() : null
  const hash = key ? fnv1a(key) : Math.abs(Math.trunc(fallbackIndex || 0))
  let colorIndex = hash % TOKEN_COLORS.length
  if (takenColors && typeof takenColors.has === 'function') {
    for (let step = 0; step < TOKEN_COLORS.length; step += 1) {
      const candidate = TOKEN_COLORS[(colorIndex + step) % TOKEN_COLORS.length]
      if (!takenColors.has(candidate)) {
        colorIndex = (colorIndex + step) % TOKEN_COLORS.length
        break
      }
    }
  }
  const shapeIndex = key ? (hash >>> 4) % TOKEN_SHAPES.length : (Math.abs(Math.trunc(fallbackIndex || 0)) % TOKEN_SHAPES.length)
  return {
    color: TOKEN_COLORS[colorIndex],
    colorIndex,
    shape: TOKEN_SHAPES[shapeIndex],
  }
}

export function initials(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .map((part) => part.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, ''))
    .filter(Boolean)
  if (!parts.length) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}
