/** Only simulated physical observations are registered here. Kills, battle
 * reports and standings are recorded through the ordinary public commands. */
import { createHash } from 'node:crypto';
import { definitionFor, activeUse, isAnimal, kindOf } from '#server/tournament/demo-rules.mjs';
import { evidenceNeeds } from '#server/engine/rules/adapters/evidence-needs.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';

const roleOfPick = pick => Number(typeof pick === 'object' ? pick?.roleId : pick);
/** Coverage metric for every animal fact kind that needs an interval proof. */
const FACT_COVERAGE = { kill: 'kills', damage: 'damage', 'battle.result': 'battles',
  'survival.killable': 'survival', 'battle.courage': 'courage',
  'board.minionCount': 'activities', 'tavern.upgrade': 'activities' };

/** The animal a player actually scores: an approved parrot copy borrows its donor. */
function playerAnimal(room, playerId) {
  const own = definitionFor(roleOfPick((room.current.picks ?? {})[playerId]));
  if (!own) return null;
  if (own.key !== 'parrot') return own;
  const copy = (room.current.skills ?? []).find(use => (use.kind ?? use.payload?.mode) === 'copy'
    && use.status === 'approved' && use.actorType !== 'god' && use.playerId === playerId);
  if (!copy) return own;
  return definitionFor(Number(copy.payload?.copiedRoleId ?? roleOfPick(room.current.picks?.[copy.payload?.targetId]))) ?? own;
}

/** Only the metrics an in-play animal actually scores need a coverage closure.
 * Kill facts are also read for someone else's targets (Flamingo manipulates a
 * target's kills), so that metric is closed for the whole table. */
export function demoCoverageMetrics(room, playerId) {
  const definitions = [];
  const own = playerAnimal(room, playerId);
  if (own) definitions.push(own);
  if (room.current.god?.boundPlayerId === playerId) {
    const god = definitionFor(room.current.god?.borrowedRoleId);
    if (god) definitions.push(god);
  }
  const metrics = definitions.flatMap(definition => (definition.uses ?? []).map(kind => FACT_COVERAGE[kind]).filter(Boolean));
  if (killsReferenced(room)) metrics.push('kills');
  return [...new Set(metrics)];
}

function killsReferenced(room) {
  const definitions = (room.players ?? []).map(player => playerAnimal(room, player.id));
  const god = room.current.god?.borrowedRoleId == null ? null : definitionFor(room.current.god.borrowedRoleId);
  if (god) definitions.push(god);
  return definitions.some(definition => definition?.uses?.includes('kill'));
}

/** Boards are only observed when an in-play animal reads them. */
export function demoBoardNeeded(room) {
  const definitions = (room.players ?? []).map(player => playerAnimal(room, player.id))
    .concat(room.current.god?.borrowedRoleId == null ? [] : [definitionFor(room.current.god.borrowedRoleId)]);
  return definitions.some(definition => definition?.uses?.includes('board.recruitStart'));
}

const factPlan = (room, token, kind, key, value, suffix) => ({ token, payload: {
  type: 'record_rule_fact', kind, key, value, operationId: `demo-physical-${room.roundNumber}-${suffix}` } });
const revisePlan = (room, token, fact, value, suffix) => ({ token, payload: {
  type: 'revise_rule_fact', factId: fact.id, version: fact.version, key: fact.key, value,
  note: '演示模拟的实际观测已推进', operationId: `demo-physical-${room.roundNumber}-${suffix}` } });

/** The isolated opening scenario has a fixed full-table initial armor frame. */
export function demoOpeningFactPlan(room, judgeToken) {
  if (!['pregame', 'playing'].includes(room.phase)
      || (room.current.ruleFacts ?? []).some(row => row.kind === 'armor.initial' && row.status !== 'withdrawn')) return null;
  return factPlan(room, judgeToken, 'armor.initial', {}, {
    initialArmorByPlayer: Object.fromEntries(room.players.map((player, index) => [player.id, index * 2])) }, 'initial-armor');
}

/** The tutorial's rabbit receipt window and the lion's survivor board must be
 * observed against a recorded physical clock. The demo advances that clock to
 * the latest round it simulated. */
export function demoClockRound(room) {
  const rounds = (room.current.skills ?? []).filter(request => activeUse(request) && request.status === 'approved'
      && kindOf(request) !== 'copy' && (isAnimal(room, request, 'rabbit') || isAnimal(room, request, 'lion')))
    .map(request => Number(isAnimal(room, request, 'rabbit') ? request.payload?.gameRound : request.payload?.effectiveRound))
    .filter(Number.isSafeInteger);
  return rounds.length ? Math.max(2, Math.max(...rounds)) : null;
}

export function demoClockPlan(room, judgeToken) {
  if (!['playing', 'postgame'].includes(room.phase)) return null;
  const desired = demoClockRound(room);
  if (desired == null) return null;
  const fact = (room.current.ruleFacts ?? []).find(row => row.kind === 'game.clock' && row.status !== 'withdrawn');
  if (Number(fact?.value?.gameRound) >= desired) return null;
  return fact
    ? revisePlan(room, judgeToken, fact, { gameRound: desired, phase: 'recruit' }, `clock-${desired}-physical`)
    : factPlan(room, judgeToken, 'game.clock', {}, { gameRound: desired, phase: 'recruit' }, `clock-${desired}-physical`);
}

/** Execution windows that run until the game ends need this boundary first. */
export function demoTerminalPlan(room, judgeToken) {
  if (!['playing', 'postgame', 'settlement'].includes(room.phase)) return null;
  if ((room.current.physicalRankings ?? []).filter(Boolean).length < room.players.length - 1) return null;
  if ((room.current.ruleFacts ?? []).some(row => row.kind === 'game.terminal' && row.status !== 'withdrawn')) return null;
  const rounds = [...Object.values(room.current.eliminationRounds ?? {}).map(Number),
    ...(room.current.combatEvents ?? []).filter(event => event.lethal !== false).map(event => Number(event.gameRound))]
    .filter(value => Number.isSafeInteger(value) && value >= 1);
  if (!rounds.length) return null;
  const gameRound = Math.max(...rounds);
  return factPlan(room, judgeToken, 'game.terminal', { kind: 'rules' }, { gameRound }, `terminal-${gameRound}-physical`);
}

/** Whether the simulated stream holds a triggering observation for a coverage key's metric and range. */
function simulatedTrigger(room, { playerId, metric, fromRound = 1, throughRound = 100 }) {
  const inRange = row => { const round = Number(row.gameRound); return !Number.isSafeInteger(round) || round >= fromRound && round <= throughRound; };
  const reports = (room.current.battleReports ?? []).filter(row => row.status === 'approved' && row.playerId === playerId && inRange(row));
  const events = (room.current.combatEvents ?? []).filter(inRange);
  return metric === 'kills' ? events.some(row => row.killerId === playerId && row.lethal !== false)
    : metric === 'damage' ? events.some(row => row.victimId === playerId)
      : ['battles', 'activities'].includes(metric) ? reports.length > 0
        : reports.some(row => metric === 'courage' ? row.metric === 'courage' : row.killable === true && row.survived === true);
}

const MANUAL_FIELDS = new Map(FACT_DEFINITIONS.filter(fact => fact.manual).map(fact => [fact.kind, fact.manual.fields]));

/** A simulated observation for one manual field spec (the same schema the judge's form uses). */
function simulatedValue(spec, room, key, choose) {
  if (spec.type === 'object') return Object.fromEntries(Object.entries(spec.fields).map(([name, child]) => [name, simulatedValue(child, room, key, choose)]));
  if (spec.type === 'playerRecord') return Object.fromEntries(room.players.map(player => [player.id, simulatedValue(spec.items, room, key, choose)]));
  if (spec.type === 'array') return Array.from({ length: Math.max(1, spec.minItems ?? 1) }, (_, index) =>
    spec.items.type === 'enum' ? spec.items.options[index % spec.items.options.length] : simulatedValue(spec.items, room, key, choose));
  if (spec.type === 'player') return choose(room.players.map(player => player.id).filter(id => id !== key.playerId));
  if (spec.type === 'boolean') return false;
  if (spec.type === 'enum') return choose([...spec.options]);
  if (spec.type === 'integer' || spec.type === 'number') {
    const min = spec.min ?? 0, max = spec.max ?? min + 3;
    return choose([min, min + 1, min + 2].filter(value => value <= max));
  }
  return null;
}

/** The demo referee works the 待补证 list like a human judge (stage 09 task 5): every unmet need
 * that names a manual fact is registered with a simulated observation for its prefilled key.
 * Coverage, fox opponents, boards and the result flow have their own plans above; this is the
 * generic remainder, never a per-animal rule. */
export function demoEvidencePlan(room, judgeToken, { choose = items => items[0] } = {}) {
  if (!['playing', 'postgame', 'settlement'].includes(room.phase)) return null;
  // Open checks and reports come first: any new fact makes a pending attestation stale (its
  // fingerprint covers every rule fact), so the referee settles those before registering more.
  const prep = room.current.postgamePreparation ?? {};
  if ([...(prep.combatChecks ?? []), ...(prep.armorChecks ?? [])].some(check => check.required !== false
      && ['waiting', 'pending'].includes(check.status))) return null;
  if (['combatReports', 'battleReports', 'damageReports'].some(kind => (room.current[kind] ?? []).some(row => row.status === 'pending'))) return null;
  for (const need of evidenceNeeds(room)) {
    if (need.factKind === 'kill.coverage') {
      // A range closure attests the simulated stream: closed, complete, and whether it triggered.
      const key = need.key ?? {};
      if (!key.playerId || !key.metric || !Number.isSafeInteger(key.fromRound) || !Number.isSafeInteger(key.throughRound)) continue;
      return factPlan(room, judgeToken, 'kill.coverage', key, { closed: true, complete: true, noTrigger: !simulatedTrigger(room, key) },
        `evidence-${key.playerId}-${key.metric}-${key.fromRound}-${key.throughRound}`);
    }
    const fields = need.factKind && !need.entry ? MANUAL_FIELDS.get(need.factKind) : null;
    if (!fields) continue;
    const key = Object.fromEntries(Object.keys(fields.key ?? {}).map(name => [name, need.key?.[name] ?? null]));
    if (Object.values(key).some(value => value == null)) continue;
    const value = simulatedValue({ type: 'object', fields: fields.value ?? {} }, room, key, choose);
    const digest = createHash('sha256').update(JSON.stringify([need.factKind, key])).digest('hex').slice(0, 16);
    return factPlan(room, judgeToken, need.factKind, key, value, `evidence-${digest}`);
  }
  return null;
}

/** Synthetic demonstrations own the entire observation stream. Referee closure
 * explicitly attests that generated stream; approval alone never proves it. */
export function demoFactPlan(room, judgeToken, { choose = () => null } = {}) {
  if (!['playing', 'postgame', 'settlement'].includes(room.phase)) return null;
  const facts = room.current.ruleFacts ?? [];
  const has = (kind, key) => facts.some(row => row.status !== 'withdrawn' && row.kind === kind
    && Object.entries(key).every(([name, value]) => JSON.stringify(row.key?.[name]) === JSON.stringify(value)));
  const plan = (kind, key, value, suffix) => factPlan(room, judgeToken, kind, key, value, suffix);
  const skills = (room.current.skills ?? []).filter(row => row.status === 'approved' && kindOf(row) !== 'copy');
  for (const request of skills.filter(row => isAnimal(room, row, 'fox'))) {
    const key = { playerId: request.playerId, gameRound: Number(request.payload?.effectiveRound ?? request.payload?.gameRound + 1) };
    if (!Number.isSafeInteger(key.gameRound) || has('opponent.actual', key)) continue;
    const opponentId = choose(room.players.filter(player => player.id !== request.playerId).map(player => player.id));
    if (!opponentId) continue;
    return plan('opponent.actual', key, { opponentId, ghost: false }, `actual-opponent-${request.id}`);
  }
  // Coverage facts are physical closures and may be registered while the last
  // round still shows its play page: the finish gate reads them first.
  if ((room.current.physicalRankings ?? []).filter(Boolean).length < room.players.length - 1) return null;
  if (['combatReports', 'battleReports', 'damageReports'].some(kind => room.current[kind]?.some(row => row.status === 'pending'))) return null;
  // Record only through a physical death, never through a proposed future turn.
  const order = room.current.physicalRankings ?? [];
  const terminalPlayerId = order[1];
  const explicit = room.current.eliminationRounds?.[terminalPlayerId];
  const deaths = (room.current.combatEvents ?? []).filter(row => row.lethal !== false && row.victimId === terminalPlayerId).map(row => row.gameRound);
  const throughRound = explicit ?? (deaths.length ? Math.min(...deaths) : null);
  if (throughRound == null) return null;
  for (const player of room.players) for (const metric of demoCoverageMetrics(room, player.id)) {
    const key = { playerId: player.id, metric, fromRound: 1, throughRound };
    if (has('kill.coverage', key)) continue;
    return plan('kill.coverage', key, { closed: true, complete: true, noTrigger: !simulatedTrigger(room, key) }, `${player.id}-${metric}-${throughRound}`);
  }
  return null;
}
