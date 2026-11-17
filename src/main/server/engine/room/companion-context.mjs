import { compareStanding, standingStats } from "#server/engine/standings.mjs";
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';

const finite = value => typeof value === 'number' && Number.isFinite(value);
export const formalNativeRoundEnded = phase => ['postgame', 'settlement', 'finished'].includes(phase);

export function formalOwnEliminated(room, playerId) {
  const positions = (room.current?.rankings ?? []).flatMap((id, index) => id === playerId ? [index + 1] : []);
  if (positions.length === 1) return positions[0] > 1;
  try { return createRoomFacts(room).get('eliminationRound', { playerId }).state === 'known'; } catch { return false; }
}

// Only the player's remaining information belongs in this count. A missing
// shared final table and optional declarations must not keep an eliminated
// player in the information flow after their own reports are complete.
export function pendingOwnFormalInformation(requirements, playerId) {
  const keys = new Set();
  for (const [index, requirement] of (requirements ?? []).entries()) {
    if (requirement.playerId !== playerId || requirement.shared
        || ['declaration', 'final_placements'].includes(requirement.kind)) continue;
    keys.add(requirement.key ?? index);
  }
  return keys.size;
}

// Results are supplied by the engine's settlement calculation. This projection
// never calculates animal scores or publishes the private inputs to those scores.
export function formalNativeStandings(room, currentResults = []) {
  const people = [...(room.roster.players ?? []), ...(room.roster?.god ? [{ ...room.roster?.god, kind: 'god' }] : [])].filter(person => person.name);
  const stats = standingStats(room);
  const provisional = room.meta?.phase === 'settlement' && !!room.current
    && !(room.games ?? []).some(round => round.number === room.meta?.gameNumber);
  const currentScores = new Map((currentResults ?? []).filter(result => result?.playerId && finite(result.finalScore))
    .map(result => [result.playerId, result.finalScore]));
  const archived = (room.games ?? []).find(round => round.number === room.meta?.gameNumber);
  const roundScores = provisional ? currentScores : new Map([
    ...(archived?.results ?? []), ...(archived?.godResult ? [archived.godResult] : []),
  ].filter(result => result?.playerId && finite(result.finalScore)).map(result => [result.playerId, result.finalScore]));
  if (provisional) for (const person of people) {
    const previous = stats[person.id], score = currentScores.get(person.id);
    const scores = [...previous.scores, finite(score) ? score : null], complete = scores.filter(finite);
    stats[person.id] = { ...previous, total: previous.total + (finite(score) ? score : 0),
      highest: complete.length ? Math.max(...complete) : null, last: scores.at(-1), scores };
  }
  const compare = (a, b) => -compareStanding(stats[a.id], stats[b.id]);
  const position = person => person.kind === 'god' ? 9 : person.number || person.seat || 9;
  people.sort((a, b) => compare(a, b) || position(a) - position(b));
  const hasScores = (room.games ?? []).length > 0 || provisional;
  return { standings: people.map((person, index) => ({ playerId: person.id, name: person.name,
    rank: hasScores ? 1 + people.filter(other => compare(other, person) < 0).length : index + 1,
    total: stats[person.id].total,
    ...(roundScores.has(person.id) ? { roundScore: roundScores.get(person.id) } : {}) })),
  standingsProvisional: provisional };
}

export function formalNativeContext({ room, playerId, requirements = [], currentResults = [] }) {
  const rankings = room.current?.rankings ?? [];
  const positions = Array.isArray(rankings) ? rankings.flatMap((id, index) => id === playerId && index < 8 ? [index + 1] : []) : [];
  const ownPlacement = positions.length === 1 ? positions[0] : null;
  const pendingOwnInformationCount = room.meta?.phase === 'finished' ? 0 : pendingOwnFormalInformation(requirements, playerId);
  let eliminated = ownPlacement !== null && ownPlacement > 1;
  // A current rank of one is a surviving winner. Rank-at-start snapshots and
  // client health guesses never establish elimination; the physical fact query
  // preserves invalid, unknown and conflicted evidence without animal projections.
  if (!eliminated && ownPlacement !== 1) {
    try { eliminated = createRoomFacts(room).get('eliminationRound', { playerId }).state === 'known'; } catch { /* Invalid saved timing is not evidence. */ }
  }
  const lifecycleState = room.meta?.phase === 'playing' && eliminated
    ? pendingOwnInformationCount > 0 ? 'eliminated_needs_info' : 'waiting_players'
    : room.meta?.phase;
  return { lifecycleState, ownPlacement, pendingOwnInformationCount,
    ...formalNativeStandings(room, currentResults) };
}

export function formalNativeSkillPresentation(phase, available) {
  const presentation = Object.fromEntries(Object.entries(available).filter(([key]) => key !== 'task'));
  if (!formalNativeRoundEnded(phase)) return presentation;
  return { ...presentation, effectiveAnimalId: null, effectiveAnimalName: null,
    skillName: null, skillDescription: null, skillStages: [], skillTimingText: null,
    skillMode: null, skillPassive: false, skillState: 'unassigned', skillStateText: '本局已结束' };
}
