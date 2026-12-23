import { playerToken } from '../lib/util.js'

/**
 * Per-game token colors with collisions resolved in seat order, so two
 * players never share a color on the same scoreboard or race chart.
 * Returns { [playerId]: { color, taken } } where `taken` is the Set to pass
 * to PlayerToken/PlayerChip as `takenColors` to reproduce the same color.
 */
export function gameTokenColors(players = []) {
  const assigned = new Set()
  const out = {}
  players.forEach((player, index) => {
    if (!player?.id || out[player.id]) return
    const taken = new Set(assigned)
    const { color } = playerToken(player.id, index, taken)
    out[player.id] = { color, taken }
    assigned.add(color)
  })
  return out
}
