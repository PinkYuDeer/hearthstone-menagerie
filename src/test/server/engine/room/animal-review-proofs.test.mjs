import { animalRoomCommands } from '#server/engine/room/commands/animal-commands.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { recordAnimalReviewProof } from '#server/engine/room/records/animal-review-proofs.mjs';
import { convertDraftSection } from '#scripts/maintenance/room-record-conversion/draft.mjs';
import { convertDeclarationsSection } from '#scripts/maintenance/room-record-conversion/declarations.mjs';
import { convertDecisionsSection } from '#scripts/maintenance/room-record-conversion/decisions.mjs';
import { resolveAbilityReferenceIdentity } from '#server/engine/rules/kernel/declaration-inputs.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { PREGAME_COMMANDS } from '#server/engine/room/commands/pregame.mjs';
import { INGEST_COMMANDS } from '#server/engine/room/commands/ingest.mjs';
import { POSTGAME_DECISION_COMMANDS } from '#server/engine/room/commands/postgame-decisions.mjs';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { room, setup, physicalFact, ids, at, command } from '#test/server/engine/room/support/fixture.mjs';
import { buildRoom, setStored, stored } from '#test/server/support/room-builder.mjs';

const own = (value, key) => Object.hasOwn(value, key);
const clone = structuredClone;
function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
const definition = key => productionRuleSet().animals.find(animal => animal.key === key);

test('definition dispatch and single-update reducers never inspect the previous judgeUpdates', () => {
  for (const key of ['panda', 'viper', 'deer']) {
    const review = {};
    Object.defineProperty(review, 'judgeUpdates', { get() { throw new Error('score-time history replay is forbidden'); } });
    Object.assign(review, recordAnimalReviewProof(review, { id: 'new-original-command', kind: 'request_revision', payload: { targetId: null } }, definition(key)));
    assert.equal(own(review, 'pandaRulingProof'), key === 'panda');
    assert.equal(own(review, 'viperTargetProof'), key === 'viper');
  }
});

const conversionOptions = { label: 'proof.current', sectionKind: 'current', roomRound: 1,
  room: buildRoom({ id: 'proof-room', players: ids, phase: 'postgame' }) };
function legacySection(animal, payload, updates) {
  return { picks: { A: 'parrot', B: animal }, skills: [
    { id: 'old-copy', playerId: 'A', animalKey: 'parrot', kind: 'copy', createdAt: '2026-11-01T00:00:00Z',
      status: 'rejected', withdrawn: true, payload: { mode: 'copy', targetId: 'B', copiedAnimalKey: animal } },
    { id: 'animal-ruling', playerId: 'A', animalKey: 'parrot', kind: 'use', sourceUseId: 'old-copy',
      createdAt: '2026-11-01T00:01:00Z', status: 'approved', payload: { mode: 'use', copiedAnimalKey: animal, ...clone(payload) }, judgeUpdates: clone(updates) },
    { id: 'new-copy', playerId: 'A', animalKey: 'parrot', kind: 'copy', createdAt: '2026-11-02T00:00:00Z',
      status: 'approved', payload: { mode: 'copy', targetId: 'B', copiedAnimalKey: 'cat' } },
  ] };
}
function splitOriginal(input) {
  const section = clone(input);
  convertDraftSection(section, conversionOptions); convertDeclarationsSection(section, conversionOptions);
  return section;
}
function asExistingJ(section) {
  const result = clone(section);
  result.records.decisions = { declarationReviews: result.skills };
  delete result.skills;
  return result;
}
function convertOnce(section) {
  const discarded = [];
  assert.equal(convertDecisionsSection(section, { ...conversionOptions, discarded }), true);
  const after = clone(section), discardAfter = clone(discarded);
  assert.equal(convertDecisionsSection(section, { ...conversionOptions, discarded }), false);
  assert.deepEqual(section, after); assert.deepEqual(discarded, discardAfter);
  return { review: section.records.decisions.declarationReviews.find(row => row.id === 'animal-ruling'), discarded };
}

const viperAudits = [
  { id: 'old-hit', kind: 'request_revision', payload: { hits: [{ gameRound: 6, targetRank: 2, targetId: 'B' }] }, original: null },
  { id: 'last-without-binding', kind: 'request_revision', payload: { gameRound: 7, targetRank: 3 } },
  { kind: 'request_revision', payload: { hits: [{ targetId: null }] } },
  { id: 'target-confirmed', kind: 'viper_target_confirmation', payload: { targetId: 'C' } },
];
for (const existing of [false, true]) {
  test(`copied Viper ${existing ? 'existing J' : 'original D → S → J'} preserves target, last revision and exact historical FK`, () => {
    const input = freeze(legacySection('viper', { gameRound: 7, targetRank: 3, targetId: 'C' }, viperAudits));
    const inputBefore = clone(input), split = splitOriginal(input);
    const section = existing ? asExistingJ(split) : split;
    const declarations = clone(section.records.declarations), bytes = JSON.stringify(viperAudits);
    const { review, discarded } = convertOnce(section);
    assert.deepEqual(review.payload, { targetId: 'C' });
    assert.deepEqual(review.viperTargetProof, { explicitTargetHistory: true, lastRevision: { recordId: 'last-without-binding' } });
    assert.equal(JSON.stringify(review.judgeUpdates), bytes);
    assert.equal(section.records.declarations.uses.find(row => row.id === review.id).sourceUseId, 'old-copy');
    assert.deepEqual(section.records.declarations, declarations);
    assert.equal(discarded.some(row => row.path.join('.').endsWith('payload.targetId')), false);
    assert.deepEqual(input, inputBefore);
  });
}

for (const existing of [false, true]) for (const empty of [false, true]) {
  test(`copied passive Panda ${existing ? 'existing J' : 'original D → S → J'} preserves ${empty ? 'explicit empty' : 'actual'} adjudication without S`, () => {
    const payload = { overrides: empty ? [] : [{ playerId: 'C', delta: -1, reason: 'original timing' }], simultaneousPlayerIds: empty ? [] : ['D'] };
    const audits = [{ id: 'first-ruling', kind: 'panda_adjudication', payload: { overrides: [{ playerId: 'C', delta: 1 }] } },
      { id: 'last-ruling', kind: 'panda_adjudication', payload: clone(payload) }, { kind: 'request_revision', payload: {} }];
    const input = freeze(legacySection('panda', payload, audits)), before = clone(input);
    const split = splitOriginal(input), section = existing ? asExistingJ(split) : split;
    const ref = clone((existing ? section.records.decisions.declarationReviews : section.skills).find(row => row.id === 'animal-ruling').abilityRef);
    const uses = clone(section.records.declarations.uses), { review, discarded } = convertOnce(section);
    assert.deepEqual(review.payload, payload); assert.deepEqual(review.pandaRulingProof, { recordId: 'last-ruling' });
    assert.deepEqual(review.abilityRef, ref); assert.equal(ref.animalKey, 'parrot'); assert.equal(ref.sourceUseId, 'old-copy');
    assert.equal(section.records.declarations.uses.some(row => row.id === review.id), false);
    assert.deepEqual(section.records.declarations.uses, uses);
    assert.equal(JSON.stringify(review.judgeUpdates), JSON.stringify(audits));
    assert.equal(discarded.some(row => row.path.join('.').includes('payload.overrides') || row.path.join('.').includes('payload.simultaneousPlayerIds')), false);
    const view = { ...conversionOptions.room, current: section };
    const resolved = resolveAbilityReferenceIdentity(view, review, { animals: productionRuleSet().animals });
    assert.equal(resolved.identity.animalKey, 'panda'); assert.equal(resolved.identity.grantUseId, 'old-copy');
    assert.equal(resolved.identity.selectedAnimalKey, 'parrot'); assert.deepEqual(resolved.diagnostics, []);
    assert.deepEqual(input, before);
  });
}

test('existing legal typed proofs take precedence over contradictory later original audits', () => {
  for (const animal of ['panda', 'viper']) {
    const payload = animal === 'panda' ? { overrides: [], simultaneousPlayerIds: [] } : { gameRound: 7, targetRank: 3, targetId: 'C' };
    const section = asExistingJ(splitOriginal(legacySection(animal, payload, [{ id: 'later-audit', kind: 'request_revision', payload: { targetId: 'D' } }])));
    const review = section.records.decisions.declarationReviews.find(row => row.id === 'animal-ruling');
    const field = animal === 'panda' ? 'pandaRulingProof' : 'viperTargetProof';
    review[field] = animal === 'panda' ? { recordId: 'already-compiled-original' }
      : { explicitTargetHistory: false, lastRevision: { recordId: 'already-compiled-original' } };
    const beforeProof = clone(review[field]), bytes = JSON.stringify(review.judgeUpdates);
    const { review: after } = convertOnce(section);
    assert.deepEqual(after[field], beforeProof); assert.equal(JSON.stringify(after.judgeUpdates), bytes);
  }
});

for (const existing of [false, true]) for (const failure of ['missing', 'duplicate', 'foreign-owner']) {
  test(`copied passive ${existing ? 'existing J' : 'raw J'} ${failure} source fails atomically instead of choosing a current copy`, () => {
    const split = splitOriginal(legacySection('panda', { overrides: [], simultaneousPlayerIds: [] },
      [{ id: 'ruling', kind: 'panda_adjudication', payload: { overrides: [] } }]));
    const section = existing ? asExistingJ(split) : split;
    const review = (existing ? section.records.decisions.declarationReviews : section.skills).find(row => row.id === 'animal-ruling');
    if (failure === 'missing') delete review.abilityRef.sourceUseId;
    if (failure === 'duplicate') section.records.declarations.uses.push(clone(section.records.declarations.uses.find(row => row.id === 'old-copy')));
    if (failure === 'foreign-owner') section.records.declarations.uses.find(row => row.id === 'old-copy').playerId = 'B';
    const before = clone(section), discarded = [{ value: 'previous evidence' }];
    assert.throws(() => convertDecisionsSection(section, { ...conversionOptions, discarded }), /unresolved original ability reference/);
    assert.deepEqual(section, before); assert.deepEqual(discarded, [{ value: 'previous evidence' }]);
    // A frozen archive keeps the review as a generic one instead; it still never picks a current copy.
    const archived = clone(before);
    convertDecisionsSection(archived, { ...conversionOptions, sectionKind: 'archive', discarded: [] });
    assert.ok(archived.records.decisions.declarationReviews.some(row => row.id === 'animal-ruling'));
  });
}

for (const [field, invalid] of [['pandaRulingProof', null], ['pandaRulingProof', { recordId: 3 }],
  ['viperTargetProof', { explicitTargetHistory: 'true' }], ['viperTargetProof', { explicitTargetHistory: true, lastRevision: { recordId: 'x', binding: { gameRound: '6', targetRank: 2, targetId: 'B' } } }]]) {
  test(`invalid existing ${field} is not repaired by replaying its original audit: ${JSON.stringify(invalid)}`, () => {
    const section = asExistingJ(splitOriginal(legacySection('panda', { overrides: [] }, [{ id: 'real', kind: 'panda_adjudication' }])));
    section.records.decisions.declarationReviews.find(row => row.id === 'animal-ruling')[field] = invalid;
    const before = clone(section), discarded = [];
    assert.throws(() => convertDecisionsSection(section, { ...conversionOptions, discarded }), /invalid (pandaRulingProof|viperTargetProof|viper revision binding)/);
    assert.deepEqual(section, before); assert.deepEqual(discarded, []);
  });
}

function readAnimalProof(animal, { registration = null, review, payload = {}, board = null, withdrawn = false } = {}) {
  const view = freeze(room({ phase: 'playing' }));
  const use = freeze({ id: 'animal-ruling', playerId: 'A', ownerId: 'A', actorType: 'player', animalKey: animal,
    kind: 'use', revision: 0, withdrawal: { active: withdrawn }, payload: clone(payload) });
  const saved = freeze(clone(review)), original = clone(saved), candidate = freeze(clone(registration));
  const id = { useId: use.id, instanceId: `A:${animal}` };
  const run = selected => {
    const diagnostics = []; let boardReads = 0;
    const rows = definition(animal).records.resolutions(view, use, { id, registration: candidate, review: selected,
      diagnostic: row => diagnostics.push(row), readGameClock: () => ({ state: 'unknown' }),
      readTargetBoard: () => { boardReads++; return board ?? { state: 'unknown' }; } });
    return { rows, diagnostics, boardReads };
  };
  const result = run(saved), poisoned = { ...saved };
  Object.defineProperty(poisoned, 'judgeUpdates', { get() { throw new Error('animal reader must not replay historical audits'); } });
  assert.deepEqual(run(poisoned), result);
  assert.deepEqual(saved, original); assert.deepEqual(candidate, registration);
  return result;
}
const pandaCandidate = (extra = {}) => ({ kind: 'panda', useId: 'animal-ruling', registrationKey: 'panda:animal-ruling',
  withdrawn: false, sourceWithdrawal: 'live', proof: { recordType: 'settlementRegistration', recordId: 'original-panda-registration' },
  input: { source: 'recorded-human', overrides: [{ playerId: 'B', delta: 1 }], simultaneousPlayerIds: ['C'] }, ...extra });
const viperCandidate = (extra = {}) => ({ kind: 'viper', useId: 'animal-ruling', hitIndex: 0, registrationKey: 'viper:animal-ruling:0',
  withdrawn: false, proof: { recordType: 'settlementRegistration', recordId: 'original-viper-registration' },
  source: 'manual-registration', ...extra });
const contradictoryAudit = [{ id: 'legacy-later', kind: 'request_revision', payload: {
  overrides: [{ playerId: 'B', delta: 1 }], simultaneousPlayerIds: ['C'], gameRound: 99, targetRank: 8, targetId: 'H' } }];

test('Panda reader prefers typed explicit [] to recorded registration and contradictory original audit', () => {
  const { rows } = readAnimalProof('panda', { registration: pandaCandidate(), review: {
    payload: { overrides: [], simultaneousPlayerIds: [] }, pandaRulingProof: { recordId: 'actual-empty-ruling' }, judgeUpdates: contradictoryAudit } });
  assert.equal(JSON.stringify(rows[0]), JSON.stringify({ useId: 'animal-ruling', instanceId: 'A:panda', kind: 'pandaRuling',
    state: 'known', withdrawn: false, overrides: [], simultaneousPlayerIds: [], authority: 'human',
    provenance: { recordType: 'judgeUpdate', recordId: 'actual-empty-ruling' } }));
});

test('Panda source withdrawal blocks even a typed original ruling before payload is used', () => {
  const review = { payload: { overrides: [], simultaneousPlayerIds: [] }, pandaRulingProof: { recordId: 'ruling' }, judgeUpdates: contradictoryAudit };
  const { rows } = readAnimalProof('panda', { registration: pandaCandidate({ sourceWithdrawal: 'withdrawn', withdrawn: true }), review });
  assert.equal(rows[0].state, 'unknown'); assert.equal(rows[0].reason, 'withdrawn'); assert.equal(rows[0].withdrawn, true);
  assert.deepEqual(rows[0].overrides, []); assert.deepEqual(rows[0].simultaneousPlayerIds, []);
});

test('Panda unattested automatic source is not promoted to human proof by its original judgeUpdates', () => {
  const { rows } = readAnimalProof('panda', { registration: pandaCandidate({ input: { source: 'unattested-automatic' } }),
    review: { payload: { overrides: [], simultaneousPlayerIds: [] }, judgeUpdates: contradictoryAudit } });
  assert.equal(rows[0].state, 'unknown'); assert.equal(rows[0].reason, 'unproven_human_ruling');
});

test('Viper reader takes exact lastRevision binding, not a later historical revision, before stale registration digest', () => {
  const { rows } = readAnimalProof('viper', { payload: { gameRound: 6, targetRank: 2 },
    registration: viperCandidate({ declarationDigest: 'original-stale-digest' }), review: { payload: { targetId: 'B' },
      viperTargetProof: { explicitTargetHistory: true, lastRevision: { recordId: 'exact-current-revision',
        binding: { gameRound: 6, targetRank: 2, targetId: 'B' } } }, judgeUpdates: contradictoryAudit } });
  assert.equal(JSON.stringify(rows[0]), JSON.stringify({ useId: 'animal-ruling', instanceId: 'A:viper', kind: 'viperTarget',
    state: 'known', withdrawn: false, hitIndex: 0, gameRound: 6, targetRank: 2, targetId: 'B', pastGameEnd: false,
    authority: 'human', provenance: { recordType: 'judgeUpdate', recordId: 'exact-current-revision' } }));
});

test('Viper legacy registration attributes an unresolved record and a confirmed explicit target independently', () => {
  for (const [payload, state, authority] of [[{}, 'unknown', 'automatic'], [{ targetId: 'B' }, 'known', 'human']]) {
    const { rows } = readAnimalProof('viper', { payload: { gameRound: 6, targetRank: 2 },
      registration: viperCandidate({ source: 'legacy-registration' }), review: { payload } });
    assert.equal(rows[0].state, state);
    assert.equal(rows[0].authority, authority);
    assert.equal(rows[0].provenance.recordId, 'original-viper-registration');
  }
});

test('Viper last identified revision without binding never borrows an older complete binding from audit', () => {
  const { rows } = readAnimalProof('viper', { payload: { gameRound: 6, targetRank: 2 },
    registration: viperCandidate({ declarationDigest: 'original-stale-digest' }), review: { payload: { targetId: 'B' },
      viperTargetProof: { explicitTargetHistory: true, lastRevision: { recordId: 'last-without-binding' } },
      judgeUpdates: [{ id: 'old-complete', kind: 'request_revision', payload: { gameRound: 6, targetRank: 2, targetId: 'B' } }] } });
  assert.equal(rows[0].state, 'unknown'); assert.equal(rows[0].reason, 'declaration_changed');
});

const targetBoard = { state: 'known', source: 'ingest_auto', refs: [{ id: 'original-board' }],
  value: { players: ids.map((playerId, index) => ({ playerId, place: index + 1, health: 20 })) } };
for (const explicitTargetHistory of [false, true]) {
  test(`Viper sticky explicit=${explicitTargetHistory} controls physical board fallback without reading original audits`, () => {
    const result = readAnimalProof('viper', { payload: { gameRound: 6, targetRank: 2 }, board: targetBoard,
      review: { payload: {}, viperTargetProof: { explicitTargetHistory, lastRevision: { recordId: 'latest-no-target' } }, judgeUpdates: contradictoryAudit } });
    assert.equal(result.boardReads, explicitTargetHistory ? 0 : 1);
    assert.equal(result.rows[0].state, explicitTargetHistory ? 'unknown' : 'known');
    if (explicitTargetHistory) assert.equal(result.rows[0].reason, 'awaiting_target');
    else { assert.equal(result.rows[0].targetId, 'B'); assert.equal(result.rows[0].provenance.recordType, 'physicalBoard'); }
  });
}

for (const origin of ['declaration', 'registration']) {
  test(`Viper ${origin} withdrawal takes precedence over matching typed revision proof and target board`, () => {
    const result = readAnimalProof('viper', { payload: { gameRound: 6, targetRank: 2 }, withdrawn: origin === 'declaration',
      registration: viperCandidate({ withdrawn: origin === 'registration' }), board: targetBoard, review: { payload: { targetId: 'B' },
        viperTargetProof: { explicitTargetHistory: true, lastRevision: { recordId: 'typed', binding: { gameRound: 6, targetRank: 2, targetId: 'B' } } },
        judgeUpdates: contradictoryAudit } });
    assert.equal(result.rows[0].state, 'unknown'); assert.equal(result.rows[0].reason, 'withdrawn'); assert.equal(result.boardReads, 0);
  });
}

const commands = [...PREGAME_COMMANDS, ...INGEST_COMMANDS, ...POSTGAME_DECISION_COMMANDS, ...animalRoomCommands(productionRuleSet())];
const raw = f => f.engine.getPrivateRoom('room');
// The proofs are internal review records: no page shows them, and reading the pages changes nothing.
function assertPublicProofBoundary(f, requestId) {
  const before = f.engine.serialize();
  assert.ok(declarationReview(raw(f), requestId));
  for (const token of ['player-A', 'judge']) {
    const page = JSON.stringify(f.engine.getRoomPage('room', token));
    if (token === 'judge') assert.ok(page.includes(requestId), 'the judge page still shows the declaration');
    for (const key of ['pandaRulingProof', 'viperTargetProof', 'reviewAuthority', 'judgeUpdates']) {
      assert.equal(page.includes(key), false, `${token} ${key}`);
    }
  }
  assert.deepEqual(f.engine.serialize(), before);
}

test('real Viper pregame revision/resolve/withdraw and later playing confirmation preserve proof, audit and DTO', () => {
  const input = room({ phase: 'pregame' }); stored(input).draft.picks.A = 'viper';
  const f = setup(commands, {}, input);
  f.act('request_skill', { payload: { gameRound: 6, targetRank: 2 } }, 'player-A');
  const use = declarationUses(raw(f))[0], original = declarationReview(raw(f), use.id);
  assert.equal(own(original, 'viperTargetProof'), false);
  let auditBytes = JSON.stringify(original.judgeUpdates), auditLength = original.judgeUpdates.length;
  f.act('revise_skill', { requestId: use.id, version: 0, payload: { gameRound: 7, targetRank: 3 } }, 'player-A');
  let review = declarationReview(raw(f), use.id);
  assert.deepEqual(review.viperTargetProof, { explicitTargetHistory: false, lastRevision: { recordId: review.judgeUpdates.at(-1).id } });
  assert.equal(JSON.stringify(review.judgeUpdates.slice(0, auditLength)), auditBytes);
  assertPublicProofBoundary(f, use.id);
  auditBytes = JSON.stringify(review.judgeUpdates); auditLength = review.judgeUpdates.length;
  f.act('resolve_skill', { requestId: use.id, approved: true, payload: { gameRound: 8, targetRank: 4 },
    note: 'original human supplement' });
  review = declarationReview(raw(f), use.id);
  assert.equal(review.judgeUpdates.at(-1).kind, 'request_revision');
  assert.deepEqual(review.viperTargetProof.lastRevision, { recordId: review.judgeUpdates.at(-1).id });
  assert.equal(JSON.stringify(review.judgeUpdates.slice(0, auditLength)), auditBytes);
  assertPublicProofBoundary(f, use.id);
  const revision = clone(review.viperTargetProof.lastRevision), beforeWithdrawal = f.engine.serialize();
  assert.throws(() => f.act('confirm_viper_target', { requestId: use.id, payload: { targetId: 'B' } }), { status: 409 });
  assert.deepEqual(f.engine.serialize(), beforeWithdrawal);
  const proof = clone(review.viperTargetProof);
  auditBytes = JSON.stringify(review.judgeUpdates); auditLength = review.judgeUpdates.length;
  f.act('withdraw_skill', { requestId: use.id }, 'player-A');
  review = declarationReview(raw(f), use.id);
  assert.deepEqual(review.viperTargetProof, proof); assert.equal(review.status, 'rejected');
  assert.equal(JSON.stringify(review.judgeUpdates.slice(0, auditLength)), auditBytes);
  assert.equal(review.judgeUpdates.at(-1).kind, 'withdrawal');
  assertPublicProofBoundary(f, use.id);
  // Branch from the actual approved record into a saved playing carrier. The
  // confirmation command has never been legal in pregame, nor withdrawal in playing.
  const playing = clone(beforeWithdrawal); setStored(playing.rooms.room, 'phase', 'playing'); f.engine.restore(playing);
  review = declarationReview(raw(f), use.id);
  auditBytes = JSON.stringify(review.judgeUpdates); auditLength = review.judgeUpdates.length;
  f.act('confirm_viper_target', { requestId: use.id, payload: { targetId: 'B' } });
  review = declarationReview(raw(f), use.id);
  assert.deepEqual(review.viperTargetProof, { explicitTargetHistory: true, lastRevision: revision });
  assert.equal(review.payload.targetId, 'B'); assert.equal(review.judgeUpdates.at(-1).kind, 'viper_target_confirmation');
  assert.equal(JSON.stringify(review.judgeUpdates.slice(0, auditLength)), auditBytes);
  assertPublicProofBoundary(f, use.id);
  const confirmed = f.engine.serialize();
  assert.throws(() => f.act('withdraw_skill', { requestId: use.id }, 'player-A'), { status: 409 });
  assert.deepEqual(f.engine.serialize(), confirmed);
});

function pandaInput(anchor) {
  const input = room({ phase: 'postgame' }); stored(input).draft.picks.A = 'panda';
  stored(input).facts.physicalPlacements = [...ids]; physicalFact(input, 'game.terminal', { kind: 'rules' }, { gameRound: 20 });
  if (anchor) stored(input).decisions.declarationReviews.push({ id: 'original-passive-anchor', status: 'approved',
    reviewAuthority: 'human', approvedAt: at, resolvedAt: at,
    abilityRef: { animalKey: 'panda', playerId: 'A', ownerId: 'A', actorType: 'player' },
    judgeUpdates: [{ id: 'original-passive-audit', kind: 'original_human_note', payload: { original: null } }] });
  return input;
}

test('real Panda adjudication updates its original J anchor, including explicit [] proof, without creating passive S', () => {
  const f = setup(commands, {}, pandaInput(true)), before = declarationReview(raw(f), 'original-passive-anchor');
  f.act('adjudicate_panda', { requestId: before.id, payload: {
    overrides: [{ playerId: 'B', delta: -1, reason: 'actual earlier elimination' }], simultaneousPlayerIds: ['C'] } });
  let review = declarationReview(raw(f), before.id);
  assert.deepEqual(review.pandaRulingProof, { recordId: review.judgeUpdates.at(-1).id });
  assert.equal(JSON.stringify(review.judgeUpdates.slice(0, before.judgeUpdates.length)), JSON.stringify(before.judgeUpdates));
  assertPublicProofBoundary(f, before.id);
  const auditBytes = JSON.stringify(review.judgeUpdates), count = review.judgeUpdates.length;
  f.act('adjudicate_panda', { requestId: before.id, payload: { overrides: [], simultaneousPlayerIds: [] } });
  review = declarationReview(raw(f), before.id);
  assert.deepEqual(review.payload, { overrides: [], simultaneousPlayerIds: [] });
  assert.deepEqual(review.pandaRulingProof, { recordId: review.judgeUpdates.at(-1).id });
  assert.equal(JSON.stringify(review.judgeUpdates.slice(0, count)), auditBytes);
  assert.deepEqual(declarationUses(raw(f)), []); assert.equal(stored(raw(f)).decisions.declarationReviews.length, 1);
  assertPublicProofBoundary(f, before.id);
});

test('native Panda without an existing J anchor records actual rule history only, never synthetic J or S', () => {
  const f = setup(commands, {}, pandaInput(false));
  f.act('adjudicate_panda', { playerId: 'A', payload: { overrides: [], simultaneousPlayerIds: [] } });
  assert.deepEqual(declarationUses(raw(f)), []); assert.deepEqual(stored(raw(f)).decisions.declarationReviews, []);
  const history = stored(raw(f)).decisions.ruleHistory;
  assert.equal(history.length, 1); assert.equal(history[0].kind, 'panda_adjudication');
  assert.deepEqual(history[0].overrides, []); assert.deepEqual(history[0].simultaneousPlayerIds, []);
  const before = f.engine.serialize();
  for (const token of ['player-A', 'judge']) {
    const declarations = f.engine.getRoomPage('room', token).registrations.filter(row => row.subject.useId);
    assert.deepEqual(declarations, [], token);
  }
  assert.deepEqual(f.engine.serialize(), before);
});

// Extension permission is per original animal, not the union of every animal's fields.
test('review record boundary accepts only owned extensions and hides future internal fields by default', () => {
  const edit = command('edit_review', { recordPaths: ['current.records.decisions.declarationReviews'],
    write(previous, payload) { return { patch: { 'current.records.decisions.declarationReviews':
      stored(previous).decisions.declarationReviews.map(review => ({ ...review, ...payload.fields })) } }; } });
  const f = setup([edit], {}, pandaInput(true));
  f.act('edit_review', { fields: { pandaRulingProof: { recordId: 'actual-ruling' } } });
  assert.deepEqual(declarationReview(raw(f), 'original-passive-anchor').pandaRulingProof, { recordId: 'actual-ruling' });
  for (const fields of [{ viperTargetProof: { explicitTargetHistory: true } }, { calculatedScore: 99 }]) {
    const before = f.engine.serialize();
    assert.throws(() => f.act('edit_review', { fields }), /Record contains a projected field/);
    assert.deepEqual(f.engine.serialize(), before);
  }
  const ruleSet = { ...productionRuleSet(), animals: productionRuleSet().animals.map(animal => animal.key !== 'panda' ? animal
    : { ...animal, records: { ...animal.records, recordFields: () => ['futureReviewProof'] } }) };
  const g = setup([edit], { ruleSet }, pandaInput(true));
  g.act('edit_review', { fields: { futureReviewProof: { recordId: 'future-original' } } });
  assert.deepEqual(declarationReview(raw(g), 'original-passive-anchor').futureReviewProof, { recordId: 'future-original' });
  for (const token of ['judge', 'player-A', 'observer']) {
    assert.equal(JSON.stringify(g.engine.getRoomPage('room', token)).includes('futureReviewProof'), false, token);
  }
});

test('revising a copy retains its withdrawn dependent proof without granting that proof to the new animal', () => {
  const input = room({ phase: 'pregame' });
  stored(input).draft.picks = { A: 'parrot', B: 'viper', C: 'cat', D: 'rabbit' };
  const edit = command('edit_old_proof', { recordPaths: ['current.records.decisions.declarationReviews'],
    write(previous, payload) { return { patch: { 'current.records.decisions.declarationReviews':
      stored(previous).decisions.declarationReviews.map(review => review.id === payload.requestId
        ? { ...review, viperTargetProof: { explicitTargetHistory: true } } : review) } }; } });
  const f = setup([...PREGAME_COMMANDS, edit], {}, input);
  f.act('request_skill', { payload: { mode: 'copy', targetId: 'B' } }, 'player-A');
  const copyId = declarationUses(raw(f))[0].id;
  f.act('request_skill', { payload: { mode: 'use', gameRound: 6, targetRank: 2 } }, 'player-A');
  const useId = declarationUses(raw(f)).find(use => use.kind !== 'copy').id;
  f.act('revise_skill', { requestId: useId, version: 0, payload: { mode: 'use', gameRound: 7, targetRank: 3 } }, 'player-A');
  const before = clone(declarationReview(raw(f), useId)), proof = before.viperTargetProof;
  for (const [version, targetId] of [[0, 'C'], [1, 'D']]) {
    f.act('revise_skill', { requestId: copyId, version, payload: { mode: 'copy', targetId } }, 'player-A');
    const use = declarationUses(raw(f)).find(row => row.id === useId), review = declarationReview(raw(f), useId);
    assert.equal(use.withdrawal.active, true); assert.equal(use.payload.copiedAnimalKey, 'viper');
    assert.deepEqual(review.viperTargetProof, proof);
    assert.deepEqual(review.judgeUpdates.slice(0, before.judgeUpdates.length), before.judgeUpdates);
  }
  const saved = f.engine.serialize();
  assert.throws(() => f.act('edit_old_proof', { requestId: useId }), /Record contains a projected field/);
  assert.deepEqual(f.engine.serialize(), saved);
});
