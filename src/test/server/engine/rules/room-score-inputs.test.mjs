import { observationInputRoom, authorAutomaticField, resolvedObservationRoom } from '#test/server/support/observation-inputs.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import { compileSourceInputs } from '#server/engine/room/records/source-inputs.mjs';
import { acceptCompanionObservation } from '#server/ingest/integration/ingest-companion-observation.mjs';
import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { setReportCases } from '#test/server/support/fact-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { derive, deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { prepareAnimalRuntime } from '#server/engine/rules/kernel/activation-runtime.mjs';
import { instanceIdFor } from '#server/engine/rules/kernel/grants.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
import { symbiosisEntryAlivePlayerIds } from '#server/engine/rules/adapters/symbiosis-entry.mjs';
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';
import { contentHash } from '#server/ingest/service/store.mjs';

// Hand-authored persisted inputs exercise the production graph/runtime. No
// test adapter merges S/J/F/Q into the retired activation/resolution shape.
const at = '2026-11-03T12:00:00.000Z';
const use = (animalKey, input = {}, review = {}, execution = null) => {
  const declaration = { id: 'use', animalKey, playerId: 'A', ownerId: input.ownerId ?? input.playerId ?? 'A',
    actorType: 'player', kind: 'use', payload: {}, submittedAt: at, submittedPhase: 'pre', origin: 'human', revision: 0, withdrawal: { active: false }, ...input };
  return { declaration, review: { id: declaration.id, status: 'approved', reviewAuthority: 'human', ...review }, execution: execution ? { id: declaration.id, ...execution } : null };
};
const anchor = (animalKey, input = {}, review = {}, execution = null) => ({ declaration: null, review: {
  id: input.id ?? 'use', status: 'approved', reviewAuthority: 'human', abilityRef: { playerId: input.playerId ?? 'A',
    ownerId: input.ownerId ?? input.playerId ?? 'A', actorType: input.actorType ?? 'player', animalKey }, ...review },
  execution: execution ? { id: input.id ?? 'use', ...execution } : null });
const room = (submissions = [], { picks = { A: 'mouse' }, abilitySelections = {}, godAnimalKey = null, facts = {}, decisionInputs = {}, automatic = {}, ...current } = {}, { formal = {}, meta = {}, ...extra } = {}, repository) => {
  const value = { id: 'room',  meta: { phase: 'playing', gameNumber: 1, baseScores: [9, 7, 6, 5], ...meta },
    roster: { god: { id: 'G' } }, players: ['A', 'B', 'C', 'D'].map(id => ({ id })), games: [],
    current: { records: { decisions: { ...createDecisionRecords(), ...decisionInputs, declarationReviews: submissions.map(row => row.review) }, draft: { ...createDraftRecords({ rulesVersion: '1013' }), picks, abilitySelections, godAnimalKey },
      declarations: { ...createDeclarationRecords(), uses: submissions.flatMap(row => row.declaration ? [row.declaration] : []) }, facts: { ...createFactRecords(), ...facts },
      receipts: { ...createReceiptRecords(), declarationReceipts: submissions.flatMap(row => row.execution ? [row.execution] : []) } }, ...current }, ...extra };
  return observationInputRoom(value, { scope: { roomId: value.id, roomRound: value.meta.gameNumber, attemptId: null, gameUuid: formal.gameUuid ?? null }, automatic, formal }, repository);
};
const scope = { roomId: 'room', roomRound: 1, attemptId: null, gameUuid: null };
const ledger = registrations => ({ scope, registrations, ownership: { eliminations: {} } });
const hashHit = hit => createHash('sha256').update(JSON.stringify({ gameRound: hit.gameRound, targetRank: hit.targetRank })).digest('hex');
const copy = (id, animalKey, input = {}, review = {}) => use('parrot', { id, playerId: 'B', kind: 'copy', payload: { copiedAnimalKey: animalKey, targetId: 'A' }, ...input }, review);
const frozen = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(frozen); Object.freeze(value); }
  return value;
};
const runtime = (value, ruleSet = RULE_SET) => prepareAnimalRuntime({ ...derive(ruleSet, value), constraints: ruleSet.constraints });
function resolveViper(value) {
  const prepared = runtime(value), activation = prepared.activations.find(row => row.instance.animalKey === 'viper');
  assert.ok(activation, 'accepted original viper declaration must activate');
  return activation.instance.definition.resolve(activation, prepared.contextFor(activation));
}
function emitPanda(value) {
  const prepared = runtime(value), activation = prepared.activations.find(row => row.instance.animalKey === 'panda');
  assert.ok(activation);
  prepared.projectPlacement();
  return activation.instance.definition.emit(activation, prepared.contextFor(activation));
}
const selectionInputDefinitions = () => {
  const definition = (key, extra = {}) => ({ key, status: 'released', archetype: 'declaredScore', uses: [], emit() { return { effects: [], needs: [] }; },
    interactions: { copy: 'allowed' }, declare: { schema: { type: 'object', properties: { targetId: { type: 'string' } } } }, ...extra });
  return [definition('elephant', { selection: { excludeSelf: true } }), definition('deer'),
    definition('parrot', { copyProvider: true, interactions: { copy: 'forbidden' }, grants({ choice, state, copies }) {
      return copies.map(copy => ({ animalKey: copy.animalKey, owner: choice.owner, subject: choice.subject,
        origin: choice.origin === 'symbiosis' ? 'symbiosis' : 'copy', state: copy.current ? state : 'revoked', grantWindow: choice.window, sourceUseId: copy.useId }));
    } })];
};
const selectedForm = chosenAnimalKey => ({ animalKey: 'elephant', status: 'confirmed', options: ['deer', 'parrot'], chosenAnimalKey });

test('selection score identity: explicit actual form/grant and original selection provenance survive in production activation', () => {
  const ruleSet = { ...RULE_SET, animals: selectionInputDefinitions() };
  const directRoom = room([use('elephant', { payload: { targetId: 'C' } })], { picks: { A: 'elephant' }, abilitySelections: { A: selectedForm('deer') } });
  const before = structuredClone(directRoom), graph = derive(ruleSet, directRoom), direct = runtime(directRoom, ruleSet).activations[0];
  assert.equal(graph.links.links[0].identity.selectedAnimalKey, 'elephant');
  assert.equal(direct.source.animalKey, 'deer');
  assert.equal(direct.source.origin, 'native');
  assert.equal(direct.instance.instanceId, 'native:A:deer');
  assert.deepEqual(directRoom, before);
  const grant = use('elephant', { id: 'selected-copy', kind: 'copy', payload: { targetId: 'B', copiedAnimalKey: 'deer' } });
  const copied = use('elephant', { id: 'selected-use', sourceUseId: 'selected-copy', payload: { targetId: 'C' } });
  const input = room([grant, copied], { picks: { A: 'elephant', B: 'elephant' }, abilitySelections: { A: selectedForm('parrot'), B: selectedForm('deer') } });
  const identity = derive(ruleSet, input).links.links.find(row => row.use.id === 'selected-use').identity;
  assert.equal(identity.selectedAnimalKey, 'elephant');
  assert.equal(identity.animalKey, 'deer');
  assert.equal(identity.origin, 'copy');
  assert.equal(identity.grantUseId, 'selected-copy');
  assert.equal(runtime(input, ruleSet).activations.find(row => row.use?.id === 'selected-use').instance.instanceId, 'copy:A:deer');
  assert.deepEqual(derive(ruleSet, input).links.diagnostics, []);
});

test('selection score identity: pending/omitted form stays inactive; small sets never fill missing definitions', () => {
  const animals = selectionInputDefinitions(), input = room([use('elephant')], { picks: { A: 'elephant' }, abilitySelections: { A: { ...selectedForm('deer'), status: 'pending' } } });
  assert.deepEqual(runtime(input, { ...RULE_SET, animals }).activations, []);
  assert.ok(derive({ ...RULE_SET, animals }, input).links.diagnostics.some(row => row.code === 'invalid_use_identity'));
  input.current.records.draft.abilitySelections.A.status = 'confirmed';
  const missing = derive({ ...RULE_SET, animals: [animals[0]] }, input);
  assert.deepEqual(runtime(input, { ...RULE_SET, animals: [animals[0]] }).activations, []);
  assert.equal(missing.links.links[0].identity, null);
  assert.deepEqual(missing.links.abilityReferences, []);
});

test('architecture §5: explicit roster/base scores → detached immutable production game context without invented defaults', () => {
  const input = frozen(room([], {}, { meta: { baseScores: [8, 7, 6, 5] } })), before = structuredClone(input), result = derive(RULE_SET, input).game;
  assert.deepEqual(result.scope, scope);
  assert.equal(result.matchRound, 1);
  assert.deepEqual(result.players, input.players);
  assert.deepEqual(result.baseScores, [8, 7, 6, 5]);
  assert.notEqual(result.baseScores, input.meta.baseScores);
  assert.throws(() => result.baseScores.push(0), TypeError);
  assert.throws(() => { result.players[0].id = 'other'; }, TypeError);
  assert.deepEqual(input, before);
  assert.deepEqual(derive(RULE_SET, input).links, derive(RULE_SET, input).links);
  const missing = room(); delete missing.meta.baseScores;
  assert.equal(derive(RULE_SET, missing).game.baseScores, undefined);
  assert.throws(() => deriveScores(RULE_SET, missing), { name: 'TypeError', message: 'Placement score table must contain one finite score per player' });
});

test('architecture §5 passive without synthetic S → use and legacy alias stay null', () => {
  const input = room([], { picks: { A: 'elephant' } }), active = runtime(input).activations;
  assert.equal(active.length, 1);
  assert.equal(active[0].use, null);
  assert.equal(active[0].source.useId, null);
  assert.equal(active[0].source.legacyRequestId, null);
  assert.deepEqual(derive(RULE_SET, input).links.links, []);
  assert.deepEqual(input.current.records.receipts.declarationReceipts, []);
});

test('architecture §5 passiveTrigger metadata, not a hard-coded animal key, controls use-free activation', () => {
  const ruleSet = { ...RULE_SET, animals: [{ key: 'cat', archetype: 'passiveTrigger', uses: [],
    interactions: { copy: 'allowed' }, emit() { return { effects: [], needs: [] }; } }] };
  const active = runtime(room([], { picks: { A: 'cat' } }), ruleSet).activations;
  assert.equal(active.length, 1);
  assert.equal(active[0].use, null);
  assert.equal(active[0].source.useId, null);
});

test('facts-contract F8: only a unique real passive J alias is retained while S stays null', () => {
  const first = anchor('elephant', { id: 'passive' }, {}, { replies: [{ id: 'receipt', role: 'judge', actorId: 'G', body: 'registered observation' }] });
  const input = room([first], { picks: { A: 'elephant' } }), graph = derive(RULE_SET, input), active = runtime(input).activations[0];
  assert.equal(graph.links.abilityReferences[0].useId, 'passive');
  assert.equal(active.source.legacyRequestId, 'passive');
  assert.equal(active.source.useId, null);
  assert.equal(active.use, null);
  assert.deepEqual(graph.records.receipts.declarationReceipts[0].replies, first.execution.replies);
  const ambiguous = runtime(room([first, { declaration: null, review: { ...first.review, id: 'duplicate' } }], { picks: { A: 'elephant' } }));
  assert.equal(ambiguous.activations[0].source.legacyRequestId, null);
  assert.equal(ambiguous.projectPlacement().diagnostics.some(row => row.code === 'ambiguous_passive_alias'), true);
});

test('facts-contract activation: null FK → native S never joins unrelated native/God copy grants', () => {
  const native = use('mouse', { id: 'native', payload: { targetId: 'C' } }), grant = copy('copy-grant', 'mouse');
  const copied = use('parrot', { id: 'copied', playerId: 'B', sourceUseId: 'copy-grant', payload: { copiedAnimalKey: 'mouse', targetId: 'D' } });
  const godGrant = copy('god-grant', 'mouse', { actorType: 'god', ownerId: 'G', playerId: 'A' });
  const godUse = use('parrot', { id: 'god-use', actorType: 'god', ownerId: 'G', playerId: 'A', sourceUseId: 'god-grant', payload: { copiedAnimalKey: 'mouse', targetId: 'B' } });
  const input = room([native, grant, copied, godGrant, godUse], { picks: { A: 'mouse', B: 'parrot' }, godAnimalKey: 'parrot',
    decisionInputs: { godBinding: { playerId: 'A', gameRound: 8 } }, god: { effectStartRound: 9 } });
  const active = runtime(input).activations;
  assert.deepEqual(active.map(({ source }) => [source.origin, source.useId, source.grantUseId]), [['native', 'native', null], ['copy', 'copied', 'copy-grant'], ['symbiosis', 'god-use', 'god-grant']]);
  assert.equal(active[2].source.ownerId, 'G');
  assert.equal(active[2].source.subjectId, 'A');
  assert.equal(active[2].source.selectedAnimalKey, 'parrot');
  assert.equal(active[2].source.animalKey, 'mouse');
  assert.equal(active.every(({ source }) => source.useId !== source.grantUseId), true);
});

test('facts-contract activation: granting same animal again cannot revive an old grant declaration', () => {
  const old = copy('old-grant', 'mouse', {}, { status: 'rejected' }), current = copy('new-grant', 'mouse');
  const oldUse = use('parrot', { id: 'old-use', playerId: 'B', sourceUseId: 'old-grant', payload: { copiedAnimalKey: 'mouse', targetId: 'C' } });
  const newUse = { declaration: { ...oldUse.declaration, id: 'new-use', sourceUseId: 'new-grant' }, review: { ...oldUse.review, id: 'new-use' } };
  const input = room([old, oldUse, current, newUse], { picks: { B: 'parrot' } }), graph = derive(RULE_SET, input);
  assert.deepEqual(runtime(input).activations.map(row => row.use.id), ['new-use']);
  assert.equal(graph.links.links.find(row => row.use.id === 'old-use').identity.grantUseId, 'old-grant');
  assert.equal(graph.links.links.find(row => row.use.id === 'new-use').identity.grantUseId, 'new-grant');
});

test('facts-contract activation: missing explicit copy FK → unknown identity, never guessed grant', () => {
  const copied = use('parrot', { id: 'copied-use', playerId: 'B', payload: { copiedAnimalKey: 'mouse', targetId: 'C' } });
  const input = room([copy('first', 'mouse'), copy('second', 'mouse'), copied], { picks: { B: 'parrot' } }), graph = derive(RULE_SET, input);
  assert.deepEqual(runtime(input).activations, []);
  assert.deepEqual(graph.links.diagnostics.find(row => row.code === 'missing_copy_grant').candidateUseIds, []);
  const identity = graph.links.links.find(row => row.use.id === 'copied-use').identity;
  assert.equal(identity.relationState, 'unknown');
  assert.equal(identity.grantUseId, null);
});

test('facts-contract activation: exact FK selects accepted grant independently of rejected history/J ordering', () => {
  const old = copy('rejected-grant', 'mouse', {}, { status: 'rejected' }), current = copy('accepted-grant', 'mouse');
  const copied = use('parrot', { id: 'copied-use', playerId: 'B', sourceUseId: 'accepted-grant', payload: { copiedAnimalKey: 'mouse', targetId: 'C' } });
  const input = room([old, current, copied], { picks: { B: 'parrot' } }), before = structuredClone(input), result = runtime(input).activations;
  assert.deepEqual(derive(RULE_SET, input).links.diagnostics, []);
  assert.equal(result.length, 1);
  assert.equal(result[0].source.grantUseId, 'accepted-grant');
  assert.equal(result[0].use.id, 'copied-use');
  assert.deepEqual(input, before);
  const reordered = observationInputRoom(structuredClone(input), { scope });
  reordered.current.records.decisions.declarationReviews = [current.review, old.review, copied.review];
  assert.deepEqual(runtime(reordered).activations, result);
  assert.deepEqual(derive(RULE_SET, reordered).links.diagnostics, derive(RULE_SET, input).links.diagnostics);
  assert.deepEqual(derive(RULE_SET, reordered).links.links.find(row => row.use.id === 'copied-use').identity, result[0].identity);
});

test('facts-contract activation: pending/rejected/withdrawn S → no active score use, all originals retained', () => {
  const pending = { declaration: use('mouse', { id: 'pending' }).declaration, review: { id: 'pending', status: 'pending' } };
  const skills = [pending, use('mouse', { id: 'rejected' }, { status: 'rejected' }), use('mouse', { id: 'withdrawn', withdrawal: { active: true, at } }), use('mouse', { id: 'history', withdrawal: { active: true } }, { judgeUpdates: [{ kind: 'withdrawal' }] })];
  const input = room(skills);
  assert.deepEqual(runtime(input).activations, []);
  assert.deepEqual(derive(RULE_SET, input).links.links.map(row => row.use.id), skills.map(row => row.declaration.id));
});

test('facts-contract activation: duplicate persisted use IDs → diagnostics and no arbitrary activation', () => {
  const input = room([use('mouse'), use('mouse')]);
  assert.deepEqual(runtime(input).activations, []);
  assert.equal(derive(RULE_SET, input).links.diagnostics.every(row => row.code === 'ambiguous_use_id'), true);
});

// Explicit accepted physical facts make panda ruling assertions observable in
// actual Emit, rather than retaining a test-only panda-resolution mirror.
const pandaFacts = { physicalPlacements: ['B', 'A', 'C', 'D'], eliminationRounds: { A: 12, C: 11, D: 10 },
  settlementOwnership: { scope, placements: { B: { authority: 'human', value: 1 }, A: { authority: 'human', value: 2 }, C: { authority: 'human', value: 3 }, D: { authority: 'human', value: 4 } }, slots: {},
    eliminations: { A: { authority: 'human', value: 12 }, C: { authority: 'human', value: 11 }, D: { authority: 'human', value: 10 } } } };

test('facts-contract F6 panda: explicit empty ruling beats stale payload; withdrawal retires simultaneous ownership', () => {
  const panda = anchor('panda', {}, { payload: { overrides: [{ playerId: 'B', delta: 1 }] } }), saved = { initialized: true, manualOverrides: [], manualSimultaneous: ['C'] };
  const input = room([panda], { picks: { A: 'panda' }, facts: pandaFacts, automatic: { ingestSettlementLedger: ledger({ 'panda:use': saved }) } });
  const result = emitPanda(input);
  assert.equal(result.effects.find(row => row.recipient === 'B').delta, -1);
  const simultaneous = result.effects.find(row => row.recipient === 'C');
  assert.equal(simultaneous.kind, 'note');
  assert.equal(simultaneous.label.key, 'simultaneous');
  assert.deepEqual(simultaneous.refs, [{ kind: 'panda.ruling', source: 'human', visibility: 'judge', identity: { recordId: 'panda:use' }, key: { instanceId: 'native:A:panda' } }]);
  saved.withdrawn = true;
  authorAutomaticField(input, 'ingestSettlementLedger', ledger({ 'panda:use': saved }), scope);
  assert.equal(derive(RULE_SET, input).observations.registrations[0].sourceWithdrawal, 'withdrawn');
  const withdrawn = emitPanda(input).effects.find(row => row.recipient === 'C');
  assert.equal(withdrawn.kind, 'score');
  assert.equal(withdrawn.delta, 1);
});

test('facts-contract F6 panda: latest canonical human proof wins before ledger refresh, including explicit clear', () => {
  for (const kind of ['panda_adjudication', 'request_revision']) for (const payload of [{ overrides: [{ playerId: 'B', delta: -1 }] }, { simultaneousPlayerIds: [] }]) {
    const panda = anchor('panda', {}, { payload, pandaRulingProof: { recordId: 'current-human' }, judgeUpdates: [{ id: 'current-human', kind, payload }] });
    const input = room([panda], { picks: { A: 'panda' }, facts: pandaFacts, automatic: { ingestSettlementLedger: ledger({ 'panda:use': { initialized: true, manualOverrides: [{ playerId: 'B', delta: 1 }], manualSimultaneous: ['C'] } }) } });
    const effects = emitPanda(input).effects;
    assert.equal(effects.find(row => row.recipient === 'B').delta, -1);
    assert.equal(effects.find(row => row.recipient === 'C').kind, 'score');
    assert.ok(effects.some(row => row.refs.some(ref => ref.identity.recordId === 'current-human' && ref.source === 'human')));
    const prepared = runtime(input), activation = prepared.activations[0];
    const obligation = activation.instance.definition.execution.obligations(activation, prepared.contextFor(activation))[0];
    assert.equal(obligation.resolved, true);
    assert.deepEqual(obligation.resolution.overrides, payload.overrides ?? []);
    assert.deepEqual(obligation.resolution.simultaneousPlayerIds, payload.simultaneousPlayerIds ?? []);
    assert.equal(obligation.resolution.provenance.recordId, 'current-human');
  }
});

for (const field of ['roomId', 'roomRound', 'attemptId', 'gameUuid']) test(`facts-contract F6: stale ${field} selection → strict registration rejection`, () => {
  const panda = anchor('panda', { id: 'panda' }), viper = use('viper', { id: 'viper', playerId: 'B', payload: { gameRound: 10, targetRank: 2 } }, { payload: { targetId: 'C' } });
  const repository = createObservationRepository();
  let input = room([panda, viper], { picks: { A: 'panda', B: 'viper' }, automatic: { ingestSettlementLedger: ledger({ 'panda:panda': { initialized: true, manualOverrides: [{ playerId: 'B', delta: 1 }] }, 'viper:viper:0': { automatic: true, appliedValue: { gameRound: 10, targetRank: 2, targetId: 'C' } } }) } }, {}, repository);
  assert.equal(resolveViper(input).state, 'bound');
  assert.equal(derive(RULE_SET, input).observations.registrations.length, 2);
  if (field === 'roomId') input.id = 'stale';
  else if (field === 'roomRound') input.meta.gameNumber = 2;
  else {
    input.current.records.observations.scope = { ...input.current.records.observations.scope, [field]: 'stale' };
    input = resolvedObservationRoom(input, repository);
  }
  assert.throws(() => derive(RULE_SET, input), { name: 'TypeError', message: 'Registration inputs are invalid' });
});

test('facts-contract F6 viper: automatic binding retains real S/hit FK, authority, source proof and declaration hash', () => {
  const hit = { gameRound: 10, targetRank: 2, targetId: 'C' }, viper = use('viper', { payload: { gameRound: 10, targetRank: 2 } }, { payload: { targetId: 'C' } });
  const saved = { automatic: true, status: 'recorded', declarationDigest: hashHit(hit), appliedValue: { requestId: 'use', hitIndex: 0, ...hit }, appliedDigest: 'applied' };
  const input = room([viper], { picks: { A: 'viper' }, automatic: { ingestSettlementLedger: ledger({ 'viper:use:0': saved }) } });
  const result = resolveViper(input), registration = derive(RULE_SET, input).observations.registrations[0];
  assert.equal(result.state, 'bound');
  assert.equal(result.value.targetAuthority, 'automatic');
  assert.equal(result.value.targetId, 'C');
  assert.equal(registration.useId, 'use');
  assert.equal(registration.hitIndex, 0);
  assert.equal(registration.proof.appliedDigest, 'applied');
  assert.equal(registration.declarationDigest, hashHit(hit));
  assert.deepEqual(result.value.refs, [{ kind: 'viper.target', source: 'automatic', visibility: 'judge', identity: { recordId: 'viper:use:0' }, key: { useId: 'use', hitIndex: 0 } }]);
  saved.declarationDigest = hashHit({ ...hit, gameRound: 11 });
  authorAutomaticField(input, 'ingestSettlementLedger', ledger({ 'viper:use:0': saved }), scope);
  assert.equal(resolveViper(input).needs[0].reason, 'declaration_changed');
});

test('facts-contract F6 viper: authenticated revision proof, not older ledger or audit payload, owns current coordinates', () => {
  const payload = { gameRound: 11, targetRank: 2, targetId: 'C' };
  const viper = use('viper', { payload: { gameRound: 11, targetRank: 2 } }, { payload, viperTargetProof: { explicitTargetHistory: true, lastRevision: { recordId: 'revision', binding: { ...payload } } }, judgeUpdates: [{ id: 'revision', kind: 'request_revision', payload }] });
  const saved = { manual: true, appliedValue: { requestId: 'use', hitIndex: 0, ...payload, gameRound: 5 } };
  const input = room([viper], { picks: { A: 'viper' }, automatic: { ingestSettlementLedger: ledger({ 'viper:use:0': saved }) } }), result = resolveViper(input);
  assert.equal(result.state, 'bound');
  assert.equal(result.value.gameRound, 11);
  assert.equal(result.value.targetId, 'C');
  assert.ok(result.value.refs.some(ref => ref.identity.recordId === 'revision' && ref.source === 'human'));
  const review = input.current.records.decisions.declarationReviews[0];
  review.judgeUpdates[0].payload = { ...payload, gameRound: 9 };
  assert.deepEqual(resolveViper(input), result);
  review.viperTargetProof.lastRevision.binding = { ...payload, gameRound: 9 };
  assert.equal(resolveViper(input).needs[0].reason, 'declaration_changed');
  review.judgeUpdates[0].payload = payload;
  review.viperTargetProof.lastRevision.binding = { ...payload };
  saved.withdrawn = true;
  authorAutomaticField(input, 'ingestSettlementLedger', ledger({ 'viper:use:0': saved }), scope);
  assert.equal(resolveViper(input).needs[0].reason, 'withdrawn');
});

test('viper/stage04: real human target ignores stale suspension caches; explicit withdrawal preserves proof not target', () => {
  const viper = use('viper', { payload: { gameRound: 10, targetRank: 2 } }, { payload: { gameRound: 10, targetRank: 2, targetId: 'C' } });
  const input = room([viper], { picks: { A: 'viper' } }), original = resolveViper(input);
  assert.equal(original.value.targetAuthority, 'human');
  assert.equal(original.value.targetId, 'C');
  const review = input.current.records.decisions.declarationReviews[0];
  review.ingestViperSuspendedHits = [0]; review.executionStatus = 'conflict';
  assert.deepEqual(resolveViper(input), original);
  delete review.ingestViperSuspendedHits; delete review.executionStatus;
  authorAutomaticField(input, 'ingestSettlementLedger', ledger({ 'viper:use:0': { manual: true, withdrawn: true } }), scope);
  const result = resolveViper(input);
  assert.equal(result.needs[0].state, 'unknown');
  assert.equal(result.needs[0].reason, 'withdrawn');
  assert.equal(Object.hasOwn(result, 'value'), false);
  assert.equal(result.needs[0].refs[0].identity.recordId, 'viper:use:0');
  assert.equal(result.needs[0].refs[0].source, 'human');
});

test('facts-contract F6 viper: mismatched applied target/declaration → conflict/unknown, never silent payload fallback', () => {
  const viper = use('viper', { payload: { gameRound: 10, targetRank: 2 } }, { payload: { targetId: 'C' } });
  const saved = { automatic: true, status: 'recorded', appliedValue: { gameRound: 10, targetRank: 2, targetId: 'D' } };
  const input = room([viper], { picks: { A: 'viper' }, automatic: { ingestSettlementLedger: ledger({ 'viper:use:0': saved }) } });
  assert.equal(resolveViper(input).needs[0].state, 'conflict');
  saved.appliedValue.gameRound = 11;
  authorAutomaticField(input, 'ingestSettlementLedger', ledger({ 'viper:use:0': saved }), scope);
  assert.equal(resolveViper(input).needs[0].state, 'unknown');
  assert.equal(resolveViper(input).needs[0].reason, 'declaration_changed');
});

test('facts-contract F6: unproven automatic inputs do not invent target or human panda ruling', () => {
  const viper = use('viper', { payload: { gameRound: 10, targetRank: 2 } }, { payload: { targetId: 'C' } });
  assert.equal(resolveViper(room([viper], { picks: { A: 'viper' }, automatic: { ingestSettlementLedger: ledger({ 'viper:use:0': { automatic: true, appliedValue: { targetId: 'C' } } }) } })).needs[0].reason, 'declaration_unproven');
  const panda = anchor('panda', {}, { payload: { overrides: [{ playerId: 'C', delta: -1 }] } });
  const input = room([panda], { picks: { A: 'panda' }, facts: pandaFacts, automatic: { ingestSettlementLedger: ledger({ 'panda:use': { automatic: true } }) } });
  assert.equal(derive(RULE_SET, input).observations.registrations[0].input.source, 'unattested-automatic');
  assert.equal(emitPanda(input).effects.find(row => row.recipient === 'C').delta, 1);
  const prepared = runtime(input), activation = prepared.activations[0];
  assert.equal(activation.instance.definition.execution.obligations(activation, prepared.contextFor(activation))[0].resolved, false);
});

test('facts-contract F6 viper: only current accepted complete clock closes a never-played hit', () => {
  const sourceScope = { roomId: 'room', roomRound: 1, attemptId: null, gameUuid: 'game' };
  const repository = createObservationRepository();
  const formal = { version: 2, roomRound: 1, gameUuid: 'game',
    gameClock: { gameRound: 9, phase: 'complete', evidenceFactId: 'clock' },
    gameClockBinding: { roomRound: 1, gameUuid: 'game' }, gameClockRevision: 1 };
  const base = room([use('viper', { payload: { gameRound: 10, targetRank: 2 } })], { picks: { A: 'viper' } });
  const input = observationInputRoom(base, { scope: sourceScope, formal }, repository);
  const originals = input.current.records.observations.sources.filter(row => row.kind === 'legacy_unique_formal');
  const sourceReference = originals.find(row => repository.resolve(row).payload.field === 'gameClock');
  const sourceDocument = repository.resolve(sourceReference);
  const typed = repository.resolve(input.current.records.observations.sources.find(row => row.kind === 'source_inputs'));
  assert.equal(resolveViper(input).state, 'notApplicable');
  const recruit = observationInputRoom(base, { scope: sourceScope,
    formal: { ...formal, gameClock: { ...formal.gameClock, phase: 'recruit' } } }, repository);
  assert.equal(resolveViper(recruit).state, 'need');
  // Preserve the mismatched binding as a closed typed input, not an invalid legacy-parser claim.
  const staleFormal = { ...formal, gameClockBinding: { ...formal.gameClockBinding, gameUuid: 'old' } };
  const transaction = repository.begin(), fields = Object.keys(staleFormal);
  const staleOriginals = fields.map(field => transaction.stage({ kind: 'legacy_unique_formal',
    payload: { scope: sourceScope, field, value: staleFormal[field] } }));
  const pointer = field => ({ source: staleOriginals[fields.indexOf(field)], path: ['payload', 'value'] });
  const row = { authority: 'automatic', sourceState: { activity: 'active', status: null, withdrawal: 'live', reportedDispute: 'none' },
    coordinates: {}, binding: {}, missing: [] };
  const compiled = transaction.stage(compileSourceInputs({ scope: sourceScope, owner: { kind: 'conversion' },
    legacySources: staleOriginals, originals: staleOriginals,
    inputs: [{ ...row, kind: 'context', origin: pointer('version'),
      reference: { identity: {}, key: {}, evidenceRefs: [], dependencies: ['version', 'roomRound', 'gameUuid'].map(pointer) },
      data: { version: staleFormal.version, roomRound: staleFormal.roomRound, gameUuid: staleFormal.gameUuid } },
    { ...row, kind: 'clock', origin: pointer('gameClock'),
      reference: { identity: {}, key: {}, evidenceRefs: [], dependencies: ['gameClock', 'gameClockBinding', 'gameClockRevision'].map(pointer) },
      data: { clock: staleFormal.gameClock, binding: staleFormal.gameClockBinding, revision: staleFormal.gameClockRevision } }] },
  { resolve: reference => transaction.resolve(reference) }));
  transaction.commit();
  const selected = structuredClone(base);
  selected.current.records.observations = { ...createObservationRecords(), scope: structuredClone(sourceScope), sources: [...staleOriginals, compiled] };
  const previous = resolvedObservationRoom(selected, repository);
  assert.deepEqual(previous.observationInputs.diagnostics, []);
  assert.deepEqual(previous.observationInputs.resolveSourceValue(pointer('gameClockBinding')), staleFormal.gameClockBinding);
  assert.equal(resolveViper(previous).state, 'need');
  assert.deepEqual(typed.payload.owner, { kind: 'conversion' });
  assert.deepEqual(typed.payload.legacySources, originals);
  assert.deepEqual(typed.payload.originals, originals);
  assert.equal(contentHash(sourceDocument), sourceReference.documentHash);
  assert.equal(typed.payload.inputs.find(row => row.kind === 'clock').data.binding.gameUuid, 'game');
  assert.equal(sourceDocument.payload.value.phase, 'complete');
});

test('production score/trace: accepted viper binding reaches real pipeline; conflict never turns into zero-score certainty', () => {
  const viper = use('viper', { payload: { gameRound: 10, targetRank: 2 } }, { payload: { targetId: 'C' } });
  const input = room([viper], { picks: { A: 'viper' }, facts: pandaFacts }), scores = deriveScores(RULE_SET, input);
  const effect = scores.effects.find(row => row.source.useId === 'use' && row.kind === 'score');
  assert.equal(effect.recipient, 'C');
  assert.equal(effect.delta, -2);
  assert.equal(effect.round, 10);
  assert.ok(effect.refs.some(ref => ref.kind === 'viper.target' && ref.source === 'human'));
  assert.deepEqual(scores.settlement.trace.filter(row => row.requestId === 'use').map(({ playerId, animalKey, delta, effectRound }) => ({ playerId, animalKey, delta, effectRound })), [
    { playerId: 'C', animalKey: 'viper', delta: -2, effectRound: 10 },
  ]);
  authorAutomaticField(input, 'ingestSettlementLedger', ledger({ 'viper:use:0': { automatic: true, appliedValue: { gameRound: 10, targetRank: 2, targetId: 'D' } } }), scope);
  const conflict = deriveScores(RULE_SET, input);
  assert.equal(conflict.settlement.state, 'blocked');
  assert.equal(conflict.settlement.results, null);
  assert.ok(conflict.needs.some(row => row.query.kind === 'viper.target' && row.state === 'conflict'));
  assert.equal(conflict.effects.some(row => row.kind === 'score' && row.source.useId === 'use'), false);
});

test('architecture §5 public actions: native/copy/God skunk → three independent actual use/grant relations', () => {
  const g = publicCombatGame({ picks: { 0: 'skunk', 1: 'parrot' }, godAnimal: 'skunk' });
  const nativeId = g.declare(0, { targetId: g.ids[2] }), grantId = g.declare(1, { mode: 'copy', targetId: g.ids[0] });
  const copiedId = g.declare(1, { mode: 'use', targetId: g.ids[4] }), godId = g.declare(null, { targetId: g.ids[5] }, { god: true });
  g.start(); g.bind();
  const before = structuredClone(g.room()), active = runtime(g.room()).activations.filter(row => row.instance.animalKey === 'skunk');
  assert.deepEqual(active.map(({ source }) => [source.origin, source.useId, source.grantUseId]), [['native', nativeId, null], ['copy', copiedId, grantId], ['symbiosis', godId, null]]);
  assert.equal(active[2].source.ownerId, g.room().roster.god.id);
  assert.equal(active[2].source.subjectId, g.subject);
  assert.equal(active[2].instance.instanceId, instanceIdFor('symbiosis', g.room().roster.god.id, 'skunk'));
  assert.deepEqual(derive(RULE_SET, g.room()).links.diagnostics, []);
  assert.deepEqual(g.room(), before);
});

test('architecture §5 public actions: God parrot copied mouse retains symbiosis and real grant ID', () => {
  const g = publicCombatGame({ picks: { 0: 'mouse' }, godAnimal: 'parrot' });
  g.declare(0, { targetId: g.ids[2] });
  const grantId = g.declare(null, { mode: 'copy', targetId: g.ids[0] }, { god: true }), useId = g.declare(null, { mode: 'use', targetId: g.ids[5] }, { god: true });
  g.start(); g.bind();
  const active = runtime(g.room()).activations.find(row => row.use?.id === useId);
  assert.equal(active.source.origin, 'symbiosis');
  assert.equal(active.source.actorType, 'god');
  assert.equal(active.source.grantUseId, grantId);
  assert.equal(active.source.legacyRequestId, useId);
  assert.equal(active.source.selectedAnimalKey, 'parrot');
  assert.equal(active.source.animalKey, 'mouse');
  assert.equal(active.source.subjectId, g.subject);
});

test('D5 public correction: current human correction updates entry without rewriting God binding snapshot', () => {
  const g = publicCombatGame({ godAnimal: 'panda' }); g.start(); g.combat(1, 6, 6); g.bind();
  const original = structuredClone(g.room().current.records.decisions.godBinding);
  g.action(g.judge, 'set_elimination_round', { playerId: g.ids[6], gameRound: 12 });
  const binding = derive(RULE_SET, g.room()).game.binding;
  assert.deepEqual(binding.alivePlayerIds, original.alivePlayerIds);
  assert.equal(binding.alivePlayerIds.includes(g.ids[6]), false);
  assert.equal(binding.confirmedAlivePlayerIds.includes(g.ids[6]), true);
  assert.deepEqual(g.room().current.records.decisions.godBinding, original);
});

const entryRoom = (current = {}) => room([], { godAnimalKey: 'panda',
  decisionInputs: { godBinding: { playerId: 'A', gameRound: 8, alivePlayerIds: ['A', 'B', 'C'] } }, god: { effectStartRound: 9 }, ...current });
const entry = value => derive(RULE_SET, value).game.binding.confirmedAlivePlayerIds;
const death = (victimId, gameRound, extra = {}) => ({ id: `death:${victimId}:${gameRound}`, killerId: 'A', victimId, gameRound, lethal: true, ...extra });
const eliminationFact = (playerId, gameRound, extra = {}) => ({ id: `fact:${playerId}`, kind: 'eliminationRound', key: { playerId }, value: { gameRound }, status: 'accepted', scope, version: 1, ...extra });

test('D5 entry: historical scalar without current ownership cannot manufacture human correction', () => {
  const value = entryRoom({ facts: { eliminationRounds: { B: 6, D: 12 } } });
  assert.deepEqual(entry(value), ['A', 'B', 'C']);
  authorAutomaticField(value, 'ingestSettlementLedger', ledger({}), scope);
  value.current.records.facts.settlementOwnership = { scope, placements: {}, slots: {}, eliminations: { B: { authority: 'human', value: 6 }, D: { authority: 'human', value: 12 } } };
  assert.deepEqual(entry(value), ['A', 'C', 'D']);
  value.current.records.facts.settlementOwnership.eliminations.B.value = 7;
  value.current.records.facts.settlementOwnership.eliminations.D.value = 11;
  assert.deepEqual(entry(value), ['A', 'B', 'C']);
  value.current.records.facts.settlementOwnership.scope = { ...scope, attemptId: 'previous' };
  assert.deepEqual(entry(value), ['A', 'B', 'C']);
});

test('D4/D5 entry: physical deaths before/at/after binding preserve inclusive boundary and saved snapshot', () => {
  const value = entryRoom();
  setReportCases(value, 'combatEvents', [death('B', 7), death('C', 8), death('D', 9)].map(claim => ({ claim })));
  assert.deepEqual(entry(value), ['A', 'C', 'D']);
  assert.deepEqual(value.current.records.decisions.godBinding.alivePlayerIds, ['A', 'B', 'C']);
});

test('D4 entry: earlier death suppresses ghost killer; suspended/pending evidence never rewrites entry', () => {
  const value = entryRoom();
  setReportCases(value, 'combatEvents', [{ claim: death('B', 6) }, { claim: death('D', 7, { killerId: 'B' }) }, { observation: death('C', 6, { ingestCombat: { state: 'suspended', authority: 'ingest_auto' } }) }]);
  setReportCases(value, 'combatClaims', [{ claim: death('D', 9), review: { id: death('D', 9).id, status: 'pending' } }]);
  assert.deepEqual(entry(value), ['A', 'C']);
});

test('facts-contract entry: explicit human fact wins over automatic death; conflicting human facts stay uncertain', () => {
  const value = entryRoom({ facts: { entries: [eliminationFact('B', 12), eliminationFact('D', 12)] } });
  setReportCases(value, 'combatEvents', [{ observation: death('B', 6, { ingestCombat: { state: 'active', authority: 'ingest_auto' } }) }]);
  const before = structuredClone(value);
  assert.deepEqual(entry(value), ['A', 'B', 'C', 'D']);
  assert.deepEqual(value, before);
  value.current.records.facts.entries.push(eliminationFact('D', 6, { id: 'conflicting-fact' }));
  assert.deepEqual(entry(value), ['A', 'B', 'C']);
});

test('facts-contract entry: only current automatic physical facts update entry, not a stale pool', () => {
  const repository = createObservationRepository(), sourceScope = { ...scope, gameUuid: 'physical-game' };
  const authored = entryRoom();
  authored.current.records.observations = createObservationRecords();
  let value = observationInputRoom(authored, { scope: sourceScope }, repository);
  const transaction = repository.begin();
  const { patch } = acceptCompanionObservation(value, { type: 'set_elimination_round', playerId: 'D', gameRound: 12 },
    { at, id: () => 'automatic-death-D', observationSources: transaction });
  value.current.records.observations.scope = patch['current.records.observations.scope'];
  value.current.records.observations.sources = patch['current.records.observations.sources'];
  value.current.records.observations.admissions = patch['current.records.observations.admissions'];
  value.current.records.observations.watermarks = patch['current.records.observations.watermarks'];
  transaction.commit();
  value = resolvedObservationRoom(value, repository);
  assert.deepEqual(entry(value), ['A', 'B', 'C', 'D']);
  // The next round selects no prior admission. A stale saved pool is not an
  // alternate input path when its original current-game measurements are gone.
  value.meta.gameNumber = 2;
  value.current.factPool = { scope: sourceScope, facts: [{ kind: 'eliminationRound', key: { playerId: 'D' },
    state: 'known', value: { gameRound: 12 }, source: 'ingest_auto', refs: [] }] };
  value.current.records.observations.scope = { ...sourceScope, roomRound: 2 };
  value.current.records.observations.sources = [];
  value.current.records.observations.admissions = [];
  value = resolvedObservationRoom(value, repository);
  assert.deepEqual(entry(value), ['A', 'B', 'C']);
});

test('facts-contract entry: puffer projection and blast scalar never become physical entry evidence', () => {
  const value = entryRoom({ facts: { eliminationRounds: { B: 6, D: 12 } }, pufferfishAutomaticEliminations: { B: 6, D: 12 } });
  const physical = createRoomFacts(value), projected = physical.withProjection({ eliminations: [
    { playerId: 'B', outcome: { state: 'known', value: 6, source: 'puffer_projection' } }, { playerId: 'D', outcome: { state: 'known', value: 12, source: 'puffer_projection' } },
  ] });
  assert.deepEqual(symbiosisEntryAlivePlayerIds(value, projected), ['A', 'B', 'C']);
  delete value.current.records.decisions.godBinding.alivePlayerIds;
  assert.equal(symbiosisEntryAlivePlayerIds(value, projected), null);
});
