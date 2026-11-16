import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { compileSuppression, suppressedRounds, filterRoundObservations, assertDeclarationAllowed, isUseSpent }
  from '#server/engine/rules/kernel/suppression.mjs';
import { interruptionPatch } from '#server/engine/room/commands/suppression.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { constraint } from '#server/engine/rules/kernel/effects.mjs';
import { createInteractions } from '#server/engine/rules/interactions/registry.mjs';
import { applyReflection } from '#server/engine/rules/interactions/reflection.mjs';
import { applyImmunity } from '#server/engine/rules/interactions/immunity.mjs';
import { whole, at } from '#server/engine/rules/kernel/windows.mjs';
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { score, need } from '#server/engine/rules/kernel/effects.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { createProductionFacts } from '#test/server/engine/rules/kit/production-facts.mjs';
import { projectSkillNotices } from '#server/engine/rules/adapters/notice-projection.mjs';
import { projectExecutionStates } from '#server/engine/rules/adapters/execution-state-projection.mjs';
import { recordObligationReceipt } from '#server/engine/rules/kernel/obligations.mjs';

// These first tests are pure suppression algorithms, not authored room/fact records.
const scope = { roomId: 'suppression-test', roomRound: 2, attemptId: 'attempt', gameUuid: 'game' };
const clock = gameRound => ({ state: 'known', value: { gameRound, phase: 'recruit' }, refs: [] });
const use = (id, subjectId, fields = {}) => ({
  use: { id, submittedPhase: 'during', submittedGameRound: 4, withdrawal: { active: false },
    ...Object.fromEntries(['submittedPhase', 'submittedGameRound'].filter(key => Object.hasOwn(fields, key)).map(key => [key, fields[key]])) },
  review: { id, status: 'approved' },
  identity: { instanceId: `native:${subjectId}:${id}`, subjectId, origin: fields.origin ?? 'native' },
  effectiveRound: Object.hasOwn(fields, 'effectiveRound') ? fields.effectiveRound : 5,
});
function activation(id, subject, origin = 'native', intercept = null) {
  return { instance: { instanceId: `${origin}:${subject}:${id}`, animalKey: 'synthetic', selectedAnimalKey: 'synthetic',
    owner: subject, subject, origin, grantWindow: whole(), definition: intercept ? { intercept } : {} },
  use: { id }, source: { useId: id }, window: whole() };
}
function candidate(id, sourceId, targetId, gameRound, acceptedOrder = 1) {
  return { scope, acceptedOrder, effect: constraint(activation(id, sourceId), 'suppression', targetId,
    'ability.roundSuppression', { round: gameRound }) };
}
function interactionsFor(layers = []) {
  const activations = layers.map(({ slot, targetId, subjectId = targetId }) => activation(`${slot}-${subjectId}`, subjectId,
    'native', { slot, target: () => targetId, apply: slot === 'reflection' ? applyReflection : applyImmunity }));
  for (const row of activations) row.instance.definition.params = { nonScoreReward: 0.5 };
  const interactions = createInteractions({ activations, constraints: [{ rule: 'ability.roundSuppression', onReflect: {} }],
    contextFor: () => ({ players: ['A', 'B', 'C', 'D'].map(id => ({ id })) }) });
  return effect => interactions.apply(effect);
}
const compile = ({ uses = [], ...input } = {}) => compileSuppression({ scope,
  links: { links: uses.map(({ effectiveRound: _round, ...link }) => link), abilityReferences: [], diagnostics: [] },
  effectiveRounds: new Map(uses.map(link => [link.use.id, link.effectiveRound])), candidates: [], clock: clock(5),
  applyInteractions: interactionsFor(), ...input });

test('round suppression uses actual reflection/immunity outcomes and does not mutate candidate inputs', () => {
  const candidates = [candidate('mute-A', 'A', 'B', 5)], before = structuredClone(candidates);
  const reflected = compile({ candidates, applyInteractions: interactionsFor([{ slot: 'reflection', targetId: 'B' }]) });
  assert.deepEqual(reflected.windows.map(row => [row.targetId, row.gameRound]), [['A', 5]]);
  assert.equal(reflected.windows[0].effect.source.useId, 'mute-A');
  const immune = compile({ candidates, applyInteractions: interactionsFor([{ slot: 'immunity', targetId: 'B' }]) });
  assert.deepEqual(immune.windows, []);
  const reflectedImmune = compile({ candidates, applyInteractions: interactionsFor([
    { slot: 'reflection', targetId: 'B' }, { slot: 'immunity', targetId: 'A' },
  ]) });
  assert.deepEqual(reflectedImmune.windows, []);
  assert.deepEqual(candidates, before);
});

test('same-round sources resolve in accepted order, with no retrospective cancellation of already effective sources', () => {
  const first = candidate('first', 'A', 'B', 5, 1), second = candidate('second', 'B', 'A', 5, 2);
  const result = compile({ candidates: [second, first], uses: [use('first', 'A'), use('second', 'B')] });
  assert.deepEqual(result.windows.map(row => row.sourceUseId), ['first']);
  assert.deepEqual(result.interruptions.map(row => row.useId), ['second']);
  const reversed = compile({ candidates: [candidate('first', 'A', 'B', 5, 2), candidate('second', 'B', 'A', 5, 1)],
    uses: [use('first', 'A'), use('second', 'B')] });
  assert.deepEqual(reversed.windows.map(row => row.sourceUseId), ['second']);
  assert.deepEqual(reversed.interruptions.map(row => row.useId), ['first']);
});

test('unknown/conflicted clocks or foreign scopes never guess an effective round or a cancellation record', () => {
  for (const state of ['unknown', 'conflict']) {
    const result = compile({ candidates: [candidate('clocked', 'A', 'B', 5)], uses: [use('pending', 'B')],
      clock: { state, value: null, refs: [] } });
    assert.deepEqual(result.windows, []); assert.deepEqual(result.interruptions, []);
    assert.equal(result.needs[0].state, state);
  }
  const future = compile({ candidates: [candidate('future', 'A', 'B', 6)] });
  assert.deepEqual(future.windows, []);
  const foreign = { ...candidate('foreign', 'A', 'B', 5), scope: { ...scope, attemptId: 'other' } };
  assert.deepEqual(compile({ candidates: [foreign] }).windows, []);
});

test('only during native/copy uses and per-round observations are suppressed; pre/post and independent God remain intact', () => {
  const result = compile({ candidates: [candidate('mute', 'A', 'B', 5)], uses: [
    use('native', 'B'), use('copied', 'B', { origin: 'copy' }), use('god', 'B', { origin: 'symbiosis' }),
    use('pre', 'B', { submittedPhase: 'pre' }), use('post', 'B', { submittedPhase: 'post' }),
    use('expired', 'B', { effectiveRound: 4 }), use('later', 'B', { submittedGameRound: 6, effectiveRound: 7 }),
  ] });
  assert.deepEqual(result.interruptions.map(row => row.useId).sort(), ['copied', 'native']);
  assert.deepEqual([...suppressedRounds({ windows: result.windows, subjectId: 'B', origin: 'copy', scope })], [5]);
  assert.deepEqual([...suppressedRounds({ windows: result.windows, subjectId: 'B', origin: 'symbiosis', scope })], []);
  const observations = [{ gameRound: 5, damage: 20 }, { gameRound: 6, damage: 20 }];
  const filtered = filterRoundObservations(observations, { windows: result.windows, subjectId: 'B', origin: 'native', scope,
    roundOf: row => row.gameRound });
  assert.equal(filtered[0], observations[1], 'a later eligible observation remains available before a once-per-game choice');
  assert.deepEqual(observations.map(row => row.gameRound), [5, 6]);
  assert.throws(() => assertDeclarationAllowed({ windows: result.windows, subjectId: 'B', actorType: 'player',
    stage: 'during', kind: 'use', declarationRound: 5, scope }), { status: 409 });
  for (const fields of [{ stage: 'pre' }, { stage: 'post' }, { actorType: 'god' }, { kind: 'copy' }]) {
    assert.doesNotThrow(() => assertDeclarationAllowed({ windows: result.windows, subjectId: 'B', actorType: 'player',
      stage: 'during', kind: 'use', declarationRound: 5, scope, ...fields }));
  }
});

test('explicit cancellation input records immutable interruption audit, does not refund any of three spent uses', () => {
  const declarations = [1, 2, 3].map(index => submittedUse({ id: `use-${index}`, playerId: 'A', animalKey: 'cat', payload: { gameRound: 4 } }));
  const reviews = declarations.map(({ id }) => ({ id, status: 'approved', reviewAuthority: 'human' }));
  const room = { current: { records: { declarations: { ...createDeclarationRecords(), uses: declarations },
    decisions: { ...createDecisionRecords(), declarationReviews: reviews } } } };
  const before = structuredClone(room.current.records);
  const interruptions = reviews.map(row => ({ useId: row.id, sourceUseId: 'source', sourceInstanceId: 'source-instance',
    targetId: 'B', gameRound: 5, scope, consumesCharge: true }));
  const patch = interruptionPatch({ reviews, cancellations: interruptions, at: '2026-11-13T01:00:00.000Z',
    id: () => 'audit', actor: { id: 'judge', role: 'judge' } });
  const updated = patch['current.records.decisions.declarationReviews'];
  room.current.records.decisions.declarationReviews = updated;
  const links = updated.map(review => ({ use: declarations.find(use => use.id === review.id), review }));
  assert.equal(links.filter(link => isUseSpent(link)).length, 3);
  assert.equal(links.map(link => ({ ...link, review: { ...link.review, status: 'rejected' } })).filter(link => isUseSpent(link)).length, 3);
  assert.equal(links.map(link => ({ ...link, use: { ...link.use, withdrawal: { active: true } } })).filter(link => isUseSpent(link)).length, 3);
  assert.deepEqual(room.current.records.declarations.uses.map(row => row.payload), before.declarations.uses.map(row => row.payload));
  assert.deepEqual(reviews, before.decisions.declarationReviews);
  assert.deepEqual(interruptionPatch({ reviews: updated, cancellations: interruptions,
    at: 'later', id: () => 'another', actor: { id: 'judge', role: 'judge' } })['current.records.decisions.declarationReviews'], updated);
});

const policies = { targeting: 'notDirected', immunity: 'none', reflection: 'none', armor: 'none',
  copy: 'allowed', symbiosis: 'window' };
const declaration = { stages: ['during'], charges: 3, acceptance: 'judge',
  targets: { count: 0, allowSelf: false, directed: false }, crossGame: { noRepeatTarget: false },
  schema: { type: 'object', additionalProperties: false, properties: { targetId: { type: 'string' },
    gameRound: { type: 'integer' }, effectiveRound: { type: 'integer' } } } };
// A released synthetic contract belongs only to this tiny test rule set; no global registry is changed.
const synthetic = patch => defineAnimal({ key: 'synthetic', archetype: 'passiveTrigger', status: 'released',
  params: {}, paramsSchema: { type: 'object', additionalProperties: false }, uses: [], interactions: policies,
  ...(patch.declare ? { resolve: () => ({ state: 'bound', value: null }), execution: { mode: 'none' } } : {}),
  present: { catalogKey: 'synthetic', formKey: patch.declare ? 'synthetic' : null, texts: {} }, ...patch });
const suppressionSource = synthetic({ key: 'electric-eel', archetype: 'timedCommand',
  declare: { ...declaration, targets: { ...declaration.targets, count: 1 } },
  uses: ['game.clock'], suppression: { rule: 'ability.suppressed' }, window: activation => at(activation.use.payload.effectiveRound),
  constraints: [{ rule: 'ability.suppressed', onReflect: { redirect: 'source' }, compliance: {
    fact: 'game.clock', check: () => 'satisfied' }, exceptions: [], params: {},
  penalty: { requirement: 'suppressed', delta: -3 }, notice: 'suppressed' }],
  emit: activation => ({ effects: [constraint(activation, 'suppress', activation.use.payload.targetId,
    'ability.suppressed', { round: activation.window.from })], needs: [] }) });
function suppressedScenario(definitions = []) {
  const rules = createRuleSet([suppressionSource, ...definitions], { facts: FACT_DEFINITIONS });
  const s = scenario({ ruleSet: rules }).players().rankings(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'])
    .record('game.clock', {}, { gameRound: 4, phase: 'combat' }, { id: 'clock' })
    .pick('A', 'electric-eel').request('A', { targetId: 'B', gameRound: 4, effectiveRound: 5 },
      { id: 'suppress', stage: 'during' });
  return { s, rules, evaluate: () => runPipeline(s.build(rules)) };
}

test('pipeline suppression delays resolution, emitted needs, execution work and scores until the actual clock boundary', () => {
  const calls = [];
  const delayed = synthetic({ ...suppressionSource, resolve: () => { calls.push('resolve'); return { state: 'bound' }; },
    emit: activation => { calls.push('emit'); return { effects: suppressionSource.emit(activation).effects,
      needs: [need(activation, { state: 'unknown', source: 'synthetic', reason: 'target_evidence' }, { kind: 'game.clock' })] }; } });
  const rules = createRuleSet([delayed], { facts: FACT_DEFINITIONS });
  const f = suppressedScenario(), s = f.s;
  s.revise('clock', {}, { gameRound: 4, phase: 'combat' });
  let result = runPipeline(s.build(rules));
  assert.deepEqual(calls, []); assert.deepEqual(result.effects, []); assert.deepEqual(result.needs, []);
  assert.deepEqual(result.obligations, []); assert.equal(result.settlement.preview[0].skillScore, 0);
  s.revise('clock', {}, { gameRound: 5, phase: 'combat' });
  result = runPipeline(s.build(rules));
  assert.deepEqual(calls, ['resolve', 'emit']); assert.equal(result.suppression.windows.length, 1);
  assert.ok(result.needs.some(row => row.reason === 'target_evidence'));
});

test('declaration forecasts preserve target notification without real effects or execution proof', () => {
  const forecast = synthetic({ ...suppressionSource, suppression: { rule: 'ability.suppressed', announce: 'declaration' },
    execution: { mode: 'notification', audience: 'affected', rules: ['ability.suppressed'], notice: { targets: 'actual' } } });
  const rules = createRuleSet([forecast], { facts: FACT_DEFINITIONS }), f = suppressedScenario();
  f.s.revise('clock', {}, { gameRound: 4, phase: 'combat' });
  let result = runPipeline(f.s.build(rules));
  assert.equal(result.suppression.announcements.length, 1);
  assert.deepEqual(result.effects, []); assert.deepEqual(result.suppression.windows, []);
  assert.deepEqual(result.suppression.interruptions, []);
  assert.deepEqual(result.obligations.map(row => row.kind).sort(), ['acknowledge', 'notify']);
  assert.equal(result.executionGroups[0].completed, false);
  const notify = result.obligations.find(row => row.kind === 'notify');
  const args = f.s.build(rules), projection = { ...args, ...result };
  const notices = projectSkillNotices(f.s.productRoom(), projection, { isJudge: true });
  assert.equal(notices[0].forecast, true); assert.deepEqual(notices[0].targetIds, ['B']);
  projection.obligationState = recordObligationReceipt(result.obligationState, { id: 'notified', kind: 'notify',
    key: notify.key, digest: notify.digest, generation: result.obligationState[notify.key].generation,
    at: 'now', actorId: 'system', actorRole: 'system' });
  const state = projectExecutionStates(f.s.productRoom(), projection, { notices }).suppress;
  assert.equal(state.executionStatus, 'awaiting_execution'); assert.equal(state.executionConfirmed, false);
  f.s.revise('clock', {}, { gameRound: 5, phase: 'combat' });
  result = runPipeline({ ...f.s.build(rules), recordedObligations: projection.obligationState });
  assert.equal(result.obligations.find(row => row.kind === 'notify').digest, notify.digest);
  assert.equal(result.obligationState[notify.key].state, 'completed');
  assert.equal(result.suppression.windows.length, 1);
});

test('pipeline interruption hides a pending activation, retaining immutable audit and spent uses', () => {
  let resolveCalls = 0, emitCalls = 0;
  const grant = synthetic({ key: 'fox', archetype: 'timedCommand', declare: declaration,
    window: activation => at(activation.use.payload.effectiveRound),
    resolve: () => { resolveCalls++; return { state: 'bound', value: null }; },
    emit: activation => { emitCalls++; return { effects: [score(activation, 'leak', 'B', 10)], needs: [] }; } });
  const f = suppressedScenario([grant]);
  f.s.pick('B', 'fox').request('B', { gameRound: 4, effectiveRound: 6 }, { id: 'blocked', stage: 'during' })
    .revise('clock', {}, { gameRound: 5, phase: 'recruit' });
  const before = f.s.productRoom(), result = runPipeline(f.s.build(f.rules));
  assert.equal(result.suppression.interruptions[0].useId, 'blocked');
  assert.deepEqual([resolveCalls, emitCalls], [0, 0]);
  assert.equal(result.effects.some(effect => effect.source.subjectId === 'B'), false);
  assert.ok(isUseSpent({ use: result.records.declarations.uses.find(row => row.id === 'blocked'),
    review: result.records.decisions.declarationReviews.find(row => row.id === 'blocked') }, result.runtimeState));
  assert.deepEqual(f.s.productRoom(), before);
});

test('missing declaration timing quarantines rather than guesses a cancellation; known past and later windows remain intact', () => {
  const result = compile({ candidates: [candidate('source', 'A', 'B', 5)], uses: [
    use('missing', 'B', { submittedGameRound: undefined }), use('past', 'B', { submittedGameRound: undefined, effectiveRound: 4 }),
    use('future', 'B', { submittedGameRound: 6, effectiveRound: undefined }),
  ] });
  assert.deepEqual(result.interruptions, []); assert.deepEqual(result.quarantinedUseIds, ['missing']);
  assert.equal(result.needs[0].query.kind, 'declaration.round');
  assert.ok(result.needs[0].key); assert.deepEqual(result.needs[0].audience, ['judge']);
  assert.deepEqual(result.needs[0].blocks, ['settlement->committed']);
});

test('round-filtered facts skip suppressed observations before first-choice selection, split coverage and preserve unrelated facts', () => {
  const target = synthetic({ key: 'dog', uses: ['damage'], suppression: { observations: [{ kind: 'damage', subjectField: 'playerId' }] },
    emit: (activation, ctx) => {
      const hits = ctx.facts.list('damage', whole(), { playerId: activation.instance.subject });
      const proof = ctx.facts.coverage('damage', { from: 4, until: 6, rounds: null, boundaries: null }, { playerId: activation.instance.subject });
      return { effects: hits.state === 'known' && hits.value.length ? [score(activation, 'first', activation.instance.subject, 1,
        { round: hits.value[0].gameRound })] : [], needs: proof.state === 'known' ? [] : [need(activation, proof, { kind: 'damage' })] };
    } });
  const f = suppressedScenario([target]);
  f.s.pick('B', 'dog').revise('clock', {}, { gameRound: 6, phase: 'recruit' });
  for (const gameRound of [5, 6]) f.s.record('damage', { playerId: 'B', gameRound, occurrence: 1 },
    { killerId: 'C', damage: 10, outcome: 'loss' }, { id: `hit-${gameRound}` });
  assert.throws(() => f.s.record('damage', { playerId: 'B', gameRound: 5, occurrence: 1 },
    { killerId: 'C', damage: 11, outcome: 'loss' }), { status: 409 });
  for (const gameRound of [4, 6]) f.s.record('kill.coverage',
    { playerId: 'B', metric: 'damage', fromRound: gameRound, throughRound: gameRound },
    { closed: true, complete: true, noTrigger: false }, { id: `coverage-${gameRound}` });
  const result = f.evaluate();
  assert.equal(result.needs.length, 0);
  assert.deepEqual(result.effects.filter(effect => effect.source.subjectId === 'B').map(effect => effect.round), [6]);
  const physical = createProductionFacts(f.s.productRoom());
  assert.deepEqual(physical.observe('damage', whole(), { playerId: 'B' }).value.map(row => row.gameRound), [5, 6]);
  assert.equal(physical.get('damage', { playerId: 'B', gameRound: 5, occurrence: 1 }).value.damage, 10);
});

test('derived first-choice facts see filtered physical observations without rewriting physical facts', () => {
  const s = scenario().players(['A', 'B', 'C']).rankings(['A', 'B', 'C'])
    .record('game.terminal', { kind: 'rules' }, { gameRound: 9 })
    .record('kill', { victimId: 'C', gameRound: 5 }, { killerId: 'A', lethal: true, alivePlayerIds: ['A', 'B'] })
    .record('kill', { victimId: 'B', gameRound: 6 }, { killerId: 'A', lethal: true, alivePlayerIds: ['A'] });
  const room = s.productRoom();
  const physical = createRoomFacts(room), filtered = physical.restrict(['kill.first', 'kill', 'placement.final'], {
    subjectId: 'A', grantWindow: whole(), suppression: { subjectId: 'A', rounds: [5], observations: [{ kind: 'kill', subjectField: 'killerId' }] } });
  const first = filtered.observe('kill.first', whole(), { playerId: 'A' });
  assert.equal(first.state, 'known'); assert.equal(first.value[0].gameRound, 6);
  assert.deepEqual(physical.observe('kill', whole()).value.map(row => row.gameRound), [5, 6]);
  assert.equal(filtered.get('placement.final', { playerId: 'A' }).value, 1);
});

test('stored interruption is excluded by score adapter and record review projection without deleting declaration history', () => {
  const target = synthetic({ key: 'fox', archetype: 'timedCommand', declare: declaration,
    window: activation => at(activation.use.payload.effectiveRound),
    emit: activation => ({ effects: [score(activation, 'leak', 'B', 2)], needs: [] }) });
  const f = suppressedScenario([target]);
  f.s.pick('B', 'fox').request('B', { gameRound: 4, effectiveRound: 5 }, { id: 'interrupted', stage: 'during' })
    .revise('clock', {}, { gameRound: 5, phase: 'recruit' });
  const room = structuredClone(f.s.clone({ judges: [{ id: 'J', name: 'Judge' }] }).productRoom());
  room.players = room.players.map((player, index) => ({ ...player, seat: index + 1, active: true,
    sessionToken: `player-${player.id}` }));
  let auditId = 0;
  const engine = new RoomEngine({ rooms: { [room.id]: room }, sessions: {
    judge: { token: 'judge', id: 'J', name: 'Judge', role: 'judge' },
    'player-B': { token: 'player-B', id: 'B', name: 'B', role: 'player' },
  } }, { ruleSet: f.rules, id: () => `interruption-audit-${++auditId}`, now: () => f.s.at });
  const command = { type: 'confirm_ability_interruptions', useIds: ['interrupted'],
    revision: engine.getPrivateRoom(room.id).revision, operationId: 'confirm-interruption-audit-01' };
  assert.throws(() => engine.action(room.id, 'player-B', command), { status: 403 });
  engine.action(room.id, 'judge', command);
  const interruption = engine.storedRoom(room.id).current.records.decisions.declarationReviews.find(row => row.id === 'interrupted').interruption;
  assert.equal(interruption.consumesCharge, true);
  assert.equal(interruption.sourceUseId, 'suppress');
  assert.equal(interruption.audit.actor.role, 'judge');
  engine.action(room.id, 'judge', { type: 'resolve_skill', requestId: 'suppress', approved: false,
    revision: engine.getPrivateRoom(room.id).revision, operationId: 'withdraw-suppression-source-01' });
  const stored = engine.storedRoom(room.id), result = deriveScores(f.rules, stored);
  assert.deepEqual(result.activations, []);
  assert.equal(result.records.declarations.uses.filter(row => row.id === 'interrupted').length, 1);
  assert.deepEqual(result.effects, []);
  assert.equal(result.obligations.some(row => row.useId === 'interrupted'), false);
  assert.deepEqual(stored.current.records.decisions.declarationReviews.find(row => row.id === 'interrupted').interruption, interruption);
});
