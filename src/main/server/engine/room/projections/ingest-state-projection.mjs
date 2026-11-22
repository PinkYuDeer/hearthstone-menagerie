/** @import { IngestProjection, IngestReviewCandidate } from '../records/rule-projection-types.js' */
import { automaticFactPool } from '#server/engine/rules/automatic-observations.mjs';
import { decisionRecords } from '#server/engine/rules/shared/decision-records.mjs';
import { factRecords } from '#server/engine/rules/shared/fact-records.mjs';
/** Private ingest diagnostics never choose targets, rewrite facts or alter scores.
 * Source: user agreement 2026-11-08, judge confirmation retains priority. */
import { createHash } from 'node:crypto';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { sameRuleFactScope } from '#server/engine/rules/facts/support/manual-facts.mjs';
import { readIngestFact, ingestObservationDigest } from '#server/engine/rules/shared/ingest-fact-readers.mjs';
import { roomScope, sameScope, integer, uniqueRefs, canonicalFactKey } from '#server/engine/rules/facts/support/common.mjs';
import recruitBoard from '#server/engine/rules/facts/board-recruit-start.mjs';
import coinCapFact from '#server/engine/rules/facts/coin-cap.mjs';

/** The automatic coin cap of each participant, for the viewer's own seat and the judge only. */
function coinCapStates(room) {
  return room.roster.players.filter(player => !player.managed && !['left', 'retired'].includes(player.membership)).flatMap(player => {
    const outcome = readIngestFact(room, coinCapFact, { playerId: player.id });
    if (!outcome) return [];
    const value = outcome.state === 'known' ? outcome.value : null;
    return [/** @satisfies {NonNullable<IngestProjection['coinCaps']>[number]} */ ({ playerId: player.id, coinCap: value?.coinCap ?? null, gameRound: value?.gameRound ?? null, final: value?.final === true,
      state: value ? value.final ? 'final' : 'observed' : outcome.reason === 'coin_cap_conflict' ? 'conflict' : 'pending_evidence',
      source: 'automatic' })];
  });
}

function completeBoard(room, observed) {
  const players = observed?.value?.players, ids = (room.roster.players ?? []).map(row => row.id);
  return observed?.state === 'known' && ids.length === 8 && new Set(ids).size === 8
    && Array.isArray(players) && players.length === ids.length
    && new Set(players.map(row => row.playerId)).size === ids.length
    && new Set(players.map(row => row.place)).size === ids.length
    && players.every(row => ids.includes(row.playerId) && integer(row.place, 1, 8)
      && integer(row.health, -1_000_000, 1_000_000));
}

const stable = value => JSON.stringify(canonicalFactKey(value));
const categoryFor = kind => ['kill', 'damage'].includes(kind) ? 'combat'
  : ['battle.result', 'board.combatStart'].includes(kind) ? 'battle'
    : ['placement.final', 'eliminationRound'].includes(kind) ? 'settlement' : kind === 'board.recruitStart' ? 'board' : 'rule';

function reviewCandidates(room, scope) {
  const pool = automaticFactPool(room);
  if (!sameScope(pool?.scope, scope)) return [];
  /** @type {IngestReviewCandidate[]} */
  const result = [];
  for (const automatic of pool.facts) {
    const fact = FACT_DEFINITIONS.find(row => row.kind === automatic.kind && row.automatic && row.manual);
    if (!fact || !['known', 'unknown', 'conflict'].includes(automatic.state)) continue;
    let key, value;
    try {
      key = fact.manual.validateKey(room, automatic.key);
      if (automatic.state === 'known') value = fact.manual.validate(room, { key, value: automatic.value }).value;
    } catch { continue; }
    const manual = [];
    for (const row of factRecords(room)?.entries ?? []) {
      if (row.kind !== fact.kind || row.status !== 'accepted' || !sameRuleFactScope(row.scope, scope)) continue;
      try {
        const validated = fact.manual.validate(room, { key: row.key, value: row.value });
        if (stable(validated.key) === stable(key)) manual.push({ id: row.id, version: row.version, value: validated.value });
      } catch { /* Invalid persisted evidence is not an adoptable judge observation. */ }
    }
    manual.sort((a, b) => stable(a).localeCompare(stable(b)));
    const different = automatic.state === 'known' && manual.some(row => stable(row.value) !== stable(value));
    if (automatic.state === 'known' && !different) continue;
    const automaticRefs = automatic.refs ?? [];
    const digest = createHash('sha256').update(stable({ scope, kind: fact.kind, key,
      automatic: { state: automatic.state, value: value ?? null, refs: uniqueRefs(automaticRefs) }, manual })).digest('hex');
    const retained = manual.length === 1 ? manual[0] : null;
    result.push({ id: `ingest-review-${digest}`, digest, category: categoryFor(fact.kind), kind: fact.kind, key, scope,
      snapshotDigest: pool.snapshotDigest, observationDigest: ingestObservationDigest(automatic), state: automatic.state,
      reason: different ? 'manual_and_automatic_values_differ' : automatic.reason ?? 'automatic_evidence_unresolved',
      ...(automatic.state === 'known' ? { currentValue: value } : {}),
      ...(retained ? { retainedValue: retained.value, manualFactId: retained.id, manualVersion: retained.version } : {}),
      canUseCurrent: automatic.state === 'known', canKeep: retained != null, automaticRefs,
      refs: uniqueRefs([...automaticRefs, ...manual.map(row => ({ kind: fact.kind, source: 'human', key,
        identity: { factId: row.id, version: row.version }, authority: 'human' }))]) });
  }
  return result.filter(candidate => !(decisionRecords(room)?.observationReviews?.ingestReviewDecisions ?? []).some(decision =>
    sameScope(decision.scope, scope) && decision.kind === candidate.kind && stable(decision.key) === stable(candidate.key)
      && decision.observationDigest === candidate.observationDigest
      && (decision.decision === 'withdraw' || decision.candidateDigest === candidate.digest)))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** @returns {IngestProjection} */
export function projectIngestStates(room, derivation) {
  const scope = roomScope(room);
  /** @type {IngestProjection['viperTargetConflicts']} */
  const viperTargetConflicts = [];
  if (!sameScope(derivation.game.scope, scope)) return immutable(/** @satisfies {IngestProjection} */ ({ viperTargetConflicts, ingestReviews: [] }));
  for (const { source, resolution: outcome } of derivation.resolvedActivations) {
    const activation = derivation.activations.find(row => row.instance.instanceId === source.instanceId && row.use?.id === source.useId);
    if (!activation?.instance.definition.registrations?.some(row => row.command === 'confirm_viper_target') || outcome.state !== 'bound') continue;
    const resolution = outcome.value;
    if (resolution?.targetAuthority !== 'human' || resolution.targetId == null
      || !integer(resolution.gameRound) || !integer(resolution.targetRank, 1, 8)) continue;
    const observed = readIngestFact(room, recruitBoard, { gameRound: resolution.gameRound });
    if (!completeBoard(room, observed)) continue;
    const target = observed.value.players.find(row => row.place === resolution.targetRank);
    if (!target || target.playerId === resolution.targetId) continue;
    viperTargetConflicts.push({ requestId: source.useId, hitIndex: 0,
      instanceId: source.instanceId, gameRound: resolution.gameRound, targetRank: resolution.targetRank,
      confirmedTargetId: resolution.targetId, observedTargetId: target.playerId, state: 'mismatch',
      reason: 'confirmed_target_differs_from_trusted_board', scope,
      snapshotDigest: automaticFactPool(room)?.snapshotDigest,
      refs: uniqueRefs([...(resolution.refs ?? []), ...(observed.refs ?? [])]) });
  }
  return immutable(/** @satisfies {IngestProjection} */ ({ viperTargetConflicts, ingestReviews: reviewCandidates(room, scope), coinCaps: coinCapStates(room) }));
}
