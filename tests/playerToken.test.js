import test from 'node:test'
import assert from 'node:assert/strict'
import * as esbuild from 'esbuild'
import { TOKEN_COLORS, TOKEN_SHAPES, initials, playerColor, playerToken } from '../src/lib/util.js'
import { reactSurfaceTail } from './support/reactSurface.js'

test('player tokens are deterministic per person id', () => {
  const first = playerToken('p_sam')
  assert.deepEqual(playerToken('p_sam'), first)
  assert.ok(TOKEN_COLORS.includes(first.color))
  assert.ok(TOKEN_SHAPES.includes(first.shape))
  assert.equal(TOKEN_COLORS[first.colorIndex], first.color)
})

test('player tokens probe past colours already taken at the table', () => {
  const base = playerToken('p_sam')
  const taken = new Set([base.color])
  const probed = playerToken('p_sam', 0, taken)
  assert.notEqual(probed.color, base.color)
  assert.equal(probed.shape, base.shape)
  assert.equal(probed.colorIndex, (base.colorIndex + 1) % TOKEN_COLORS.length)
})

test('player tokens fall back to seat index without an id', () => {
  assert.equal(playerToken(null, 2).color, TOKEN_COLORS[2])
  assert.equal(playerToken('   ', 3).shape, TOKEN_SHAPES[3])
  assert.equal(playerColor(13), TOKEN_COLORS[1])
  assert.equal(playerColor(Number.NaN), TOKEN_COLORS[0])
})

test('initials use first and last names', () => {
  assert.equal(initials('Sam'), 'SA')
  assert.equal(initials('Mary Jo Smith'), 'MS')
  assert.equal(initials('  '), '?')
})

test('PlayerToken renders colour, shape, presence, and ready state', async () => {
  const fakeReact = `
export function jsx(type, props, key) { return { type, props: { ...(props ?? {}), key } } }
export const jsxs = jsx
${reactSurfaceTail(['jsx', 'jsxs'])}
`
  const plugin = {
    name: 'player-token-test-aliases',
    setup(build) {
      build.onResolve({ filter: /^react(\/jsx-runtime)?$/ }, ({ path }) => ({ path, namespace: 'token-test' }))
      build.onLoad({ filter: /.*/, namespace: 'token-test' }, () => ({ contents: fakeReact, loader: 'js' }))
    },
  }
  const result = await esbuild.build({
    entryPoints: ['src/ui/PlayerToken.jsx'],
    bundle: true,
    format: 'esm',
    jsx: 'automatic',
    platform: 'node',
    plugins: [plugin],
    write: false,
  })
  const PlayerToken = (await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`)).default
  const tree = PlayerToken({ player: { id: 'p_sam', name: 'Sam Lee' }, presence: 'here', ready: true, size: 'lg' })
  const token = playerToken('p_sam')
  assert.equal(tree.props.style['--token-color'], token.color)
  assert.equal(tree.props['data-shape'], token.shape)
  assert.match(tree.props.className, /presence-here/)
  assert.match(tree.props.className, /is-ready/)
  assert.match(tree.props.className, /\blg\b/)
  assert.equal(tree.props.title, 'Sam Lee')
})

test('gameTokenColors never repeats a colour within one game', async () => {
  const { gameTokenColors } = await import('../src/components/tokenColors.js')
  const players = ['p_sam', 'p_jo', 'p_lee', 'p_ada', 'p_kim', 'p_max'].map((id) => ({ id, name: id }))
  const colors = gameTokenColors(players)
  const assigned = players.map((p) => colors[p.id].color)
  assert.equal(new Set(assigned).size, assigned.length)
  // Passing `taken` back into playerToken reproduces the same colour.
  for (const p of players) assert.equal(playerToken(p.id, 0, colors[p.id].taken).color, colors[p.id].color)
  // The first seat always keeps its natural colour.
  assert.equal(colors.p_sam.color, playerToken('p_sam').color)
})

async function bundleLive(entry) {
  const fakeReact = `
export function jsx(type, props, key) { return { type, props: { ...(props ?? {}), key } } }
export const jsxs = jsx
${reactSurfaceTail(['jsx', 'jsxs'])}
`
  const plugin = {
    name: 'live-test-aliases',
    setup(build) {
      build.onResolve({ filter: /^react(\/jsx-runtime)?$/ }, ({ path }) => ({ path, namespace: 'live-test' }))
      build.onLoad({ filter: /.*/, namespace: 'live-test' }, () => ({ contents: fakeReact, loader: 'js' }))
    },
  }
  const result = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    jsx: 'automatic',
    platform: 'node',
    plugins: [plugin],
    write: false,
    logLevel: 'silent',
  })
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`)
}

function findAll(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, predicate, out)
    return out
  }
  if (predicate(node)) out.push(node)
  findAll(node.props?.children, predicate, out)
  return out
}

function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  return textOf(node.props?.children)
}

function playingFixture(createFixtureLobbySession, overrides = {}) {
  const base = createFixtureLobbySession()
  return createFixtureLobbySession({
    room: { ...base.room, phase: 'playing' },
    game: {
      ...base.game,
      rounds: [{ id: 'r1', entries: { p_sam: { score: 650 }, p_jo: { score: 0 }, p_lee: { score: 500 } } }],
    },
    round: {
      index: 1,
      roundId: 'rd2',
      draftRev: 2,
      lockAt: null,
      conflict: null,
      drafts: { seat_1: { state: 'editing' }, seat_2: { state: 'submitted', entry: { score: 300 } } },
    },
    turn: { seatId: 'seat_2', points: 650, diceLeft: 3, hotDice: 0, bustRisk: null, status: 'rolling', rolls: [] },
    ...overrides,
  })
}

test('live table view-model derivation, scoring permissions, and turn ticker', async () => {
  const { deriveLiveTable, canScoreSeat, turnTickerText, LiveTableShell } = await bundleLive('src/live/index.js')
  const { createFixtureLobbySession } = await import('../src/lib/lobby/contract.js')
  const lobby = playingFixture(createFixtureLobbySession)
  const table = deriveLiveTable(lobby)

  assert.equal(table.isHost, true)
  assert.equal(table.mySeat.seatId, 'seat_1')
  assert.equal(table.roundIndex, 1)
  assert.deepEqual(table.statuses, { p_sam: 'editing', p_jo: 'submitted', p_lee: 'empty' })
  assert.deepEqual(table.presence, { p_sam: 'here', p_jo: 'here', p_lee: 'away' })
  assert.deepEqual(table.waiting.map((seat) => seat.seatId), ['seat_1', 'seat_3'])
  assert.equal(table.submitted, 1)
  assert.equal(table.evaluated.standings[0].player.id, 'p_sam')

  const seat = table.seats[1]
  assert.equal(canScoreSeat({ scoringMode: 'self', isHost: true, mySeat: table.mySeat, seat }), false)
  assert.equal(canScoreSeat({ scoringMode: 'self', isHost: false, mySeat: seat, seat }), true)
  assert.equal(canScoreSeat({ scoringMode: 'host', isHost: false, mySeat: seat, seat }), false)
  assert.equal(canScoreSeat({ scoringMode: 'host', isHost: true, mySeat: null, seat }), true)
  assert.equal(canScoreSeat({ scoringMode: 'open', isHost: false, mySeat: seat, seat: table.seats[0] }), true)

  assert.equal(turnTickerText(lobby.turn, 'Jo', lobby.game.settings), 'Jo · 650 on 3 dice · bust risk 28%')
  assert.equal(turnTickerText({ ...lobby.turn, status: 'banked' }, 'Jo', lobby.game.settings), 'Jo banked 650')
  assert.equal(turnTickerText({ ...lobby.turn, status: 'farkled' }, 'Jo', lobby.game.settings), 'Jo farkled')

  // The shell picks the right screen for each phase and view.
  const waiting = LiveTableShell({ lobby: createFixtureLobbySession(), roster: [], onExit() {} })
  assert.equal(waiting.type.name, 'LobbyWaiting')
  const playing = LiveTableShell({ lobby, roster: [], onExit() {} })
  assert.equal(playing.type.name, 'LiveTableView')
  const tv = LiveTableShell({ lobby, roster: [], view: 'tv' })
  assert.equal(tv.type.name, 'TvSpectatorView')
  const connecting = LiveTableShell({ lobby: { ...lobby, room: null, status: 'connecting' }, onExit() {} })
  assert.match(textOf(connecting), /Finding the table/)
})

test('lobby waiting room renders seats, the ticket, and host start control', async () => {
  const { LobbyWaiting, RoomTicket } = await bundleLive('src/live/index.js')
  const { createFixtureLobbySession } = await import('../src/lib/lobby/contract.js')
  const started = []
  const lobby = createFixtureLobbySession()
  lobby.actions = { ...lobby.actions, start: async () => { started.push(true) } }
  const tree = LobbyWaiting({ lobby, roster: [{ id: 'p_ada', name: 'Ada' }], shareUrl: 'https://example.test/lobby/8Q7M4P' })

  const ticket = findAll(tree, (node) => node.type === RoomTicket)[0]
  assert.equal(ticket.props.code, '8Q7M4P')
  assert.equal(ticket.props.url, 'https://example.test/lobby/8Q7M4P')
  assert.equal(findAll(tree, (node) => node.type === 'li' && String(node.props?.className).includes('seat')).length, 3)
  const start = findAll(tree, (node) => node.type === 'button' && node.props?.className === 'btn primary big')[0]
  assert.match(textOf(start), /Deal in 3 players/)
  assert.equal(start.props.disabled, false)
})
