/**
 * Module-level user preferences store (no React context required).
 * Persisted to `localStorage['gamescorer.prefs']`.
 */

const STORAGE_KEY = 'gamescorer.prefs'

const DEFAULTS = Object.freeze({
  theme: 'night',       // 'night' | 'scorepad' | 'system'
  sound: 'moments',     // 'moments' | 'all' | 'off'
  haptics: true,        // boolean
  motion: 'system',     // 'system' | 'reduced' | 'full'
  bigNumbers: false,    // boolean (tabletop 1.25x score mode)
  customPresets: [],    // saved user presets for Any Game
})

const listeners = new Set()
let current = null

function readStorage() {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULTS }
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULTS }
    return {
      theme: ['night', 'scorepad', 'system'].includes(parsed.theme) ? parsed.theme : DEFAULTS.theme,
      sound: ['moments', 'all', 'off'].includes(parsed.sound) ? parsed.sound : DEFAULTS.sound,
      haptics: typeof parsed.haptics === 'boolean' ? parsed.haptics : DEFAULTS.haptics,
      motion: ['system', 'reduced', 'full'].includes(parsed.motion) ? parsed.motion : DEFAULTS.motion,
      bigNumbers: typeof parsed.bigNumbers === 'boolean' ? parsed.bigNumbers : DEFAULTS.bigNumbers,
      customPresets: Array.isArray(parsed.customPresets) ? parsed.customPresets.slice(0, 12) : [],
    }
  } catch {
    return { ...DEFAULTS }
  }
}

function writeStorage(next) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage denial/quota for preferences
  }
}

export function resolveTheme(theme) {
  if (theme === 'night' || theme === 'scorepad') return theme
  try {
    return globalThis.matchMedia?.('(prefers-color-scheme: light)')?.matches ? 'scorepad' : 'night'
  } catch {
    return 'night'
  }
}

export function isReducedMotion(motionPref = getPrefs().motion) {
  if (motionPref === 'reduced') return true
  if (motionPref === 'full') return false
  try {
    return Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches)
  } catch {
    return false
  }
}

export function applyPrefsToDocument(prefs = getPrefs()) {
  const doc = globalThis.document
  if (!doc?.documentElement) return
  const resolved = resolveTheme(prefs.theme)
  doc.documentElement.setAttribute('data-theme', resolved)
  doc.documentElement.setAttribute('data-motion', prefs.motion)
  if (prefs.bigNumbers) doc.documentElement.setAttribute('data-big-numbers', 'true')
  else doc.documentElement.removeAttribute('data-big-numbers')

  const meta = doc.querySelector?.('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', resolved === 'scorepad' ? '#EFE6D4' : '#15110E')
}

export function getPrefs() {
  if (!current) current = readStorage()
  return current
}

export function setPrefs(patch) {
  const prev = getPrefs()
  const next = { ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) }
  current = next
  writeStorage(next)
  applyPrefsToDocument(next)
  for (const listener of listeners) listener(next)
  return next
}

export function subscribePrefs(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
