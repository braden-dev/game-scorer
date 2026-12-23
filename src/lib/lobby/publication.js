import { LOBBY_PHASES, PUBLICATION_STATES } from './contract.js'

const { LOCAL_ONLY, PUBLISHED, SCHEMA_UPDATE_NEEDED, CONFLICT } = PUBLICATION_STATES

// Scorebook ids are deterministic for idempotent retries. Room codes, member ids,
// submissions and private correction reasons never cross this boundary.
export function scorebookGame(game) {
  const { id, gameId, createdAt, updatedAt, settings, finishedAt, players, rounds } = game
  return structuredClone({
    id, gameId, createdAt, updatedAt, settings, finishedAt,
    ...(game.manualFinished ? { manualFinished: true } : {}),
    players: players.map(({ id, name }) => ({ id, name })),
    rounds: rounds.map(({ id, entries, updatedAt }) => ({ id, entries, updatedAt })),
  })
}

function publication(state, message = null, publishedGameId = null) {
  return { state, message: message ? String(message).slice(0, 500) : null, publishedGameId }
}

export async function publishCompletedMatch(view, onPublishGame) {
  const { room, game, role, me } = view
  if (role !== 'host' || room?.hostMemberId !== me?.memberId || room?.phase !== LOBBY_PHASES.FINISHED
    || !room.publishToScorebook || !game?.finishedAt || typeof onPublishGame !== 'function') {
    return publication(LOCAL_ONLY)
  }
  if (view.publication?.publishedGameId === game.id) return view.publication
  try {
    const result = await onPublishGame(scorebookGame(game))
    if (result?.state === SCHEMA_UPDATE_NEEDED || result?.reason === SCHEMA_UPDATE_NEEDED) {
      return publication(SCHEMA_UPDATE_NEEDED, result.message ?? 'Saved locally until the scorebook database is updated.')
    }
    if (result?.state === LOCAL_ONLY) return publication(LOCAL_ONLY, result.message)
    if (result === false || result?.ok === false || result?.state === CONFLICT) {
      return publication(CONFLICT, result?.message ?? result?.error ?? 'Could not save this match. Retry when ready.')
    }
    return publication(PUBLISHED, null, game.id)
  } catch (error) {
    const schema = error?.code === 'PGRST205' || (['23503', '23514'].includes(error?.code)
      && /games_game_id_(?:supported_fkey|check)/.test(`${error.constraint} ${error.message}`))
    return publication(schema ? SCHEMA_UPDATE_NEEDED : CONFLICT, error?.message ?? 'Could not save this match.')
  }
}
