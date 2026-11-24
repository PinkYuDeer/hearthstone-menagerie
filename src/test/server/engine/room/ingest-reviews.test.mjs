import { INGEST_REVIEW_COMMANDS } from '#server/engine/room/commands/ingest-reviews.mjs';
import { automaticFactPool } from '#server/engine/rules/automatic-observations.mjs';
import { cloneObservationRoom } from '#server/engine/room/clone-observation-room.mjs';
import { resolvedObservationRoom } from '#test/server/support/observation-inputs.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { acceptIngestSnapshot } from '#server/ingest/integration/ingest-command-records.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { animalRoomCommands } from '#server/engine/room/commands/animal-commands.mjs';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { projectIngestStates } from '#server/engine/room/projections/ingest-state-projection.mjs';
import { projectRoom } from '#server/engine/room/projection.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { setup, room, at, ids, physicalFact, sessions } from '#test/server/engine/room/support/fixture.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

// Real source reducer → sealed snapshot → raw fact pool → real derivation's
// candidate projection. Only canonical room records are restored as test inputs.
function input({ manual = true, incomplete = false, combatPartial = false, sourceId = 'review-source', gameRound = 4 } = {}) {
  const value = room();
  const context = { gameUuid: 'review-game', gameType: 'friendly', localRole: 'player', localPlayerId: 1,
    perspectiveOwner: 1, intervalId: 'review-interval' };
  const reducer = createSourceReducer({ captureId: sourceId, sourceContext: context, verify: true });
  const order = ['C', 'A', 'B', 'D', 'E', 'F', 'G', 'H'];
  reducer.applyBatch([{ seq: 1, kind: 'player_snapshot', gameRound, phase: 'recruit', visibility: 'public',
    observedAt: at, evidence: { eventId: 'physical-board' }, payload: { boundary: 'round_start', quality: 'observed_partial',
      players: order.map((id, index) => ({ playerId: ids.indexOf(id) + 1, placement: index + 1,
        ...(incomplete && index === 0 ? {} : { health: 30 }) })) } }, ...(combatPartial ? [{ seq: 2,
    kind: 'combat_result', gameRound: 4, phase: 'combat', visibility: 'public', observedAt: at,
    evidence: { eventId: 'partial-combat' }, payload: { localPlayerId: 1, opponentPlayerId: 4, outcome: 'loss',
      healthLost: 8, armorLost: 2, damageApplied: 10, attackValue: 100, damageCap: 15,
      lethal: false, issues: [], quality: 'observed', source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' } } }] : [])]);
  const snapshot = createRuleSnapshot({ context: { roomId: value.id, roomRound: stored(value).game,
    attemptId: null, gameUuid: 'review-game', revision: 0,
    players: stored(value).players.map(player => ({ ...player, accountId: player.id === 'A' ? 'account' : `account:${player.id}` })),
    bindings: { [sourceId]: Object.fromEntries(ids.map((id, index) => [index + 1, id])) } },
  sources: [{ sourceId, accountId: 'account', summary: structuredClone(reducer.getSummary()) }] });
  const observationRepository = createObservationRepository(), observationSources = observationRepository.begin();
  const admitted = acceptIngestSnapshot(value, snapshot, { at, id: () => 'review-admission', observationSources });
  for (const [path, content] of Object.entries(admitted.patch)) {
    const keys = path.split('.'), leaf = keys.pop(); let target = value;
    for (const key of keys) target = target[key] ??= {};
    target[leaf] = content;
  }
  observationSources.commit();
  if (manual) physicalFact(value, 'board.recruitStart', { gameRound: 4 }, {
    players: ids.map((playerId, index) => ({ playerId, place: index + 1, health: 30 })),
  }, 'manual-board');
  return { value, observationRepository };
}
function fixture(options) {
  const { value, observationRepository } = input(options);
  return setup([...INGEST_REVIEW_COMMANDS, ...animalRoomCommands(productionRuleSet())], { observationRepository, project(value, derivation) {
    const patch = projectRoom(value, derivation);
    patch['current.ruleProjection'] = { ...patch['current.ruleProjection'], ...projectIngestStates(value, derivation) };
    return patch;
  } }, value);
}
const current = f => f.engine.getPrivateRoom('room');
const candidate = f => stored(current(f)).live.ruleProjection.ingestReviews.find(row => row.kind === 'board.recruitStart');
const body = (row, decision = 'use_current', operationId = 'review-operation-0000001') => ({ reviewId: row.id,
  evidenceDigest: row.digest, decision, note: '核对同一封印的真实原榜', operationId });
function unchanged(f, action, status = 409) {
  const before = f.engine.serialize(), calls = f.calls.length;
  assert.throws(action, { status }); assert.deepEqual(f.engine.serialize(), before); assert.equal(f.calls.length, calls);
}

test('ingest review use_current: complete source board → schema-validated human revision, original source/history retained, exact replay derives once', () => {
  const f = fixture(), row = candidate(f), original = structuredClone(stored(current(f)).facts.entries[0]);
  assert.equal(row.canUseCurrent, true); assert.equal(row.manualFactId, original.id);
  const payload = body(row), before = f.calls.length;
  f.act('review_ingest_lion', payload);
  const value = current(f), record = stored(value).facts.entries[0], decision = stored(value).decisions.observationReviews.ingestReviewDecisions[0];
  assert.equal(f.calls.length - before, 1); assert.equal(record.id, original.id); assert.equal(record.version, 2);
  assert.equal(record.authority, 'human'); assert.equal(record.value.players.find(player => player.place === 2).playerId, 'A');
  assert.equal(original.value.players.find(player => player.place === 2).playerId, 'B');
  assert.equal(decision.snapshotDigest, automaticFactPool(value).snapshotDigest);
  assert.equal(decision.candidateDigest, row.digest); assert.equal(decision.actor.role, 'judge');
  assert.equal(row.category, 'board'); assert.equal(decision.category, 'board');
  assert.equal(decision.type, 'review_ingest_lion');
  assert.deepEqual(automaticFactPool(value).facts.find(item => item.kind === row.kind).refs, row.automaticRefs);
  const saved = f.engine.serialize(); f.act('review_ingest_lion', payload);
  assert.deepEqual(f.engine.serialize(), saved); assert.equal(f.calls.length - before, 1);
});

test('ingest review keep: explicit current human observation → no value/version rewrite or fake conclusion; review provenance is appended', () => {
  const f = fixture(), row = candidate(f), original = structuredClone(stored(current(f)).facts.entries);
  f.act('review_ingest_lion', body(row, 'keep'));
  const value = current(f);
  assert.deepEqual(stored(value).facts.entries, original); assert.deepEqual(stored(value).receipts.ruleFactOperations ?? [], []);
  assert.equal(createRoomFacts(value).get('board.recruitStart', { gameRound: 4 }).value.players.find(player => player.place === 2).playerId, 'B');
  assert.equal(stored(value).decisions.observationReviews.ingestReviewDecisions[0].decision, 'keep');
  assert.equal(stored(value).decisions.ruleHistory[0].candidateDigest, row.digest);
  assert.deepEqual(stored(value).receipts.declarationReceipts, []); assert.deepEqual(stored(value).receipts.executionConfirmations ?? [], []);
});

test('ingest review withdraw: current manual observation is retired with history; no-manual rejection records a scoped raw-source tombstone', () => {
  const f = fixture(), row = candidate(f);
  f.act('review_ingest_lion', body(row, 'withdraw'));
  assert.equal(stored(current(f)).facts.entries[0].status, 'withdrawn');
  assert.equal(stored(current(f)).facts.entries[0].version, 2);
  assert.equal(stored(current(f)).decisions.observationReviews.ingestReviewDecisions[0].factId, 'manual-board');
  const withdrawn = createRoomFacts(current(f)).get('board.recruitStart', { gameRound: 4 });
  assert.equal(withdrawn.state, 'unknown'); assert.equal(withdrawn.reason, 'automatic_observation_withdrawn');
  const saved = f.engine.serialize(); f.engine.restore(saved);
  assert.equal(createRoomFacts(current(f)).get('board.recruitStart', { gameRound: 4 }).state, 'unknown');
  const g = fixture({ manual: false, incomplete: true }), pending = candidate(g);
  g.act('review_ingest_lion', body(pending, 'withdraw'));
  assert.deepEqual(stored(current(g)).facts.entries, []);
  const decision = stored(current(g)).decisions.observationReviews.ingestReviewDecisions[0];
  assert.deepEqual(decision.scope, pending.scope); assert.deepEqual(decision.key, { gameRound: 4 });
  assert.equal(decision.kind, 'board.recruitStart'); assert.equal(decision.decision, 'withdraw');
  assert.equal(Object.hasOwn(decision, 'value'), false);
});

test('ingest review unknown source: no complete current observation → use_current/keep reject atomically, no invented zero or manual fact', () => {
  const f = fixture({ manual: false, incomplete: true }), row = candidate(f);
  assert.equal(row.state, 'unknown'); assert.equal(row.canUseCurrent, false);
  unchanged(f, () => f.act('review_ingest_lion', body(row)), 409);
  unchanged(f, () => f.act('review_ingest_lion', body(row, 'keep')), 409);
  assert.deepEqual(stored(current(f)).facts.entries, []);
});

test('ingest review stale candidate: digest/id/coordinate/source/scope changes → rejection preserves original manual evidence', () => {
  const f = fixture(), row = candidate(f);
  unchanged(f, () => f.act('review_ingest_lion', { ...body(row), evidenceDigest: '0'.repeat(64) }));
  unchanged(f, () => f.act('review_ingest_lion', { ...body(row), reviewId: 'old-candidate' }));
  const command = animalRoomCommands(productionRuleSet()).find(item => item.type === 'review_ingest_lion');
  const previous = current(f), payload = { type: command.type, revision: stored(previous).revision, ...body(row) };
  const ctx = { actor: { role: 'judge' }, projection: stored(previous).live.ruleProjection };
  const scopeChanged = cloneObservationRoom(previous);
  stored(scopeChanged).observations.scope.gameUuid = 'old-game';
  const sourceChanged = input({ sourceId: 'replaced-review-source' });
  const manualChanged = cloneObservationRoom(previous); stored(manualChanged).facts.entries[0].version++;
  const coordinateChanged = input({ gameRound: 5 });
  for (const changed of [scopeChanged, resolvedObservationRoom(sourceChanged.value, sourceChanged.observationRepository),
    manualChanged, resolvedObservationRoom(coordinateChanged.value, coordinateChanged.observationRepository)])
    assert.throws(() => command.validate(changed, payload, ctx), { status: 409 });
});

test('withdrawn coordinate survives an unrelated sealed turn update; a genuine new source event for that coordinate can be reviewed again', () => {
  const value = room();
  physicalFact(value, 'board.recruitStart', { gameRound: 4 }, {
    players: ids.map((playerId, index) => ({ playerId, place: index + 1, health: 30 })),
  }, 'manual-board');
  const engine = new RoomEngine({ sessions: sessions(), rooms: { room: value } });
  const raw = () => engine.getPrivateRoom('room');
  function seal({ unrelated = false, replaced = false } = {}) {
    const sourceId = 'stable-source', context = { gameUuid: 'review-game', gameType: 'friendly', localRole: 'player',
      localPlayerId: 1, perspectiveOwner: 1, intervalId: 'stable-interval' };
    const reducer = createSourceReducer({ captureId: sourceId, sourceContext: context, verify: true });
    const board = (seq, gameRound, health = 30) => ({ seq, kind: 'player_snapshot', gameRound, phase: 'recruit', visibility: 'public',
      observedAt: at, evidence: { eventId: `stable-event-${seq}` }, payload: { boundary: 'round_start', quality: 'observed_partial',
        players: ['C', 'A', 'B', 'D', 'E', 'F', 'G', 'H'].map((id, index) => ({
          playerId: ids.indexOf(id) + 1, placement: index + 1, health })) } });
    reducer.applyBatch([board(1, 4), ...(unrelated ? [board(2, 5)] : []), ...(replaced ? [board(3, 4, 29)] : [])]);
    return createRuleSnapshot({ context: { roomId: 'room', roomRound: 1, gameUuid: 'review-game', revision: stored(raw()).revision,
      attemptId: null, players: stored(raw()).players.map(player => ({ ...player, accountId: player.id === 'A' ? 'account' : `account:${player.id}` })),
      bindings: { [sourceId]: Object.fromEntries(ids.map((id, index) => [index + 1, id])) } },
    sources: [{ sourceId, accountId: 'account', summary: structuredClone(reducer.getSummary()) }] });
  }
  engine.reconcileRules('room', seal());
  const candidate = stored(raw()).live.ruleProjection.ingestReviews.find(row => row.kind === 'board.recruitStart' && row.key.gameRound === 4);
  engine.action('room', 'judge', { type: 'review_ingest_lion', revision: engine.roomRevision('room'), ...body(candidate, 'withdraw') });
  assert.equal(createRoomFacts(raw()).get('board.recruitStart', { gameRound: 4 }).reason, 'automatic_observation_withdrawn');
  const decisions = structuredClone(stored(raw()).decisions.observationReviews.ingestReviewDecisions);
  engine.reconcileRules('room', seal({ unrelated: true }));
  const held = createRoomFacts(raw()).get('board.recruitStart', { gameRound: 4 });
  assert.equal(held.state, 'unknown'); assert.equal(held.reason, 'automatic_observation_withdrawn');
  assert.deepEqual(stored(raw()).decisions.observationReviews.ingestReviewDecisions, decisions);
  assert.equal(stored(raw()).live.ruleProjection.ingestReviews.some(row => row.kind === 'board.recruitStart' && row.key.gameRound === 4), false);
  engine.reconcileRules('room', seal({ unrelated: true, replaced: true }));
  const updated = createRoomFacts(raw()).get('board.recruitStart', { gameRound: 4 });
  assert.notEqual(updated.reason, 'automatic_observation_withdrawn');
  assert.ok(stored(raw()).live.ruleProjection.ingestReviews.some(row => row.kind === 'board.recruitStart' && row.key.gameRound === 4));
});

test('ingest review HTTP-shaped actions: judge-only, exact digest convention and boolean decision fields; clients cannot forge fact/source/receipt fields', () => {
  const f = fixture(), row = candidate(f);
  unchanged(f, () => f.act('review_ingest_lion', body(row), 'player-A'), 403);
  for (const extra of [{ value: { players: [] } }, { role: 'judge' }, { source: 'ingest_auto' }, { approved: true },
    { digest: row.digest }, { executionConfirmed: true }, { capabilities: ['ingest'] }])
    unchanged(f, () => f.act('review_ingest_lion', { ...body(row), ...extra }), 400);
  for (const type of ['review_ingest_rule', 'review_ingest_combat', 'review_ingest_battle', 'review_ingest_settlement', 'review_ingest_combat_evidence']) {
    const digestKey = type === 'review_ingest_combat_evidence' ? 'evidenceDigest' : 'digest';
    const payload = { reviewId: row.id, [digestKey]: row.digest, note: '错分类',
      ...(['review_ingest_combat', 'review_ingest_battle'].includes(type) ? { approved: true } : { decision: 'use_current' }) };
    unchanged(f, () => f.act(type, payload), 409);
  }
  // The structured combat_evidence sender reviews the same physical combat
  // category as the boolean combat sender, never a made-up fact kind.
  for (const type of ['review_ingest_combat', 'review_ingest_combat_evidence']) {
    const g = fixture({ manual: false, combatPartial: true });
    const row = stored(current(g)).live.ruleProjection.ingestReviews.find(item => item.category === 'combat');
    assert.ok(row); assert.notEqual(row.state, 'known');
    const payload = { reviewId: row.id, note: '明确撤回未闭合原证',
      ...(type === 'review_ingest_combat' ? { digest: row.digest, approved: false }
        : { evidenceDigest: row.digest, decision: 'withdraw' }) };
    g.act(type, payload);
    const decision = stored(current(g)).decisions.observationReviews.ingestReviewDecisions[0];
    assert.equal(decision.decision, 'withdraw'); assert.equal(decision.kind, row.kind);
    assert.equal(decision.candidateDigest, row.digest); assert.deepEqual(stored(current(g)).facts.entries, []);
  }
});
