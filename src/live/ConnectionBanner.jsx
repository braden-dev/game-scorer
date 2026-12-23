import { RefreshCw, WifiOff } from 'lucide-react'

const COPY = {
  idle: { tone: 'muted', text: 'Not connected to a table yet.' },
  connecting: { tone: 'muted', text: 'Connecting to the table…' },
  syncing: { tone: 'muted', text: 'Catching up with the table…' },
  reconnecting: { tone: 'warn', text: 'Reconnecting — anything you entered is kept on this phone.' },
  offline: { tone: 'warn', text: 'You’re offline. Scores you enter wait here until you’re back.', retry: true },
  closed: { tone: 'bad', text: 'This table has closed.' },
  error: { tone: 'bad', text: 'Lost the table connection.', retry: true },
}

/** Honest connection status for live tables; silent while everything is live. */
export default function ConnectionBanner({ lobby, compact = false }) {
  const status = lobby?.status ?? 'idle'
  const copy = status === 'live' ? null : COPY[status] ?? COPY.error
  const error = lobby?.lastError
  if (!copy && !error) return null
  const tone = copy?.tone ?? 'bad'
  const busy = status === 'connecting' || status === 'syncing' || status === 'reconnecting'
  return (
    <div className={`conn-banner ${tone}${compact ? ' compact' : ''}`} role={tone === 'bad' ? 'alert' : 'status'} aria-live="polite">
      {busy ? <span className="spinner" aria-hidden="true" /> : <WifiOff size={15} aria-hidden="true" />}
      <span>{copy?.text}{copy && error ? ' ' : ''}{error}</span>
      {copy?.retry && lobby?.actions?.reconnect && (
        <button type="button" className="btn small ghost" onClick={() => { Promise.resolve(lobby.actions.reconnect()).catch(() => {}) }}>
          <RefreshCw size={14} aria-hidden="true" /> Retry
        </button>
      )}
    </div>
  )
}
