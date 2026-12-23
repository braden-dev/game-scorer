import { useEffect, useRef, useState } from 'react'
import { buzz, launchVictoryConfetti, playSound } from '../fx/index.js'
import Odometer from '../ui/Odometer.jsx'
import PlayerToken from '../ui/PlayerToken.jsx'
import { GameGlyph } from '../ui/glyphs/index.jsx'
import { ArrowLeft, Crown, RotateCcw, Share2 } from '../ui/icons.js'
import Podium from './Podium.jsx'
import { gameTokenColors } from './tokenColors.js'
import { shareResult } from './shareCard.js'

const SHARE_COPY = {
  shared: 'Shared!',
  downloaded: 'Result card saved',
  copied: 'Result copied',
  cancelled: null,
  failed: 'Sharing isn’t available here',
}

const PUBLICATION_COPY = {
  published: { text: 'Saved to scorebook ✓', tone: 'good' },
  pending: { text: 'Saving to scorebook…', tone: 'pending' },
  local_only: { text: 'Kept on this table only', tone: 'muted' },
  conflict: { text: 'Couldn’t save — retry', tone: 'bad', retry: true },
  schema_update_needed: { text: 'Update needed to save', tone: 'bad' },
  idle: null,
}

/**
 * Full-screen victory: podium steps rise 3rd → 2nd → 1st, confetti in the
 * game's accent, a fanfare, and a shareable result card.
 */
export default function VictoryStage({
  game,
  def,
  config,
  standings,
  winnerLabel,
  onDismiss,
  onRematch,
  rematchLabel = 'Rematch',
  publication = null,
  onRetryPublication,
}) {
  const [shareStatus, setShareStatus] = useState(null)
  const [sharing, setSharing] = useState(false)
  const dialogRef = useRef(null)
  const dismissRef = useRef(onDismiss)
  dismissRef.current = onDismiss

  useEffect(() => {
    void launchVictoryConfetti({ accent: def.accent })
    playSound('fanfare')
    buzz('victory')
    dialogRef.current?.focus?.({ preventScroll: true })
    const onKey = (e) => { if (e.key === 'Escape') dismissRef.current?.() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [def.accent])

  const winners = standings.filter((row) => row.rank === 1)
  const winner = winners[0]
  const title = config?.displayName ?? def.name
  const roundNoun = (config?.roundNoun ?? def.roundNoun).toLowerCase()
  const tokenColors = gameTokenColors(game.players)
  const podium = standings.slice(0, 3).map((row) => ({
    id: row.player.id,
    name: row.player.name,
    value: row.total.toLocaleString(),
    rank: row.rank,
    index: row.index,
    takenColors: tokenColors[row.player.id]?.taken,
  }))
  const pub = publication ? PUBLICATION_COPY[publication.state] : null

  const share = async () => {
    setSharing(true)
    const result = await shareResult({
      title,
      winnerLabel,
      standings,
      accent: def.accent,
      subtitle: `${game.rounds.length} ${roundNoun}${game.rounds.length === 1 ? '' : 's'} · ${standings.length} players`,
      dateLabel: new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }),
    })
    setSharing(false)
    setShareStatus(SHARE_COPY[result] ?? null)
  }

  return (
    <div className="victory-stage" data-game={def.id} role="dialog" aria-modal="true" aria-label={winnerLabel} ref={dialogRef} tabIndex={-1}>
      <div className="victory-spotlight" aria-hidden="true" />
      <div className="victory-content">
        <p className="victory-eyebrow"><GameGlyph gameId={def.id} size={18} /> {title} · final</p>
        {winner && standings.length <= 1 && (
          <div className="victory-winner">
            <Crown className="victory-crown" size={40} aria-hidden="true" />
            <PlayerToken player={winner.player} index={winner.index} size="xl" takenColors={tokenColors[winner.player.id]?.taken} />
          </div>
        )}
        <h2 className="victory-title">{winnerLabel}</h2>
        {winner && <p className="victory-score"><Odometer value={winner.total} /> points</p>}

        {standings.length > 1 && <Podium entries={podium} size="lg" className="victory-podium" />}

        <ol className="victory-standings">
          {standings.map((row) => (
            <li key={row.player.id} className={row.rank === 1 ? 'winner' : ''}>
              <span className="vs-rank">{row.rank}</span>
              <PlayerToken player={row.player} index={row.index} size="sm" takenColors={tokenColors[row.player.id]?.taken} />
              <span className="vs-name">{row.player.name}</span>
              <Odometer value={row.total} className="vs-total" />
            </li>
          ))}
        </ol>

        {pub && (
          <p className={`publication-pill ${pub.tone}`} role="status">
            {pub.text}
            {pub.retry && onRetryPublication && (
              <button type="button" className="link-btn" onClick={onRetryPublication}>Retry</button>
            )}
          </p>
        )}

        <div className="victory-actions">
          {onRematch && (
            <button type="button" className="btn primary big" onClick={onRematch}>
              <RotateCcw size={18} aria-hidden="true" /> {rematchLabel}
            </button>
          )}
          <button type="button" className="btn big" onClick={share} disabled={sharing}>
            <Share2 size={18} aria-hidden="true" /> {sharing ? 'Making card…' : 'Share result card'}
          </button>
          <button type="button" className="btn ghost big" onClick={onDismiss}>
            <ArrowLeft size={18} aria-hidden="true" /> Back to table
          </button>
        </div>
        {shareStatus && <p className="victory-share-status" role="status">{shareStatus}</p>}
      </div>
    </div>
  )
}
