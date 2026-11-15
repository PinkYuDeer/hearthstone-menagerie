import { observationInputRoom, authorAutomaticField } from '#test/server/support/observation-inputs.mjs';
import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { setReportCases } from '#test/server/support/fact-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readRoomScoreInputs, readRoomHistory, instanceIdFor, deriveGrants, roomRecords, createRoomFacts } from '#server/engine/rules/index.mjs';
import { symbiosisEntryAlivePlayerIds } from '#server/engine/rules/adapters/symbiosis-entry.mjs';
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';

// Pure adapter contract tests below intentionally supply persisted inputs.
// They validate boundary semantics and do not claim fabricated running states
// are reachable through gameplay. The final tests use real public actions.
const at = '2026-11-03T12:00:00.000Z';
const use = (animalKey, input = {}, review = {}, execution = null) => {
  const declaration = { id: 'use', animalKey, playerId: 'A', ownerId: input.ownerId ?? input.playerId ?? 'A',
    actorType: 'player', kind: 'use', payload: {}, submittedAt: at, submittedPhase: 'pre',
    origin: 'human', revision: 0, withdrawal: { active: false }, ...input };
  return { declaration, review: { id: declaration.id, status: 'approved', reviewAuthority: 'human', ...review }, execution: execution ? { id: declaration.id, ...execution } : null };
};
const anchor = (animalKey, input = {}, review = {}) => ({ declaration: null, review: {
  id: input.id ?? 'use', status: 'approved', reviewAuthority: 'human', abilityRef: { playerId: input.playerId ?? 'A',
    ownerId: input.ownerId ?? input.playerId ?? 'A', actorType: input.actorType ?? 'player', animalKey }, ...review } });
const room = (submissions = [], { picks = { A: 'mouse' }, abilitySelections = {}, godAnimalKey = null, facts = {}, decisionInputs = {}, automatic = {}, factPool = null, ...current } = {}, { formal = {}, ...extra } = {}) => {
  const value = ({ id: 'room', roundNumber: 1,
  god: { id: 'G' }, players: ['A', 'B', 'C', 'D'].map(id => ({ id })), rounds: [],
  current: { records: { decisions: { ...createDecisionRecords(), ...decisionInputs, declarationReviews: submissions.map(row => row.review) }, draft: { ...createDraftRecords({ rulesVersion: '1013' }), picks, abilitySelections, godAnimalKey },
    declarations: { ...createDeclarationRecords(), uses: submissions.flatMap(row => row.declaration ? [row.declaration] : []) },
    facts: { ...createFactRecords(), ...facts }, receipts: { ...createReceiptRecords(), declarationReceipts: submissions.flatMap(row => row.execution ? [row.execution] : []) } },
    ...current }, ...extra });
  const observed = observationInputRoom(value, { scope: { roomId: value.id, roomRound: value.roundNumber, attemptId: null, gameUuid: formal.gameUuid ?? null }, automatic, formal });
  observed.observationInputs.factPool = factPool;
  return observed;
};
const scope = { roomId: 'room', roomRound: 1, attemptId: null, gameUuid: null };
const ledger = registrations => ({ scope, registrations, ownership: { eliminations: {} } });
const hashHit = hit => createHash('sha256').update(JSON.stringify({ gameRound: hit.gameRound, targetRank: hit.targetRank })).digest('hex');
const copy = (id, animalKey, input = {}, review = {}) => use('parrot', { id, playerId: 'B', kind: 'copy',
  payload: { copiedAnimalKey: animalKey, targetId: 'A' }, ...input }, review);
const frozen = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(frozen); Object.freeze(value); }
  return value;
};

const selectionInputDefinitions = () => {
  const definition = (key, extra = {}) => ({ key, status: 'released', archetype: 'declaredScore',
    interactions: { copy: 'allowed' }, declare: { schema: { type: 'object', properties: { targetId: { type: 'string' } } } },
    ...extra });
  return [definition('elephant', { selection: { excludeSelf: true } }), definition('deer'),
    definition('parrot', { copyProvider: true, interactions: { copy: 'forbidden' }, grants({ choice, state, copies }) {
      return copies.map(copy => ({ animalKey: copy.animalKey, owner: choice.owner, subject: choice.subject,
        origin: choice.origin === 'symbiosis' ? 'symbiosis' : 'copy', state: copy.current ? state : 'revoked',
        grantWindow: choice.window, sourceUseId: copy.useId }));
    } })];
};
const selectedForm = chosenAnimalKey => ({ animalKey: 'elephant', status: 'confirmed',
  options: ['deer', 'parrot'], chosenAnimalKey });

test('selection score identity: actual form/grant resolves from explicit definitions while original choice remains provenance', () => {
  const animals = selectionInputDefinitions();
  const native = use('elephant', { payload: { targetId: 'C' } });
  const directRoom = room([native], { picks: { A: 'elephant' }, abilitySelections: { A: selectedForm('deer') } });
  const before = structuredClone(directRoom);
  const direct = readRoomScoreInputs(directRoom, { animals });
  assert.equal(direct.provenance[0].selectedAnimalKey, 'elephant');
  assert.equal(direct.provenance[0].animalKey, 'deer');
  assert.equal(direct.provenance[0].origin, 'native');
  assert.equal(direct.activationInputs[0].instanceId, 'native:A:deer');
  assert.deepEqual(directRoom, before);
  const grant = use('elephant', { id: 'selected-copy', kind: 'copy', payload: { targetId: 'B', copiedAnimalKey: 'deer' } });
  const copied = use('elephant', { id: 'selected-use', sourceUseId: grant.declaration.id, payload: { targetId: 'C' } });
  const input = room([grant, copied], { picks: { A: 'elephant', B: 'elephant' }, abilitySelections: {
    A: selectedForm('parrot'), B: selectedForm('deer'),
  } });
  const output = readRoomScoreInputs(input, { animals });
  const identity = output.provenance.find(row => row.useId === copied.declaration.id);
  assert.equal(identity.selectedAnimalKey, 'elephant');
  assert.equal(identity.animalKey, 'deer');
  assert.equal(identity.origin, 'copy');
  assert.equal(identity.grantUseId, grant.declaration.id);
  assert.equal(output.activationInputs.find(row => row.useId === copied.declaration.id).instanceId, 'copy:A:deer');
  assert.deepEqual(output.diagnostics, []);
});

test('selection score identity: pending or omitted form stays inactive and small sets never fill missing definitions', () => {
  const animals = selectionInputDefinitions();
  const input = room([use('elephant')], { picks: { A: 'elephant' }, abilitySelections: {
    A: { ...selectedForm('deer'), status: 'pending' },
  } });
  const pending = readRoomScoreInputs(input, { animals });
  assert.deepEqual(pending.activationInputs, []);
  assert.ok(pending.diagnostics.some(row => row.code === 'invalid_use_identity'));
  input.current.records.draft.abilitySelections.A.status = 'confirmed';
  const missing = readRoomScoreInputs(input, { animals: [animals[0]] });
  assert.deepEqual(missing.activationInputs, []);
  assert.deepEqual(missing.provenance, []);
});

test('architecture §5 score inputs: persisted roster and base scores → minimal detached immutable context', () => {
  const input = frozen(room([], {}, { baseScores: [8, 7, 6, 5, 4, 3, 2, 1] })), before = structuredClone(input);
  const result = readRoomScoreInputs(input);
  assert.deepEqual(result.scope, scope);
  assert.equal(result.matchRound, input.roundNumber);
  assert.deepEqual(result.players, input.players);
  assert.deepEqual(result.baseScores, input.baseScores);
  assert.notEqual(result.baseScores, input.baseScores);
  assert.throws(() => result.baseScores.push(0), TypeError);
  assert.throws(() => { result.players[0].id = 'other'; }, TypeError);
  assert.deepEqual(input, before);
  assert.deepEqual(readRoomScoreInputs(input).provenance, result.provenance);
  assert.deepEqual(readRoomScoreInputs(room()).baseScores, [9, 7, 6, 5, 4, 3, 2, 1]);
});

test('architecture §5 passive instance without synthetic request → use remains null and no request is invented', () => {
  const input = room([], { picks: { A: 'elephant' } });
  const result = readRoomScoreInputs(input);
  assert.equal(result.activationInputs.length, 1);
  assert.equal(result.activationInputs[0].use, null);
  assert.equal(result.activationInputs[0].useId, null);
  assert.equal(result.activationInputs[0].legacyRequestId, null);
  assert.deepEqual(result.provenance, []);
  assert.deepEqual(input.current.records.receipts.declarationReceipts, []);
});

test('architecture §5 passiveTrigger metadata without an existing passive animal key → activation needs no use', () => {
  const input = room([], { picks: { A: 'cat' } });
  const instances = deriveGrants(input).map(instance => ({ ...instance, definition: { archetype: 'passiveTrigger' } }));
  const active = readRoomScoreInputs(input, { instances }).activationInputs;
  assert.equal(active.length, 1); assert.equal(active[0].use, null); assert.equal(active[0].useId, null);
});

test('facts-contract F8: existing passive aliases → preserve only a unique real request ID while use stays null', () => {
  const first = anchor('elephant', { id: 'passive' }, {  }, { replies: [{ id: 'receipt', role: 'judge', actorId: 'G', body: 'registered observation' }] });
  const input = room([first], { picks: { A: first.review.abilityRef.animalKey } });
  const result = readRoomScoreInputs(input);
  assert.equal(result.provenance[0].useId, first.review.id);
  assert.equal(result.activationInputs[0].legacyRequestId, first.review.id);
  assert.equal(result.activationInputs[0].useId, null);
  assert.equal(result.activationInputs[0].use, null);
  const ambiguous = readRoomScoreInputs(room([first, { declaration: null, review: { ...first.review, id: 'duplicate' } }], { picks: input.current.records.draft.picks }));
  assert.equal(ambiguous.activationInputs[0].legacyRequestId, null);
  assert.equal(ambiguous.diagnostics.some(row => row.code === 'ambiguous_passive_alias'), true);
});

test('facts-contract activation: null grant foreign keys → native declaration never joins unrelated copy grants', () => {
  const native = use('mouse', { id: 'native', payload: { targetId: 'C' } });
  const grant = copy('copy-grant', 'mouse');
  const copied = use('parrot', { id: 'copied', playerId: 'B', sourceUseId: grant.declaration.id,
    payload: { copiedAnimalKey: 'mouse', targetId: 'D' } });
  const godGrant = copy('god-grant', 'mouse', { actorType: 'god', ownerId: 'G', playerId: 'A' });
  const godUse = use('parrot', { id: 'god-use', actorType: 'god', ownerId: 'G', playerId: 'A', sourceUseId: godGrant.declaration.id,
    payload: { copiedAnimalKey: 'mouse', targetId: 'B' } });
  const input = room([native, grant, copied, godGrant, godUse], { picks: { A: native.declaration.animalKey, B: grant.declaration.animalKey },
    godAnimalKey: 'parrot', god: { boundPlayerId: 'A', effectStartRound: 9 } });
  const result = readRoomScoreInputs(input), active = result.activationInputs;
  assert.deepEqual(active.map(row => [row.origin, row.useId, row.grantUseId]), [
    ['native', native.declaration.id, null], ['copy', copied.declaration.id, grant.declaration.id], ['symbiosis', godUse.declaration.id, godGrant.declaration.id],
  ]);
  assert.equal(active[2].ownerId, 'G');
  assert.equal(active[2].subjectId, 'A');
  assert.equal(active[2].selectedAnimalKey, 'parrot');
  assert.equal(active[2].animalKey, 'mouse');
  assert.equal(active.every(row => row.useId !== row.grantUseId), true);
});

test('facts-contract activation: same animal is granted again → the old grant cannot revive its old declaration', () => {
  const old = copy('old-grant', 'mouse', {}, { status: 'rejected' }), current = copy('new-grant', 'mouse');
  const oldUse = use('parrot', { id: 'old-use', playerId: 'B', sourceUseId: old.declaration.id,
    payload: { copiedAnimalKey: 'mouse', targetId: 'C' } });
  const newUse = { declaration: { ...oldUse.declaration, id: 'new-use', sourceUseId: current.declaration.id }, review: { ...oldUse.review, id: 'new-use' } };
  const input = room([old, oldUse, current, newUse], { picks: { B: 'parrot' } });
  const result = readRoomScoreInputs(input);
  assert.deepEqual(result.activationInputs.map(row => row.useId), [newUse.declaration.id]);
  assert.equal(result.provenance.find(row => row.useId === oldUse.declaration.id).grantUseId, old.declaration.id);
  assert.equal(result.provenance.find(row => row.useId === newUse.declaration.id).grantUseId, current.declaration.id);
});

test('facts-contract activation: missing explicit foreign key → no guessed copy declaration', () => {
  const copied = use('parrot', { id: 'copied-use', playerId: 'B', payload: { copiedAnimalKey: 'mouse', targetId: 'C' } });
  const input = room([copy('first', 'mouse'), copy('second', 'mouse'), copied], { picks: { B: 'parrot' } });
  const result = readRoomScoreInputs(input);
  assert.deepEqual(result.activationInputs, []);
  assert.deepEqual(result.diagnostics.find(row => row.code === 'missing_copy_grant')?.candidateUseIds, []);
  assert.equal(result.provenance.find(row => row.useId === copied.declaration.id).relationState, 'unknown');
  assert.equal(result.provenance.find(row => row.useId === copied.declaration.id).grantUseId, null);
});

test('facts-contract activation: explicit foreign key selects the accepted copy grant despite a rejected historical grant', () => {
  // Explicit S links select the accepted source while retaining rejected grant history.
  const copied = use('parrot', { id: 'copied-use', playerId: 'B', payload: { copiedAnimalKey: 'mouse', targetId: 'C' } });
  const old = copy('rejected-grant', 'mouse', {}, { status: 'rejected' }), current = copy('accepted-grant', 'mouse');
  copied.declaration.sourceUseId = current.declaration.id;
  const input = room([old, current, copied], { picks: { B: 'parrot' } });
  const before = structuredClone(input), result = readRoomScoreInputs(input);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.activationInputs.length, 1);
  assert.equal(result.activationInputs[0].grantUseId, current.declaration.id);
  assert.equal(result.activationInputs[0].useId, copied.declaration.id);
  assert.deepEqual(input, before);
  const reordered = readRoomScoreInputs({ ...input, current: { ...input.current, records: { ...input.current.records, decisions: { ...input.current.records.decisions, declarationReviews: [current.review, old.review, copied.review] } } } });
  assert.deepEqual(reordered.activationInputs, result.activationInputs);
  assert.deepEqual(reordered.diagnostics, result.diagnostics);
  assert.deepEqual(reordered.provenance.find(row => row.useId === copied.declaration.id), result.provenance.find(row => row.useId === copied.declaration.id));
});

test('facts-contract activation: pending, rejected, copy and withdrawn requests → no active score use', () => {
  const pending = { declaration: use('mouse', { id: 'pending' }).declaration, review: { id: 'pending', status: 'pending' } };
  const skills = [pending, use('mouse', { id: 'rejected' }, { status: 'rejected' }),
    use('mouse', { id: 'withdrawn', withdrawal: { active: true, at } }), use('mouse', { id: 'history', withdrawal: { active: true } }, { judgeUpdates: [{ kind: 'withdrawal' }] })];
  const result = readRoomScoreInputs(room(skills));
  assert.deepEqual(result.activationInputs, []);
  assert.deepEqual(result.provenance.map(row => row.useId), skills.map(row => row.declaration.id));
});

test('facts-contract activation: duplicate persisted use IDs → diagnostics and no arbitrary use', () => {
  const result = readRoomScoreInputs(room([use('mouse'), use('mouse')]));
  assert.deepEqual(result.activationInputs, []);
  assert.equal(result.diagnostics.every(row => row.code === 'ambiguous_use_id'), true);
});

test('facts-contract F6 panda: initialized empty human ruling and withdrawal → no fallback to stale payload overrides', () => {
  const panda = anchor('panda', {}, { payload: { overrides: [{ playerId: 'B', delta: 1 }] } });
  const saved = { initialized: true, manualOverrides: [], manualSimultaneous: ['C'] };
  const input = room([panda], { picks: { A: panda.review.abilityRef.animalKey }, automatic: { ingestSettlementLedger: ledger({ 'panda:use': saved }) } });
  const ruling = readRoomScoreInputs(input).resolutions[0];
  assert.equal(ruling.kind, 'pandaRuling');
  assert.deepEqual(ruling.overrides, []);
  assert.deepEqual(ruling.simultaneousPlayerIds, ['C']);
  assert.deepEqual(ruling.refs, [{ kind: 'panda.ruling', source: 'human', visibility: 'judge',
    identity: { recordId: 'panda:use' }, key: { instanceId: ruling.instanceId } }]);
  saved.withdrawn = true;
  authorAutomaticField(input, 'ingestSettlementLedger', ledger({ 'panda:use': saved }), scope);
  const withdrawn = readRoomScoreInputs(input).resolutions[0];
  assert.equal(withdrawn.state, 'unknown');
  assert.equal(withdrawn.reason, 'withdrawn');
  assert.deepEqual(withdrawn.simultaneousPlayerIds, []);
});

test('facts-contract F6 panda: current human adjudication precedes ledger refresh → latest canonical ruling wins, including clear', () => {
  // Explicit adapter boundary observed during adjudicate_panda calculation:
  // the authenticated update and canonical payload are written before the ledger projection.
  for (const kind of ['panda_adjudication', 'request_revision'])
    for (const payload of [{ overrides: [{ playerId: 'B', delta: -1 }] }, { simultaneousPlayerIds: [] }]) {
    const panda = anchor('panda', {}, { payload, pandaRulingProof: { recordId: 'current-human' },
      judgeUpdates: [{ id: 'current-human', kind, payload }] });
    const input = room([panda], { picks: { A: panda.review.abilityRef.animalKey }, automatic: { ingestSettlementLedger: ledger({
      'panda:use': { initialized: true, manualOverrides: [{ playerId: 'B', delta: 1 }], manualSimultaneous: ['C'] },
    }) } });
    const ruling = readRoomScoreInputs(input).resolutions[0];
    assert.equal(ruling.state, 'known'); assert.equal(ruling.authority, 'human');
    assert.deepEqual(ruling.overrides, payload.overrides ?? []);
    assert.deepEqual(ruling.simultaneousPlayerIds, payload.simultaneousPlayerIds ?? []);
    assert.equal(ruling.provenance.recordId, 'current-human');
    assert.equal(ruling.refs[0].identity.recordId, 'current-human');
  }
});

for (const field of ['roomId', 'roomRound', 'attemptId', 'gameUuid'])
  test(`facts-contract F6: stale ${field} selection → reject registrations at the strict input boundary`, () => {
    const panda = anchor('panda', { id: 'panda' }, { payload: { overrides: [{ playerId: 'B', delta: 1 }] } });
    const viper = use('viper', { id: 'viper', playerId: 'B', payload: { gameRound: 10, targetRank: 2 } }, { payload: { gameRound: 10, targetRank: 2, targetId: 'C' } });
    const data = ledger({ 'panda:panda': { initialized: true, manualOverrides: [{ playerId: 'B', delta: 2 }] },
      'viper:viper:0': { automatic: true, status: 'recorded', appliedValue: { ...viper.declaration.payload, targetId: 'C' } } });
    const input = room([panda, viper], { picks: { A: panda.review.abilityRef.animalKey, B: viper.declaration.animalKey },
      automatic: { ingestSettlementLedger: data } });
    assert.deepEqual(readRoomScoreInputs(input).resolutions.map(row => row.state), ['known', 'known']);
    // The original ledger and its compiled sidecar are valid. Only selection is stale;
    // the adapter must reject it before any animal resolution or target fallback.
    input.observationInputs.scope = { ...scope, [field]: field === 'roomRound' ? 2 : 'stale' };
    assert.throws(() => readRoomScoreInputs(input), { name: 'TypeError', message: 'Registration inputs are invalid' });
  });

test('facts-contract F6 viper: current automatic binding → preserve real use ID, hit index and automatic authority', () => {
  const hit = { gameRound: 10, targetRank: 2, targetId: 'C' };
  const viper = use('viper', { payload: { gameRound: hit.gameRound, targetRank: hit.targetRank } }, { payload: { targetId: hit.targetId } });
  const saved = { automatic: true, status: 'recorded', declarationDigest: hashHit(hit),
    appliedValue: { requestId: viper.declaration.id, hitIndex: 0, ...hit }, appliedDigest: 'applied' };
  const input = room([viper], { picks: { A: viper.declaration.animalKey }, automatic: { ingestSettlementLedger: ledger({ 'viper:use:0': saved }) } });
  const result = readRoomScoreInputs(input).resolutions[0];
  assert.equal(result.state, 'known'); assert.equal(result.authority, 'ingest_auto');
  assert.equal(result.targetId, hit.targetId); assert.equal(result.useId, viper.declaration.id); assert.equal(result.hitIndex, 0);
  assert.equal(result.provenance.appliedDigest, saved.appliedDigest);
  assert.deepEqual(result.refs, [{ kind: 'viper.target', source: 'ingest_auto', visibility: 'judge',
    identity: { recordId: 'viper:use:0' }, key: { useId: viper.declaration.id, hitIndex: 0 } }]);
  saved.declarationDigest = hashHit({ ...hit, gameRound: 11 });
  authorAutomaticField(input, 'ingestSettlementLedger', ledger({ 'viper:use:0': saved }), scope);
  assert.equal(readRoomScoreInputs(input).resolutions[0].reason, 'declaration_changed');
});

test('facts-contract F6 viper: authenticated declaration revision follows a manual target → canonical revised round wins over its older ledger projection', () => {
  // Explicit adapter boundary: revise_skill writes its validated payload and
  // judge update before calculateSkills; the target ledger may still hold the old round.
  const payload = { gameRound: 11, targetRank: 2, targetId: 'C' };
  const viper = use('viper', { payload: { gameRound: payload.gameRound, targetRank: payload.targetRank } }, { payload,
    viperTargetProof: { explicitTargetHistory: true, lastRevision: { recordId: 'revision', binding: { ...payload } } },
    judgeUpdates: [{ id: 'revision', kind: 'request_revision', payload }] });
  const saved = { manual: true, appliedValue: { requestId: viper.declaration.id, hitIndex: 0, ...payload, gameRound: 5 } };
  const input = room([viper], { picks: { A: viper.declaration.animalKey }, automatic: { ingestSettlementLedger: ledger({ 'viper:use:0': saved }) } });
  const ruling = readRoomScoreInputs(input).resolutions[0];
  assert.equal(ruling.state, 'known'); assert.equal(ruling.gameRound, payload.gameRound);
  assert.equal(ruling.targetId, payload.targetId); assert.equal(ruling.provenance.recordId, 'revision');
  assert.equal(ruling.refs[0].identity.recordId, 'revision'); assert.equal(ruling.refs[0].source, 'human');
  viper.review.judgeUpdates[0].payload = { ...payload, gameRound: 9 };
  assert.deepEqual(readRoomScoreInputs(input).resolutions[0], ruling);
  viper.review.viperTargetProof.lastRevision.binding = { ...payload, gameRound: 9 };
  assert.equal(readRoomScoreInputs(input).resolutions[0].reason, 'declaration_changed');
  viper.review.judgeUpdates[0].payload = payload;
  viper.review.viperTargetProof.lastRevision.binding = { ...payload };
  saved.withdrawn = true;
  authorAutomaticField(input, 'ingestSettlementLedger', ledger({ 'viper:use:0': saved }), scope);
  assert.equal(readRoomScoreInputs(input).resolutions[0].reason, 'withdrawn');
});

test('viper/stage04: real target and explicit withdrawal → ignore stale suspension cache but preserve retirement audit', () => {
  const viper = use('viper', { payload: { gameRound: 10, targetRank: 2 } }, { payload: { gameRound: 10, targetRank: 2, targetId: 'C' } });
  const input = room([viper], { picks: { A: viper.declaration.animalKey } });
  const original = readRoomScoreInputs(input).resolutions[0];
  assert.equal(original.authority, 'human');
  assert.equal(original.targetId, 'C');
  viper.review.ingestViperSuspendedHits = [0]; viper.review.executionStatus = 'conflict';
  assert.deepEqual(readRoomScoreInputs(input).resolutions[0], original);
  delete viper.review.ingestViperSuspendedHits; delete viper.review.executionStatus;
  authorAutomaticField(input, 'ingestSettlementLedger', ledger({ 'viper:use:0': { manual: true, withdrawn: true } }), scope);
  const result = readRoomScoreInputs(input).resolutions[0];
  assert.equal(result.reason, 'withdrawn'); assert.equal(result.targetId, null);
  assert.equal(result.refs[0].identity.recordId, 'viper:use:0'); assert.equal(result.refs[0].source, 'human');
});

test('facts-contract F6 viper: mismatched applied target or declaration → conflict or unknown instead of silently using the payload', () => {
  const viper = use('viper', { payload: { gameRound: 10, targetRank: 2 } }, { payload: { gameRound: 10, targetRank: 2, targetId: 'C' } });
  const saved = { automatic: true, status: 'recorded', appliedValue: { ...viper.declaration.payload, targetId: 'D' } };
  const input = room([viper], { picks: { A: viper.declaration.animalKey }, automatic: { ingestSettlementLedger: ledger({ 'viper:use:0': saved }) } });
  assert.equal(readRoomScoreInputs(input).resolutions[0].state, 'conflict');
  saved.appliedValue.gameRound = 11;
  authorAutomaticField(input, 'ingestSettlementLedger', ledger({ 'viper:use:0': saved }), scope);
  assert.equal(readRoomScoreInputs(input).resolutions[0].reason, 'declaration_changed');
});

test('facts-contract F6: automatic target without matching declaration and uninitialized automatic panda → no invented human provenance', () => {
  const viper = use('viper', { payload: { gameRound: 10, targetRank: 2 } }, { payload: { gameRound: 10, targetRank: 2, targetId: 'C' } });
  const data = ledger({ 'viper:use:0': { automatic: true, status: 'recorded', appliedValue: { targetId: 'C' } } });
  assert.equal(readRoomScoreInputs(room([viper], { picks: { A: viper.declaration.animalKey }, automatic: { ingestSettlementLedger: data } })).resolutions[0].reason, 'declaration_unproven');
  const panda = anchor('panda', {}, { payload: { overrides: [{ playerId: 'C', delta: 1 }] } });
  const result = readRoomScoreInputs(room([panda], { picks: { A: panda.review.abilityRef.animalKey },
    automatic: { ingestSettlementLedger: ledger({ 'panda:use': { automatic: true } }) } })).resolutions[0];
  assert.equal(result.reason, 'unproven_human_ruling'); assert.deepEqual(result.overrides, []);
});

test('facts-contract F6 viper: only current accepted complete clock closes a never-played hit', () => {
  const viper = use('viper', { payload: { gameRound: 10, targetRank: 2 } });
  const input = room([viper], { picks: { A: viper.declaration.animalKey } }, { formal: { version: 2, roomRound: 1, gameUuid: 'game',
    gameClockBinding: { roomRound: 1, gameUuid: 'game' }, gameClockRevision: 1,
    gameClock: { gameRound: 9, phase: 'complete', evidenceFactId: 'clock' } } });
  assert.equal(readRoomScoreInputs(input).resolutions[0].pastGameEnd, true);
  input.observationInputs.formal.gameClock.phase = 'recruit';
  assert.equal(readRoomScoreInputs(input).resolutions[0].pastGameEnd, false);
  input.observationInputs.formal.gameClock.phase = 'complete'; input.observationInputs.formal.gameClockBinding.gameUuid = 'old';
  assert.equal(readRoomScoreInputs(input).resolutions[0].pastGameEnd, false);
});

const archive = (number, { submissions = [use('mouse', { payload: { targetId: 'C' } })], decisionInputs = {}, ...extra } = {}) => ({
  number, records: { decisions: { ...createDecisionRecords(), ...decisionInputs, declarationReviews: submissions.map(row => row.review) }, draft: { ...createDraftRecords({ rulesVersion: '1013' }), picks: { A: 'mouse', B: 'parrot' } },
    declarations: { ...createDeclarationRecords(), uses: submissions.map(row => row.declaration) }, facts: createFactRecords(), receipts: { ...createReceiptRecords(), declarationReceipts: submissions.flatMap(row => row.execution ? [row.execution] : []) } }, confirmedAt: at,
  ...extra });

test('facts-contract F9 history: exact previous confirmed archive → minimal immutable choices and declarations without results', () => {
  const saved = archive(2, { results: [{ playerId: 'A', finalScore: 999 }] });
  const input = room([], {}, { roundNumber: 3, rounds: [archive(1), saved] }), before = structuredClone(input);
  const history = readRoomHistory(input), previous = history.previousGame();
  assert.equal(previous.number, 2);
  assert.equal(previous.declarations[0].animalKey, 'mouse');
  assert.equal(previous.declarations[0].payload.targetId, 'C');
  assert.equal(Object.hasOwn(previous, 'results'), false);
  assert.throws(() => { previous.choices[0].animalKey = 'weasel'; }, TypeError);
  saved.records.declarations.uses[0].payload.targetId = 'D';
  assert.equal(previous.declarations[0].payload.targetId, 'C');
  assert.deepEqual(before.rounds[1].results, saved.results);
});

test('facts-contract F9 history: numbered gap, duplicate or unconfirmed previous archive → no earlier-game substitution', () => {
  const input = room([], {}, { roundNumber: 3, rounds: [archive(1)] });
  assert.equal(readRoomHistory(input).previousGame(), null);
  input.rounds.push(archive(2, { confirmedAt: null }));
  assert.equal(readRoomHistory(input).diagnostics[0].code, 'unconfirmed_previous_game');
  input.rounds.push(archive(2));
  assert.equal(readRoomHistory(input).diagnostics[0].code, 'ambiguous_previous_game');
});

test('facts-contract F9 history: all archive numbers absent → retain only the last confirmed legacy record', () => {
  const first = archive(undefined), second = archive(undefined, { submissions: [use('mouse', { id: 'last', payload: { targetId: 'D' } })] });
  const result = readRoomHistory(room([], {}, { roundNumber: 3, rounds: [first, second] })).previousGame();
  assert.equal(result.number, null); assert.equal(result.declarations[0].useId, 'last');
});

test('facts-contract F9 history: current choices changed → decode archived declarations only from their own choices', () => {
  const historical = use('mouse', { payload: { targetId: 'C' } });
  const input = room([], { picks: { A: 'weasel' } }, { roundNumber: 2, rounds: [archive(1, { submissions: [historical] })] });
  assert.equal(readRoomHistory(input).previousGame().declarations[0].animalKey, 'mouse');
});

test('facts-contract F9 history: missing explicit copy foreign key → reject the archived declaration without guessing a grant', () => {
  const declared = use('parrot', { id: 'copied', playerId: 'B', payload: { targetId: 'C' } });
  const input = room([], {}, { roundNumber: 2, rounds: [archive(1, { submissions: [copy('one', 'mouse'), copy('two', 'weasel'), declared] })] });
  const history = readRoomHistory(input);
  assert.equal(history.previousGame().declarations.some(row => row.useId === declared.declaration.id), false);
  assert.equal(history.diagnostics[0].code, 'missing_history_copy_grant');
});

test('facts-contract F9 history: God changed host and parrot copied mouse → previous owner and actual animal remain distinct', () => {
  const grant = copy('god-copy', 'mouse', { actorType: 'god', ownerId: 'old-G', playerId: 'B' });
  const declared = use('parrot', { id: 'god-use', actorType: 'god', ownerId: 'old-G', playerId: 'B', sourceUseId: grant.declaration.id,
    payload: { copiedAnimalKey: 'mouse', targetId: 'C' } });
  const input = room([], { god: { boundPlayerId: 'A' } }, { roundNumber: 2,
    rounds: [archive(1, { god: { boundPlayerId: 'B' }, submissions: [grant, declared] })] });
  const previous = readRoomHistory(input).previousGame(), item = previous.declarations.find(row => row.useId === declared.declaration.id);
  assert.equal(item.ownerId, 'old-G'); assert.equal(item.subjectId, 'B'); assert.equal(item.animalKey, 'mouse');
  assert.equal(item.origin, 'symbiosis'); assert.equal(item.grantUseId, grant.declaration.id);
});

test('architecture §5 public actions: native skunk + copied skunk + God skunk → three independent active use/grant relations', () => {
  // Catalog permits God to borrow a selected skunk; other selected animals
  // cannot be borrowed, so native parrot plus God parrot is not public reachability.
  const g = publicCombatGame({ picks: { 0: 'skunk', 1: 'parrot' }, godAnimal: 'skunk' });
  const nativeId = g.declare(0, { targetId: g.ids[2] });
  const grantId = g.declare(1, { mode: 'copy', targetId: g.ids[0] });
  const copiedId = g.declare(1, { mode: 'use', targetId: g.ids[4] });
  const godId = g.declare(null, { targetId: g.ids[5] }, { god: true });
  g.start(); g.bind();
  const before = structuredClone(g.room());
  const result = readRoomScoreInputs(g.room(), { instances: deriveGrants(g.room()), records: roomRecords(g.room()) });
  const active = result.activationInputs.filter(row => row.animalKey === 'skunk');
  assert.deepEqual(active.map(row => [row.origin, row.useId, row.grantUseId]), [
    ['native', nativeId, null], ['copy', copiedId, grantId], ['symbiosis', godId, null],
  ]);
  assert.equal(active[2].ownerId, g.room().god.id); assert.equal(active[2].subjectId, g.subject);
  assert.equal(active[2].instanceId, instanceIdFor('symbiosis', g.room().god.id, 'skunk'));
  assert.equal(result.diagnostics.length, 0);
  assert.deepEqual(g.room(), before);
});

test('architecture §5 public actions: God parrot copies mouse → copied animal retains symbiosis origin and its real copy grant ID', () => {
  const g = publicCombatGame({ picks: { 0: 'mouse' }, godAnimal: 'parrot' });
  g.declare(0, { targetId: g.ids[2] });
  const grantId = g.declare(null, { mode: 'copy', targetId: g.ids[0] }, { god: true });
  const useId = g.declare(null, { mode: 'use', targetId: g.ids[5] }, { god: true });
  g.start(); g.bind();
  const result = readRoomScoreInputs(g.room());
  const active = result.activationInputs.find(row => row.useId === useId);
  assert.equal(active.origin, 'symbiosis'); assert.equal(active.actorType, 'god');
  assert.equal(active.grantUseId, grantId); assert.equal(active.legacyRequestId, useId);
  assert.equal(active.selectedAnimalKey, 'parrot'); assert.equal(active.animalKey, 'mouse');
  assert.equal(active.subjectId, g.subject);
});

test('D5 public corrections: God panda old binding observation → derived entry follows current human correction without rewriting snapshot', () => {
  const g = publicCombatGame({ godAnimal: 'panda' }); g.start(); g.combat(1, 6, 6); g.bind();
  const original = structuredClone(g.room().current.records.decisions.godBinding);
  // The executor merges the recorded manualBinding into the detached rule input
  // (command.mjs ruleInput): tests must read that merged view of the CURRENT room,
  // including corrections written after the binding snapshot.
  const merged = snapshot => {
    const value = structuredClone(snapshot), binding = value.current.records.decisions.godBinding;
    if (binding) Object.assign(value.current.god, { boundPlayerId: binding.playerId, boundAtGameRound: binding.gameRound,
      ...(binding.alivePlayerIds ? { alivePlayerIds: binding.alivePlayerIds } : {}),
      ...(binding.rankings ? { rankingsAtBinding: binding.rankings } : {}) });
    return value;
  };
  g.action(g.judge, 'set_elimination_round', { playerId: g.ids[6], gameRound: 12 });
  const result = readRoomScoreInputs(merged(g.room()));
  assert.deepEqual(result.bindings.god.alivePlayerIds, original.alivePlayerIds);
  assert.equal(result.bindings.god.alivePlayerIds.includes(g.ids[6]), false);
  assert.equal(result.bindings.god.confirmedAlivePlayerIds.includes(g.ids[6]), true);
  assert.deepEqual(g.room().current.records.decisions.godBinding, original);
});

const entryRoom = (current = {}) => room([], { godAnimalKey: 'panda', god: { boundPlayerId: 'A',
  boundAtGameRound: 8, effectStartRound: 9, alivePlayerIds: ['A', 'B', 'C'] }, ...current });
const entry = value => readRoomScoreInputs(value).bindings.god.confirmedAlivePlayerIds;
const death = (victimId, gameRound, extra = {}) => ({ id: `death:${victimId}:${gameRound}`, killerId: 'A', victimId,
  gameRound, lethal: true, ...extra });
const eliminationFact = (playerId, gameRound, extra = {}) => ({ id: `fact:${playerId}`, kind: 'eliminationRound',
  key: { playerId }, value: { gameRound }, status: 'accepted', scope, version: 1, ...extra });

test('D5 entry observation: historical scalar without current ownership → cannot manufacture a human correction', () => {
  const value = entryRoom({ facts: { eliminationRounds: { B: 6, D: 12 } } });
  assert.deepEqual(entry(value), ['A', 'B', 'C']);
  value.observationInputs.automatic.ingestSettlementLedger = ledger({});
  value.current.records.facts.settlementOwnership = { scope, placements: {}, slots: {}, eliminations: { B: { authority: 'human', value: 6 }, D: { authority: 'human', value: 12 } } };
  assert.deepEqual(entry(value), ['A', 'C', 'D']);
  value.current.records.facts.settlementOwnership.eliminations.B.value = 7;
  value.current.records.facts.settlementOwnership.eliminations.D.value = 11;
  assert.deepEqual(entry(value), ['A', 'B', 'C']);
  value.current.records.facts.settlementOwnership.scope = { ...scope, attemptId: 'previous' };
  assert.deepEqual(entry(value), ['A', 'B', 'C']);
});

test('D4/D5 entry observation: physical death before, at and after the binding round → inclusive round boundary', () => {
  const value = entryRoom();
  setReportCases(value, 'combatEvents', [death('B', 7), death('C', 8), death('D', 9)].map(claim => ({ claim })));
  assert.deepEqual(entry(value), ['A', 'C', 'D']);
  assert.deepEqual(value.current.god.alivePlayerIds, ['A', 'B', 'C']);
});

test('D4 entry observation: earlier valid death suppresses ghost killer; inactive and pending evidence do not rewrite entry', () => {
  const value = entryRoom();
  setReportCases(value, 'combatEvents', [
    { claim: death('B', 6) }, { claim: death('D', 7, { killerId: 'B' }) },
    { observation: death('C', 6, { ingestCombat: { state: 'suspended', authority: 'ingest_auto' } }) },
  ]);
  setReportCases(value, 'combatClaims', [{ claim: death('D', 9), review: { id: death('D', 9).id, status: 'pending' } }]);
  assert.deepEqual(entry(value), ['A', 'C']);
});

test('facts-contract entry: explicit human elimination fact wins over automatic death and preserves saved binding input', () => {
  const value = entryRoom({ facts: { entries: [eliminationFact('B', 12), eliminationFact('D', 12)] } });
  setReportCases(value, 'combatEvents', [{ observation: death('B', 6, { ingestCombat: { state: 'active', authority: 'ingest_auto' } }) }]);
  const before = structuredClone(value);
  assert.deepEqual(entry(value), ['A', 'B', 'C', 'D']);
  assert.deepEqual(value, before);
  value.current.records.facts.entries.push(eliminationFact('D', 6, { id: 'conflicting-fact' }));
  assert.deepEqual(entry(value), ['A', 'B', 'C']);
});

test('facts-contract entry: only current automatic physical facts update entry; stale pool cannot override observation', () => {
  const value = entryRoom({ factPool: { scope, facts: [{ kind: 'eliminationRound', key: { playerId: 'D' },
    state: 'known', value: { gameRound: 12 }, source: 'ingest_auto', refs: [] }] } });
  assert.deepEqual(entry(value), ['A', 'B', 'C', 'D']);
  value.observationInputs.factPool.scope = { ...scope, roomRound: 2 };
  assert.deepEqual(entry(value), ['A', 'B', 'C']);
});

test('facts-contract entry: puffer projection and blast-written scalar → never become physical entry evidence', () => {
  const value = entryRoom({ facts: { eliminationRounds: { B: 6, D: 12 } }, pufferfishAutomaticEliminations: { B: 6, D: 12 } });
  const physical = createRoomFacts(value), projected = physical.withProjection({ eliminations: [
    { playerId: 'B', outcome: { state: 'known', value: 6, source: 'puffer_projection' } },
    { playerId: 'D', outcome: { state: 'known', value: 12, source: 'puffer_projection' } },
  ] });
  assert.deepEqual(symbiosisEntryAlivePlayerIds(value, projected), ['A', 'B', 'C']);
  delete value.current.god.alivePlayerIds;
  assert.equal(symbiosisEntryAlivePlayerIds(value, projected), null);
});
