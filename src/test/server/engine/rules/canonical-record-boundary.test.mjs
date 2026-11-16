import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { submittedUse, setDeclarations } from '#test/server/support/declaration-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import { compileSourceInputs } from '#server/engine/room/records/source-inputs.mjs';
import { contentHash } from '#server/ingest/service/store.mjs';
import { observationScope } from '#server/engine/rules/shared/observation-inputs.mjs';
import { derive } from '#server/engine/rules/kernel/derive.mjs';
import { RULE_SET } from '#server/engine/rules/index.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import dog from '#server/engine/rules/animals/dog.mjs';
import hedgehog from '#server/engine/rules/animals/hedgehog.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { coverageFingerprint } from '#server/engine/rules/adapters/coverage-records.mjs';
import { qualifyCoverageReviews, postgameReviewDependencies } from '#server/engine/rules/kernel/coverage-reviews.mjs';

const roster = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const physical = () => ({ id: 'physical', meta: { gameNumber: 1 }, phase: 'playing',
  players: roster.map(id => ({ id })), current: { records: { decisions: createDecisionRecords(),
    declarations: createDeclarationRecords(), draft: createDraftRecords({ rulesVersion: '1013' }),
    facts: { ...createFactRecords(), physicalPlacements: roster, eliminationRounds: { B: 12 } },
    receipts: createReceiptRecords(), observations: createObservationRecords() } },
  observationInputs: { scope: { roomId: 'physical', roomRound: 1, attemptId: null, gameUuid: null },
    diagnostics: [], penalties: [], registrations: [], sourceInputs: [], selectedSnapshotAdmission: null } });

// These are explicitly authored current source inputs, not a legacy-body parser.
// Compilation is the write boundary; the reader only dereferences exact raw proof.
const originalReference = original => ({ kind: original.kind, documentHash: contentHash(original) });
function sourceInput(kind, original, path, { data, coordinates = {}, binding = {}, identity = {}, key = {}, evidenceRefs = [] }) {
  return { kind, origin: { source: originalReference(original), path }, authority: 'automatic',
    sourceState: { activity: 'active', status: null, withdrawal: 'live', reportedDispute: 'none' },
    coordinates, binding, reference: { identity, key, evidenceRefs }, missing: [], data };
}
function admitOriginal(room, original, inputs) {
  const document = structuredClone(original), reference = originalReference(document), scope = observationScope(room);
  const resolve = candidate => candidate.kind === reference.kind && candidate.documentHash === reference.documentHash ? document : null;
  const admitted = compileSourceInputs({ scope, owner: { kind: 'admission', id: 'fixture-admission', document: reference },
    originals: [reference], inputs }, { resolve });
  room.observationInputs = { scope, diagnostics: [], penalties: [], registrations: [],
    sourceInputs: admitted.payload.inputs, selectedSnapshotAdmission: null,
    resolveSourceValue(pointer) {
      assert.deepEqual(pointer.source, reference);
      return pointer.path.reduce((value, key) => { assert.ok(Object.hasOwn(value, key)); return value[key]; }, document);
    } };
}
// A RAM proof resolver is not persisted JSON and must be retained separately.
function copyRoom(room) {
  const { observationInputs, ...persisted } = room;
  const { resolveSourceValue, ...boundary } = observationInputs;
  return { ...structuredClone(persisted), observationInputs: { ...structuredClone(boundary),
    ...(resolveSourceValue ? { resolveSourceValue } : {}) } };
}
const reviews = room => { const derived = derive(RULE_SET, room); return qualifyCoverageReviews(room, derived.links, derived); };

test('fact facade requires canonical coordinates and never exposes legacy timing queries', () => {
  const room = physical(), before = copyRoom(room), facts = createRoomFacts(room);
  assert.throws(() => facts.get('eliminationRound', { playerId: 'B', compatibility: true }), /canonical coordinates/);
  assert.equal(facts.get('eliminationRound', { playerId: 'B' }).value, 12);
  assert.deepEqual(room, before);
});

test('restored incomplete accepted initial armor is a conflict, never an authoritative partial opening frame', () => {
  const room = physical();
  room.current.records.facts.entries.push({ id: 'incomplete', kind: 'armor.initial', status: 'accepted', version: 1,
    scope: { roomId: room.id, roomRound: 1, attemptId: null }, key: {}, value: { initialArmorByPlayer: { A: 5 } } });
  const before = copyRoom(room), row = createRoomFacts(room).get('armor.initial', { playerId: 'A' });
  assert.equal(row.state, 'conflict'); assert.equal(row.reason, 'manual_fact_invalid');
  assert.deepEqual(room, before);
});

for (const [animal, kind, value] of [
  [dog, 'survival.killable', { playerId: 'A', gameRound: 10, triggered: true }],
  [hedgehog, 'damage', { playerId: 'A', killerId: 'B', gameRound: 10, thresholdMet: true }],
]) test(`${animal.key} requires real measurements instead of a legacy trigger flag`, () => {
  const rules = createRuleSet([animal], { facts: FACT_DEFINITIONS });
  const builder = scenario({ ruleSet: rules }).players(roster).pick('A', animal.key).rankings(roster)
    .record('game.terminal', { kind: 'rules' }, { gameRound: 12 });
  assert.throws(() => builder.record(kind, { playerId: 'A', gameRound: 10 }, value), /请核对/);
  // Restored legacy source corruption is a defensive reader boundary, not a legal room write.
  const room = structuredClone(builder.productRoom());
  if (kind === 'damage') room.current.damageReports = [{ id: 'legacy', playerId: 'A', gameRound: 10,
    status: 'approved', ...value }];
  else room.current.battleReports = [{ id: 'legacy', playerId: 'A', gameRound: 10, metric: 'survival',
    status: 'approved', ...value }];
  const input = { ruleSet: rules, ...derive(rules, room) };
  const result = runPipeline(input);
  assert.equal(result.effects.some(effect => effect.delta !== undefined), false);
  assert.ok(result.needs.some(need => need.query.kind === kind));
});

test('coverage fingerprint follows physical inputs and ignores derived score/old puffer caches', () => {
  const room = physical(), dependencies = { requestId: 'use', factKinds: ['kill'] };
  const baseline = coverageFingerprint(room, dependencies), changed = copyRoom(room);
  changed.current.rankings = roster.toReversed(); changed.current.pufferfishAutomaticEliminations = { B: 2 };
  changed.current.skillResults = [{ playerId: 'A', totalScore: 999 }];
  assert.equal(coverageFingerprint(changed, dependencies), baseline);
  changed.current.records.facts.physicalPlacements = roster.toReversed();
  assert.notEqual(coverageFingerprint(changed, dependencies), baseline);
  for (const author of [
    input => { input.current.records.facts.settlementOwnership = { scope: { roomId: room.id, roomRound: 1, attemptId: null, gameUuid: null },
      placements: {}, slots: {}, eliminations: { B: { authority: 'human', value: null } } }; },
    input => {
      const original = { kind: 'direct_companion', payload: { scope: observationScope(input),
        raw: { acceptedFacts: { placements: { A: { value: 2 } } } } } };
      admitOriginal(input, original, [sourceInput('settlement-attestation', original, ['payload', 'raw'],
        { data: { container: 'object', scopeClaim: { kind: 'unscoped' } } }),
      sourceInput('accepted-physical', original, ['payload', 'raw', 'acceptedFacts', 'placements', 'A'],
        { data: { factKind: 'placement.final', value: 2 }, binding: { playerId: 'A' } })]);
    },
    input => {
      const original = { kind: 'direct_companion', payload: { scope: observationScope(input), raw: { scope: { roomRound: 2 } } } };
      admitOriginal(input, original, [sourceInput('settlement-attestation', original, ['payload', 'raw'],
        { data: { container: 'object', scopeClaim: { kind: 'unusable' } } })]);
    },
  ]) {
    const corrected = copyRoom(room); author(corrected);
    assert.notEqual(coverageFingerprint(corrected, dependencies), baseline, 'physical source and ownership changes retire coverage');
  }
});

test('coverage fingerprint: resealing unchanged observations with an unrelated fact preserves review, but a relevant value change retires it', () => {
  const room = physical(), dependencies = { requestId: 'use', factKinds: ['kill'] };
  const fact = { kind: 'kill', key: { victimId: 'B', gameRound: 12 }, state: 'known',
    value: { killerId: 'C', lethal: true }, refs: [{ kind: 'kill', identity: { eventId: 'physical-kill', seq: 1 },
      evidenceRefs: [{ eventId: 'physical-kill', seq: 1, snapshotDigest: 'first-seal' }] }] };
  const unrelated = { kind: 'tavern.upgrade', key: { playerId: 'A', gameRound: 12 }, value: { upgraded: true } };
  const publish = (includeUnrelated = false) => {
    const original = { kind: 'direct_companion', payload: { scope: observationScope(room),
      raw: { observations: [fact, ...(includeUnrelated ? [unrelated] : [])] } } };
    const evidence = { source: originalReference(original), path: ['payload', 'raw', 'observations', 0, 'refs', 0] };
    const inputs = [sourceInput('physical-measurement', original, ['payload', 'raw', 'observations', 0],
      { data: { factKind: 'kill', key: fact.key, value: fact.value }, evidenceRefs: [evidence] })];
    if (includeUnrelated) inputs.push(sourceInput('physical-measurement', original, ['payload', 'raw', 'observations', 1],
      { data: { factKind: 'tavern.upgrade', key: unrelated.key, value: unrelated.value } }));
    admitOriginal(room, original, inputs);
  };
  publish();
  const baseline = coverageFingerprint(room, dependencies);
  fact.refs[0].evidenceRefs[0].snapshotDigest = 'next-seal';
  publish(true);
  assert.equal(coverageFingerprint(room, dependencies), baseline);
  fact.value.killerId = 'D';
  publish(true);
  assert.notEqual(coverageFingerprint(room, dependencies), baseline);
});

function spider(room, noTrigger) {
  room.roster = { ...room.roster, judges: [{ id: 'J', name: 'Judge' }] };
  room.current.records.draft.picks.A = 'spider';
  setDeclarations(room, { uses: [submittedUse({ id: 'spider-use', animalKey: 'spider', playerId: 'A', kind: 'use', payload: { targetId: 'B' } })], reviews: [{ id: 'spider-use', status: 'approved', reviewAuthority: 'human' }] });
  const fingerprint = coverageFingerprint(room, postgameReviewDependencies('spider-use'));
  room.current.records.facts.coverageClaims = [{ id: 'check', skillRequestId: 'spider-use', playerId: 'A', noTrigger, fingerprint,
    submittedBy: { role: 'judge', id: 'J', name: 'Judge' },
    coverageBaseline: { checkId: 'check', requestId: 'spider-use',
      scope: { roomId: room.id, roomRound: 1, attemptId: null, gameUuid: null }, fingerprint } }];
  room.current.records.decisions.reportReviews.coverageClaims = [{ id: 'check', status: 'approved',
    resolvedBy: { role: 'judge', id: 'J', name: 'Judge' } }];
}

test('human postgame attestation requires a current grant and exact physical fingerprint, not a saved legacy approval', () => {
  const room = physical(); spider(room, true);
  assert.equal(reviews(room).length, 1);
  const before = copyRoom(room); room.current.records.facts.physicalPlacements = roster.toReversed();
  assert.deepEqual(reviews(room), []);
  assert.deepEqual(reviews(before).map(row => row.checkId), ['check']);
});

test('physical authority correction changing the actual killer invalidates the old human attestation even when noTrigger stays false', () => {
  const room = physical();
  room.current.records.facts.settlementOwnership = { scope: { roomId: room.id, roomRound: 1, attemptId: null, gameUuid: null },
    placements: {}, slots: {}, eliminations: { B: { authority: 'human', value: 12 } } };
  const events = [
    { id: 'death-old', killerId: 'D', victimId: 'B', gameRound: 10, lethal: true,
      authority: 'ingest_auto', ingestCombat: { state: 'active', authority: 'ingest_auto' } },
    { id: 'death-current', killerId: 'C', victimId: 'B', gameRound: 12, lethal: true,
      authority: 'ingest_auto', ingestCombat: { state: 'active', authority: 'ingest_auto' } },
  ];
  const publish = (automaticOwner = false) => {
    const scope = observationScope(room), ledger = { scope, ownership: { eliminations: automaticOwner
      ? { B: { authority: 'ingest_auto', value: 12 } } : {} } };
    const original = { kind: 'direct_companion', payload: { scope, raw: { events, ledger } } };
    const inputs = events.map((event, index) => sourceInput('combat-event', original, ['payload', 'raw', 'events', index],
      { data: { killerId: event.killerId, victimId: event.victimId, lethal: event.lethal },
        coordinates: { gameRound: event.gameRound }, identity: { eventId: event.id }, key: { id: event.id } }));
    inputs.push(sourceInput('settlement-attestation', original, ['payload', 'raw', 'ledger'],
      { data: { container: 'object', scopeClaim: { kind: 'coordinates', value: scope }, scope } }));
    if (automaticOwner) inputs.push(sourceInput('source-ownership', original,
      ['payload', 'raw', 'ledger', 'ownership', 'eliminations', 'B'],
      { data: { category: 'eliminations', value: 12, sourceAuthority: 'automatic', scope }, key: { key: 'B' } }));
    admitOriginal(room, original, inputs);
  };
  publish(); spider(room, false);
  const before = copyRoom(room);
  assert.deepEqual(createRoomFacts(room).observe('kill').value.map(row => row.id), ['death-current']);
  assert.equal(reviews(room).length, 1);
  delete room.current.records.facts.settlementOwnership.eliminations.B;
  publish(true);
  assert.deepEqual(createRoomFacts(room).observe('kill').value.map(row => row.id), ['death-old']);
  assert.deepEqual(reviews(room), []);
  assert.equal(reviews(before).length, 1);
});
