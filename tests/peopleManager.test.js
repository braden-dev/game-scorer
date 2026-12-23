import test from 'node:test'
import assert from 'node:assert/strict'
import * as esbuild from 'esbuild'
import { reactSurfaceTail } from './support/reactSurface.js'

/*
 * Component tests for the roster manager UX (NewGame picker, People tab,
 * Player Card). Components are called as plain functions against a tiny
 * slot-based fake React, so state survives between "renders" and multi-step
 * flows (open sheet → pick → confirm) can be driven by calling handlers.
 */

const fakeReact = `
const state = globalThis.__peopleManagerReactState ??= { slots: [], cursor: 0 }
export const Fragment = Symbol.for('fragment')
export function jsx(type, props, key) { return { type, props: { ...(props ?? {}), key } } }
export const jsxs = jsx
export function useState(initial) {
  const index = state.cursor++
  if (!(index in state.slots)) state.slots[index] = typeof initial === 'function' ? initial() : initial
  return [state.slots[index], (value) => { state.slots[index] = typeof value === 'function' ? value(state.slots[index]) : value }]
}
export function useMemo(factory) { return factory() }
${reactSurfaceTail(['Fragment', 'jsx', 'jsxs', 'useState', 'useMemo'])}
`

const loaded = new Map()

async function load(entry) {
  if (loaded.has(entry)) return loaded.get(entry)
  const plugin = {
    name: 'people-manager-test-aliases',
    setup(build) {
      build.onResolve({ filter: /^react$/ }, () => ({ path: 'react', namespace: 'people-manager-test' }))
      build.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({ path: 'react/jsx-runtime', namespace: 'people-manager-test' }))
      build.onResolve({ filter: /^\.\.\/lib\/router\.js$/ }, () => ({ path: 'router', namespace: 'people-manager-test' }))
      build.onLoad({ filter: /.*/, namespace: 'people-manager-test' }, ({ path }) => ({
        contents: path === 'router'
          ? 'export function navigate(route) { globalThis.__peopleManagerRoute = route }'
          : fakeReact,
        loader: 'js',
      }))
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
  const mod = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`)
  loaded.set(entry, mod.default)
  return mod.default
}

/** Starts a fresh component instance (clears hook state) and returns a re-render function. */
function mount(Component, initialProps) {
  globalThis.__peopleManagerReactState ??= { slots: [], cursor: 0 }
  globalThis.__peopleManagerReactState.slots = []
  let props = initialProps
  return (nextProps) => {
    if (nextProps) props = { ...props, ...nextProps }
    globalThis.__peopleManagerReactState.cursor = 0
    return Component(props)
  }
}

function childrenOf(element) {
  if (Array.isArray(element)) return element
  const props = element?.props ?? {}
  const children = Array.isArray(props.children) ? props.children : [props.children]
  // Modal renders `footer` outside its children; walk it too.
  return props.footer ? [...children, props.footer] : children
}

function findAll(element, predicate, found = []) {
  if (!element || typeof element !== 'object') return found
  if (!Array.isArray(element) && predicate(element)) found.push(element)
  for (const child of childrenOf(element)) findAll(child, predicate, found)
  return found
}

function find(element, predicate) {
  return findAll(element, predicate)[0] ?? null
}

function textOf(element) {
  if (element === null || element === undefined || typeof element === 'boolean') return ''
  if (typeof element === 'string' || typeof element === 'number') return String(element)
  return childrenOf(element).map(textOf).join(' ')
}

const squash = (value) => textOf(value).replace(/\s+/g, ' ').trim()
const hasClass = (element, name) => String(element.props?.className ?? '').split(/\s+/).includes(name)
const byClass = (name) => (element) => hasClass(element, name)
const button = (pattern) => (element) => element.type === 'button' && pattern.test(squash(element))
const fakeEvent = () => {
  const event = { stopped: false, prevented: false }
  event.stopPropagation = () => { event.stopped = true }
  event.preventDefault = () => { event.prevented = true }
  return event
}

function spy() {
  const calls = []
  const fn = (...args) => { calls.push(args); return fn.returns?.(...args) }
  fn.calls = calls
  return fn
}

/* ---------------------------------------------------------------- NewGame */

const newGameBase = () => ({
  gameId: 'farkle',
  onCancel() {},
  onStart() {},
  onAddToRoster: (name) => ({ id: `p_${name.toLowerCase()}`, name }),
})

test('NewGame roster chips only seat people: no ✕ / Forget control and onRemoveFromRoster is never called', async () => {
  const NewGame = await load('src/components/NewGame.jsx')
  const removed = spy()
  const render = mount(NewGame, {
    ...newGameBase(),
    roster: [{ id: 'p_john', name: 'John' }, { id: 'p_mary', name: 'Mary' }, { id: 'p_sue', name: 'Sue' }],
    onRemoveFromRoster: removed,
  })

  const tree = render()
  assert.equal(findAll(tree, (el) => /forget/i.test(String(el.props?.['aria-label'] ?? ''))).length, 0)
  assert.equal(findAll(tree, byClass('roster-x')).length, 0)
  assert.equal(findAll(tree, (el) => el.type === 'button' && /✕/.test(squash(el))).length, 0)

  const chips = findAll(tree, byClass('roster-chip'))
  assert.equal(chips.length, 3)
  for (const chip of chips) {
    assert.equal(chip.type, 'button', 'each roster chip is a single seat button')
    assert.equal(findAll(chip.props.children, (el) => el.type === 'button').length, 0, 'no nested buttons inside a chip')
  }

  chips.forEach((chip) => chip.props.onClick())
  const seated = render()
  assert.match(squash(find(seated, (el) => el.type === 'ol' && el.props?.className === 'turn-order')), /John.*Mary.*Sue/)
  assert.equal(findAll(seated, byClass('roster-chip')).length, 0)
  assert.equal(removed.calls.length, 0)
})

test('NewGame orders pinned favorites first, then regulars by recent play, then A–Z, with a brass star on pins', async () => {
  const NewGame = await load('src/components/NewGame.jsx')
  const render = mount(NewGame, {
    ...newGameBase(),
    roster: [
      { id: 'p_alice', name: 'Alice' },
      { id: 'p_bob', name: 'Bob' },
      { id: 'p_cara', name: 'Cara' },
      { id: 'p_dan', name: 'Dan' },
      { id: 'p_eve', name: 'Eve', deletedAt: 5 },
    ],
    favoriteIds: ['p_dan'],
    games: [
      { id: 'g_old', gameId: 'farkle', updatedAt: 100, players: [{ id: 'p_bob', name: 'Bob' }] },
      { id: 'g_new', gameId: 'farkle', updatedAt: 200, players: [{ id: 'p_cara', name: 'Cara' }, { id: 'p_bob', name: 'Bob' }] },
      { id: 'g_gone', gameId: 'farkle', updatedAt: 300, deletedAt: 300, players: [{ id: 'p_alice', name: 'Alice' }] },
    ],
  })

  const chips = findAll(render(), byClass('roster-chip'))
  assert.deepEqual(chips.map((chip) => squash(chip)), ['Dan', 'Bob', 'Cara', 'Alice'])
  assert.ok(hasClass(chips[0], 'is-pinned'))
  assert.ok(find(chips[0], byClass('roster-star')), 'pinned chip shows the brass star')
  assert.equal(find(chips[1], byClass('roster-star')), null)
})

test('NewGame keeps big rosters calm: top regulars plus a Show all (N) toggle', async () => {
  const NewGame = await load('src/components/NewGame.jsx')
  const roster = Array.from({ length: 15 }, (_, index) => ({ id: `p_${index}`, name: `Player ${String(index).padStart(2, '0')}` }))
  const render = mount(NewGame, { ...newGameBase(), roster })

  let tree = render()
  assert.equal(findAll(tree, byClass('roster-chip')).length, 10)
  const toggle = find(tree, button(/^Show all \(15\)$/))
  assert.ok(toggle)
  toggle.props.onClick()

  tree = render()
  assert.equal(findAll(tree, byClass('roster-chip')).length, 15)
  assert.ok(find(tree, button(/^Show fewer$/)))

  const small = mount(NewGame, { ...newGameBase(), roster: roster.slice(0, 12) })()
  assert.equal(findAll(small, byClass('roster-chip')).length, 12)
  assert.equal(find(small, button(/^Show all/)), null)
})

test('NewGame crew quick-bar seats every active crew member in one tap', async () => {
  const NewGame = await load('src/components/NewGame.jsx')
  const render = mount(NewGame, {
    ...newGameBase(),
    roster: [
      { id: 'p_mom', name: 'Mom' },
      { id: 'p_dad', name: 'Dad' },
      { id: 'p_kid', name: 'Kid' },
      { id: 'p_aunt', name: 'Aunt Michelle', deletedAt: 10 },
    ],
    crews: [
      { id: 'c_family', name: 'Family Night', memberIds: ['p_mom', 'p_dad', 'p_aunt', 'p_kid'] },
      { id: 'c_ghosts', name: 'Ghosts', memberIds: ['p_aunt'] },
      { id: 'c_deleted', name: 'Old crew', memberIds: ['p_mom'], deletedAt: 1 },
    ],
  })

  let tree = render()
  const bar = find(tree, (el) => el.props?.['aria-label'] === 'Saved crews')
  assert.ok(bar, 'crew bar renders')
  const crewChips = findAll(bar, byClass('crew-chip'))
  assert.deepEqual(crewChips.map((chip) => squash(chip)), ['Family Night · 3'])
  assert.equal(crewChips[0].props['aria-pressed'], false)

  crewChips[0].props.onClick()
  tree = render()
  const order = find(tree, (el) => el.type === 'ol' && el.props?.className === 'turn-order')
  assert.match(squash(order), /Mom.*Dad.*Kid/)
  assert.doesNotMatch(squash(order), /Aunt/)
  assert.equal(find(tree, byClass('crew-chip')).props['aria-pressed'], true)
  // Archived Aunt Michelle is still in the saved crew, but the seated lineup is that crew.
  assert.match(squash(find(tree, byClass('lineup-saved'))), /Saved crew: Family Night/)

  const noCrews = mount(NewGame, { ...newGameBase(), roster: [{ id: 'p_mom', name: 'Mom' }] })()
  assert.equal(find(noCrews, (el) => el.props?.['aria-label'] === 'Saved crews'), null)
})

test('NewGame offers Save as crew for a 2+ lineup and names it in one step', async () => {
  const NewGame = await load('src/components/NewGame.jsx')
  const saved = spy()
  const roster = [{ id: 'p_a', name: 'Ana' }, { id: 'p_b', name: 'Ben' }, { id: 'p_c', name: 'Cy' }]
  const render = mount(NewGame, { ...newGameBase(), roster, onSaveCrew: saved, crews: [] })

  let tree = render()
  find(tree, button(/^Ana$/)).props.onClick()
  tree = render()
  assert.equal(find(tree, button(/Save as crew/)), null, 'one seated person is not a crew')

  find(tree, button(/^Ben$/)).props.onClick()
  tree = render()
  find(tree, button(/Save as crew/)).props.onClick()

  tree = render()
  const form = find(tree, (el) => el.type === 'form' && hasClass(el, 'save-crew-form'))
  assert.ok(form)
  find(form, (el) => el.type === 'input').props.onChange({ target: { value: '  Game Group ' } })
  tree = render()
  find(tree, (el) => el.type === 'form' && hasClass(el, 'save-crew-form')).props.onSubmit(fakeEvent())
  assert.deepEqual(saved.calls, [[{ name: 'Game Group', memberIds: ['p_a', 'p_b'] }]])

  // Same lineup already saved → a quiet confirmation instead of the button.
  tree = render({ crews: [{ id: 'c_gg', name: 'Game Group', memberIds: ['p_b', 'p_a'] }] })
  assert.equal(find(tree, button(/Save as crew/)), null)
  assert.match(squash(find(tree, byClass('lineup-saved'))), /Saved crew: Game Group/)

  // Re-using an existing crew name updates that crew.
  find(tree, button(/^Cy$/)).props.onClick()
  tree = render()
  find(tree, button(/Save as crew/)).props.onClick()
  tree = render()
  find(find(tree, byClass('save-crew-form')), (el) => el.type === 'input').props.onChange({ target: { value: 'game group' } })
  tree = render()
  assert.ok(find(find(tree, byClass('save-crew-form')), button(/^Update$/)))
  find(tree, byClass('save-crew-form')).props.onSubmit(fakeEvent())
  assert.deepEqual(saved.calls[1], [{ id: 'c_gg', name: 'game group', memberIds: ['p_a', 'p_b', 'p_c'] }])

  const withoutHandler = mount(NewGame, { ...newGameBase(), roster })
  let plain = withoutHandler()
  find(plain, button(/^Ana$/)).props.onClick()
  plain = withoutHandler()
  find(plain, button(/^Ben$/)).props.onClick()
  assert.equal(find(withoutHandler(), button(/Save as crew/)), null)
})

test('NewGame shows a Manage people → link that routes to People', async () => {
  const NewGame = await load('src/components/NewGame.jsx')
  const navigated = spy()
  const roster = [{ id: 'p_a', name: 'Ana' }]
  const tree = mount(NewGame, { ...newGameBase(), roster, onNavigate: navigated })()
  const link = find(tree, button(/Manage people →/))
  assert.ok(link)
  link.props.onClick()
  assert.deepEqual(navigated.calls, [[{ type: 'people' }]])

  assert.equal(find(mount(NewGame, { ...newGameBase(), roster })(), button(/Manage people/)), null)
})

test('NewGame search offers to restore an archived match instead of creating a duplicate', async () => {
  const NewGame = await load('src/components/NewGame.jsx')
  const restored = spy()
  const added = spy()
  const michelle = { id: 'p_michelle', name: 'Aunt Michelle', deletedAt: 50 }
  const render = mount(NewGame, {
    ...newGameBase(),
    roster: [{ id: 'p_john', name: 'John' }],
    archivedRoster: [michelle],
    onRestorePerson: restored,
    onAddToRoster: added,
  })

  let tree = render()
  // A partial name is enough to surface the archived person.
  find(tree, (el) => el.type === 'input' && el.props?.type === 'text').props.onChange({ target: { value: 'michelle' } })
  tree = render()
  const results = find(tree, (el) => el.props?.['aria-label'] === 'People search results')
  const restore = find(results, (el) => el.type === 'button' && hasClass(el, 'restore'))
  assert.match(squash(restore), /Restore archived Aunt Michelle/)
  restore.props.onClick()
  assert.deepEqual(restored.calls, [[michelle]])
  assert.equal(added.calls.length, 0)

  tree = render({ roster: [{ id: 'p_john', name: 'John' }, { id: 'p_michelle', name: 'Aunt Michelle' }], archivedRoster: [] })
  assert.match(squash(find(tree, (el) => el.type === 'ol' && el.props?.className === 'turn-order')), /Aunt Michelle/)
})

/* ----------------------------------------------------------------- People */

test('People Add person opens an inline bar with an exact-duplicate warning', async () => {
  const People = await load('src/components/People.jsx')
  const added = spy()
  const render = mount(People, { roster: [{ id: 'p_john', name: 'John' }], onAddPerson: added })

  let tree = render()
  const head = find(tree, (el) => el.type === 'header')
  const addButton = find(find(head, byClass('head-actions')), button(/Add person/))
  assert.ok(addButton, 'Add person lives in .head-actions')
  assert.equal(find(tree, (el) => el.type === 'form' && hasClass(el, 'add-person-bar')), null)
  addButton.props.onClick()

  tree = render()
  const bar = find(tree, (el) => el.type === 'form' && hasClass(el, 'add-person-bar'))
  find(bar, (el) => el.type === 'input').props.onChange({ target: { value: '  john ' } })
  tree = render()
  assert.match(squash(find(tree, byClass('add-person-note'))), /already a John in People/)
  const addAnyway = find(tree, button(/^Add anyway$/))
  assert.ok(addAnyway)
  assert.ok(hasClass(addAnyway, 'ghost'), 'the duplicate path is the quiet button, not the loud one')
  find(tree, byClass('add-person-bar')).props.onSubmit(fakeEvent())
  assert.deepEqual(added.calls, [['john']])

  find(find(render(), byClass('add-person-bar')), (el) => el.type === 'input').props.onChange({ target: { value: 'Priya' } })
  tree = render()
  assert.ok(find(tree, button(/^Add$/)))
  find(tree, byClass('add-person-bar')).props.onSubmit(fakeEvent())
  assert.deepEqual(added.calls[1], ['Priya'])
  assert.match(squash(find(render(), byClass('add-person-note'))), /Priya is in the scorebook/)

  const readOnly = mount(People, { roster: [{ id: 'p_john', name: 'John' }] })()
  assert.equal(find(readOnly, button(/Add person/)), null)
})

test('People Add person suggests restoring an archived person with the same name', async () => {
  const People = await load('src/components/People.jsx')
  const added = spy()
  const restored = spy()
  const michelle = { id: 'p_michelle', name: 'Aunt Michelle', deletedAt: 20 }
  const render = mount(People, { roster: [], archivedRoster: [michelle], onAddPerson: added, onRestorePerson: restored })

  find(render(), button(/Add person/)).props.onClick()
  find(find(render(), byClass('add-person-bar')), (el) => el.type === 'input').props.onChange({ target: { value: 'Michelle' } })
  const tree = render()
  assert.match(squash(find(tree, byClass('add-person-note'))), /Aunt Michelle is archived/)
  find(find(tree, byClass('add-person-note')), button(/Restore instead/)).props.onClick()
  assert.deepEqual(restored.calls, [[michelle]])
  assert.equal(added.calls.length, 0)
})

test('People pins favorites to the top with a brass star that never navigates', async () => {
  const People = await load('src/components/People.jsx')
  const toggled = spy()
  const navigated = spy()
  const tree = mount(People, {
    roster: [{ id: 'p_amy', name: 'Amy' }, { id: 'p_ben', name: 'Ben' }, { id: 'p_cal', name: 'Cal' }],
    favoriteIds: ['p_cal'],
    onToggleFavorite: toggled,
    onNavigate: navigated,
  })()

  const rows = findAll(tree, (el) => el.type === 'button' && el.props?.className === 'directory-open')
  assert.deepEqual(rows.map((row) => squash(find(row, (el) => el.type === 'strong'))), ['Cal', 'Amy', 'Ben'])
  assert.match(squash(find(tree, byClass('directory-group-title'))), /Pinned regulars/)

  const stars = findAll(tree, byClass('star-btn'))
  assert.equal(stars.length, 3)
  assert.deepEqual(stars.map((star) => star.props['aria-pressed']), [true, false, false])
  assert.equal(stars[0].props['aria-label'], 'Unpin Cal')
  assert.equal(stars[1].props['aria-label'], 'Pin Amy as a regular')

  const event = fakeEvent()
  stars[1].props.onClick(event)
  assert.ok(event.stopped, 'star stops propagation')
  assert.deepEqual(toggled.calls, [['p_amy']])
  assert.equal(navigated.calls.length, 0)

  rows[0].props.onClick()
  assert.deepEqual(navigated.calls, [[{ type: 'person', id: 'p_cal' }]])

  const noStars = mount(People, { roster: [{ id: 'p_amy', name: 'Amy' }], favoriteIds: ['p_amy'] })()
  assert.equal(findAll(noStars, byClass('star-btn')).length, 0)
})

test('People Saved Crews: cards with member stacks, edit, and a two-tap delete', async () => {
  const People = await load('src/components/People.jsx')
  const saved = spy()
  const deleted = spy()
  const roster = [
    { id: 'p_mom', name: 'Mom' },
    { id: 'p_dad', name: 'Dad' },
    { id: 'p_kid', name: 'Kid' },
    { id: 'p_aunt', name: 'Aunt Michelle', deletedAt: 3 },
  ]
  const render = mount(People, {
    roster,
    crews: [{ id: 'c_family', name: 'Family Night', memberIds: ['p_mom', 'p_dad', 'p_aunt'] }],
    onSaveCrew: saved,
    onDeleteCrew: deleted,
  })

  let tree = render()
  const shelf = find(tree, (el) => el.props?.['aria-label'] === 'Saved crews')
  assert.ok(shelf)
  const card = find(shelf, byClass('crew-card-open'))
  assert.match(squash(card), /Family Night/)
  assert.match(squash(card), /Mom, Dad/)
  assert.equal(findAll(find(card, byClass('crew-stack')), (el) => el.props?.player).length, 2)
  assert.ok(find(shelf, button(/\+ New crew/)))

  card.props.onClick()
  tree = render()
  const editor = find(tree, (el) => el.props?.title === 'Edit crew')
  assert.ok(editor, 'crew editor sheet opens')
  const kid = find(editor, (el) => hasClass(el, 'crew-pick') && /Kid/.test(squash(el)))
  assert.equal(kid.props['aria-pressed'], false)
  kid.props.onClick()

  tree = render()
  const deleteButton = find(tree, button(/Delete crew/))
  deleteButton.props.onClick()
  assert.equal(deleted.calls.length, 0, 'first tap only arms delete')
  tree = render()
  find(tree, button(/Tap again to delete/)).props.onClick()
  assert.deepEqual(deleted.calls, [['c_family']])
  assert.equal(find(render(), (el) => el.props?.title === 'Edit crew'), null)

  // Re-open and save: archived members are kept for when they're restored.
  find(render(), byClass('crew-card-open')).props.onClick()
  tree = render()
  find(tree, (el) => hasClass(el, 'crew-pick') && /Kid/.test(squash(el))).props.onClick()
  tree = render()
  assert.match(squash(find(tree, byClass('crew-editor-hint'))), /1 archived member kept/)
  find(tree, button(/Save crew/)).props.onClick()
  assert.deepEqual(saved.calls, [[{ id: 'c_family', name: 'Family Night', memberIds: ['p_mom', 'p_dad', 'p_aunt', 'p_kid'] }]])
})

test('People offers + New crew when no crews exist and requires a name and 2+ people', async () => {
  const People = await load('src/components/People.jsx')
  const saved = spy()
  const render = mount(People, { roster: [{ id: 'p_a', name: 'Ana' }, { id: 'p_b', name: 'Ben' }], onSaveCrew: saved })

  find(render(), byClass('crew-empty')).props.onClick()
  let tree = render()
  assert.ok(find(tree, (el) => el.props?.title === 'New crew'))
  assert.equal(find(tree, button(/Save crew/)).props.disabled, true)

  findAll(tree, byClass('crew-pick')).forEach((pick) => pick.props.onClick())
  tree = render()
  assert.equal(find(tree, button(/Save crew/)).props.disabled, true, 'still needs a name')
  find(find(tree, byClass('crew-editor-form')), (el) => el.type === 'input').props.onChange({ target: { value: 'Game Group' } })
  tree = render()
  find(tree, button(/Save crew/)).props.onClick()
  assert.deepEqual(saved.calls, [[{ name: 'Game Group', memberIds: ['p_a', 'p_b'] }]])

  const hidden = mount(People, { roster: [{ id: 'p_a', name: 'Ana' }] })()
  assert.equal(find(hidden, (el) => el.props?.['aria-label'] === 'Saved crews'), null)
})

test('People Archived & removed drawer lists archived people with a one-tap Restore', async () => {
  const People = await load('src/components/People.jsx')
  const restored = spy()
  const michelle = { id: 'p_michelle', name: 'Aunt Michelle', deletedAt: 1_000 }
  const render = mount(People, {
    roster: [{ id: 'p_john', name: 'John' }, { id: 'p_old', name: 'Old Timer', deletedAt: 500 }],
    archivedRoster: [michelle, { id: 'p_john', name: 'John' }],
    onRestorePerson: restored,
  })

  let tree = render()
  const drawer = find(tree, byClass('archived-drawer'))
  assert.ok(drawer)
  const toggle = find(drawer, byClass('archived-toggle'))
  assert.equal(toggle.props['aria-expanded'], false)
  assert.match(squash(toggle), /Archived & removed/)
  assert.match(squash(toggle), /2 people/, 'active John is not double-listed as archived')
  assert.doesNotMatch(squash(drawer), /Aunt Michelle/, 'collapsed by default')

  toggle.props.onClick()
  tree = render()
  const open = find(tree, byClass('archived-drawer'))
  assert.match(squash(open), /Their past games and scores are safe\. Restore anytime\./)
  const rows = findAll(open, byClass('archived-row'))
  assert.deepEqual(rows.map((row) => squash(find(row, (el) => el.type === 'strong'))), ['Aunt Michelle', 'Old Timer'])
  find(rows[0], button(/Restore/)).props.onClick()
  assert.deepEqual(restored.calls, [[michelle]])

  const none = mount(People, { roster: [{ id: 'p_john', name: 'John' }] })()
  assert.equal(find(none, byClass('archived-drawer')), null)
})

test('People search opens the archived drawer when only an archived person matches', async () => {
  const People = await load('src/components/People.jsx')
  const render = mount(People, {
    roster: [{ id: 'p_john', name: 'John' }],
    archivedRoster: [{ id: 'p_michelle', name: 'Aunt Michelle' }],
    onRestorePerson() {},
  })

  find(render(), (el) => el.type === 'input' && el.props?.type === 'search').props.onChange({ target: { value: 'michelle' } })
  const tree = render()
  assert.match(squash(find(tree, byClass('empty'))), /check Archived below/)
  const drawer = find(tree, byClass('archived-drawer'))
  assert.equal(find(drawer, byClass('archived-toggle')).props['aria-expanded'], true)
  assert.match(squash(drawer), /Aunt Michelle/)
})

/* ------------------------------------------------------------- PersonPage */

const personGames = [
  { id: 'g_shared', gameId: 'farkle', updatedAt: 300, players: [{ id: 'p_john', name: 'John' }, { id: 'p_mary', name: 'Mary' }], rounds: [] },
  { id: 'g_solo', gameId: 'farkle', updatedAt: 200, players: [{ id: 'p_john', name: 'John' }, { id: 'p_sue', name: 'Sue' }], rounds: [] },
  { id: 'g_deleted', gameId: 'farkle', updatedAt: 100, deletedAt: 100, players: [{ id: 'p_john', name: 'John' }, { id: 'p_jon', name: 'Jon' }], rounds: [] },
]
const personRoster = [
  { id: 'p_john', name: 'John' },
  { id: 'p_mary', name: 'Mary' },
  { id: 'p_sue', name: 'Sue' },
  { id: 'p_jon', name: 'Jon' },
  { id: 'p_john2', name: 'john' },
]

function openManage(render) {
  const head = find(render(), (el) => el.type === 'header')
  find(find(head, byClass('head-actions')), button(/Manage/)).props.onClick()
  const tree = render()
  const sheet = find(tree, (el) => el.props?.title === 'Manage John')
  assert.ok(sheet, 'Manage sheet opens')
  return sheet
}

test('PersonPage header has a brass pin toggle and a Manage button only when handlers exist', async () => {
  const PersonPage = await load('src/components/PersonPage.jsx')
  const toggled = spy()
  const tree = mount(PersonPage, {
    personId: 'p_john', roster: personRoster, games: personGames, isFavorite: true, onToggleFavorite: toggled, onArchivePerson() {},
  })()
  const actions = find(find(tree, (el) => el.type === 'header'), byClass('head-actions'))
  const star = find(actions, byClass('star-btn'))
  assert.equal(star.props['aria-pressed'], true)
  assert.ok(hasClass(star, 'on'))
  star.props.onClick(fakeEvent())
  assert.deepEqual(toggled.calls, [['p_john']])
  assert.ok(find(actions, button(/Manage/)))

  const bare = mount(PersonPage, { personId: 'p_john', roster: personRoster, games: personGames })()
  assert.equal(find(bare, byClass('head-actions')), null)
})

test('PersonPage Manage: rename validates blanks and warns on duplicate names', async () => {
  const PersonPage = await load('src/components/PersonPage.jsx')
  const renamed = spy()
  const render = mount(PersonPage, { personId: 'p_john', roster: personRoster, games: personGames, onRenamePerson: renamed })

  let sheet = openManage(render)
  const section = () => find(find(render(), (el) => el.props?.title === 'Manage John'), (el) => el.props?.['aria-label'] === 'Rename player')
  assert.equal(find(section(), (el) => el.type === 'input').props.value, 'John')
  assert.equal(find(section(), button(/^Save$/)).props.disabled, true, 'unchanged name cannot be saved')

  find(section(), (el) => el.type === 'input').props.onChange({ target: { value: '   ' } })
  find(section(), (el) => el.type === 'form').props.onSubmit(fakeEvent())
  assert.match(squash(find(section(), byClass('field-error'))), /can’t be blank/)
  assert.equal(renamed.calls.length, 0)

  find(section(), (el) => el.type === 'input').props.onChange({ target: { value: 'Mary' } })
  assert.match(squash(find(section(), byClass('manage-warn'))), /already named Mary/)
  assert.ok(find(section(), button(/^Save anyway$/)))

  find(section(), (el) => el.type === 'input').props.onChange({ target: { value: '  Johnny B ' } })
  find(section(), (el) => el.type === 'form').props.onSubmit(fakeEvent())
  assert.deepEqual(renamed.calls, [['p_john', 'Johnny B']])
  sheet = find(render(), (el) => el.props?.title === 'Manage John')
  assert.equal(sheet, null, 'sheet closes after saving')
})

test('PersonPage Manage: merge shows a live preview, blocks same-game conflicts, and needs a confirm tap', async () => {
  const PersonPage = await load('src/components/PersonPage.jsx')
  const merged = spy()
  const navigated = spy()
  const render = mount(PersonPage, {
    personId: 'p_john', roster: personRoster, games: personGames, onMergePeople: merged, onNavigate: navigated,
  })

  openManage(render)
  const section = () => find(find(render(), (el) => el.props?.title === 'Manage John'), (el) => el.props?.['aria-label'] === 'Merge duplicate')
  const select = find(section(), (el) => el.type === 'select')
  const groups = findAll(select, (el) => el.type === 'optgroup')
  assert.equal(groups[0].props.label, 'Same name')
  assert.deepEqual(findAll(groups[0], (el) => el.type === 'option').map((option) => option.props.value), ['p_john2'])
  assert.equal(findAll(select, (el) => el.type === 'option' && el.props.value === 'p_john').length, 0, 'cannot merge into yourself')

  // Mary sat in g_shared with John → blocked with an explanation.
  select.props.onChange({ target: { value: 'p_mary' } })
  const blocked = find(section(), byClass('merge-preview'))
  assert.ok(hasClass(blocked, 'blocked'))
  assert.match(squash(blocked), /both played in the same game/)
  assert.equal(find(section(), byClass('merge-go')), null)
  assert.equal(find(section(), byClass('merge-arm')).props.disabled, true)

  // Jon only shared a deleted game → safe. Preview counts John's live games.
  find(section(), (el) => el.type === 'select').props.onChange({ target: { value: 'p_jon' } })
  assert.match(squash(find(section(), byClass('merge-preview'))), /Transfers 2 games to Jon and archives John\./)
  find(section(), byClass('merge-arm')).props.onClick()
  assert.equal(merged.calls.length, 0, 'first tap only arms the merge')
  find(section(), byClass('merge-go')).props.onClick()
  assert.deepEqual(merged.calls, [['p_john', 'p_jon']])
  assert.deepEqual(navigated.calls, [[{ type: 'person', id: 'p_jon' }]])
})

test('PersonPage Manage: archive explains nothing is lost and calls onArchivePerson(id)', async () => {
  const PersonPage = await load('src/components/PersonPage.jsx')
  const archived = spy()
  const render = mount(PersonPage, { personId: 'p_john', roster: personRoster, games: personGames, onArchivePerson: archived })

  const sheet = openManage(render)
  const zone = find(sheet, (el) => el.props?.['aria-label'] === 'Archive player')
  assert.match(squash(zone), /Hides John from new game pickers\. All past games and stats stay intact, and you can restore them anytime from People → Archived\./)
  assert.equal(find(sheet, (el) => el.props?.['aria-label'] === 'Merge duplicate'), null, 'only wired actions show')
  find(zone, button(/Archive John/)).props.onClick()
  assert.deepEqual(archived.calls, [['p_john']])
})

test('PersonPage shows a warm restore card for archived people instead of "not found"', async () => {
  const PersonPage = await load('src/components/PersonPage.jsx')
  const restored = spy()
  const michelle = { id: 'p_michelle', name: 'Aunt Michelle', deletedAt: 10 }
  const games = [{ id: 'g_m', gameId: 'farkle', updatedAt: 5, players: [{ id: 'p_michelle', name: 'Aunt Michelle' }, { id: 'p_john', name: 'John' }], rounds: [] }]

  const tree = mount(PersonPage, { personId: 'p_michelle', roster: [{ id: 'p_john', name: 'John' }], archivedRoster: [michelle], games, onRestorePerson: restored })()
  assert.doesNotMatch(squash(tree), /Person not found/)
  const card = find(tree, byClass('archived-card'))
  assert.match(squash(card), /Aunt Michelle/)
  assert.match(squash(card), /Their past games and scores are safe/)
  find(card, button(/Restore to roster/)).props.onClick()
  assert.deepEqual(restored.calls, [[michelle]])

  // Tombstoned roster entries count as archived too.
  const tombstone = mount(PersonPage, { personId: 'p_michelle', roster: [michelle], games, onRestorePerson() {} })()
  assert.ok(find(tombstone, button(/Restore to roster/)))

  const readOnly = mount(PersonPage, { personId: 'p_michelle', roster: [], archivedRoster: [michelle], games })()
  assert.equal(find(readOnly, button(/Restore to roster/)), null)
  assert.match(squash(find(readOnly, byClass('archived-card'))), /Restore Aunt Michelle from People → Archived/)

  const missing = mount(PersonPage, { personId: 'p_nobody', roster: [], games: [] })()
  assert.match(squash(missing), /Person not found/)
})
