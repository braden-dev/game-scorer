import { useMemo, useState } from 'react'
import { evaluate, getGameDef, normalizeGameSettings } from '../games/index.js'
import { uid } from '../lib/util.js'
import { useWakeLock } from '../lib/useWakeLock.js'
import { buildProgression, lastRoundDeltas } from '../lib/progression.js'
import { GameGlyph } from '../ui/glyphs/index.jsx'
import {
  ArrowLeft,
  ChevronDown,
  CircleHelp,
  Plus,
  RotateCcw,
  Sparkles,
  SlidersHorizontal,
  Trophy,
  Users,
  Volume2,
  VolumeX,
  X,
} from '../ui/icons.js'
import { Flag } from 'lucide-react'
import Modal from './Modal.jsx'
import Scoreboard from './Scoreboard.jsx'
import RoundSheet from './RoundSheet.jsx'
import PlayerChip from './PlayerChip.jsx'
import { gameTokenColors } from './tokenColors.js'
import ScoreRace from './ScoreRace.jsx'
import VictoryStage from './VictoryStage.jsx'
import { SettingsForm } from './fields.jsx'
import { toggleSound, usePrefs } from './usePrefs.js'

function victoryKey(game) {
  return `${game.id}:${game.rounds.length}:${game.finishedAt ?? ''}`
}

export default function GameView({ game: rawGame, roster, onUpdate, onBack, onRematch, onAddToRoster }) {
  const gameDef = getGameDef(rawGame.gameId)
  const game = gameDef
    ? { ...rawGame, settings: normalizeGameSettings(rawGame.gameId, rawGame.settings) }
    : rawGame
  const { def, config, totals, standings, status } = evaluate(game)
  const [sheet, setSheet] = useState(null) // { roundIndex, existing }
  const [panel, setPanel] = useState(null) // 'rules' | 'settings' | 'players'
  const [newName, setNewName] = useState('')
  const [raceOpen, setRaceOpen] = useState(true)
  // Games that were already finished when opened don't re-celebrate; a game
  // that finishes while you watch does.
  const [victorySeen, setVictorySeen] = useState(() => (status.finished ? victoryKey(game) : null))
  const [prefs] = usePrefs()
  const progression = useMemo(() => (game.rounds.length ? buildProgression(game) : null), [rawGame]) // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the screen awake while a game is in play — a scorekeeper that dims
  // every 30 seconds is useless on a table.
  useWakeLock(!status.finished)

  const noun = config.roundNoun.toLowerCase()
  const maxRounds = config.maxRounds
  const roundsLeft = maxRounds ? maxRounds - game.rounds.length : null
  const canAddRound = !status.finished && (maxRounds === null || game.rounds.length < maxRounds)
  const manualFinish = config.endBy === 'manual'
  const deltas = lastRoundDeltas(progression)

  const saveRound = (entries) => {
    const rounds = game.rounds.slice()
    if (sheet.existing) {
      const updatedAt = Math.max(Date.now(), (Number(rounds[sheet.roundIndex].updatedAt) || 0) + 1)
      rounds[sheet.roundIndex] = { ...rounds[sheet.roundIndex], entries, updatedAt }
    } else {
      rounds.push({ id: uid('r'), entries, updatedAt: Date.now() })
    }
    onUpdate({ ...game, rounds })
    setSheet(null)
  }

  const deleteRound = () => {
    if (!window.confirm(`Delete this ${noun}? Undo is available for 10 seconds.`)) return
    const rounds = game.rounds.filter((_, i) => i !== sheet.roundIndex)
    onUpdate({ ...game, rounds })
    setSheet(null)
  }

  const addPlayer = (e) => {
    e.preventDefault()
    const trimmed = newName.trim()
    if (!trimmed) return
    const existing = roster.find((p) => p.name.toLowerCase() === trimmed.toLowerCase())
    const person = existing || onAddToRoster(trimmed)
    if (game.players.some((p) => p.id === person.id)) return
    onUpdate({ ...game, players: [...game.players, { id: person.id, name: person.name }] })
    setNewName('')
  }

  const removePlayer = (playerId) => {
    const players = game.players.filter((p) => p.id !== playerId)
    const rounds = game.rounds.map((r) => {
      const entries = { ...r.entries }
      delete entries[playerId]
      return { ...r, entries }
    })
    onUpdate({ ...game, players, rounds })
  }

  const winners = standings.filter((row) => row.rank === 1)
  const winnerNames = winners.map((row) => row.player.name)
  const winnerLabel = winnerNames.length === 1
    ? `${winnerNames[0]} wins!`
    : `${winnerNames.slice(0, -1).join(', ')} and ${winnerNames.at(-1)} win!`
  const showVictory = status.finished && winners.length > 0 && victorySeen !== victoryKey(game)
  const soundOff = prefs.sound === 'off'
  const tokenColors = gameTokenColors(game.players)

  return (
    <div className="gameview" data-game={def.id}>
      {sheet && (
        <RoundSheet
          game={game}
          def={def}
          config={config}
          roundIndex={sheet.roundIndex}
          existing={sheet.existing}
          totals={totals}
          onSave={saveRound}
          onDelete={deleteRound}
          onClose={() => setSheet(null)}
        />
      )}

      <header className="view-head game-head">
        <button type="button" className="icon-btn" onClick={onBack} aria-label="Back to games"><ArrowLeft size={20} aria-hidden="true" /></button>
        <div className="game-head-title">
          <h1><span className="game-head-glyph" aria-hidden="true"><GameGlyph gameId={def.id} size={26} /></span>{config.displayName}</h1>
          <p className="view-sub">
            {game.rounds.length} {noun}{game.rounds.length === 1 ? '' : 's'} played
            {roundsLeft !== null && roundsLeft > 0 && ` · ${roundsLeft} to go`}
            {config.betterIs === 'high' && config.target !== null && ` · first to ${config.target.toLocaleString()}`}
            {config.betterIs === 'low' && ' · lowest score wins'}
            {config.betterIs === 'low' && config.target !== null && ` · ends at ${config.target.toLocaleString()}`}
          </p>
        </div>
        <div className="head-actions">
          <button
            type="button"
            className={`icon-btn${soundOff ? '' : ' active-soft'}`}
            onClick={toggleSound}
            aria-label={soundOff ? 'Turn sound on' : 'Mute sound'}
            aria-pressed={!soundOff}
          >
            {soundOff ? <VolumeX size={18} aria-hidden="true" /> : <Volume2 size={18} aria-hidden="true" />}
          </button>
          <button type="button" className="icon-btn" onClick={() => setPanel('players')} aria-label="Players"><Users size={18} aria-hidden="true" /></button>
          <button type="button" className="icon-btn" onClick={() => setPanel('rules')} aria-label="Rules"><CircleHelp size={18} aria-hidden="true" /></button>
          <button type="button" className="icon-btn" onClick={() => setPanel('settings')} aria-label="House rules"><SlidersHorizontal size={18} aria-hidden="true" /></button>
        </div>
      </header>

      {def.HeaderAccent && !status.finished && (
        <def.HeaderAccent game={game} totals={totals} standings={standings} status={status} config={config} />
      )}

      {status.finished && winners.length > 0 && (
        <div className="winner-banner">
          <span className="trophy"><Trophy size={26} aria-hidden="true" /></span>
          <div>
            <strong>{winnerLabel}</strong>
            <span>{totals[winners[0].player.id].total.toLocaleString()} points</span>
          </div>
          <button type="button" className="icon-btn" onClick={() => setVictorySeen(null)} aria-label="Celebrate again"><Sparkles size={17} aria-hidden="true" /></button>
          <button type="button" className="btn ghost" onClick={onRematch}>Rematch</button>
        </div>
      )}

      {manualFinish && status.finished && (
        <button
          type="button"
          className="btn ghost resume-scoring"
          onClick={() => onUpdate({ ...game, manualFinished: false, finishedAt: null })}
        >
          <RotateCcw size={16} aria-hidden="true" /> Keep scoring
        </button>
      )}

      <Scoreboard
        game={game}
        def={def}
        config={config}
        standings={standings}
        deltas={deltas}
        target={config.betterIs === 'high' ? config.target : null}
      />

      {(canAddRound || (manualFinish && !status.finished)) && (
        <div className="game-actions">
          {canAddRound && (
            <button type="button" className="btn primary big full add-round" onClick={() => setSheet({ roundIndex: game.rounds.length, existing: null })}>
              <Plus size={19} aria-hidden="true" /> Add {noun} {game.rounds.length + 1}
            </button>
          )}
          {manualFinish && !status.finished && (
            <button
              type="button"
              className="btn brass finish-game"
              onClick={() => onUpdate({ ...game, manualFinished: true })}
              disabled={game.rounds.length === 0}
            >
              <Flag size={17} aria-hidden="true" /> Finish game
            </button>
          )}
        </div>
      )}

      {def.ScoreDetail && game.rounds.length > 0 && <def.ScoreDetail game={game} totals={totals} standings={standings} />}

      {progression && game.rounds.length >= 2 && (
        <section className={`race-section${raceOpen ? ' open' : ''}`}>
          <button type="button" className="section-title race-toggle" onClick={() => setRaceOpen((v) => !v)} aria-expanded={raceOpen}>
            Score race <small>drag to scrub</small>
            <ChevronDown size={16} className="race-chevron" aria-hidden="true" />
          </button>
          {raceOpen && (
            <ScoreRace
              game={game}
              progression={progression}
              target={config.betterIs === 'high' ? config.target : null}
              roundNoun={config.roundNoun}
            />
          )}
        </section>
      )}

      {game.rounds.length > 0 && (
        <section className="history">
          <h2 className="section-title">History <small>tap a row to edit</small></h2>
          <div className="table-scroll">
            <table className="history-table">
              <thead>
                <tr>
                  <th className="sticky-col">{config.roundNoun}</th>
                  {game.players.map((p, i) => (
                    <th key={p.id}>
                      <PlayerChip player={p} index={i} size="sm" takenColors={tokenColors[p.id]?.taken} />
                      <span>{p.name}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {game.rounds.map((round, i) => (
                  <tr
                    key={round.id}
                    onClick={() => setSheet({ roundIndex: i, existing: round })}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' && event.key !== ' ') return
                      event.preventDefault()
                      setSheet({ roundIndex: i, existing: round })
                    }}
                    role="button"
                    aria-label={`Edit ${noun} ${i + 1}`}
                    tabIndex={0}
                  >
                    <th className="sticky-col">{i + 1}</th>
                    {game.players.map((p) => (
                      <td key={p.id}>
                        {round.entries[p.id] ? def.entrySummary(round.entries[p.id], game.settings) : '–'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th className="sticky-col">Total</th>
                  {game.players.map((p) => (
                    <td key={p.id}><strong>{totals[p.id].total.toLocaleString()}</strong></td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      )}

      {panel === 'rules' && (
        <Modal title={`${config.displayName} rules`} onClose={() => setPanel(null)} wide>
          <def.Rules settings={game.settings} />
        </Modal>
      )}

      {panel === 'settings' && (
        <Modal
          title="House rules"
          subtitle="Changing these recalculates every round already entered."
          onClose={() => setPanel(null)}
        >
          <SettingsForm
            fields={def.settingsFields}
            settings={game.settings}
            onChange={(key, value) => onUpdate({ ...game, settings: { ...game.settings, [key]: value } })}
          />
        </Modal>
      )}

      {panel === 'players' && (
        <Modal title="Players" subtitle="Add someone late or drop a player." onClose={() => setPanel(null)}>
          <ul className="player-manage">
            {game.players.map((p, i) => (
              <li key={p.id}>
                <PlayerChip player={p} index={i} size="sm" takenColors={tokenColors[p.id]?.taken} />
                <span>{p.name}</span>
                <span className="muted">{totals[p.id].total.toLocaleString()}</span>
                <button
                  type="button"
                  className="icon-btn danger"
                  onClick={() => removePlayer(p.id)}
                  disabled={game.players.length <= 1}
                  aria-label={`Remove ${p.name}`}
                ><X size={16} aria-hidden="true" /></button>
              </li>
            ))}
          </ul>
          <form className="add-player" onSubmit={addPlayer}>
            <input
              type="text"
              value={newName}
              placeholder="Add a player…"
              onChange={(e) => setNewName(e.target.value)}
              maxLength={24}
            />
            <button type="submit" className="btn primary" disabled={!newName.trim()}>Add</button>
          </form>
          <p className="hint">Players added mid-game score 0 for rounds they missed — edit past rounds to backfill.</p>
        </Modal>
      )}

      {showVictory && (
        <VictoryStage
          game={game}
          def={def}
          config={config}
          standings={standings}
          winnerLabel={winnerLabel}
          onRematch={onRematch}
          onDismiss={() => setVictorySeen(victoryKey(game))}
        />
      )}
    </div>
  )
}
