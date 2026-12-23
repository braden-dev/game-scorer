import { useState } from 'react'
import { num, uid } from '../lib/util.js'
import { NumberField } from '../components/fields.jsx'
import { usePrefs } from '../components/usePrefs.js'
import { buzz, playSound } from '../fx/index.js'

export const CUSTOM_DEFAULT_SETTINGS = Object.freeze({
  title: 'Custom Game',
  winBy: 'high',
  endBy: 'target',
  target: 100,
  rounds: 10,
  allowNegative: true,
  roundNoun: 'Round',
})

/** Built-in quick starts for traditional games people already score on paper. */
export const CUSTOM_PRESETS = Object.freeze([
  {
    id: 'race-100',
    label: 'Race to 100',
    blurb: 'Highest wins · first to 100',
    settings: { title: 'Race to 100', winBy: 'high', endBy: 'target', target: 100, roundNoun: 'Round', allowNegative: true },
  },
  {
    id: 'hearts',
    label: 'Hearts',
    blurb: 'Lowest wins · ends at 100',
    settings: { title: 'Hearts', winBy: 'low', endBy: 'target', target: 100, roundNoun: 'Hand', allowNegative: false },
  },
  {
    id: 'golf',
    label: 'Golf (cards)',
    blurb: 'Lowest wins · 9 holes',
    settings: { title: 'Golf', winBy: 'low', endBy: 'rounds', rounds: 9, roundNoun: 'Hole', allowNegative: true },
  },
  {
    id: 'rummy-500',
    label: 'Rummy 500',
    blurb: 'Highest wins · first to 500',
    settings: { title: 'Rummy 500', winBy: 'high', endBy: 'target', target: 500, roundNoun: 'Hand', allowNegative: true },
  },
  {
    id: 'spades',
    label: 'Spades',
    blurb: 'Highest wins · first to 500',
    settings: { title: 'Spades', winBy: 'high', endBy: 'target', target: 500, roundNoun: 'Hand', allowNegative: true },
  },
  {
    id: 'cribbage',
    label: 'Cribbage',
    blurb: 'Highest wins · first to 121',
    settings: { title: 'Cribbage', winBy: 'high', endBy: 'target', target: 121, roundNoun: 'Hand', allowNegative: false },
  },
  {
    id: 'open',
    label: 'Open tally',
    blurb: 'Keep score · finish by hand',
    settings: { title: 'Game night', winBy: 'high', endBy: 'manual', roundNoun: 'Round', allowNegative: true },
  },
])

function cleanSettings(settings) {
  return { ...CUSTOM_DEFAULT_SETTINGS, ...(settings || {}) }
}

/**
 * Dynamic per-game config consumed by `resolveGameConfig` so every screen and
 * stat respects a custom game's own name, direction, and length.
 */
export function resolveCustom(settings) {
  const s = cleanSettings(settings)
  const roundNoun = String(s.roundNoun || '').trim() || 'Round'
  const title = String(s.title || '').trim() || 'Custom Game'
  return {
    displayName: title,
    betterIs: s.winBy === 'low' ? 'low' : 'high',
    roundNoun,
    maxRounds: s.endBy === 'rounds' && Number(s.rounds) > 0 ? Number(s.rounds) : null,
    target: s.endBy === 'target' && Number(s.target) > 0 ? Number(s.target) : null,
    endBy: ['target', 'rounds', 'manual'].includes(s.endBy) ? s.endBy : 'target',
  }
}

function describeRules(settings) {
  const config = resolveCustom(settings)
  const direction = config.betterIs === 'low' ? 'Lowest total wins' : 'Highest total wins'
  if (config.endBy === 'target') return `${direction} · ends when someone reaches ${config.target.toLocaleString()}`
  if (config.endBy === 'rounds') return `${direction} · ${config.maxRounds} ${config.roundNoun.toLowerCase()}s`
  return `${direction} · you decide when it ends`
}

function sameRules(a, b) {
  const x = cleanSettings(a)
  const y = cleanSettings(b)
  return ['title', 'winBy', 'endBy', 'target', 'rounds', 'allowNegative', 'roundNoun'].every((k) => {
    if ((k === 'target' && x.endBy !== 'target') || (k === 'rounds' && x.endBy !== 'rounds')) return true
    return x[k] === y[k]
  })
}

/** Preset picker shown above the House rules form on the New Game screen. */
function SetupPanel({ settings, onChange }) {
  const [prefs, setPrefs] = usePrefs()
  const saved = Array.isArray(prefs.customPresets) ? prefs.customPresets : []
  const alreadySaved = saved.some((preset) => sameRules(preset.settings, settings))

  const apply = (preset) => {
    playSound('flick')
    buzz('snap')
    onChange({ ...CUSTOM_DEFAULT_SETTINGS, ...preset.settings })
  }
  const save = () => {
    const s = cleanSettings(settings)
    const preset = {
      id: uid('preset'),
      label: String(s.title || 'My rules').trim().slice(0, 32) || 'My rules',
      settings: s,
    }
    setPrefs({ customPresets: [preset, ...saved].slice(0, 12) })
    playSound('ting')
  }
  const forget = (id) => setPrefs({ customPresets: saved.filter((preset) => preset.id !== id) })

  return (
    <div className="custom-setup">
      <p className="custom-setup-title">Quick start</p>
      <div className="preset-grid">
        {CUSTOM_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className={`preset-card${sameRules(preset.settings, settings) ? ' active' : ''}`}
            onClick={() => apply(preset)}
          >
            <strong>{preset.label}</strong>
            <span>{preset.blurb}</span>
          </button>
        ))}
      </div>
      {saved.length > 0 && (
        <>
          <p className="custom-setup-title">Your rules</p>
          <div className="roster">
            {saved.map((preset) => (
              <span key={preset.id} className="roster-chip">
                <button type="button" onClick={() => apply(preset)}>{preset.label}</button>
                <button type="button" className="roster-x" onClick={() => forget(preset.id)} aria-label={`Forget preset ${preset.label}`}>✕</button>
              </span>
            ))}
          </div>
        </>
      )}
      <p className="custom-rules-line">{describeRules(settings)}</p>
      <button type="button" className="btn ghost" onClick={save} disabled={alreadySaved}>
        {alreadySaved ? 'Saved to your rules' : 'Save these rules'}
      </button>
    </div>
  )
}

const QUICK_ADDS = [1, 5, 10, 25]

function EntryFields({ entry, setEntry, settings }) {
  const s = cleanSettings(settings)
  const [showNote, setShowNote] = useState(Boolean(entry.note))
  const bump = (delta) => {
    const next = num(entry.score) + delta
    playSound('clack')
    buzz('tap')
    setEntry({ ...entry, score: String(!s.allowNegative && next < 0 ? 0 : next) })
  }
  return (
    <div className="entry-fields custom-entry">
      <div className="entry-main wrap">
        <NumberField
          value={entry.score}
          onChange={(v) => setEntry({ ...entry, score: v })}
          placeholder="0"
          suffix="pts"
          allowNegative={s.allowNegative}
        />
        <button type="button" className="chip" onClick={() => setShowNote((v) => !v)}>
          {showNote ? 'Hide note' : 'Add note'}
        </button>
      </div>
      <div className="quick-adds" role="group" aria-label="Quick add">
        {s.allowNegative && <button type="button" className="chip" onClick={() => bump(-1)}>−1</button>}
        {QUICK_ADDS.map((amount) => (
          <button key={amount} type="button" className="chip" onClick={() => bump(amount)}>+{amount}</button>
        ))}
      </div>
      {showNote && (
        <input
          type="text"
          className="entry-note-input"
          value={entry.note ?? ''}
          maxLength={60}
          placeholder="Note (e.g. shot the moon)"
          aria-label="Round note"
          onChange={(e) => setEntry({ ...entry, note: e.target.value })}
        />
      )}
    </div>
  )
}

function Rules({ settings }) {
  const config = resolveCustom(settings)
  return (
    <div className="rules">
      <h4>{config.displayName}</h4>
      <p>{describeRules(settings)}.</p>
      <h4>Scoring</h4>
      <p>
        Each {config.roundNoun.toLowerCase()}, enter whatever every player scored. Totals add up automatically
        {cleanSettings(settings).allowNegative ? ' — negative scores are allowed.' : '.'}
      </p>
      {config.endBy === 'manual' && (
        <p>There is no automatic finish. Tap <strong>Finish game</strong> when you are done.</p>
      )}
      <p>Change any of this under House rules — past rounds are recalculated instantly.</p>
    </div>
  )
}

function bestFirst(game, totals, betterIs) {
  return game.players
    .map((p) => ({ id: p.id, total: totals[p.id].total }))
    .sort((a, b) => (betterIs === 'low' ? a.total - b.total : b.total - a.total))
}

export default {
  id: 'custom',
  name: 'Any Game',
  tagline: 'Your rules, any table game',
  icon: '🎯',
  accent: '#3FB8A5',
  minPlayers: 1,
  maxPlayers: 16,
  betterIs: 'high',
  roundNoun: 'Round',
  roundTitle: (i, settings) => `${resolveCustom(settings).roundNoun} ${i + 1}`,
  maxRounds: (settings) => resolveCustom(settings).maxRounds,
  resolve: resolveCustom,
  defaultSettings: { ...CUSTOM_DEFAULT_SETTINGS },
  settingsFields: [
    { key: 'title', label: 'Game name', type: 'text', maxLength: 40, placeholder: 'What are you playing?' },
    {
      key: 'winBy',
      label: 'Who wins',
      type: 'segmented',
      options: [
        { value: 'high', label: 'Highest' },
        { value: 'low', label: 'Lowest' },
      ],
    },
    {
      key: 'endBy',
      label: 'Game ends',
      type: 'segmented',
      options: [
        { value: 'target', label: 'At a score' },
        { value: 'rounds', label: 'After rounds' },
        { value: 'manual', label: 'By hand' },
      ],
    },
    { key: 'target', label: 'Ending score', type: 'number', min: 1, step: 5, when: (s) => s.endBy === 'target' },
    { key: 'rounds', label: 'Number of rounds', type: 'number', min: 1, max: 99, when: (s) => s.endBy === 'rounds' },
    { key: 'roundNoun', label: 'Call each round a…', type: 'text', maxLength: 16, placeholder: 'Round, Hand, Hole…' },
    { key: 'allowNegative', label: 'Negative scores', type: 'toggle', onLabel: 'Allowed', offLabel: 'Not allowed' },
  ],
  blankEntry: () => ({ score: '', note: '' }),
  entryScore: (entry) => num(entry.score),
  entrySummary: (entry) => {
    const v = num(entry.score)
    const text = v > 0 ? `${v.toLocaleString()}` : v < 0 ? `−${Math.abs(v).toLocaleString()}` : '0'
    return entry.note ? `${text} ✎` : text
  },
  scorePad: {
    field: 'score',
    allowNegative: (settings) => cleanSettings(settings).allowNegative,
    quickAdds: [5, 10, 25],
  },
  SetupPanel,
  EntryFields,
  Rules,

  computeTotals(game) {
    const totals = {}
    for (const p of game.players) totals[p.id] = { total: 0, notes: 0 }
    for (const round of game.rounds) {
      for (const p of game.players) {
        const entry = round.entries[p.id]
        if (!entry) continue
        totals[p.id].total += num(entry.score)
        if (entry.note) totals[p.id].notes += 1
      }
    }
    for (const p of game.players) totals[p.id].note = null
    return totals
  },

  checkStatus(game, totals) {
    const config = resolveCustom(game.settings)
    const ranked = bestFirst(game, totals, config.betterIs)
    let finished = false
    if (config.endBy === 'manual') {
      finished = Boolean(game.manualFinished || game.finishedAt)
    } else if (config.endBy === 'rounds') {
      finished = config.maxRounds !== null && game.rounds.length >= config.maxRounds
    } else {
      finished = config.target !== null
        && game.rounds.length > 0
        && game.players.some((p) => totals[p.id].total >= config.target)
    }
    return finished && ranked.length
      ? { finished: true, winnerId: ranked[0].id }
      : { finished: false, winnerId: null }
  },
}
