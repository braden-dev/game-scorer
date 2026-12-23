import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { hrefForRoute, navigate, readRoute, subscribeToRoutes } from '../src/lib/router.js'

test('readRoute recognizes scorebook pages and ignores the GitHub Pages base path', () => {
  assert.deepEqual(readRoute('/GameScorer/people'), { type: 'people' })
  assert.deepEqual(readRoute('/GameScorer/people/person_1'), { type: 'person', id: 'person_1' })
  assert.deepEqual(readRoute('/GameScorer/leaderboard'), { type: 'leaderboard' })
  assert.deepEqual(readRoute('/GameScorer/games'), { type: 'games' })
  assert.deepEqual(readRoute('/GameScorer/games/game_1'), { type: 'game', id: 'game_1' })
  assert.deepEqual(readRoute('/GameScorer/new-game/farkle'), { type: 'new-game', gameId: 'farkle' })
  assert.deepEqual(readRoute('/GameScorer/not-a-page'), { type: 'home' })
})

test('lobby links normalize formatted codes, preserve errors for the join form and accept query invites', () => {
  assert.deepEqual(readRoute('/lobby'), { type: 'lobby', code: null, view: null })
  const tv = { type: 'lobby', code: '8Q7M4P', view: 'tv' }
  for (const path of ['/lobby/8q7-m4p?view=tv', '/repo/lobby/8q7%C2%B7m4p?view=tv',
    'https://games.example/score/?join=8q7+m4p&view=tv#hash', '?join=8Q7M4P&view=tv']) {
    assert.deepEqual(readRoute(path), tv)
  }
  assert.deepEqual(readRoute('/lobby/bad%2Fcode'), { type: 'lobby', code: 'bad/code', view: null })
  assert.deepEqual(readRoute('/lobby/a/b'), { type: 'home' })
  assert.equal(hrefForRoute(tv), '/lobby/8Q7M4P?view=tv')
  assert.equal(hrefForRoute(tv, { origin: 'https://app.example' }), 'https://app.example/lobby/8Q7M4P?view=tv')
})

test('query invite canonicalization, share links and navigation all use the Vite base', async (t) => {
  const priorWindow = globalThis.window
  t.after(() => { globalThis.window = priorWindow })
  const history = []
  globalThis.window = {
    location: { pathname: '/game-scorer/', search: '?join=8Q7-m4p&view=tv' },
    history: {
      replaceState(_state, _title, path) { history.push(['replace', path]) },
      pushState(_state, _title, path) { history.push(['push', path]) },
    },
  }
  const { outputFiles } = await build({
    entryPoints: ['src/lib/router.js'], write: false, bundle: true, format: 'esm',
    define: { 'import.meta.env': JSON.stringify({ BASE_URL: '/game-scorer/' }) },
  })
  const router = await import('data:text/javascript,' + encodeURIComponent(outputFiles[0].text))
  const route = router.readRoute()
  const path = '/game-scorer/lobby/8Q7M4P?view=tv'
  assert.equal(router.hrefForRoute(route, { origin: 'https://example.com' }), 'https://example.com' + path)
  assert.equal(router.navigate(route), path)
  assert.equal(router.hrefForRoute(path), path)
  assert.deepEqual(history, [['replace', path], ['push', path]])
})

test('navigate updates browser history and notifies route subscribers', () => {
  const events = []
  const priorWindow = globalThis.window
  const handlers = new Map()
  globalThis.window = {
    location: { pathname: '/' },
    history: {
      pushState(_state, _title, pathname) {
        this.pathname = pathname
        globalThis.window.location.pathname = pathname
      },
    },
    addEventListener(type, handler) { handlers.set(type, handler) },
    removeEventListener(type) { handlers.delete(type) },
    dispatchEvent(event) { handlers.get(event.type)?.(event) },
  }

  const unsubscribe = subscribeToRoutes((route) => events.push(route))
  navigate({ type: 'people' })
  unsubscribe()
  globalThis.window = priorWindow

  assert.deepEqual(events, [{ type: 'people' }])
})
