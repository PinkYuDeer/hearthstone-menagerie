import { roleForSkill } from "#server/engine/skills.mjs";

// Historical numeric identities stop at this rules-version adapter.
const DOG_IDENTITIES = { '1013': { 27: 'dog' } };

export function isApprovedIngestDogUse(room, request) {
  if (request?.status !== 'approved' || (request.kind ?? request.payload?.mode ?? 'use') === 'copy'
    || !room.players.some(player => !player.managed && player.id === request.playerId)
    || request.actorType === 'god' && room.current.god?.boundPlayerId !== request.playerId) return false;
  try { return DOG_IDENTITIES[room.current?.rulesVersion]?.[roleForSkill(room, request)] === 'dog'; } catch { return false; }
}

export function ingestDogSubjects(room) {
  return [...new Set((room.current?.skills ?? []).filter(request => isApprovedIngestDogUse(room, request))
    .map(request => request.playerId))].sort();
}
