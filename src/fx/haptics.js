/**
 * Tactile haptic patterns via Vibration API (no-ops cleanly where unsupported).
 */

import { getPrefs } from './prefs.js'

const PATTERNS = {
  tap: 6,
  snap: 4,
  die: 8,
  card: 6,
  overtake: 8,
  crown: [10, 40, 10],
  hot: [10, 30, 10, 30, 10],
  bust: [30, 40, 60],
  slam: [40, 30, 80],
  victory: [20, 60, 20, 60, 120],
}

export function buzz(kind = 'tap') {
  if (!getPrefs().haptics) return
  try {
    const pattern = typeof kind === 'string' ? (PATTERNS[kind] ?? 6) : kind
    globalThis.navigator?.vibrate?.(pattern)
  } catch {
    // Ignore unsupported or blocked vibration
  }
}
