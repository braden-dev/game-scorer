import { useEffect, useMemo, useRef, useState } from 'react'
import { renderSVG } from 'uqr'
import { Copy, QrCode, Share2, X } from '../ui/icons.js'
import { buzz, playSound } from '../fx/index.js'
import { buildJoinUrl, formatLobbyCode, transportLabel } from './links.js'

function qrMarkup(url, dark, light) {
  try {
    return renderSVG(url, { border: 1, pixelSize: 8, blackColor: dark, whiteColor: light })
  } catch {
    return ''
  }
}

async function copyText(text) {
  try {
    await globalThis.navigator?.clipboard?.writeText(text)
    return true
  } catch {
    return false
  }
}

/** Big, bright QR for scanning across the table. */
export function TicketFullscreen({ code, url, onClose }) {
  const markup = useMemo(() => qrMarkup(url, '#14100C', '#FFFFFF'), [url])
  useEffect(() => {
    // Capture phase so Escape closes only the QR, not a sheet underneath it.
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  return (
    <div className="ticket-fullscreen" role="dialog" aria-modal="true" aria-label={`Join code ${formatLobbyCode(code)}`} onClick={onClose}>
      <button type="button" className="icon-btn ticket-close" onClick={onClose} aria-label="Close QR code"><X size={20} aria-hidden="true" /></button>
      <div className="ticket-fullscreen-qr" dangerouslySetInnerHTML={{ __html: markup }} />
      <p className="ticket-fullscreen-code">{formatLobbyCode(code)}</p>
      <p className="ticket-fullscreen-hint">Point a phone camera here to join</p>
    </div>
  )
}

/**
 * The table's admission ticket: grouped code, locally generated QR, share and
 * copy actions, and an honest badge for which transport the room runs on.
 */
export default function RoomTicket({ code, transportKind, url: givenUrl, compact = false, title = 'Table code', className = '' }) {
  const url = givenUrl || buildJoinUrl(code)
  const markup = useMemo(() => qrMarkup(url, '#1A120B', '#FFFBF2'), [url])
  const [toast, setToast] = useState(null)
  const [fullscreen, setFullscreen] = useState(false)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])

  const flash = (message) => {
    setToast(message)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setToast(null), 1800)
  }

  const share = async () => {
    buzz('tap')
    const data = { title: 'Join my Game Scorer table', text: `Join my table with code ${formatLobbyCode(code)}`, url }
    if (globalThis.navigator?.share) {
      try {
        await globalThis.navigator.share(data)
        return
      } catch (error) {
        if (error?.name === 'AbortError') return
      }
    }
    flash((await copyText(url)) ? 'Link copied' : 'Copy failed — use the code')
  }

  const copyCode = async () => {
    buzz('tap')
    const ok = await copyText(formatLobbyCode(code))
    if (ok) playSound('tick')
    flash(ok ? 'Code copied' : 'Copy failed')
  }

  return (
    <div className={`room-ticket${compact ? ' compact' : ''} ${className}`.trim()}>
      <div className="ticket-stub">
        <span className="ticket-label">{title}</span>
        <span className="ticket-code" aria-label={`Code ${code.split('').join(' ')}`}>{formatLobbyCode(code)}</span>
        <span className={`transport-badge transport-${transportKind || 'unknown'}`}>{transportLabel(transportKind, code)}</span>
      </div>
      {!compact && (
        <button type="button" className="ticket-qr" onClick={() => setFullscreen(true)} aria-label="Show QR code full screen">
          <span className="ticket-qr-art" dangerouslySetInnerHTML={{ __html: markup }} />
          <span className="ticket-qr-hint"><QrCode size={13} aria-hidden="true" /> Tap to enlarge</span>
        </button>
      )}
      <div className="ticket-actions">
        <button type="button" className="chip" onClick={share}><Share2 size={15} aria-hidden="true" /> Share link</button>
        <button type="button" className="chip" onClick={copyCode}><Copy size={15} aria-hidden="true" /> Copy code</button>
        {compact && (
          <button type="button" className="chip" onClick={() => setFullscreen(true)}><QrCode size={15} aria-hidden="true" /> QR</button>
        )}
      </div>
      {toast && <span className="ticket-toast" role="status">{toast}</span>}
      {fullscreen && <TicketFullscreen code={code} url={url} onClose={() => setFullscreen(false)} />}
    </div>
  )
}
