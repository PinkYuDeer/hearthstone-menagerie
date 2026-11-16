import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareAnimalRuntime } from '#server/engine/rules/kernel/activation-runtime.mjs';
import { whole } from '#server/engine/rules/kernel/windows.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { linkDeclarations } from '#server/engine/rules/kernel/declaration-inputs.mjs';
import { instanceIdFor } from '#server/engine/rules/kernel/grants.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import koi from '#server/engine/rules/animals/koi.mjs';
import koala from '#server/engine/rules/animals/koala.mjs';
import panda from '#server/engine/rules/animals/panda.mjs';
import viper from '#server/engine/rules/animals/viper.mjs';
import beetle from '#server/engine/rules/animals/dung-beetle.mjs';
import mouse from '#server/engine/rules/animals/mouse.mjs';
import duck from '#server/engine/rules/animals/mandarin-duck.mjs';

const scope = { roomId: 'room', roomRound: 1, attemptId: null, gameUuid: null };
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const known = (value, source = 'synthetic-physical') => ({ state: 'known', value, source, refs: [] });
const unknown = () => ({ state: 'unknown', value: null, source: 'synthetic-physical', refs: [] });
// Synthetic observations exercise runtime ownership, not the room's input writers.
function facts({ ranks = ids, death = 9, board = null } = {}) {
  const reader = { definitions: [{ kind: 'game.terminal' }],
    get(kind, key) {
      if (kind === 'placement.final') return known(ranks.indexOf(key.playerId) + 1);
      if (kind === 'game.terminal') return known(10);
      if (kind === 'eliminationRound') return known(death);
      if (kind === 'board.recruitStart') return board ?? unknown();
      return unknown();
    }, list() { return known([]); }, coverage() { return unknown(); },
    restrict(kinds) {
      return { ...reader, get(kind, key) {
        assert.ok(kinds.includes(kind), `undeclared fact read: ${kind}`);
        return reader.get(kind, key);
      } };
    }, withProjection() { return reader; } };
  return reader;
}
const activeDefinition = { key: 'synthetic', archetype: 'declaredScore', uses: [], params: {},
  interactions: {}, emit: () => ({ effects: [], needs: [] }) };
const passiveDefinition = { ...activeDefinition, archetype: 'passiveTrigger' };
function fixture(definition = activeDefinition, { origin = 'native', sourceUseId = null, subject = 'A' } = {}) {
  const input = { id: 'room', meta: { gameNumber: 1 }, current: { god: {}, records: {
    draft: createDraftRecords(), declarations: createDeclarationRecords(), facts: createFactRecords(),
    decisions: createDecisionRecords(), receipts: createReceiptRecords(), observations: createObservationRecords() } } },
    records = input.current.records;
  const instance = { instanceId: instanceIdFor(origin, 'A', definition.key), animalKey: definition.key,
    selectedAnimalKey: origin === 'copy' ? 'parrot' : definition.key,
    owner: 'A', subject, origin, sourceUseId, state: 'active', grantWindow: whole(), definition };
  const use = { id: 'original-use', playerId: subject, ownerId: 'A', actorType: 'player', animalKey: definition.key,
    kind: 'use', payload: {}, revision: 0, submittedPhase: 'during', submittedGameRound: 4,
    beforeBinding: false, withdrawal: { active: false } };
  const review = { id: use.id, status: 'approved', reviewAuthority: 'human', approvedAt: 'original-time', judgeUpdates: [] };
  records.declarations.uses.push(use); records.decisions.declarationReviews.push(review);
  const identity = { instanceId: instance.instanceId, useId: use.id, selectedAnimalKey: instance.selectedAnimalKey,
    animalKey: definition.key, ownerId: 'A', subjectId: subject, origin, grantUseId: sourceUseId };
  const link = { use, review, identity };
  const args = { instances: [instance], records, links: { links: [link], abilityReferences: [], diagnostics: [] }, facts: facts(),
    game: { scope, matchRound: 1, players: ids.map(id => ({ id })), baseScores: [9, 7, 6, 5, 4, 3, 2, 1], godId: 'GOD', binding: null },
    observations: { registrations: [], clock: known({ gameRound: 10, phase: 'complete' }), readTargetBoard: () => unknown() },
    runtimeState: { windows: [], interruptions: [], quarantinedUseIds: [], blockedUseIds: [] }, qualifiedCoverageReviews: [] };
  return { input, args, instance, use, review, identity, link };
}
function runtime(f) { return prepareAnimalRuntime(f.args); }
function emitted(f) {
  const compiled = runtime(f), activation = compiled.activations[0];
  assert.ok(activation);
  return { compiled, activation, result: activation.instance.definition.emit(activation, compiled.contextFor(activation)) };
}

test('canonical runtime links original S/J and six namespaces; contexts do not expose translated mirrors', () => {
  const f = fixture(), before = structuredClone(f.args.records), compiled = runtime(f), activation = compiled.activations[0];
  assert.equal(activation.use, f.use); assert.equal(activation.review, f.review); assert.equal(activation.identity, f.identity);
  const ctx = compiled.contextFor(activation);
  assert.equal(ctx.records, f.args.records); assert.equal(ctx.links, f.args.links);
  assert.equal(ctx.game, f.args.game); assert.equal(ctx.observations, f.args.observations);
  assert.equal(ctx.runtimeState, f.args.runtimeState); assert.equal(ctx.qualifiedCoverageReviews, f.args.qualifiedCoverageReviews);
  for (const name of ['declarations', 'decisions', 'locks', 'resolutions', 'provenance', 'binding', 'history'])
    assert.equal(Object.hasOwn(ctx, name), false, name);
  assert.deepEqual(f.args.records, before);
  assert.equal(Object.isFrozen(f.use), false); assert.equal(Object.isFrozen(f.review), false);
  assert.equal(Object.isFrozen(compiled.activations), true);
});

for (const [name, change] of [
  ['pending', f => { f.review.status = 'pending'; }],
  ['rejected', f => { f.review.status = 'rejected'; }],
  ['withdrawn', f => { f.use.withdrawal.active = true; }],
  ['interrupted J', f => { f.review.interruption = { consumesCharge: true }; }],
  ['duplicate original S id', f => { f.args.links.links.push({ ...f.link }); }],
  ['missing FK', f => { f.link.identity = null; }],
  ['unresolved FK', f => { f.identity.relationState = 'unknown'; }],
  ['foreign owner', f => { f.identity.ownerId = 'B'; }],
  ['foreign subject', f => { f.identity.subjectId = 'B'; }],
  ['foreign animal', f => { f.identity.animalKey = 'other'; }],
  ['foreign origin', f => { f.identity.origin = 'copy'; }],
  ['foreign grant', f => { f.identity.grantUseId = 'another-copy'; }],
  ['copy request, not effect use', f => { f.use.kind = 'copy'; }],
  ['runtime quarantine', f => { f.args.runtimeState.quarantinedUseIds.push(f.use.id); }],
  ['runtime interruption', f => { f.args.runtimeState.interruptions.push({ useId: f.use.id, consumesCharge: true }); }],
]) test(`canonical activation qualification retains original exclusion: ${name}`, () => {
  const f = fixture(); change(f); const before = structuredClone(f.args.records);
  assert.deepEqual(runtime(f).activations, []); assert.deepEqual(f.args.records, before);
});

test('qualification reads canonical J status only, not approval authority or old acceptance aliases', () => {
  const f = fixture(); delete f.review.reviewAuthority;
  f.review.autoAccepted = false; f.review.automatic = false;
  assert.equal(runtime(f).activations.length, 1);
  f.review.status = 'pending'; f.review.autoAccepted = true;
  assert.equal(runtime(f).activations.length, 0);
});

for (const count of [0, 1, 2]) test(`passive ${count} original J anchors produce one activation, never a fabricated S`, () => {
  const f = fixture(passiveDefinition);
  f.args.records.declarations.uses = []; f.args.links.links = [];
  f.args.records.decisions.declarationReviews = [];
  for (const id of ['old-b', 'old-a'].slice(0, count)) {
    f.args.links.abilityReferences.push({ ...f.identity, useId: id, legacyRequestId: id });
    f.args.records.decisions.declarationReviews.push({ id, status: 'approved', abilityRef: { animalKey: 'synthetic', playerId: 'A' } });
  }
  const before = structuredClone(f.args.records), compiled = runtime(f), activation = compiled.activations[0];
  assert.equal(compiled.activations.length, 1); assert.equal(activation.use, null);
  assert.equal(activation.source.useId, null);
  assert.equal(activation.source.legacyRequestId, count === 1 ? 'old-b' : null);
  const diagnostic = compiled.projectPlacement().diagnostics.find(row => row.code === 'ambiguous_passive_alias');
  assert.deepEqual(diagnostic?.candidateUseIds, count === 2 ? ['old-a', 'old-b'] : undefined);
  assert.deepEqual(f.args.records, before);
});

test('real original declaration links retain their S/J references through activation', () => {
  const f = fixture(koi);
  f.input.current.records.draft.picks.A = 'koi';
  f.args.links = linkDeclarations(f.input, [f.instance], { animals: [koi] });
  const activation = runtime(f).activations[0];
  assert.equal(activation.use, f.use); assert.equal(activation.review, f.review);
  assert.equal(activation.identity.instanceId, f.instance.instanceId);
});

test('Koi selects original S dice by original use/instance and preserves exact dice evidence', () => {
  const f = fixture(koi), roll = { id: 'roll', useId: f.use.id, authority: 'server', dice: [6, 6], rolledAt: 'original-time' };
  f.args.records.declarations.diceRolls.push(roll,
    { id: 'foreign', useId: 'other', authority: 'server', dice: [1, 1] });
  const before = structuredClone(f.args.records), { result } = emitted(f);
  assert.deepEqual(result.needs, []); assert.equal(result.effects.length, 1);
  assert.equal(result.effects[0].source.useId, f.use.id);
  assert.ok(result.effects[0].refs.some(ref => ref.identity?.id === 'roll'));
  assert.equal(result.effects[0].refs.some(ref => ref.identity?.id === 'foreign'), false);
  assert.deepEqual(f.args.records, before);
});

test('Koala reads exact original F input and does not promote wrong actor, scope, revision or instance', () => {
  const f = fixture(koala); f.use.payload = { gameRound: 4 };
  const row = { id: 'announcement', useId: f.use.id, instanceId: f.instance.instanceId, registrationId: 'released',
    actor: { id: 'J', role: 'judge' }, scope, basis: { gameRound: 4, revision: 0 },
    payload: { confirmed: true, subjectAlive: true, observedRound: 3, boundary: 'before_combat_3s' } };
  f.args.records.facts.abilityInputs.push(row);
  assert.equal(emitted(f).result.effects.length, 16);
  for (const changed of [{ actor: { role: 'player' } }, { scope: { ...scope, attemptId: 'other' } },
    { basis: { gameRound: 4, revision: 1 } }, { instanceId: 'other' }]) {
    f.args.records.facts.abilityInputs = [{ ...row, ...changed }];
    assert.deepEqual(emitted(f).result.effects, []);
  }
});

test('Dung Beetle takes God voter from game and five exact original F ballots, not a J audience mirror', () => {
  const f = fixture(beetle); f.use.payload = { tavernTier: 4 };
  for (const [kind, id] of [['god', 'GOD'], ...ids.slice(0, 4).map(id => ['player', id])])
    f.args.records.facts.abilityInputs.push({ id: `ballot-${id}`, useId: f.use.id, instanceId: f.instance.instanceId,
      registrationId: 'ballot', participant: { kind, id }, basis: { voterKind: kind, voterId: id }, scope, payload: { vote: true } });
  const before = structuredClone(f.args.records), { result } = emitted(f);
  assert.deepEqual(result.needs, []); assert.equal(result.effects.length, 2);
  assert.ok(result.effects[0].refs.some(ref => ref.identity?.recordId === 'ballot-GOD'));
  f.args.records.facts.abilityInputs[0].instanceId = 'foreign';
  assert.ok(emitted(f).result.needs.some(row => row.query.key.voterId === 'GOD'));
  f.args.records.facts.abilityInputs[0].instanceId = before.facts.abilityInputs[0].instanceId;
  assert.deepEqual(f.args.records, before);
});

test('Viper typed J proof overrides only original manual binding and does not read judge audit or restricted clock', () => {
  const f = fixture(viper); f.use.payload = { gameRound: 4, targetRank: 2 };
  f.review.payload = { targetId: 'C' };
  f.review.viperTargetProof = { lastRevision: { recordId: 'revision', binding: { gameRound: 4, targetRank: 2, targetId: 'C' } },
    explicitTargetHistory: true };
  Object.defineProperty(f.review, 'judgeUpdates', { get() { throw new Error('audit is not a proof reader'); }, enumerable: false, configurable: true });
  f.args.observations.registrations.push({ kind: 'viper', useId: f.use.id, scope, withdrawn: false,
    source: 'manual-registration', declarationDigest: 'stale-prior-declaration' });
  const compiled = runtime(f), activation = compiled.activations[0];
  const result = viper.resolve(activation, compiled.contextFor(activation));
  assert.equal(result.state, 'bound'); assert.equal(result.value.targetId, 'C');
  assert.equal(result.value.targetAuthority, 'human');
  assert.equal(result.value.refs.some(ref => ref.identity?.recordId === 'revision'), true);
  assert.equal(Object.hasOwn(f.use, 'useId'), false);
});

test('Panda consumes typed empty ruling and instance J ruling without audit or ctx.resolutions', () => {
  const f = fixture(panda);
  f.args.links.links = []; f.args.records.declarations.uses = [];
  const ref = { ...f.identity, useId: 'panda-anchor', legacyRequestId: 'panda-anchor' };
  f.args.links.abilityReferences.push(ref);
  const review = { id: 'panda-anchor', status: 'approved', abilityRef: { animalKey: 'panda', playerId: 'A' },
    payload: { overrides: [], simultaneousPlayerIds: [] }, pandaRulingProof: { recordId: 'ruling', kind: 'panda_adjudication' } };
  Object.defineProperty(review, 'judgeUpdates', { get() { throw new Error('audit is not a proof reader'); }, enumerable: false, configurable: true });
  f.args.records.decisions.declarationReviews = [review];
  let compiled = runtime(f), activation = compiled.activations[0], ctx = compiled.contextFor(activation);
  assert.equal(activation.use, null); assert.equal(activation.review, review);
  assert.equal(panda.execution.obligations(activation, ctx)[0].resolved, true);
  assert.ok(panda.emit(activation, ctx).effects.every(effect => effect.refs.some(ref => ref.identity?.recordId === 'ruling')));
  f.args.records.decisions.ruleHistory.push({ id: 'instance-ruling', kind: 'panda_adjudication', instanceId: f.instance.instanceId,
    actor: { id: 'J', role: 'judge' }, scope, overrides: [{ playerId: 'B', delta: -1 }], simultaneousPlayerIds: [] });
  compiled = runtime(f); activation = compiled.activations[0]; ctx = compiled.contextFor(activation);
  const effect = panda.emit(activation, ctx).effects.find(effect => effect.recipient === 'B');
  assert.equal(effect.delta, -1); assert.ok(effect.refs.some(ref => ref.identity?.recordId === 'instance-ruling'));
});

test('Mouse peer native priority retains approved/nonwithdrawn predicate even for an interrupted peer', () => {
  const f = fixture(mouse, { origin: 'copy', sourceUseId: 'copy-grant', subject: 'B' });
  f.use.payload = { targetId: 'C' };
  const native = { ...f.instance, instanceId: instanceIdFor('native', 'A', 'mouse'), owner: 'A', subject: 'A',
    origin: 'native', sourceUseId: null };
  const peerUse = { ...f.use, id: 'native-peer', playerId: 'A', ownerId: 'A' };
  f.args.instances.push(native);
  f.args.links.links.push({ use: peerUse, review: { id: peerUse.id, status: 'approved', interruption: { consumesCharge: true } },
    identity: { ...f.identity, instanceId: native.instanceId, useId: peerUse.id, subjectId: 'A', origin: 'native', grantUseId: null } });
  const { compiled, activation, result } = emitted(f);
  assert.equal(compiled.activations.length, 1);
  assert.equal(result.effects.length, 2); assert.equal(result.effects[0].kind, 'score');
  assert.equal(result.effects[1].kind, 'note'); assert.equal(result.effects[1].label.key, 'nativePriority');
  assert.equal(activation.use, f.use);
});

test('Duck peer binding sees approved/nonwithdrawn original links independently of current activation qualification', () => {
  const f = fixture(duck); f.use.payload = { targetId: 'B' };
  const other = { ...f.instance, instanceId: instanceIdFor('native', 'B', 'mandarin-duck'), owner: 'B', subject: 'B' };
  const peerUse = { ...f.use, id: 'peer', playerId: 'B', ownerId: 'B', payload: { targetId: 'C' } };
  f.args.instances.push(other);
  f.args.links.links.push({ use: peerUse, review: { id: peerUse.id, status: 'approved', interruption: { consumesCharge: true } },
    identity: { ...f.identity, instanceId: other.instanceId, useId: peerUse.id, ownerId: 'B', subjectId: 'B' } });
  const { compiled } = emitted(f);
  assert.equal(compiled.activations.length, 1);
  const before = structuredClone(f.args.records);
  compiled.projectPlacement();
  assert.deepEqual(f.args.records, before);
});

test('Panda required timing hook receives an actual activation, preserving native versus symbiosis algorithm', () => {
  const ranks = ids;
  assert.deepEqual(panda.records.requiredTimings(null, null, { input: { instance: { origin: 'symbiosis', subject: 'B' } },
    host: 'A', ranks, alive: new Set(ids), hasGodImmunity: false }), ranks.slice(1));
  assert.deepEqual(panda.records.requiredTimings(null, null, { input: { instance: { origin: 'native', subject: 'B' } },
    host: 'A', ranks, alive: new Set(ids), hasGodImmunity: true }), ['A']);
});

test('canonical input namespaces remain detached when caller supplies its immutable snapshot', () => {
  const f = fixture(), original = f.args.records;
  f.args.records = immutable(original);
  f.args.links = { links: [{ use: f.args.records.declarations.uses[0], review: f.args.records.decisions.declarationReviews[0], identity: f.identity }],
    abilityReferences: [], diagnostics: [] };
  const compiled = runtime(f), ctx = compiled.contextFor(compiled.activations[0]);
  assert.equal(compiled.activations[0].use, f.args.records.declarations.uses[0]);
  assert.notEqual(ctx.records, original); assert.throws(() => { ctx.records.declarations.uses[0].payload.changed = true; }, TypeError);
  assert.equal(Object.hasOwn(original.declarations.uses[0].payload, 'changed'), false);
});
