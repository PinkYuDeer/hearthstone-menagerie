import { roleForSkill } from '#server/engine/skills.mjs';
import { animalKeyFor } from '#server/engine/rules/ruleset.mjs';

const factPlan = (room, token, kind, key, value, suffix) => ({ token, payload: {
  type: 'record_rule_fact', kind, key, value, operationId: `demo-physical-${room.roundNumber}-${suffix}` } });

/** The isolated opening scenario has a fixed full-table initial armor frame. */
export function demoOpeningFactPlan(room, judgeToken) {
  if (!['pregame', 'playing'].includes(room.phase)
      || room.current.ruleFacts?.some(row => row.kind === 'armor.initial' && row.status === 'accepted')) return null;
  return factPlan(room, judgeToken, 'armor.initial', {}, {
    initialArmorByPlayer: Object.fromEntries(room.players.map((player, index) => [player.id, index * 2])) }, 'initial-armor');
}

/** Synthetic demonstrations own the entire observation stream. Referee closure
 * explicitly attests that generated stream; approval alone never proves it. */
export function demoFactPlan(room, judgeToken) {
  if (!['playing', 'postgame', 'settlement'].includes(room.phase)) return null;
  const facts = room.current.ruleFacts ?? [];
  const has = (kind, key) => facts.some(row => row.status === 'accepted' && row.kind === kind
    && Object.entries(key).every(([name, value]) => JSON.stringify(row.key[name]) === JSON.stringify(value)));
  const plan = (kind, key, value, suffix) => factPlan(room, judgeToken, kind, key, value, suffix);
  const skills = room.current.skills.filter(row => row.status === 'approved' && row.kind !== 'copy');
  for (const request of skills.filter(row => animalKeyFor(roleForSkill(room, row)) === 'fox' && row.payload?.targetId)) {
    const key = { playerId: request.playerId, gameRound: request.payload.effectiveRound };
    if (!has('opponent.actual', key)) return plan('opponent.actual', key, {
      opponentId: request.payload.targetId, ghost: false }, `actual-opponent-${request.id}`);
  }
  if (room.phase === 'playing' || room.current.rankings.filter(Boolean).length !== room.players.length) return null;
  if (['combatReports', 'battleReports', 'damageReports'].some(kind => room.current[kind]?.some(row => row.status === 'pending'))) return null;
  // The complete simulated standings close the game. Record only through a
  // physical death, never through a proposed future turn or a missing need.
  const terminalPlayerId = room.current.rankings[1];
  const explicit = room.current.eliminationRounds?.[terminalPlayerId];
  const deaths = room.current.combatEvents.filter(row => row.lethal !== false && row.victimId === terminalPlayerId).map(row => row.gameRound);
  const throughRound = explicit ?? (deaths.length ? Math.min(...deaths) : null);
  if (throughRound == null) return null;
  for (const player of room.players) for (const metric of ['kills', 'courage', 'survival', 'damage']) {
    const key = { playerId: player.id, metric, fromRound: 1, throughRound };
    if (has('kill.coverage', key)) continue;
    const reports = room.current.battleReports.filter(row => row.status === 'approved' && row.playerId === player.id);
    const triggered = metric === 'kills' ? room.current.combatEvents.some(row => row.killerId === player.id && row.lethal !== false)
      : metric === 'damage' ? room.current.combatEvents.some(row => row.victimId === player.id)
        : reports.some(row => metric === 'courage' ? row.metric === 'courage' : row.killable === true && row.survived === true);
    return plan('kill.coverage', key, { closed: true, complete: true, noTrigger: !triggered }, `${player.id}-${metric}-${throughRound}`);
  }
  return null;
}
