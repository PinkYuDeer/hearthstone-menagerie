import { declarationUses, declarationReview, declarationIsWithdrawn } from '#server/engine/rules/shared/declaration-records.mjs';
import { demoBoardPlayers } from '#server/tournament/demo-rules.mjs';
import { animalDefinitionFor } from '#server/engine/rules/shared/animal-identity.mjs';
import { animalForUse } from '#server/engine/rules/kernel/grants.mjs';

/** Pure animal intents describe simulated observations; only the isolated driver
 * adds the authenticated actor and current revision before an ordinary command. */
export function demoBoardPlan(room, judgeToken, requestId = null,
  { mode = null, choose = items => items[0], shuffle = items => [...items] } = {}) {
  if (!['playing', 'postgame'].includes(room.meta?.phase) || room.roster.players.length !== 8) return null;
  for (const request of declarationUses(room)) {
    if (requestId && request.id !== requestId || declarationReview(room, request)?.status !== 'approved'
        || declarationIsWithdrawn(request) || request.kind === 'copy') continue;
    const animalKey = animalForUse(room, request);
    const definition = animalDefinitionFor(animalKey);
    const source = { animalKey, playerId: request.playerId ?? null,
      actorType: request.actorType ?? 'player', ownerId: request.ownerId ?? request.playerId ?? null };
    const intents = definition.demo?.plans?.({ room, source, request, review: declarationReview(room, request), purpose: 'board', mode, choose, shuffle,
      helpers: { demoBoardPlayers } }) ?? [];
    for (const intent of intents) {
      if (intent.actor !== 'judge') continue;
      return { token: judgeToken, playerId: source.playerId, animalKey,
        ...(intent.lesson ? { lesson: intent.lesson } : {}),
        ...(intent.priority !== undefined ? { priority: intent.priority } : {}),
        payload: { ...intent.payload, revision: room.meta?.revision } };
    }
  }
  return null;
}
