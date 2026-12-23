import { useRef, useState } from 'react'
import { LOBBY_CODE_ALPHABET, normalizeLobbyCode } from '../lib/lobby/contract.js'
import { buzz, playSound } from '../fx/index.js'
import { LogIn, Monitor } from 'lucide-react'
import Modal from '../components/Modal.jsx'

const LENGTH = 6

/** Uppercases, drops separators, and keeps only valid table-code characters. */
export function sanitizeCodeInput(raw) {
  const upper = String(raw || '').toUpperCase().replace(/[\s·\-_.]/g, '')
  let rejected = false
  let clean = ''
  for (const ch of upper) {
    if (LOBBY_CODE_ALPHABET.includes(ch)) clean += ch
    else rejected = true
  }
  return { code: clean.slice(0, LENGTH), rejected }
}

/**
 * Six code boxes backed by one real input, so typing, autofill, and pasting a
 * whole link or "KQ7·M4P" all work. Submits itself on the sixth character.
 */
export default function JoinTableModal({ onJoin, onClose, onStartDemo, initialCode = '', error = null, busy = false }) {
  const [code, setCode] = useState(() => sanitizeCodeInput(initialCode).code)
  const [shake, setShake] = useState(0)
  const [hint, setHint] = useState(null)
  const inputRef = useRef(null)
  const submitted = useRef('')

  const submit = (value) => {
    const clean = normalizeLobbyCode(value)
    if (!clean || submitted.current === clean) return
    submitted.current = clean
    playSound('knock')
    buzz('snap')
    onJoin(clean)
  }

  const accept = (raw) => {
    // A pasted join link carries the code as its last path segment.
    const fromLink = /lobby\/([^/?#]+)/i.exec(raw)?.[1]
    const { code: next, rejected } = sanitizeCodeInput(fromLink ?? raw)
    if (rejected) {
      setShake((n) => n + 1)
      setHint('Table codes skip 0, O, 1, and I — check the letter on the ticket.')
      buzz('bust')
    } else {
      setHint(null)
    }
    if (next.length < code.length) submitted.current = ''
    setCode(next)
    if (next.length === LENGTH) submit(next)
  }

  return (
    <Modal title="Join a table" subtitle="Enter the 6-character code from the host's ticket." onClose={onClose} className="join-modal">
      <form
        className="join-form"
        onSubmit={(e) => {
          e.preventDefault()
          submitted.current = ''
          submit(code)
        }}
      >
        <label className={`code-boxes${shake ? ' shake' : ''}`} key={shake} onClick={() => inputRef.current?.focus()}>
          <span className="visually-hidden">Table code</span>
          <input
            ref={inputRef}
            className="code-input"
            value={code}
            onChange={(e) => accept(e.target.value)}
            autoFocus
            autoComplete="one-time-code"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            inputMode="text"
            maxLength={64}
            aria-describedby="join-hint"
            aria-invalid={Boolean(error || hint)}
          />
          {Array.from({ length: LENGTH }, (_, i) => (
            <span
              key={i}
              className={`code-box${code[i] ? ' filled' : ''}${i === Math.min(code.length, LENGTH - 1) ? ' caret' : ''}${i === 2 ? ' split' : ''}`}
              aria-hidden="true"
            >
              {code[i] ?? ''}
            </span>
          ))}
        </label>
        <p id="join-hint" className={`join-hint${error || hint ? ' bad' : ''}`} role={error || hint ? 'alert' : undefined}>
          {error || hint || 'Or scan the QR code on the host\u2019s phone with your camera.'}
        </p>
        <button type="submit" className="btn primary big full" disabled={code.length !== LENGTH || busy}>
          <LogIn size={18} aria-hidden="true" /> {busy ? 'Joining…' : 'Join table'}
        </button>
      </form>
      {onStartDemo && (
        <div className="join-demo">
          <p className="hint">No second phone handy? Open a local demo table and join it from another browser tab.</p>
          <button type="button" className="btn ghost" onClick={onStartDemo}>
            <Monitor size={16} aria-hidden="true" /> Start local multi-tab demo
          </button>
        </div>
      )}
    </Modal>
  )
}
