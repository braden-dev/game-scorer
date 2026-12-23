/**
 * Lazy-loaded victory confetti bursts respecting reduced-motion preferences.
 */

import { isReducedMotion } from './prefs.js'

export async function launchVictoryConfetti({ accent = '#F0743A' } = {}) {
  if (isReducedMotion()) return
  if (typeof globalThis.window === 'undefined') return
  try {
    const mod = await import('canvas-confetti')
    const confetti = mod.default ?? mod
    const colors = [accent, '#E2B04A', '#F3E9DA', '#6CC48A']
    confetti({
      particleCount: 60,
      angle: 60,
      spread: 58,
      origin: { x: 0.06, y: 0.88 },
      colors,
      disableForReducedMotion: true,
    })
    confetti({
      particleCount: 60,
      angle: 120,
      spread: 58,
      origin: { x: 0.94, y: 0.88 },
      colors,
      disableForReducedMotion: true,
    })
  } catch {
    // Ignore confetti failure in headless or non-canvas environments
  }
}
