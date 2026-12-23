import { LogOut, RefreshCw } from 'lucide-react'
import ConnectionBanner from './ConnectionBanner.jsx'
import LiveTableView from './LiveTableView.jsx'
import LiveVirtualFarkleView from './LiveVirtualFarkleView.jsx'
import LobbyWaiting, { runAction } from './LobbyWaiting.jsx'
import TvSpectatorView from './TvSpectatorView.jsx'
import { buildJoinUrl } from './links.js'

function wantsTv(view) {
  if (view) return view === 'tv'
  try {
    return new URLSearchParams(globalThis.location?.search ?? '').get('view') === 'tv'
  } catch {
    return false
  }
}

/**
 * One entry point for every live screen. Pick the screen from the lobby
 * view-model: TV display, waiting room, or the table in play.
 *
 * Props: `lobby` (LiveTableViewModel from useLobby), `roster` (scorebook
 * people for quick seat picks), `view` ('tv' | 'table'; defaults to
 * `?view=tv` detection), `shareUrl` (join link; derived from the code when
 * omitted), `onExit()`, and `onAddPerson(name) => { id, name }`.
 */
export default function LiveTableShell({ lobby, roster = [], view, shareUrl, onExit, onAddPerson }) {
  const room = lobby?.room ?? null

  if (!room) {
    const failed = lobby && (lobby.status === 'error' || lobby.status === 'closed' || lobby.status === 'offline')
    return (
      <div className="live-shell live-page live-connecting">
        <div className="live-connecting-card felt-mat">
          {failed ? null : <span className="spinner big" aria-hidden="true" />}
          <h1>{failed ? 'Couldn’t reach that table' : 'Finding the table…'}</h1>
          {lobby ? <ConnectionBanner lobby={lobby} /> : <p className="hint">Opening the live connection.</p>}
          <div className="live-connecting-actions">
            {failed && lobby?.actions?.reconnect && (
              <button type="button" className="btn primary" onClick={() => runAction(lobby.actions.reconnect)}>
                <RefreshCw size={16} aria-hidden="true" /> Try again
              </button>
            )}
            {onExit && (
              <button type="button" className="btn ghost" onClick={onExit}>
                <LogOut size={16} aria-hidden="true" /> Back to scorebook
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }

  const url = shareUrl || buildJoinUrl(room.code)
  const exit = () => onExit?.()

  if (room.phase === 'waiting') {
    if (wantsTv(view)) {
      return <TvSpectatorView lobby={lobby} shareUrl={url.replace(/[?&]view=tv\b/, '')} onExit={onExit ? exit : undefined} />
    }
    return <LobbyWaiting lobby={lobby} roster={roster} shareUrl={url} onAddPerson={onAddPerson} onExit={exit} />
  }
  if (room.virtualDice && room.gameId === 'farkle' && lobby.virtual) {
    return (
      <LiveVirtualFarkleView
        key={room.matchId ?? room.roomId}
        lobby={lobby}
        shareUrl={url.replace(/[?&]view=tv\b/, '')}
        tv={wantsTv(view)}
        onExit={onExit ? exit : undefined}
      />
    )
  }
  if (wantsTv(view)) {
    return <TvSpectatorView lobby={lobby} shareUrl={url.replace(/[?&]view=tv\b/, '')} onExit={onExit ? exit : undefined} />
  }
  return <LiveTableView key={room.matchId ?? room.roomId} lobby={lobby} roster={roster} shareUrl={url} onExit={exit} />
}
