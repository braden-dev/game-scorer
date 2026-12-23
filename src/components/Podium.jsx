import PlayerToken from '../ui/PlayerToken.jsx'
import { Crown } from '../ui/icons.js'

const PLACE = { 1: '1st', 2: '2nd', 3: '3rd' }
const ORDER = [1, 0, 2] // render 2nd, 1st, 3rd
// Third rises first and the winner last, for the drumroll.
const RISE_DELAY = { 0: 420, 1: 250, 2: 110 }

/**
 * 2-1-3 podium. `entries` are already ranked best first:
 * [{ id, name, value, sub?, rank?, index? }]. Steps rise in with a stagger.
 */
export default function Podium({ entries = [], size = 'md', className = '', onSelect }) {
  const top = entries.slice(0, 3)
  if (!top.length) return null
  return (
    <ol className={`podium podium-${size} ${className}`.trim()} aria-label="Podium">
      {ORDER.map((slot) => {
        const entry = top[slot]
        if (!entry) return <li key={`empty-${slot}`} className={`podium-step place-${slot + 1} empty`} aria-hidden="true" />
        const place = entry.rank ?? slot + 1
        const Inner = onSelect ? 'button' : 'div'
        return (
          <li
            key={entry.id}
            className={`podium-step place-${slot + 1}`}
            style={{ '--rise-delay': `${RISE_DELAY[slot]}ms` }}
          >
            <Inner
              className="podium-player"
              {...(onSelect ? { type: 'button', onClick: () => onSelect(entry) } : {})}
            >
              {slot === 0 && <Crown className="podium-crown" size={size === 'lg' ? 34 : 22} aria-hidden="true" />}
              <PlayerToken personId={entry.id} name={entry.name} index={entry.index ?? slot} takenColors={entry.takenColors} size={slot === 0 ? (size === 'lg' ? 'xl' : 'lg') : (size === 'lg' ? 'lg' : 'md')} />
              <span className="podium-name">{entry.name}</span>
              {entry.value !== undefined && <span className="podium-value">{entry.value}</span>}
              {entry.sub && <span className="podium-sub">{entry.sub}</span>}
            </Inner>
            <span className="podium-block" aria-label={`${PLACE[place] ?? `${place}th`} place`}>
              <span className="podium-place">{place}</span>
            </span>
          </li>
        )
      })}
    </ol>
  )
}
