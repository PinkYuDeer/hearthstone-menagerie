import { animalKeyFor, KERNEL_PARAMS } from '#server/engine/rules/ruleset.mjs';
import { combatEliminationTiming } from '#server/ingest/combat/ingest-combat-state.mjs';
import { active, effectiveEvents, roundNumber, integer, roomScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';

/** Temporary persisted-record decoding. Numeric identities are mapped only by RuleSet. */
export function requestAnimal(room, request) {
  const key = animalKeyFor(roundNumber(request.roleId ?? room.current?.picks?.[request.playerId]), room.current?.rulesVersion ?? '1013');
  if (key !== 'parrot' || (request.kind ?? request.payload?.mode) === 'copy') return key;
  if (request.status === 'rejected' && request.payload?.copiedRoleId != null)
    return animalKeyFor(roundNumber(request.payload.copiedRoleId), room.current?.rulesVersion ?? '1013');
  const copy = (room.current?.skills ?? []).find(row => row !== request && (row.id == null || row.id !== request.id)
    && (request.actorType === 'god' ? row.actorType === 'god' && row.ownerId === request.ownerId
      : row.actorType !== 'god' && row.playerId === request.playerId)
    && isParrot(room, row.roleId)
    && (row.kind ?? row.payload?.mode) === 'copy' && row.status === 'approved');
  if (!copy) throw new Error('approved_copy_missing');
  const copied = roundNumber(copy.payload?.copiedRoleId ?? room.current?.picks?.[copy.payload?.targetId]);
  if (request.payload?.copiedRoleId != null && Number(request.payload.copiedRoleId) !== copied)
    throw new Error('approved_copy_changed');
  const animal = animalKeyFor(copied, room.current?.rulesVersion ?? '1013');
  if (animal === 'parrot') throw new Error('recursive_copy');
  return animal;
}
function isParrot(room, id) {
  try { return animalKeyFor(id, room.current?.rulesVersion ?? '1013') === 'parrot'; } catch { return false; }
}
const start = (room, request) => request.actorType === 'god'
  ? Number(room.current?.god?.effectStartRound ?? (room.roundNumber === 1 ? KERNEL_PARAMS.symbiosisFirstRound : 1)) : 1;
const nonCopy = row => (row.kind ?? row.payload?.mode) !== 'copy';
export function legacyEliminationRound(room, playerId) {
  const confirmed = room.current?.eliminationRounds?.[playerId];
  const timing = combatEliminationTiming(room, playerId);
  if (confirmed != null && timing?.authority !== 'ingest_auto') return validRound(confirmed);
  const deaths = effectiveEvents(room).filter(row => row.lethal !== false && row.victimId === playerId).map(row => validRound(row.gameRound));
  if (deaths.length) return Math.min(...deaths, ...(timing ? [timing.round] : []));
  if (confirmed != null) return validRound(confirmed);
  const elephant = (room.current?.skills ?? []).find(row => row.status === 'approved' && !row.automatic
    && row.playerId === playerId && nonCopy(row) && row.payload?.gameRound != null && requestAnimal(room, row) === 'elephant');
  return elephant ? validRound(elephant.payload.gameRound) : undefined;
}
function validRound(value) {
  const result = roundNumber(value);
  if (!integer(result)) throw new Error('invalid_elimination_round');
  return result;
}
function bears(room) {
  const result = [];
  const isBear = request => {
    try { return requestAnimal(room, request) === 'bear'; } catch { return false; }
  };
  for (const player of room.players ?? []) {
    const pick = room.current?.picks?.[player.id];
    if (isBear({ playerId: player.id, roleId: typeof pick === 'object' ? pick?.roleId : pick, kind: 'use', payload: {} }))
      result.push({ playerId: player.id, fromRound: 1 });
  }
  const god = room.current?.god;
  if (room.god?.id && god?.boundPlayerId && isBear({ actorType: 'god', ownerId: room.god.id,
    playerId: god.boundPlayerId, roleId: god.borrowedRoleId, kind: 'use', payload: {} })) {
    const fromRound = Number(god.effectStartRound ?? (room.roundNumber === 1 ? KERNEL_PARAMS.symbiosisFirstRound : 1));
    const terminal = legacyEliminationRound(room, room.current?.rankings?.[1]);
    if (terminal == null || terminal >= fromRound) result.push({ playerId: god.boundPlayerId, fromRound });
  }
  return result;
}
function pufferDeaths(room) {
  const requiresTrigger = room.workflowVersion === 2 && room.formalCompanion?.roomRound === room.roundNumber;
  const seen = new Set();
  return effectiveEvents(room).filter(row => row.lethal !== false && row.killerId !== row.victimId
    && (row.ingestPufferfishManualTrigger || (row.ingestPufferfish
      ? row.ingestPufferfish.state === 'active' && (row.ingestPufferfish.authority === 'human'
        || row.ingestPufferfish.scopeKey === JSON.stringify(roomScope(room)))
      : row.ingestPufferfishTrigger || !requiresTrigger && (!row.ingestCombat || row.ingestCombat.authority === 'human')))
    && (room.current?.skills ?? []).some(skill => skill.status === 'approved' && nonCopy(skill)
      && skill.playerId === row.victimId && requestAnimal(room, skill) === 'pufferfish' && Number(row.gameRound) >= start(room, skill)))
    .sort((a, b) => Number(a.gameRound) - Number(b.gameRound)
      || (a.ingestPufferfishTrigger?.alivePlayerIds.includes(b.victimId) ? -1
        : b.ingestPufferfishTrigger?.alivePlayerIds.includes(a.victimId) ? 1 : 0))
    .filter(row => { if (seen.has(row.victimId)) return false; seen.add(row.victimId); return true; });
}
function initialLiving(room, event) {
  if (event.ingestPufferfishTrigger) return [...event.ingestPufferfishTrigger.alivePlayerIds];
  const before = room.current.pufferfishPreviousRankings ?? room.current.rankings ?? [], deaths = effectiveEvents(room);
  const confirmed = id => {
    const round = room.current.eliminationRounds?.[id];
    return round != null && room.current.pufferfishAutomaticEliminations?.[id] !== round ? round : null;
  };
  const rankedOut = new Set(before.every(Boolean) ? [] : before.filter((id, index) => id && index > 0
    && (confirmed(id) == null || Number(confirmed(id)) <= Number(event.gameRound))));
  return (event.alivePlayerIds ?? (room.players ?? []).map(player => player.id)).filter(id => id !== event.victimId
    && (event.alivePlayerIds || !rankedOut.has(id)) && !deaths.some(row => row.lethal !== false && row.victimId === id
      && Number(row.gameRound) <= Number(event.gameRound)) && (confirmed(id) == null || Number(confirmed(id)) > Number(event.gameRound)));
}
function protectedLiving(room, event, living) {
  const immune = new Set(bears(room).filter(window => Number(event.gameRound) >= window.fromRound).map(window => window.playerId));
  const reflectors = (room.current?.skills ?? []).filter(skill => skill.status === 'approved' && nonCopy(skill)
    && requestAnimal(room, skill) === 'skunk' && skill.payload?.targetId
    && (skill.actorType !== 'god' || room.current.god?.boundPlayerId && skill.playerId === room.current.god.boundPlayerId)
    && Number(event.gameRound) >= start(room, skill));
  return living.filter(id => immune.has(id) || reflectors.filter(skill => skill.payload.targetId === id).length % 2 === 1);
}
/** Compatibility algorithm: the rule terminal may precede the physical terminal.
 * A confirmed blast with no survivors can award first place to an eliminated
 * player. Preserve that endpoint provenance for consumers checking rank/death consistency. */
export function legacyTerminalState(room) {
  const deaths = pufferDeaths(room); let effect;
  if (deaths.length) {
    const living = initialLiving(room, deaths[0]);
    effect = { event: deaths[0], living, protected: protectedLiving(room, deaths[0], living) };
    for (const event of deaths.slice(1)) {
      if (!effect.protected.includes(event.victimId)) continue;
      const living = event.ingestPufferfishTrigger
        ? effect.protected.filter(id => event.ingestPufferfishTrigger.alivePlayerIds.includes(id))
        : effect.protected.filter(id => id !== event.victimId && !effectiveEvents(room).some(death => death.lethal !== false
          && death.victimId === id && Number(death.gameRound) <= Number(event.gameRound))
          && (legacyEliminationRound(room, id) == null || legacyEliminationRound(room, id) >= Number(event.gameRound)));
      effect = { event, living, protected: protectedLiving(room, event, living) };
    }
  }
  if (effect && effect.protected.length <= 1) {
    const champion = room.current?.rankings?.[0], board = room.current?.pufferfishPreRankings ?? [];
    const ids = (room.players ?? []).map(row => row.id);
    const confirmedBoard = board.length === ids.length && new Set(board).size === ids.length && ids.every(id => board.includes(id));
    const eliminatedWinnerId = confirmedBoard && effect.protected.length === 0 && effect.living.includes(champion)
      && legacyEliminationRound(room, champion) === Number(effect.event.gameRound) ? champion : null;
    return { round: effect.event.gameRound, eliminatedWinnerId };
  }
  const last = legacyEliminationRound(room, room.current?.rankings?.[1]);
  return { round: effect && Number(last) <= Number(effect.event.gameRound) ? undefined : last, eliminatedWinnerId: null };
}
export const legacyFinalRound = room => legacyTerminalState(room).round;
export { active };
