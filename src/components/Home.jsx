import { useState } from 'react'
import { GAMES, evaluate } from '../games/index.js'
import { compareUpdatedAt } from '../lib/time.js'
import { relativeDate } from '../lib/util.js'
import { navigate } from '../lib/router.js'
import { buildProgression } from '../lib/progression.js'
import { GameGlyph } from '../ui/glyphs/index.jsx'
import { Crown, Dices, Ellipsis, Play, Plus, Radio, SlidersHorizontal, Trash2, Users, Wifi, WifiOff } from '../ui/icons.js'
import { buzz, playSound } from '../fx/index.js'
import JoinTableModal from '../live/JoinTableModal.jsx'
import PlayerChip from './PlayerChip.jsx'
import { gameTokenColors } from './tokenColors.js'
import Sparkline from './Sparkline.jsx'
import QuickSettings from './QuickSettings.jsx'
import TabBar from './TabBar.jsx'

function leaderSeries(game, leaderId) {
  try {
    const progression = buildProgression(game)
    const series = progression?.series.find((s) => s.id === leaderId)
    return series ? { values: series.values, invert: progression.betterIs === 'low' } : null
  } catch {
    return null
  }
}

function roundsLabel(count, noun) {
  return `${count} ${noun.toLowerCase()}${count === 1 ? '' : 's'}`
}

export function GameCard({ game, onOpen, onDelete, featured = false }) {
  const { def, config, standings, status } = evaluate(game)
  const leader = standings[0]
  const trend = leader && game.rounds.length >= 2 ? leaderSeries(game, leader.player.id) : null
  const title = config.displayName
  const tokenColors = gameTokenColors(game.players)

  if (featured) {
    const second = standings[1]
    const margin = leader && second ? Math.abs(leader.total - second.total) : null
    return (
      <li className="resume-hero" data-game={def.id}>
        <span className="resume-eyebrow"><Radio size={13} aria-hidden="true" /> Tonight&rsquo;s table</span>
        <div className="resume-body">
          <span className="resume-glyph"><GameGlyph gameId={def.id} size={40} /></span>
          <span className="resume-info">
            <span className="resume-title">{title}</span>
            <span className="resume-meta">
              {roundsLabel(game.rounds.length, config.roundNoun)} · {game.players.length} players · {relativeDate(game.updatedAt)}
            </span>
          </span>
          {onDelete && (
            <button type="button" className="icon-btn subtle-delete" onClick={onDelete} aria-label={`Delete ${def.name} game`}>
              <Trash2 size={17} aria-hidden="true" />
            </button>
          )}
        </div>
        {leader && game.rounds.length > 0 && (
          <div className="resume-leader">
            <PlayerChip player={leader.player} index={leader.index} takenColors={tokenColors[leader.player.id]?.taken} />
            <span className="resume-leader-copy">
              <small><Crown size={12} aria-hidden="true" /> Leading</small>
              <strong>{leader.player.name}</strong>
              <span>
                {leader.total.toLocaleString()}
                {margin ? ` · up ${margin.toLocaleString()}` : margin === 0 ? ' · tied' : ''}
              </span>
            </span>
            {trend && <Sparkline values={trend.values} invert={trend.invert} width={104} height={38} ariaLabel={`${leader.player.name}'s score trend`} />}
          </div>
        )}
        <div className="resume-players">
          {game.players.slice(0, 6).map((p, i) => <PlayerChip key={p.id} player={p} index={i} size="sm" takenColors={tokenColors[p.id]?.taken} />)}
        </div>
        <button type="button" className="btn primary big resume-button" onClick={onOpen}>
          <Play size={18} aria-hidden="true" /> Resume · {config.roundNoun} {game.rounds.length + 1}
        </button>
      </li>
    )
  }

  return (
    <li className="saved-game" data-game={def.id}>
      <button type="button" className="saved-open" onClick={onOpen}>
        <span className="saved-icon"><GameGlyph gameId={def.id} size={28} /></span>
        <span className="saved-info">
          <span className="saved-title">
            {title}
            {status.finished && <span className="badge done">Finished</span>}
          </span>
          <span className="saved-meta">
            {game.players.length} player{game.players.length === 1 ? '' : 's'} ·{' '}
            {game.rounds.length} {config.roundNoun.toLowerCase()}
            {game.rounds.length === 1 ? '' : 's'} · {relativeDate(game.updatedAt)}
          </span>
          {leader && (
            <span className="saved-leader">
              {status.finished ? <Crown size={13} aria-hidden="true" /> : 'Leading:'} {leader.player.name} · {leader.total.toLocaleString()}
            </span>
          )}
        </span>
        {trend && <Sparkline values={trend.values} invert={trend.invert} width={64} height={26} className="saved-spark" />}
        <span className="saved-players">
          {game.players.slice(0, 5).map((p, i) => (
            <PlayerChip key={p.id} player={p} index={i} size="sm" takenColors={tokenColors[p.id]?.taken} />
          ))}
        </span>
      </button>
      {onDelete && (
        <button type="button" className="icon-btn danger subtle-delete" onClick={onDelete} aria-label={`Delete ${def.name} game`}>
          <Trash2 size={16} aria-hidden="true" />
        </button>
      )}
    </li>
  )
}

const SYNC_COPY = {
  local: { icon: Wifi, text: 'Everything saves on this device — no account needed, works offline.' },
  synced: { icon: Wifi, text: 'Saved here and synced to your shared scorebook.' },
  pending: { icon: Wifi, text: 'Saved here · syncing to the shared scorebook…' },
  syncing: { icon: Wifi, text: 'Saved here · syncing to the shared scorebook…' },
  offline: { icon: WifiOff, text: 'Offline — scores keep saving here and sync when you are back.' },
  error: { icon: WifiOff, text: 'Couldn’t sync just now — your scores are safe on this device.' },
  conflict: { icon: WifiOff, text: 'Another device changed something — open Data & backup to review.' },
}

/** Header settings button that owns its own sheet unless the app wants to. */
function SettingsLauncher({ onOpenSettings }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="icon-btn" onClick={onOpenSettings ?? (() => setOpen(true))} aria-label="Table settings">
        <SlidersHorizontal size={19} aria-hidden="true" />
      </button>
      {open && <QuickSettings onClose={() => setOpen(false)} />}
    </>
  )
}

/** Open / Join a live table. Joining asks for the code here, then hands it to the app. */
function LiveBar({ onOpenLive, onJoinLive, onStartLocalDemo, onNavigate }) {
  const [joinOpen, setJoinOpen] = useState(false)
  const openLive = onOpenLive ?? (() => onNavigate('/lobby'))
  return (
    <section className="live-bar" aria-label="Live multiplayer">
      <span className="live-bar-icon" aria-hidden="true"><Radio size={20} /></span>
      <span className="live-bar-copy">
        <strong>Live table</strong>
        <span>Everyone scores from their own phone, in real time.</span>
      </span>
      <span className="live-bar-actions">
        <button type="button" className="chip live-pill primary" onClick={() => { buzz('tap'); openLive() }}>
          <Users size={15} aria-hidden="true" /> Open a live table
        </button>
        <button type="button" className="chip live-pill" onClick={() => setJoinOpen(true)}>
          Join a table
        </button>
        <button type="button" className="chip live-pill" onClick={() => { playSound('clack'); buzz('tap'); onNavigate({ type: 'play', gameId: 'farkle' }) }}>
          <Dices size={15} aria-hidden="true" /> Virtual Farkle
        </button>
      </span>
      {joinOpen && (
        <JoinTableModal
          onClose={() => setJoinOpen(false)}
          onJoin={(code) => {
            setJoinOpen(false)
            if (onJoinLive) onJoinLive(code)
            else onNavigate(`/lobby/${code}`)
          }}
          onStartDemo={onStartLocalDemo}
        />
      )}
    </section>
  )
}

function greeting(now = new Date()) {
  const hour = now.getHours()
  if (hour >= 17 || hour < 4) return 'Game night'
  if (hour < 12) return 'Good morning'
  return 'Good afternoon'
}

export default function Home({
  games,
  onNew,
  onOpen,
  onDelete,
  onOpenData,
  installBanner,
  onNavigate = navigate,
  onOpenSettings,
  onOpenLive,
  onJoinLive,
  onStartLocalDemo,
  syncStatus,
}) {
  // Home stays hook-free: stateful pieces live in the child components above.
  const sorted = [...games].sort(compareUpdatedAt)
  const active = sorted.filter((g) => !g.finishedAt)
  const done = sorted.filter((g) => g.finishedAt)
  const [hero, ...otherActive] = active
  const offline = typeof globalThis.navigator !== 'undefined' && globalThis.navigator.onLine === false
  const copy = SYNC_COPY[offline ? 'offline' : syncStatus] ?? SYNC_COPY.local
  const SyncIcon = copy.icon

  return (
    <div className="home">
      <header className="hero">
        <div className="hero-row">
          <span className="hero-mark" aria-hidden="true"><GameGlyph gameId="farkle" size={30} /></span>
          <h1>Game Scorer</h1>
          <SettingsLauncher onOpenSettings={onOpenSettings} />
          <button type="button" className="icon-btn" onClick={onOpenData} aria-label="Data and backup">
            <Ellipsis size={20} aria-hidden="true" />
          </button>
        </div>
        <p className="hero-greeting">{greeting()} — pick a game and start keeping score.</p>
        <p className="sync-line"><SyncIcon size={14} aria-hidden="true" /> {copy.text}</p>
      </header>

      {installBanner}

      {hero && (
        <section aria-label="Resume your game">
          <ul className="saved-list hero-list">
            <GameCard key={hero.id} game={hero} featured onOpen={() => onOpen(hero.id)} onDelete={() => onDelete(hero.id)} />
          </ul>
        </section>
      )}

      <section>
        <h2 className="section-title">Start a game</h2>
        <div className="game-picker">
          {GAMES.map((g) => (
            <button
              key={g.id}
              type="button"
              className="game-tile"
              data-game={g.id}
              onClick={() => { playSound('flick'); buzz('tap'); onNew(g.id) }}
            >
              <span className="tile-icon"><GameGlyph gameId={g.id} size={34} /></span>
              <span className="tile-name">{g.name}</span>
              <span className="tile-tag">{g.tagline}</span>
              <span className="tile-go" aria-hidden="true"><Plus size={16} /></span>
            </button>
          ))}
        </div>
      </section>

      <LiveBar onOpenLive={onOpenLive} onJoinLive={onJoinLive} onStartLocalDemo={onStartLocalDemo} onNavigate={onNavigate} />

      {otherActive.length > 0 && (
        <section>
          <h2 className="section-title">In progress</h2>
          <ul className="saved-list">
            {otherActive.map((g) => (
              <GameCard key={g.id} game={g} onOpen={() => onOpen(g.id)} onDelete={() => onDelete(g.id)} />
            ))}
          </ul>
        </section>
      )}

      {done.length > 0 && (
        <section>
          <h2 className="section-title">
            Finished
            {done.length > 6 && (
              <button type="button" className="link-btn" onClick={() => onNavigate({ type: 'games' })}>See all {done.length}</button>
            )}
          </h2>
          <ul className="saved-list">
            {done.slice(0, 6).map((g) => (
              <GameCard key={g.id} game={g} onOpen={() => onOpen(g.id)} onDelete={() => onDelete(g.id)} />
            ))}
          </ul>
        </section>
      )}

      {games.length === 0 && (
        <p className="empty">No games yet — pick one above to get started.</p>
      )}

      <TabBar active="home" onNavigate={onNavigate} onOpenSettings={onOpenSettings} />
    </div>
  )
}
