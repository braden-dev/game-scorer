import { formatLobbyCode, normalizeLobbyCode, transportKindForCode } from '../lib/lobby/contract.js'

function basePath() {
  let base = '/'
  try {
    base = import.meta.env?.BASE_URL || '/'
  } catch {
    base = '/'
  }
  return base.endsWith('/') ? base : `${base}/`
}

/** Absolute join link for a table code, e.g. https://host/GameScorer/lobby/KQ7M4P */
export function buildJoinUrl(code, { tv = false } = {}) {
  const clean = normalizeLobbyCode(code) || String(code || '')
  const origin = globalThis.location?.origin ?? ''
  return `${origin}${basePath()}lobby/${clean}${tv ? '?view=tv' : ''}`
}

export const TRANSPORT_LABELS = Object.freeze({
  supabase: 'Live cloud',
  worker: 'Edge room',
  local: 'Local multi-tab demo',
})

export function transportLabel(kind, code) {
  return TRANSPORT_LABELS[kind ?? transportKindForCode(code)] ?? 'Live table'
}

export { formatLobbyCode, normalizeLobbyCode }
