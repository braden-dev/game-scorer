import { normalizeLobbyCode } from './lobby/contract.js'

const configuredBase = normalizeBasePath(
  (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/',
)

const ROUTE_SEGMENTS = new Set(['people', 'leaderboard', 'games', 'new-game', 'game-view', 'lobby', 'play'])
const listeners = new Set()
let listening = false

function normalizeBasePath(path) {
  if (!path || path === '/') return ''
  return `/${String(path).replace(/^\/+|\/+$/g, '')}`
}

function windowObject() {
  return typeof globalThis.window !== 'undefined' ? globalThis.window : null
}

function routePath(pathname) {
  const rawPath = String(pathname || '/').split(/[?#]/, 1)[0] || '/'
  const explicitPath = configuredBase && (rawPath === configuredBase || rawPath.startsWith(`${configuredBase}/`))
    ? rawPath.slice(configuredBase.length)
    : rawPath
  const parts = explicitPath.split('/').filter(Boolean)

  // In Node tests and when BUILD_BASE is not available at runtime, recognize
  // an arbitrary one-segment GitHub Pages repository prefix as well.
  if (parts.length > 1 && !ROUTE_SEGMENTS.has(parts[0]) && ROUTE_SEGMENTS.has(parts[1])) {
    parts.shift()
  }
  return parts
}

function decode(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export function readRoute(pathname) {
  const win = windowObject()
  const source = pathname ?? `${win?.location?.pathname ?? '/'}${win?.location?.search ?? ''}`
  let url
  try {
    url = new URL(source, 'https://scorekeeper.invalid/')
  } catch {
    return { type: 'home' }
  }
  const parts = routePath(url.pathname)
  const join = url.searchParams.get('join')?.trim()
  if (join || (parts[0] === 'lobby' && parts.length <= 2)) {
    const raw = join || (parts[1] ? decode(parts[1]) : null)
    const route = {
      type: 'lobby',
      code: normalizeLobbyCode(raw) || raw,
      view: url.searchParams.get('view') || null,
    }
    // A scanned query link should become a refreshable route without adding a Back step.
    if (join && pathname == null) win?.history?.replaceState?.(win.history.state, '', hrefForRoute(route))
    return route
  }
  if (!parts.length) return { type: 'home' }

  if (parts[0] === 'people') {
    return parts.length === 2 && parts[1] ? { type: 'person', id: decode(parts[1]) } : parts.length === 1 ? { type: 'people' } : { type: 'home' }
  }
  if (parts[0] === 'leaderboard' && parts.length === 1) return { type: 'leaderboard' }
  if (parts[0] === 'games') {
    return parts.length === 2 && parts[1] ? { type: 'game', id: decode(parts[1]) } : parts.length === 1 ? { type: 'games' } : { type: 'home' }
  }
  if (parts[0] === 'new-game') {
    return parts.length === 2 && parts[1] ? { type: 'new-game', gameId: decode(parts[1]) } : { type: 'home' }
  }
  if (parts[0] === 'game-view') {
    return parts.length === 2 && parts[1] ? { type: 'game', id: decode(parts[1]) } : { type: 'home' }
  }
  if (parts[0] === 'play') {
    return parts.length === 2 && parts[1] ? { type: 'play', gameId: decode(parts[1]) } : { type: 'play', gameId: 'farkle' }
  }
  return { type: 'home' }
}

function pathForRoute(route) {
  if (typeof route === 'string') return `/${route.replace(/^[/\\]+/, '')}`
  const type = route?.type ?? route?.page ?? route?.name
  if (type === 'lobby') {
    const code = normalizeLobbyCode(route.code) || route.code
    const suffix = code ? `/${encodeURIComponent(code)}` : ''
    return `/lobby${suffix}${route.view ? `?view=${encodeURIComponent(route.view)}` : ''}`
  }
  if (type === 'people') return '/people'
  if (type === 'person') return `/people/${encodeURIComponent(route.id)}`
  if (type === 'leaderboard') return '/leaderboard'
  if (type === 'games') return '/games'
  if (type === 'game' || type === 'game-view') return `/games/${encodeURIComponent(route.id ?? route.gameId)}`
  if (type === 'new-game') return `/new-game/${encodeURIComponent(route.gameId ?? route.id)}`
  if (type === 'play') return `/play/${encodeURIComponent(route.gameId ?? 'farkle')}`
  return '/'
}

export function hrefForRoute(route, { origin } = {}) {
  const path = pathForRoute(route)
  const nextPath = configuredBase && !(path === configuredBase || path.startsWith(`${configuredBase}/`))
    ? `${configuredBase}${path}`
    : path
  return origin ? new URL(nextPath, origin).href : nextPath
}

export function navigate(route) {
  const win = windowObject()
  const nextPath = hrefForRoute(route)
  if (!win?.history?.pushState) return nextPath
  win.history.pushState({}, '', nextPath)
  if (typeof win.dispatchEvent === 'function') {
    const event = typeof win.PopStateEvent === 'function'
      ? new win.PopStateEvent('popstate')
      : typeof globalThis.PopStateEvent === 'function'
        ? new globalThis.PopStateEvent('popstate')
        : { type: 'popstate' }
    win.dispatchEvent(event)
  }
  return nextPath
}

export function subscribeToRoutes(listener) {
  if (typeof listener !== 'function') return () => {}
  listeners.add(listener)
  const win = windowObject()
  if (!listening && typeof win?.addEventListener === 'function') {
    win.addEventListener('popstate', notify)
    listening = true
  }
  return () => {
    listeners.delete(listener)
    if (!listeners.size && listening && typeof win?.removeEventListener === 'function') {
      win.removeEventListener('popstate', notify)
      listening = false
    }
  }
}

function notify() {
  const route = readRoute()
  for (const listener of listeners) listener(route)
}
