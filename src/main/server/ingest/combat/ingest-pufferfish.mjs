import { effectiveCombatEvents } from "./ingest-combat-state.mjs";
import { pufferfishDeathEvents, pufferfishExplosions } from "#server/engine/skills.mjs";
import { combatAccepted as accepted, combatScope, combatHash as hash } from "./ingest-combat-common.mjs";

const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;

/** Display cache only. Rule authority is the sealed accepted-fact ledger plus
 * an authorized source-local causal proof, never this mutable latest table. */
export function ingestLeaderboardSnapshot(formal, fact, rosterIds) {
  const value = fact.value, players = value?.players;
  if (fact.kind !== 'leaderboard.snapshot' || fact.type === 'review' || !integer(fact.gameRound, 1, 100)
    || !Array.isArray(players) || players.length !== 8 || rosterIds.length !== 8
    || new Set(players.map(row => row.playerId)).size !== 8 || new Set(players.map(row => row.place)).size !== 8
    || players.some(row => !rosterIds.includes(row.playerId) || !integer(row.place, 1, 8) || !integer(row.health, -1_000_000, 1_000_000))) return;
  const key = value.boundary === 'lethal_combat' && rosterIds.includes(value.victimPlayerId)
    ? `${fact.gameRound}:${value.victimPlayerId}` : value.boundary === 'round_start' && value.phase === 'recruit' ? fact.gameRound : null;
  if (key != null) (formal.leaderboards ??= {})[key] = { phase: value.phase, boundary: value.boundary,
    players: players.toSorted((a, b) => a.place - b.place).map(row => ({ ...row })) };
}

export const pufferfishOwnsRankings = room => !!room.current?.pufferfishPreRankings;

export function pufferfishUploadRequired(room) {
  if (!room.current?.pufferfishPreRankings || !['playing', 'postgame', 'settlement'].includes(room.phase)) return true;
  const blast = pufferfishExplosions(room).at(-1);
  return !blast || room.current.rankings.length !== 8 || new Set(room.current.rankings.filter(Boolean)).size !== 8
    || ['ingestCombatReviews', 'ingestRuleReviews', 'ingestSettlementReviews', 'ingestLionReviews'].some(key =>
      (room.current[key] ?? []).some(item => item.status === 'pending'));
}

function survivorOrder(room, blast) {
  const facts = room.current.ingestSettlementLedger?.acceptedFacts ?? {}, scope = combatScope(room);
  const rows = blast.protectedPlayerIds.map(playerId => {
    const placement = facts.placements?.[playerId] ?? null, death = facts.eliminations?.[playerId] ?? null;
    return { playerId, placement, death, rank: accepted(placement, scope, value => integer(value, 1, 8)) ? placement.value : null };
  });
  const dead = rows.filter(row => row.rank > 1 && accepted(row.death, scope, value => integer(value, blast.event.gameRound, 100)));
  const remaining = rows.filter(row => !dead.includes(row));
  const valid = remaining.length <= 1 && new Set(dead.map(row => row.rank)).size === dead.length
    && !rows.some(row => row.placement?.status === 'conflict' || row.placement?.dispute || row.death?.status === 'conflict' || row.death?.dispute);
  const order = valid ? [...remaining, ...dead.toSorted((a, b) => a.rank - b.rank)].map(row => row.playerId) : null;
  return { value: order ? { placements: order.map((playerId, index) => ({ playerId, rank: index + 1 })) } : null,
    digest: hash({ scope, trigger: blast.event.ingestPufferfishTrigger?.evidenceDigest ?? blast.event.id,
      protectedPlayerIds: blast.protectedPlayerIds, rows }) };
}

function settleSurvivors(engine, id, blast) {
  const room = () => engine.rooms[id], apply = payload => engine.applyCompanionAction(id, payload);
  const data = room().current.ingestSettlementLedger;
  if (!data || blast.protectedPlayerIds.length < 2) return;
  const key = 'puffer:survivors', saved = data.registrations[key] ??= { key, requirement: 'final_placements' };
  const candidate = survivorOrder(room(), blast);
  Object.assign(saved, { currentDigest: candidate.digest, currentValue: candidate.value });
  if (saved.manual || saved.withdrawn) return;
  const human = blast.protectedPlayerIds.some(playerId => data.ownership.placements[playerId]?.authority === 'human');
  const changed = saved.appliedDigest && saved.appliedDigest !== candidate.digest;
  if (changed || human) {
    saved.retainedValue ??= structuredClone(saved.appliedValue ?? { placements: blast.protectedPlayerIds.flatMap(playerId => {
      const rank = room().current.rankings.indexOf(playerId) + 1; return rank ? [{ playerId, rank }] : [];
    }) });
    if (changed) for (const value of saved.appliedValue?.placements ?? []) {
      if (data.ownership.placements[value.playerId]?.authority === 'ingest_auto'
        && room().current.rankings[value.rank - 1] === value.playerId) apply({ type: 'rank', rank: value.rank, playerId: null });
    }
    const list = room().current.ingestSettlementReviews ??= [];
    for (const review of list) if (review.key === key && review.status === 'pending' && review.digest !== candidate.digest) review.status = 'superseded';
    if (!list.some(review => review.key === key && review.digest === candidate.digest && review.status === 'pending'))
      list.push({ id: `settlement-${hash([key, candidate.digest, list.length]).slice(0, 24)}`, key,
        requirement: 'final_placements', status: 'pending', digest: candidate.digest,
        reason: '河豚幸存者的真实相对名次已更正或由人工登记，请复核', currentValue: candidate.value,
        canUseCurrent: !!candidate.value, canKeep: !!saved.retainedValue?.placements?.length });
    return;
  }
  if (!candidate.value) return;
  for (const value of candidate.value.placements.toReversed()) {
    if (room().current.rankings[value.rank - 1] !== value.playerId) apply({ type: 'rank', ...value });
    data.ownership.placements[value.playerId] = { authority: 'ingest_auto', value: value.rank };
    data.ownership.slots[value.rank] = { authority: 'ingest_auto', value: value.playerId };
  }
  Object.assign(saved, { automatic: true, appliedValue: candidate.value, appliedDigest: candidate.digest });
}

/** Reuse the domain's immunity, reflection and ranking actions. An actual kill
 * remains a real kill while a missing/corrected trigger proof suspends its blast. */
export function settleIngestPufferfish(engine, room) {
  if (room.workflowVersion !== 2 || !['playing', 'postgame'].includes(room.phase) || !room.formalCompanion) return;
  for (const candidate of effectiveCombatEvents(engine.roomState(room.id) ?? room)) {
    const current = engine.roomState(room.id) ?? room;
    if (!candidate.ingestPufferfishTrigger || !pufferfishDeathEvents(current).some(event => event.id === candidate.id)) continue;
    if (!current.current.pufferfishPreRankings) engine.applyCompanionAction(room.id, { type: 'record_pufferfish_order',
      rankings: candidate.ingestPufferfishTrigger.players.map(player => player.playerId), gameRound: candidate.gameRound });
  }
  const current = engine.roomState(room.id) ?? room, blast = pufferfishExplosions(current).at(-1);
  if (current.current.pufferfishPreRankings && blast) settleSurvivors(engine, room.id, blast);
}
