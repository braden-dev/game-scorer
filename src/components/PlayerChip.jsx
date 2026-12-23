import PlayerToken from '../ui/PlayerToken.jsx'

export default function PlayerChip({ player, index = 0, size = 'md', presence = null, ready = false, takenColors = null }) {
  return (
    <PlayerToken
      player={player}
      index={index}
      size={size}
      presence={presence}
      ready={ready}
      takenColors={takenColors}
    />
  )
}
