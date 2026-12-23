/**
 * Tabletop on-screen numeric keypad (avoids OS keyboard covering the round sheet).
 */
import { buzz, playSound } from '../fx/index.js'

const DIGIT_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9']

export default function ScorePad({
  value = '',
  onChange,
  allowNegative = false,
  quickAdds = [],
  onDone = null,
  doneLabel = 'Done',
}) {
  const raw = String(value ?? '')

  const emit = (next, sound = 'tick') => {
    playSound(sound)
    buzz('tap')
    onChange(next)
  }

  const append = (chunk) => {
    if (raw === '0' && chunk !== '00') {
      emit(chunk)
      return
    }
    if (raw === '' && (chunk === '0' || chunk === '00')) {
      emit('0')
      return
    }
    const next = `${raw}${chunk}`.slice(0, 9)
    emit(next)
  }

  const toggleSign = () => {
    if (!allowNegative) return
    if (raw.startsWith('-')) emit(raw.slice(1))
    else emit(raw ? `-${raw}` : '-')
  }

  const backspace = () => {
    if (!raw) return
    emit(raw.slice(0, -1))
  }

  const addDelta = (delta) => {
    const current = Number(raw)
    const base = Number.isFinite(current) ? current : 0
    const next = base + delta
    if (!allowNegative && next < 0) emit('0')
    else emit(String(next), 'clack')
  }

  return (
    <div className="scorepad" role="group" aria-label="Score keypad">
      {quickAdds.length > 0 && (
        <div className="scorepad-quick">
          {quickAdds.map((amount) => (
            <button
              key={amount}
              type="button"
              className="chip scorepad-chip"
              onClick={() => addDelta(amount)}
            >
              {amount > 0 ? `+${amount}` : amount}
            </button>
          ))}
          <button type="button" className="chip scorepad-chip muted-chip" onClick={() => emit('')}>
            Clear
          </button>
        </div>
      )}
      <div className="scorepad-grid">
        {DIGIT_KEYS.map((k) => (
          <button key={k} type="button" className="scorepad-key" onClick={() => append(k)}>
            {k}
          </button>
        ))}
        {allowNegative ? (
          <button type="button" className="scorepad-key alt" onClick={toggleSign} aria-label="Toggle sign">
            ±
          </button>
        ) : (
          <button type="button" className="scorepad-key alt" onClick={() => append('00')}>
            00
          </button>
        )}
        <button type="button" className="scorepad-key" onClick={() => append('0')}>
          0
        </button>
        <button type="button" className="scorepad-key alt" onClick={backspace} aria-label="Backspace">
          ⌫
        </button>
      </div>
      {onDone && (
        <button type="button" className="btn primary full scorepad-done" onClick={onDone}>
          {doneLabel}
        </button>
      )}
    </div>
  )
}
