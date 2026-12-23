import { useState } from 'react'
import { num } from '../lib/util.js'
import { NumberField } from '../components/fields.jsx'
import { buzz, playSound } from '../fx/index.js'
import Stamp from '../ui/Stamp.jsx'
import DieFace from './DieFace.jsx'
import {
  CATEGORY_HINTS,
  CATEGORY_LABELS,
  UPPER_CATEGORIES,
  YACHT_CATEGORIES,
  YACHT_DEFAULT_SETTINGS,
  YACHT_ROUNDS,
  cleanDice,
  computeYachtTotals,
  isUpperCategory,
  isYacht,
  openCategories,
  rankOptions,
  yachtEntryScore,
} from './yachtScoring.js'

const SHORT_LABELS = {
  ones: '1s',
  twos: '2s',
  threes: '3s',
  fours: '4s',
  fives: '5s',
  sixes: '6s',
  threeOfAKind: '3K',
  fourOfAKind: '4K',
  fullHouse: 'FH',
  smallStraight: 'SS',
  largeStraight: 'LS',
  yacht: 'Yacht',
  chance: 'Ch',
}

function rollFive() {
  return Array.from({ length: 5 }, () => 1 + Math.floor(Math.random() * 6))
}

function UpperBonusMeter({ upper, settings }) {
  const threshold = settings.upperBonusThreshold
  const pct = threshold > 0 ? Math.max(0, Math.min(100, Math.round((upper / threshold) * 100))) : 100
  const earned = upper >= threshold
  return (
    <div className={`yacht-bonus${earned ? ' earned' : ''}`}>
      <div className="yacht-bonus-head">
        <span>Upper section</span>
        <strong>{upper} / {threshold}</strong>
      </div>
      <span className="yacht-bonus-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
      <span className="yacht-bonus-note">
        {earned
          ? `+${settings.upperBonusPoints} bonus locked in`
          : `${threshold - upper} more for +${settings.upperBonusPoints}`}
      </span>
    </div>
  )
}

function DiceTray({ dice, onChange }) {
  const clean = cleanDice(dice)
  const add = (face) => {
    if (clean.length >= 5) return
    playSound('clack')
    buzz('die')
    onChange([...clean, face])
  }
  const removeAt = (index) => {
    playSound('flick')
    onChange(clean.filter((_, i) => i !== index))
  }
  return (
    <div className="yacht-tray">
      <div className="yacht-slots" aria-label="Your five dice">
        {[0, 1, 2, 3, 4].map((slot) => {
          const face = clean[slot]
          return face ? (
            <button
              key={slot}
              type="button"
              className="die yacht-die active"
              onClick={() => removeAt(slot)}
              aria-label={`Remove a ${face}`}
            >
              <DieFace face={face} />
            </button>
          ) : (
            <span key={slot} className="yacht-slot-empty" aria-hidden="true" />
          )
        })}
      </div>
      <div className="yacht-palette" role="group" aria-label="Add a die">
        {[1, 2, 3, 4, 5, 6].map((face) => (
          <button
            key={face}
            type="button"
            className="die die-sm"
            onClick={() => add(face)}
            disabled={clean.length >= 5}
            aria-label={`Add a ${face}`}
          >
            <DieFace face={face} />
          </button>
        ))}
        <button type="button" className="chip yacht-roll" onClick={() => { playSound('clack'); buzz('die'); onChange(rollFive()) }}>
          Roll for me
        </button>
        {clean.length > 0 && (
          <button type="button" className="chip" onClick={() => onChange([])}>Clear</button>
        )}
      </div>
    </div>
  )
}

function EntryFields({ entry, setEntry, settings: rawSettings, totals, player, roundIndex }) {
  const settings = { ...YACHT_DEFAULT_SETTINGS, ...(rawSettings || {}) }
  const [showAll, setShowAll] = useState(false)
  const playerTotals = totals?.[player.id]
  const dice = cleanDice(entry.dice)
  const options = rankOptions(dice, playerTotals, roundIndex, settings)
  const open = openCategories(playerTotals, roundIndex)
  const editingSaved = playerTotals?.filled
    ? Object.entries(playerTotals.filled).find(([, info]) => info.round === roundIndex)
    : null
  const savedUpper = editingSaved && isUpperCategory(editingSaved[0]) ? editingSaved[1].score : 0
  const currentUpper = isUpperCategory(entry.category) ? yachtEntryScore(entry) : 0
  const upper = Math.max(0, (playerTotals?.upper ?? 0) - savedUpper + currentUpper)

  const choose = (category, score) => {
    const scratched = score === 0
    if (category === 'yacht' && score > 0) {
      playSound('fanfare')
      buzz('crown')
    } else if (scratched) {
      playSound('knock')
    } else {
      playSound('ting')
      buzz('tap')
    }
    setEntry({ ...entry, category, score: String(score), scratched })
  }

  const setDice = (nextDice) => {
    const next = { ...entry, dice: nextDice }
    // Re-score the chosen box live as dice change.
    if (entry.category && cleanDice(nextDice).length === 5) {
      const match = rankOptions(nextDice, playerTotals, roundIndex, settings).find((o) => o.category === entry.category)
      if (match) {
        next.score = String(match.score)
        next.scratched = match.score === 0
      }
    }
    setEntry(next)
  }

  const top = options.filter((o) => o.score > 0).slice(0, 3)
  const topSet = new Set(top.map((o) => o.category))
  const rest = options.filter((o) => !topSet.has(o.category))
  const bonusRoll = options.some((o) => o.bonus)
  const selected = entry.category ? CATEGORY_LABELS[entry.category] : null

  return (
    <div className="entry-fields yacht-entry">
      <DiceTray dice={dice} onChange={setDice} />

      {dice.length === 5 && isYacht(dice) && (
        <div className="yacht-callout">
          <Stamp kind="yacht" label="Yacht!" sublabel={bonusRoll ? `+${settings.extraYachtBonus} bonus` : null} />
        </div>
      )}

      {dice.length === 5 ? (
        <div className="yacht-options">
          {top.length > 0 && <p className="yacht-options-title">Best boxes</p>}
          <ul className="yacht-option-list">
            {top.map((option, index) => (
              <li key={option.category}>
                <button
                  type="button"
                  className={`yacht-option top rank-${index + 1}${entry.category === option.category ? ' selected' : ''}`}
                  onClick={() => choose(option.category, option.score)}
                >
                  <span className="yacht-option-label">
                    {CATEGORY_LABELS[option.category]}
                    {option.joker && option.category !== 'yacht' && <small className="badge brass">Joker</small>}
                  </span>
                  <span className="yacht-option-hint">{CATEGORY_HINTS[option.category]}</span>
                  <strong className="yacht-option-score">{option.score}</strong>
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="disclosure yacht-more" onClick={() => setShowAll((v) => !v)}>
            <span>{showAll ? 'Hide other boxes' : `Other open boxes (${rest.length})`}</span>
            <span className="disclosure-arrow">{showAll ? '▾' : '▸'}</span>
          </button>
          {showAll && (
            <ul className="yacht-option-list compact">
              {rest.map((option) => (
                <li key={option.category}>
                  <button
                    type="button"
                    className={`yacht-option${option.score === 0 ? ' scratch' : ''}${entry.category === option.category ? ' selected' : ''}`}
                    onClick={() => choose(option.category, option.score)}
                  >
                    <span className="yacht-option-label">{CATEGORY_LABELS[option.category]}</span>
                    <span className="yacht-option-hint">{option.score === 0 ? 'Scratch' : CATEGORY_HINTS[option.category]}</span>
                    <strong className="yacht-option-score">{option.score}</strong>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="yacht-manual">
          <p className="calc-hint">Add all five dice to see every box scored — or pick a box and type the points.</p>
          <div className="yacht-box-grid" role="group" aria-label="Open boxes">
            {open.map((category) => (
              <button
                key={category}
                type="button"
                className={`chip${entry.category === category ? ' active' : ''}`}
                onClick={() => setEntry({ ...entry, category, scratched: false })}
              >
                {CATEGORY_LABELS[category]}
              </button>
            ))}
          </div>
          {entry.category && (
            <div className="entry-main">
              <NumberField
                label={CATEGORY_LABELS[entry.category]}
                value={entry.scratched ? '0' : entry.score}
                onChange={(v) => setEntry({ ...entry, score: v, scratched: false })}
                suffix="pts"
              />
              <button
                type="button"
                className={`chip danger${entry.scratched ? ' active' : ''}`}
                onClick={() => choose(entry.category, 0)}
              >
                Scratch 0
              </button>
            </div>
          )}
        </div>
      )}

      {selected && (
        <p className={`entry-note${entry.scratched ? ' bad' : ' good'}`}>
          {entry.scratched ? `Scratching ${selected} for 0` : `${selected} · ${num(entry.score)} points`}
        </p>
      )}

      <UpperBonusMeter upper={upper} settings={settings} />
    </div>
  )
}

/** 13 × players scorecard rendered under the scoreboard in GameView. */
function ScoreDetail({ game, totals }) {
  const settings = { ...YACHT_DEFAULT_SETTINGS, ...(game.settings || {}) }
  const lowerCategories = YACHT_CATEGORIES.filter((c) => !UPPER_CATEGORIES.includes(c))
  const cell = (playerId, category) => {
    const info = totals[playerId]?.filled?.[category]
    if (!info) return <td key={playerId} className="yc-open">·</td>
    return (
      <td key={playerId} className={info.scratched || info.score === 0 ? 'yc-scratch' : 'yc-filled'}>
        {info.scratched || info.score === 0 ? '✕' : info.score}
      </td>
    )
  }
  return (
    <section className="yacht-card" aria-label="Yacht Dice scorecard">
      <h2 className="section-title">Scorecard <small>{game.rounds.length} of {YACHT_ROUNDS} rounds</small></h2>
      <div className="table-scroll">
        <table className="history-table yacht-table">
          <thead>
            <tr>
              <th className="sticky-col">Box</th>
              {game.players.map((p) => <th key={p.id}><span>{p.name}</span></th>)}
            </tr>
          </thead>
          <tbody>
            {UPPER_CATEGORIES.map((category) => (
              <tr key={category} className="yc-row">
                <th className="sticky-col">{CATEGORY_LABELS[category]}</th>
                {game.players.map((p) => cell(p.id, category))}
              </tr>
            ))}
            <tr className="yc-sub">
              <th className="sticky-col">Bonus ({settings.upperBonusThreshold}+)</th>
              {game.players.map((p) => (
                <td key={p.id} className={totals[p.id]?.upperBonus ? 'yc-bonus' : 'yc-open'}>
                  {totals[p.id]?.upperBonus ? `+${totals[p.id].upperBonus}` : `${totals[p.id]?.upper ?? 0}/${settings.upperBonusThreshold}`}
                </td>
              ))}
            </tr>
            {lowerCategories.map((category) => (
              <tr key={category} className="yc-row">
                <th className="sticky-col">{CATEGORY_LABELS[category]}</th>
                {game.players.map((p) => cell(p.id, category))}
              </tr>
            ))}
            <tr className="yc-sub">
              <th className="sticky-col">Yacht bonus</th>
              {game.players.map((p) => (
                <td key={p.id} className={totals[p.id]?.extraYachts ? 'yc-bonus' : 'yc-open'}>
                  {totals[p.id]?.extraYachts ? `+${totals[p.id].extraYachts * settings.extraYachtBonus}` : '·'}
                </td>
              ))}
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <th className="sticky-col">Total</th>
              {game.players.map((p) => <td key={p.id}><strong>{(totals[p.id]?.total ?? 0).toLocaleString()}</strong></td>)}
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  )
}

function Rules({ settings: rawSettings }) {
  const s = { ...YACHT_DEFAULT_SETTINGS, ...(rawSettings || {}) }
  return (
    <div className="rules">
      <h4>How to play</h4>
      <p>
        On your turn roll five dice up to three times, setting aside any you want to keep between rolls. Then
        write a score in one open box on your card — every box gets used exactly once, so after {YACHT_ROUNDS}{' '}
        rounds the card is full. If nothing fits, you <strong>scratch</strong> a box for 0.
      </p>
      <h4>Upper section</h4>
      <p>Ones through Sixes score the sum of that face. Reach {s.upperBonusThreshold}+ across them for a <strong>+{s.upperBonusPoints} bonus</strong>.</p>
      <h4>Lower section</h4>
      <table className="rules-table">
        <tbody>
          <tr><td>3 of a kind / 4 of a kind</td><td>Sum of all dice</td></tr>
          <tr><td>Full house (three + a pair)</td><td>{s.fullHousePoints}</td></tr>
          <tr><td>Small straight (four in a row)</td><td>{s.smallStraightPoints}</td></tr>
          <tr><td>Large straight (five in a row)</td><td>{s.largeStraightPoints}</td></tr>
          <tr><td>Yacht (all five alike)</td><td>{s.yachtPoints}</td></tr>
          <tr><td>Chance</td><td>Sum of all dice</td></tr>
        </tbody>
      </table>
      <h4>Extra yachts</h4>
      <p>
        Roll another yacht after scoring {s.yachtPoints} in the Yacht box and you earn <strong>+{s.extraYachtBonus}</strong>.
        It also works as a joker: it can fill Full house or either straight for full points.
      </p>
      <h4>Winning</h4>
      <p>After {YACHT_ROUNDS} rounds, the highest total wins.</p>
    </div>
  )
}

export default {
  id: 'yacht',
  name: 'Yacht Dice',
  tagline: 'Thirteen boxes, five dice, one big yacht',
  icon: '🎲',
  accent: '#5EA8F0',
  minPlayers: 1,
  maxPlayers: 8,
  betterIs: 'high',
  roundNoun: 'Round',
  roundTitle: (i) => `Round ${i + 1} of ${YACHT_ROUNDS}`,
  maxRounds: () => YACHT_ROUNDS,
  defaultSettings: { ...YACHT_DEFAULT_SETTINGS },
  settingsFields: [
    { key: 'upperBonusThreshold', label: 'Upper bonus threshold', type: 'number', min: 0, step: 1 },
    { key: 'upperBonusPoints', label: 'Upper bonus points', type: 'number', min: 0, step: 5 },
    { key: 'fullHousePoints', label: 'Full house', type: 'number', min: 0, step: 5 },
    { key: 'smallStraightPoints', label: 'Small straight', type: 'number', min: 0, step: 5 },
    { key: 'largeStraightPoints', label: 'Large straight', type: 'number', min: 0, step: 5 },
    { key: 'yachtPoints', label: 'Yacht', type: 'number', min: 0, step: 5 },
    { key: 'extraYachtBonus', label: 'Each extra yacht', type: 'number', min: 0, step: 25 },
  ],
  blankEntry: () => ({ category: '', score: '', scratched: false, dice: [] }),
  entryScore: yachtEntryScore,
  entrySummary: (entry) => {
    const label = SHORT_LABELS[entry.category] || '—'
    if (entry.scratched) return `✕ ${label}`
    return `${label} ${num(entry.score)}`
  },
  EntryFields,
  ScoreDetail,
  Rules,

  roundWarning(entries, players) {
    const missing = players.filter((p) => !entries[p.id]?.category)
    if (!missing.length) return null
    const names = missing.map((p) => p.name)
    return `Pick a box for ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`}.`
  },

  computeTotals: computeYachtTotals,

  checkStatus(game, totals) {
    if (game.rounds.length >= YACHT_ROUNDS) {
      const ranked = game.players
        .map((p) => ({ id: p.id, total: totals[p.id].total }))
        .sort((a, b) => b.total - a.total)
      return { finished: true, winnerId: ranked[0]?.id ?? null }
    }
    return { finished: false, winnerId: null }
  },
}
