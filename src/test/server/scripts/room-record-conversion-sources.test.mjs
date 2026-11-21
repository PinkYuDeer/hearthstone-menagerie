import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalJson, contentHash } from '#server/ingest/service/store.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { decodeLegacySourceSet } from '#scripts/maintenance/room-record-conversion/source-input-decoder.mjs';

const scope = { roomId: 'synthetic-sources', roomRound: 2, attemptId: 'attempt-original', gameUuid: 'game-original' };
const automatic = { source: 'companion' };
function fixture() {
  const repository = createObservationRepository(), sources = [];
  const add = (field, value, kind = 'legacy_automatic', originalScope = scope) => {
    const transaction = repository.begin();
    const reference = transaction.stage({ kind, payload: { scope: structuredClone(originalScope), field, value } });
    transaction.commit(); sources.push(reference); return reference;
  };
  const decode = (options = {}) => decodeLegacySourceSet({ scope, sources, resolve: repository.resolve, ...options });
  const bytes = () => sources.map(source => canonicalJson(repository.resolve(source)));
  return { repository, sources, add, decode, bytes };
}
const rows = document => document.payload.inputs;
const evidenceValues = (context, refs) => refs.map(ref => ref.path.reduce((value, key) => value[key], context.repository.resolve(ref.source)));

for (const field of ['combatEvents', 'combatReports', 'battleReports', 'damageReports', 'achievementReports']) {
  test(`T01 partial ${field} remains partial and immutable without F-shaped defaults`, () => {
    const context = fixture(), source = context.add(field, [automatic, { id: 'human', authority: 'human' }]);
    const before = context.bytes(), refs = structuredClone(context.sources), document = context.decode();
    assert.equal(rows(document).length, 1);
    const [row] = rows(document);
    assert.deepEqual(row.origin, { source, path: ['payload', 'value', 0] });
    assert.deepEqual(row.coordinates, {}); assert.deepEqual(row.binding, {});
    assert.deepEqual(row.data, field === 'achievementReports' ? { replaySeed: false } : {});
    assert.equal(row.authority, 'automatic');
    assert.deepEqual(row.sourceState, { activity: 'active', status: null, withdrawal: 'live', reportedDispute: 'none' });
    assert.equal(Object.hasOwn(row, 'id'), false); assert.equal(Object.hasOwn(row.data, 'lethal'), false);
    assert.deepEqual(context.bytes(), before); assert.deepEqual(context.sources, refs);
    assert.equal(contentHash(context.repository.resolve(source)), source.documentHash);
    assert.deepEqual(context.decode(), document); assert.ok(Object.isFrozen(document));
  });
}
for (const sourceRow of [{ authority: 'ingest_auto' }, { ingestCombat: { authority: 'ingest_auto' } }, { source: 'ingest_auto' }]) {
  test(`T02 automatic admi ${JSON.stringify(sourceRow)}`, () => {
    const context = fixture(); context.add('combatReports', [{ ...sourceRow, reviewedAt: 'original-review' }]);
    assert.equal(rows(context.decode())[0].authority, 'human');
  });
}
test('T03 forward kind/h', () => {
  const context = fixture(), first = context.add('combatReports', [{ ...automatic, id: 'A', damage: 1 }]);
  const second = context.add('combatReports', [{ ...automatic, id: 'B', damage: 2 }]);
  context.sources.push(first); context.add('combatReports', [{ ...automatic, damage: 'invalid' }]);
  context.add('combatReports', [{ ...automatic, damage: 99 }], 'legacy_automatic', { ...scope, gameUuid: 'other' });
  assert.deepEqual(rows(context.decode()).map(row => row.data.damage), [2]);
  assert.deepEqual(rows(context.decode())[0].origin.source, second);
});
for (const clear of [null, []]) test(`T04 explicit ${JSON.stringify(clear)} clears a previous field`, () => {
  const context = fixture(); context.add('combatReports', [{ ...automatic, damage: 2 }]);
  const clearRef = context.add('combatReports', clear);
  assert.deepEqual(rows(context.decode()), []); assert.ok(context.decode().payload.originals.some(ref => ref.documentHash === clearRef.documentHash));
});
for (const value of [[{ ...automatic, status: null }], [{ ...automatic, status: 0 }], {}]) {
  test(`T05 only invalid k ${JSON.stringify(value)}`, () => {
    const context = fixture(); context.add('combatReports', value); const before = context.bytes();
    assert.throws(() => context.decode(), /invalid_legacy_source_field/); assert.deepEqual(context.bytes(), before);
  });
}
for (const mode of ['missing', 'hash', 'kind']) test(`T06 referenced ${mode} original refuses before any result`, () => {
  const context = fixture(), ref = context.add('combatReports', [automatic]);
  const before = context.bytes();
  const resolve = mode === 'missing' ? () => null : mode === 'hash'
    ? () => ({ kind: ref.kind, payload: { scope, field: 'combatReports', value: [] } })
    : () => ({ kind: 'legacy_unique_formal', payload: { scope, field: 'combatReports', value: [automatic] } });
  assert.throws(() => context.decode({ resolve }), /invalid_legacy_source_document/); assert.deepEqual(context.bytes(), before);
});
test('T07 only missing n', () => {
  const context = fixture(); assert.deepEqual(rows(context.decode()), []);
  context.add('ingestRuleObservations', { opaque: ['not', 'facts'] });
  context.add('executionPenalties', [{ cached: 4 }], 'legacy_unique_formal');
  assert.deepEqual(rows(context.decode()), []);
});
for (const [saved, expected] of [
  [{}, { activity: 'active', status: null, withdrawal: 'live', reportedDispute: 'none' }],
  [{ ingestCombat: {} }, { activity: 'inactive', status: null, withdrawal: 'live', reportedDispute: 'none' }],
  [{ ingestCombat: { state: 'active' }, status: '', verdict: 'suspended' }, { activity: 'active', status: 'neutral', withdrawal: 'live', reportedDispute: 'none' }],
  [{ status: 'withdrawn', verdict: 'conflict', withdrawn: false }, { activity: 'active', status: 'withdrawn', withdrawal: 'live', reportedDispute: 'always' }],
  [{ verdict: 'suspended', withdrawn: true }, { activity: 'active', status: null, withdrawal: 'withdrawn', reportedDispute: 'without-status' }],
  [{ status: 'suspended', verdict: 'satisfied' }, { activity: 'active', status: 'suspended', withdrawal: 'live', reportedDispute: 'none' }],
]) test(`T08 four independe ${JSON.stringify(saved)}`, () => {
  const context = fixture(); context.add('combatReports', [{ ...automatic, ...saved }]);
  assert.deepEqual(rows(context.decode())[0].sourceState, expected);
});
for (const [skillRequestId, requestId, expected] of [['use', undefined, 'use'], [undefined, 'use', 'use'], ['use', 'use', 'use'], ['', '', '']]) {
  test(`T09 single/equal r ${JSON.stringify([skillRequestId, requestId])}`, () => {
    const context = fixture(), row = { ...automatic };
    if (skillRequestId !== undefined) row.skillRequestId = skillRequestId;
    if (requestId !== undefined) row.requestId = requestId;
    context.add('combatReports', [row]);
    assert.equal(rows(context.decode())[0].binding.requestId, expected);
    assert.equal(rows(context.decode())[0].reference.identity.requestId, expected);
  });
}
for (const pair of [['left', 'right'], ['', 'right'], ['left', '']]) test(`T10 unequal origin ${JSON.stringify(pair)}`, () => {
  const context = fixture(); context.add('combatReports', [{ ...automatic, skillRequestId: pair[0], requestId: pair[1] }]);
  const before = context.bytes(); assert.throws(() => context.decode(), /ambiguous_request_fk/); assert.deepEqual(context.bytes(), before);
});
test('T11 damage keeps t', () => {
  const context = fixture(); context.add('damageReports', [{ ...automatic, id: 'damage', playerId: 'loser', entries: [
    { gameRound: 5, targetId: 'target-not-killer', damage: 3 },
    { gameRound: 5, targetId: 'other-target', killerId: 'real-killer', damage: 4, id: 'entry-original', occurrence: 7, outcome: 'tie' },
    { gameRound: 6, targetId: 'target', damage: 1 },
    { gameRound: 5, targetId: 'target', damage: 2 },
  ] }]);
  const [row] = rows(context.decode()), [first, second, third, fourth] = row.data.entries;
  assert.equal(first.targetId, 'target-not-killer'); assert.equal(Object.hasOwn(first, 'killerId'), false);
  assert.equal(first.outcome, 'loss'); assert.equal(first.occurrence, 1); assert.equal(third.occurrence, 1); assert.equal(fourth.occurrence, 3);
  assert.deepEqual(first.reference.identity.entry, { killerId: null, gameRound: 5, damage: 3, outcome: null });
  assert.deepEqual(first.reference.key.entryIdentity, first.reference.identity.entry);
  assert.equal(second.reference.identity.entryId, 'entry-original'); assert.equal(second.occurrence, 7);
  assert.equal(Object.hasOwn(first, 'id'), false); assert.equal(row.binding.playerId, 'loser');
});
test('T12 combat event p', () => {
  const context = fixture(); context.add('combatEvents', [{ ...automatic, id: 'event-1', victimId: 'victim', gameRound: 4,
    ingestEvidenceVersion: 2, ingestKillCoverageThroughRound: 4 }]);
  const [row] = rows(context.decode()); assert.deepEqual(row.reference.identity, { eventId: 'event-1' });
  assert.equal(row.data.victimId, 'victim'); assert.equal(row.data.ingestKillCoverageThroughRound, 4);
  assert.equal(Object.hasOwn(row.data, 'damage'), false); assert.equal(Object.hasOwn(row.data, 'lethal'), false);
});
test('T13 opening accept', () => {
  const context = fixture(); context.add('ingestOpeningRegistrations', [{ playerId: 'A', gameRound: 4,
    conclusion: { opponentId: 'B', ghost: false }, evidenceRefs: [{ untouched: 'opening-original' }] }]);
  const [row] = rows(context.decode()); assert.equal(row.kind, 'opening-observation');
  assert.deepEqual(row.data, { opponentId: 'B', ghost: false }); assert.deepEqual(row.reference, { identity: {}, key: {}, evidenceRefs: [] });
  assert.deepEqual(row.binding, { playerId: 'A' });
});
test('T14 exact ledger p', () => {
  const context = fixture(), proof = { authority: 'ingest_auto', signed: ['keep-original-domain', 7] };
  const source = context.add('combatReports', [{ ...automatic, id: 'report', ingestCombat: { state: 'inactive', logicalKey: 'key',
    evidenceRefs: [proof] }, evidenceRefs: [{ source: 'report', value: 1 }] }]);
  const ledger = context.add('ingestCombatLedger', { scope, registrations: {
    first: { recordId: 'report', logicalKey: 'key', appliedPlan: { evidenceRefs: [proof, { source: 'ledger', value: 2 }], result: 'not-an-input' } },
    second: { recordId: 'report', logicalKey: 'key', appliedPlan: { evidenceRefs: [{ source: 'ledger-2', value: 3 }] } },
    unrelated: { recordId: 'other', logicalKey: 'key', appliedPlan: { evidenceRefs: [{ excluded: true }] } },
  } });
  const records = { facts: { claims: [{ id: 'report', killerId: 'new-F-coordinate' }] }, decisions: { status: 'approved' }, execution: { score: 99 } };
  const before = canonicalJson(records), bytes = context.bytes(), [row] = rows(context.decode({ records }));
  assert.equal(row.origin.source.documentHash, source.documentHash); assert.equal(row.sourceState.activity, 'inactive');
  assert.equal(row.reference.dependencies.length, 2); assert.ok(row.reference.dependencies.every(ref => ref.source.documentHash === ledger.documentHash));
  const evidence = evidenceValues(context, row.reference.evidenceRefs); assert.equal(evidence.length, 4); assert.ok(evidence.some(value => canonicalJson(value) === canonicalJson(proof)));
  assert.equal(Object.hasOwn(row.data, 'result'), false); assert.equal(Object.hasOwn(row.reference.key, 'killerId'), false);
  assert.equal(canonicalJson(records), before); assert.deepEqual(context.bytes(), bytes);
});
test('T15 missing==missi', () => {
  const context = fixture(); context.add('combatReports', [{ ...automatic, ingestCombat: { state: 'active' } }]);
  context.add('ingestCombatLedger', { scope, registrations: { guessed: { appliedPlan: { evidenceRefs: [{ proof: true }] } } } });
  const before = context.bytes(); assert.throws(() => context.decode(), /ambiguous_legacy_evidence_join/); assert.deepEqual(context.bytes(), before);
});
test('T16 empty unrelate', () => {
  const context = fixture(); context.add('combatReports', [automatic]);
  context.add('ingestCombatLedger', { registrations: { unused: { appliedPlan: { evidenceRefs: [{ untouched: true }] } } } });
  assert.deepEqual(rows(context.decode())[0].reference.evidenceRefs, []);
});
test('T17 settlement phy', () => {
  const context = fixture(); context.add('ingestSettlementLedger', { scope, automaticPlacements: ['A', null, 'B'],
    automaticEliminationRounds: { A: '05', B: null }, ownership: { placements: { A: { authority: 'human', value: 1 } },
      slots: { 2: { authority: 'obsolete', value: 'B' } }, eliminations: { A: { authority: 'ingest_auto', value: '5' } } },
    acceptedFacts: { placements: { A: { scope, authority: 'human', status: 'accepted', value: 1, dispute: { original: true }, eventId: 'accepted-event' } },
      eliminations: { B: { authority: 'ingest_auto', value: null } },
      roundStartBoards: { 4: { authority: 'human', value: { players: [{ playerId: 'A', place: 1, health: 20, opaque: true }] } } } },
    proof: { scope, snapshotRef: { digest: 'original-digest', snapshotId: 'original-seal' }, conflicts: [{ authority: 'old-signature' }],
      verifiedOutcomes: [{ playerId: 'A', rank: 1, evidenceRefs: [{ originalProof: true }] }] },
    registrations: { opaque: { settled: true, score: 99 } },
  });
  const document = context.decode(), all = rows(document), positions = all.find(row => row.kind === 'physical-positions');
  assert.deepEqual(positions.data.placements, ['A', null, 'B']);
  assert.deepEqual(all.find(row => row.kind === 'physical-deaths').data.eliminationRounds, { A: 5, B: null });
  const ownership = all.filter(row => row.kind === 'source-ownership'); assert.equal(ownership.length, 3);
  assert.equal(ownership.find(row => row.data.category === 'slots').data.sourceAuthority, 'other');
  assert.equal(ownership.find(row => row.data.category === 'eliminations').data.value, 5);
  const accepted = all.filter(row => row.kind === 'accepted-physical'); assert.equal(accepted.length, 3);
  assert.equal(accepted[0].sourceState.reportedDispute, 'always'); assert.equal(accepted[0].reference.commitment.eventId, 'accepted-event');
  const board = accepted.find(row => row.data.factKind === 'board.recruitStart'); assert.deepEqual(board.coordinates, { gameRound: 4 });
  assert.deepEqual(board.data.value.players, [{ playerId: 'A', place: 1, health: 20 }]);
  const proof = all.find(row => row.kind === 'settlement-attestation'); assert.deepEqual(evidenceValues(context, proof.data.conflicts), [{ authority: 'old-signature' }]);
  assert.equal(all.some(row => Object.hasOwn(row.data, 'score') || Object.hasOwn(row.data, 'settled')), false);
});
for (const value of ['bad', '-1', '1.2']) test(`T18 non-digit elim ${value}`, () => {
  const context = fixture(); context.add('ingestSettlementLedger', { automaticEliminationRounds: { A: value } });
  const before = context.bytes(); assert.throws(() => context.decode(), /invalid_legacy_elimination_round/); assert.deepEqual(context.bytes(), before);
});
for (const authority of ['old', '', undefined]) test(`T19 accepted physi ${String(authority)}`, () => {
  const context = fixture(), saved = { value: 1 };
  if (authority !== undefined) saved.authority = authority;
  context.add('ingestSettlementLedger', { acceptedFacts: { placements: { A: saved } } });
  assert.throws(() => context.decode(), /invalid_legacy_accepted_authority/);
});
test('T20 execution fini', () => {
  const context = fixture(); context.add('formalExecutionEvidence', [
    { ...automatic, requirement: 'maximum_six_minions', verdict: 'conflict', gameRound: 4, details: { observedCount: 7, boardComplete: false, final: 'not-input' } },
    { ...automatic, requirement: 'upgrade_tavern', verdict: 'withdrawn', details: { upgraded: false, toTier: null } },
    { source: 'judge', requirement: 'maximum_six_minions', details: { observedCount: 6 } },
    { ...automatic, requirement: 'unknown-requirement', details: {} },
  ]);
  const all = rows(context.decode()); assert.equal(all.length, 3);
  assert.deepEqual(all[0].data.details, { observedCount: 7, boardComplete: false });
  assert.deepEqual(all[2].data.requirement, { kind: 'other' });
  assert.equal(all[0].sourceState.reportedDispute, 'none'); assert.equal(all[1].sourceState.status, 'withdrawn');
  assert.equal(Object.hasOwn(all[0].data, 'verdict'), false);
});
test('T21 upgrade raw re', () => {
  const context = fixture(); context.add('upgradeAssessments', [{ source: 'judge', playerId: 'A', gameRound: 4,
    acceptedCannotUpgrade: true, upgradeCost: 7, availableCoins: 1, canUpgrade: false, shortfall: 6, verdict: 'withdrawn',
    evidenceRefs: [{ signature: 'upgrade-original' }], evidenceDigest: 'raw-commitment' }], 'legacy_unique_formal');
  const [row] = rows(context.decode()); assert.equal(row.authority, 'human'); assert.equal(row.sourceState.status, 'withdrawn');
  assert.equal(row.data.acceptedCannotUpgrade, true); assert.equal(row.data.upgradeCost, 7);
  assert.equal(Object.hasOwn(row.data, 'canUpgrade'), false); assert.equal(Object.hasOwn(row.data, 'shortfall'), false);
  assert.deepEqual(evidenceValues(context, row.reference.evidenceRefs), [{ signature: 'upgrade-original' }]);
});
test('T22 clock/context', () => {
  const context = fixture(); for (const [field, value] of Object.entries({ version: 2, roomRound: scope.roomRound, gameUuid: scope.gameUuid, enabled: true,
    gameClock: { gameRound: 7, phase: 'combat', version: 2, roomRound: scope.roomRound }, gameClockRevision: 3,
    gameClockBinding: { roomRound: scope.roomRound, gameUuid: scope.gameUuid, refs: [{ sourceId: 'original-source', seq: 8, eventId: 'event', intervalId: null }] } }))
    context.add(field, value, 'legacy_unique_formal');
  const all = rows(context.decode()); assert.deepEqual(all.find(row => row.kind === 'context').data, { version: 2, roomRound: scope.roomRound, gameUuid: scope.gameUuid, enabled: true });
  const clock = all.find(row => row.kind === 'clock'); assert.equal(clock.data.clock.gameRound, 7); assert.equal(clock.data.revision, 3);
  assert.equal(clock.data.binding.refs[0].seq, 8); assert.equal(clock.reference.dependencies.length, 3);
});
test('T23 null UUID adop', () => {
  const context = fixture(), originalScope = { ...scope, gameUuid: null };
  const source = context.add('combatReports', [{ ...automatic, gameRound: 4 }], 'legacy_automatic', originalScope), before = context.bytes();
  assert.throws(() => context.decode(), /invalid_legacy_source_field/);
  assert.equal(rows(context.decode({ allowUnboundGame: true })).length, 1);
  assert.deepEqual(context.repository.resolve(source).payload.scope, originalScope); assert.deepEqual(context.bytes(), before);
  assert.throws(() => context.decode({ allowUnboundGame: true, scope: { ...scope, attemptId: 'new-attempt' } }), /invalid_legacy_source_field/);
});
test('T24 duplicate evid', () => {
  const context = fixture(), shared = { z: 1, a: 'signature' };
  const source = context.add('combatReports', [{ ...automatic, evidenceRefs: [shared], ingestCombat: { evidenceRefs: [shared] } }]);
  const [row] = rows(context.decode()); assert.equal(row.reference.evidenceRefs.length, 1);
  assert.deepEqual(row.reference.evidenceRefs[0], { source, path: ['payload', 'value', 0, 'evidenceRefs', 0] });
});
test('T25 unbound raw ad', () => {
  const context = fixture(), unbound = { ...scope, gameUuid: null };
  context.add('combatReports', [{ ...automatic, id: 'report', ingestCombat: { logicalKey: 'key' } }], 'legacy_automatic', unbound);
  context.add('ingestCombatLedger', { scope: unbound, registrations: { original: { recordId: 'report', logicalKey: 'key',
    appliedPlan: { evidenceRefs: [{ mustNotBePromoted: true }] } } } }, 'legacy_automatic', unbound);
  const before = context.bytes(), [row] = rows(context.decode({ allowUnboundGame: true }));
  assert.deepEqual(row.reference.evidenceRefs, []); assert.deepEqual(context.bytes(), before);
});
test('T26 partial settle', () => {
  const context = fixture(); context.add('ingestSettlementLedger', { automaticPlacements: [null, 'A'], automaticEliminationRounds: { A: null },
    ownership: { placements: { A: { value: 2 } } }, acceptedFacts: { placements: { A: { authority: 'human', value: 2 } } }, proof: {} });
  const all = rows(context.decode()); assert.equal(all.length, 5);
  assert.ok(all.every(row => !Object.hasOwn(row.data, 'scope')));
  assert.equal(Object.hasOwn(all.find(row => row.kind === 'source-ownership').data, 'sourceAuthority'), false);
});
test('T27 existing canon', () => {
  const context = fixture(); context.add('combatReports', [{ ...automatic, damage: 2 }]);
  const transaction = context.repository.begin(), penalty = transaction.stage({ kind: 'penalty_inputs', payload: { untouched: true } }),
    registration = transaction.stage({ kind: 'registration_inputs', payload: { untouched: 'registration' } });
  transaction.commit(); context.sources.push(penalty, registration); const before = context.bytes();
  const document = context.decode(); assert.equal(rows(document).length, 1);
  assert.equal(document.payload.originals.some(ref => ['penalty_inputs', 'registration_inputs'].includes(ref.kind)), false);
  assert.deepEqual(context.bytes(), before); assert.ok(context.sources.includes(penalty) && context.sources.includes(registration));
});
test('T28 battle preserv', () => {
  const context = fixture(); context.add('battleReports', [{ ...automatic, playerId: 'A', actorType: 'player', gameRound: 5,
    skillRequestId: 'original-use', opponentId: 'B', outcome: 'win', metric: 'courage', tribes: ['野兽'], armor: 0,
    survived: false, targetId: 'opaque-old-target' }]);
  const [row] = rows(context.decode()); assert.equal(row.kind, 'battle-report');
  assert.deepEqual(row.binding, { playerId: 'A', actorType: 'player', requestId: 'original-use' });
  assert.deepEqual(row.data, { opponentId: 'B', outcome: 'win', metric: 'courage', tribes: ['野兽'], armor: 0, survived: false });
  assert.equal(Object.hasOwn(row.binding, 'animalKey'), false); assert.equal(Object.hasOwn(row.data, 'targetId'), false);
});
test('T29 namespace sele', () => {
  const context = fixture(); context.add('formalExecutionPenalties', [{ ...automatic, delta: -2 }]);
  context.add('executionPenalties', [{ source: 'judge', delta: -99 }], 'legacy_unique_formal');
  assert.deepEqual(rows(context.decode()), []); assert.equal(context.sources.length, 2);
});
test('T30 early-end reco', () => {
  const context = fixture(); context.add('earlyGameEndObservations', { scope, knownRound: 8, winnerId: 'opaque', terminal: true });
  const [row] = rows(context.decode()); assert.equal(row.kind, 'early-end'); assert.deepEqual(row.data, { scope, knownRound: 8 });
});
for (const field of ['gameClock', 'gameClockBinding', 'gameClockRevision', 'enabled']) test(`T31 explicit forma ${field} null is kept distinct from absent`, () => {
  const context = fixture(); context.add(field, null, 'legacy_unique_formal');
  const all = rows(context.decode()); assert.equal(all.length, 1);
  assert.deepEqual(all[0].data, { [field === 'gameClock' ? 'clock' : field === 'gameClockBinding' ? 'binding' : field === 'gameClockRevision' ? 'revision' : field]: null });
});
for (const [label, original, expected] of [
  ['missing', undefined, { kind: 'unscoped' }], ['null', null, { kind: 'unscoped' }],
  ['empty', {}, { kind: 'unusable' }], ['partial', { roomId: scope.roomId }, { kind: 'unusable' }],
  ['scalar', 'old-scope', { kind: 'unusable' }], ['array', [], 'invalid-original'],
  ['invalid-round', { ...scope, roomRound: -1 }, 'invalid-original'],
  ['full', scope, { kind: 'coordinates', value: scope }],
  ['unbound-full', { ...scope, gameUuid: null }, { kind: 'coordinates', value: { ...scope, gameUuid: null } }],
]) test(`T32 upgrade retain ${label} inner scope restriction without eligibility inference`, () => {
  const context = fixture(), saved = { source: 'judge', playerId: 'A', gameRound: 4, acceptedCannotUpgrade: true };
  if (original !== undefined) saved.scope = original;
  const unbound = original && original.gameUuid === null, outer = unbound ? { ...scope, gameUuid: null } : scope;
  const source = context.add('upgradeAssessments', [saved], 'legacy_unique_formal', outer), before = context.bytes();
  if (expected === 'invalid-original') {
    assert.throws(() => context.decode({ allowUnboundGame: !!unbound }), /invalid_legacy_source_field/);
    assert.deepEqual(context.bytes(), before); return;
  }
  const [row] = rows(context.decode({ allowUnboundGame: !!unbound }));
  assert.deepEqual(row.data.scopeClaim, expected); assert.equal(row.data.acceptedCannotUpgrade, true);
  assert.equal(Object.hasOwn(row.data, 'known'), false); assert.equal(Object.hasOwn(row.data, 'eligible'), false);
  assert.deepEqual(context.bytes(), before); assert.equal(contentHash(context.repository.resolve(source)), source.documentHash);
});
for (const [label, original] of [['missing', undefined], ['full', scope], ['unbound-full', { ...scope, gameUuid: null }]])
  test(`T33 execution pres ${label} original inner scope separately from adopted outer scope`, () => {
    const context = fixture(), unbound = original?.gameUuid === null, outer = unbound ? { ...scope, gameUuid: null } : scope;
    const saved = { ...automatic, playerId: 'A', requestId: 'original-use', gameRound: 4,
      requirement: 'upgrade_tavern', details: { upgraded: true } };
    if (original !== undefined) saved.scope = original;
    const source = context.add('formalExecutionEvidence', [saved], 'legacy_automatic', outer), before = context.bytes();
    const [row] = rows(context.decode({ allowUnboundGame: unbound }));
    assert.deepEqual(row.data.scopeClaim, original === undefined ? { kind: 'unscoped' } : { kind: 'coordinates', value: original });
    assert.equal(row.data.details.upgraded, true); assert.deepEqual(context.bytes(), before);
    assert.equal(contentHash(context.repository.resolve(source)), source.documentHash);
  });
for (const field of ['combatEvents', 'combatReports', 'battleReports', 'damageReports', 'achievementReports', 'ingestOpeningRegistrations'])
  test(`T34  ${field} never promotes opaque grant/index or unrelated actor extras to legacy eligibility`, () => {
    const context = fixture(), saved = { ...automatic, useId: { opaque: true }, instanceId: 7, hitIndex: 'opaque', gameRound: 3 };
    if (field !== 'battleReports' && field !== 'damageReports') Object.assign(saved, { actorType: 'opaque', animalKey: { opaque: true } });
    if (field === 'combatEvents' || field === 'combatReports') saved.occurrence = 2;
    context.add(field, [saved]); const [row] = rows(context.decode());
    assert.equal(Object.hasOwn(row.binding, 'useId'), false); assert.equal(Object.hasOwn(row.binding, 'instanceId'), false);
    assert.equal(Object.hasOwn(row.coordinates, 'hitIndex'), false);
    assert.equal(Object.hasOwn(row.data, 'scopeClaim'), false);
    if (field === 'combatEvents' || field === 'combatReports') assert.equal(row.coordinates.occurrence, 2);
  });
for (const [label, changed] of [
  ['valid', {}], ['wrong-phase', { phase: 'combat' }], ['wrong-round', { gameRound: 3 }],
  ['wrong-boundary', { boundary: 'combat_end' }], ['dead-conflict', { dead: true }],
]) test(`T35 accepted board ${label} physical assertions`, () => {
  const context = fixture(), board = { gameRound: 2, phase: 'recruit', boundary: 'round_start',
    players: Array.from({ length: 8 }, (_, index) => ({ playerId: `P${index}`, place: index + 1, health: 30 })) };
  const { dead, ...change } = changed; Object.assign(board, change);
  if (Object.hasOwn(changed, 'dead')) board.players[0].dead = dead;
  const source = context.add('ingestSettlementLedger', { scope, acceptedFacts: { roundStartBoards: {
    2: { scope, status: 'accepted', authority: 'ingest_auto', value: board,
      eventId: 'original-event', sealId: 'original-seal', cursor: 1, roomRev: 0, contextRevision: 0 },
  } } }), before = context.bytes();
  const [row] = rows(context.decode()); assert.equal(row.kind, 'accepted-physical');
  assert.deepEqual(row.data.value, board); assert.equal(row.coordinates.gameRound, 2);
  assert.equal(Object.hasOwn(row.data, 'known'), false); assert.equal(Object.hasOwn(row.data, 'state'), false);
  assert.deepEqual(context.bytes(), before); assert.equal(contentHash(context.repository.resolve(source)), source.documentHash);
});
for (const original of [null, false, true, 0, 1, 'invalid-original', {}, []])
  test(`T36 board named ph ${JSON.stringify(original)}`, () => {
    const context = fixture(), board = { gameRound: original, phase: original, boundary: original,
      players: [{ playerId: 'A', place: 1, health: 30, dead: original }] };
    context.add('ingestSettlementLedger', { scope, acceptedFacts: { roundStartBoards: { 2: {
      scope, status: 'accepted', authority: 'human', value: board,
    } } } }); const before = context.bytes(), [row] = rows(context.decode());
    const expected = original !== null && typeof original === 'object' ? { kind: 'unusable' } : original;
    assert.deepEqual(row.data.value, { gameRound: expected, phase: expected, boundary: expected,
      players: [{ playerId: 'A', place: 1, health: 30, dead: expected }] });
    assert.deepEqual(context.bytes(), before);
  });
test('T37 missing accept', () => {
  const context = fixture(); context.add('ingestSettlementLedger', { acceptedFacts: { roundStartBoards: { 2: {
    authority: 'human', value: { players: [{ playerId: 'A', place: 1, health: 30 }] },
  } } } }); const [row] = rows(context.decode());
  assert.deepEqual(row.data.value, { players: [{ playerId: 'A', place: 1, health: 30 }] });
});
for (const outcome of [undefined, null, 'win', 'loss', 'tie']) test(`T38 combat event o ${String(outcome)}`, () => {
  const context = fixture(), saved = { ...automatic, victimId: 'victim', damage: 3 };
  if (outcome !== undefined) saved.outcome = outcome;
  const source = context.add('combatEvents', [saved]), before = context.bytes(), [row] = rows(context.decode());
  assert.equal(Object.hasOwn(row.data, 'outcome'), outcome !== undefined);
  if (outcome !== undefined) assert.equal(row.data.outcome, outcome);
  assert.equal(row.data.damage, 3); assert.deepEqual(context.bytes(), before);
  assert.equal(contentHash(context.repository.resolve(source)), source.documentHash);
});
for (const outcome of ['', 'other', 0, false, {}, []]) test(`T39 unsupported co ${JSON.stringify(outcome)}`, () => {
  const context = fixture(); context.add('combatEvents', [{ ...automatic, outcome }]); const before = context.bytes();
  assert.throws(() => context.decode(), /invalid_legacy_combat_outcome/); assert.deepEqual(context.bytes(), before);
});
test('T40 combat claim o', () => {
  const context = fixture(); context.add('combatReports', [{ ...automatic, outcome: { opaque: true } }]);
  assert.equal(Object.hasOwn(rows(context.decode())[0].data, 'outcome'), false);
});
for (const [saved, terminationStatus, assessmentStatus, withdrawal] of [
  [{ withdrawn: true }, null, 'withdrawn', 'withdrawn'],
  [{ status: 'approved', verdict: 'withdrawn', withdrawn: false }, 'approved', 'withdrawn', 'live'],
  [{ status: 'rejected', verdict: 'satisfied', withdrawn: false }, 'rejected', 'rejected', 'live'],
  [{ verdict: 'withdrawn', withdrawn: false }, 'withdrawn', 'withdrawn', 'live'],
  [{ verdict: 'conflict', withdrawn: false }, 'conflict', null, 'live'],
  [{ status: '', verdict: 'withdrawn', withdrawn: false }, 'neutral', 'withdrawn', 'live'],
  [{ status: 'old-status', verdict: 'satisfied' }, 'neutral', 'neutral', 'live'],
]) test(`T41 execution term ${JSON.stringify(saved)}`, () => {
  const context = fixture(); context.add('formalExecutionEvidence', [{ ...automatic, gameRound: 5,
    requirement: 'maximum_six_minions', lethal: true, victimId: 'A', ...saved }]);
  const before = context.bytes(), [row] = rows(context.decode());
  assert.equal(row.data.terminationStatus, terminationStatus); assert.equal(row.sourceState.status, assessmentStatus);
  assert.equal(row.sourceState.withdrawal, withdrawal); assert.equal(row.sourceState.reportedDispute, 'none');
  assert.equal(row.data.lethal, true); assert.equal(row.data.victimId, 'A'); assert.equal(row.coordinates.gameRound, 5);
  assert.equal(Object.hasOwn(row.data, 'verdict'), false); assert.equal(Object.hasOwn(row.data, 'eligible'), false);
  assert.deepEqual(context.bytes(), before);
});
for (const requirement of [undefined, 'other-original-requirement', ...[
  'upgrade_tavern', 'do_not_upgrade_tavern', 'maximum_six_minions', 'play_minion', 'do_not_play_minion', 'maximum_two_dark_gifts',
]]) test(`T42 all original a ${String(requirement)}`, () => {
  const context = fixture(), saved = { ...automatic, gameRound: 8, lethal: true, victimId: 'A' };
  if (requirement !== undefined) saved.requirement = requirement;
  context.add('formalExecutionEvidence', [saved]); const [row] = rows(context.decode());
  assert.equal(row.kind, 'execution-assessment'); assert.equal(row.coordinates.gameRound, 8);
  assert.equal(row.data.lethal, true); assert.equal(row.data.victimId, 'A');
  assert.equal(Object.hasOwn(row.data, 'requirement'), requirement !== undefined);
  if (requirement !== undefined) assert.deepEqual(row.data.requirement,
    requirement === 'other-original-requirement' ? { kind: 'other' } : requirement);
});
for (const saved of [{}, { source: 'judge' }, { authority: 'human' }, { source: 'other' }])
  test(`T43 execution keep ${JSON.stringify(saved)}`, () => {
    const context = fixture(); context.add('formalExecutionEvidence', [{ ...saved, gameRound: 8, lethal: true, victimId: 'A' }]);
    assert.deepEqual(rows(context.decode()), []);
  });
for (const saved of [{ source: 'companion' }, { source: 'ingest_auto' }, { authority: 'ingest_auto' }])
  test(`T44 each original ${JSON.stringify(saved)}`, () => {
    const context = fixture(); context.add('formalExecutionEvidence', [{ ...saved, reviewedAt: 'original', gameRound: 7 }]);
    const [row] = rows(context.decode()); assert.equal(row.authority, 'human'); assert.equal(row.coordinates.gameRound, 7);
    assert.equal(row.data.terminationStatus, null); assert.equal(Object.hasOwn(row.data, 'assessmentOrigin'), false);
  });
for (const value of [undefined, null, false, true, 0, 2, '', 'original']) test(`T45 execution fini ${String(value)}`, () => {
  const context = fixture(), saved = { ...automatic };
  if (value !== undefined) Object.assign(saved, { lethal: value, victimId: value });
  context.add('formalExecutionEvidence', [saved]); const before = context.bytes(), [row] = rows(context.decode());
  assert.equal(Object.hasOwn(row.data, 'lethal'), value !== undefined); assert.equal(Object.hasOwn(row.data, 'victimId'), value !== undefined);
  if (value !== undefined) { assert.equal(row.data.lethal, value); assert.equal(row.data.victimId, value); }
  assert.deepEqual(context.bytes(), before);
});
for (const name of ['lethal', 'victimId']) for (const value of [{}, [], ['A']])
  test(`T46 non-scalar exe ${name} explicitly refuses without coercion ${JSON.stringify(value)}`, () => {
    const context = fixture(); context.add('formalExecutionEvidence', [{ ...automatic, [name]: value }]); const before = context.bytes();
    assert.throws(() => context.decode(), /invalid_legacy_termination_witness/); assert.deepEqual(context.bytes(), before);
  });
for (const [label, value, expected] of [
  ['missing', undefined, null], ['null', null, { container: 'null', scopeClaim: { kind: 'unscoped' } }],
  ['empty', {}, { container: 'object', scopeClaim: { kind: 'unscoped' } }],
  ['inner-null', { scope: null }, 'invalid-original'],
  ['inner-full', { scope }, { container: 'object', scopeClaim: { kind: 'coordinates', value: scope } }],
  ['proof-full-only', { proof: { scope } }, { container: 'object', scopeClaim: { kind: 'unscoped' }, scope }],
]) test(`T47 settlement ori ${label} container stays distinct from proof scope`, () => {
  const context = fixture(); if (value !== undefined) context.add('ingestSettlementLedger', value);
  const before = context.bytes();
  if (expected === 'invalid-original') {
    assert.throws(() => context.decode(), /invalid_legacy_source_field/); assert.deepEqual(context.bytes(), before); return;
  }
  const all = rows(context.decode()).filter(row => row.kind === 'settlement-attestation');
  if (expected === null) assert.deepEqual(all, []);
  else { assert.equal(all.length, 1); assert.deepEqual(all[0].data, expected); }
  assert.deepEqual(context.bytes(), before);
});
test('T48 unbound ledger', () => {
  const context = fixture(), unbound = { ...scope, gameUuid: null };
  const source = context.add('ingestSettlementLedger', { scope: unbound, proof: { scope: unbound } }, 'legacy_automatic', unbound);
  const before = context.bytes(), [row] = rows(context.decode({ allowUnboundGame: true }));
  assert.deepEqual(row.data, { container: 'object', scopeClaim: { kind: 'coordinates', value: unbound }, scope: unbound });
  assert.deepEqual(context.bytes(), before); assert.equal(contentHash(context.repository.resolve(source)), source.documentHash);
});
for (const field of ['combatReports', 'battleReports', 'damageReports']) for (const version of [undefined, 0, 3])
  test(`T49 pending ${field} preserves own version ${String(version)} without default`, () => {
    const context = fixture(), saved = { ...automatic, id: 'original', status: 'pending' };
    if (version !== undefined) saved.version = version;
    context.add(field, [saved]); const before = context.bytes(), [row] = rows(context.decode());
    assert.equal(Object.hasOwn(row.reference, 'version'), version !== undefined);
    if (version !== undefined) assert.equal(row.reference.version, version);
    assert.equal(Object.hasOwn(row.data, 'version'), false); assert.deepEqual(context.bytes(), before);
  });
for (const field of ['combatReports', 'battleReports', 'damageReports']) for (const version of [null, -1, 0.5, '2', {}, 9007199254740992])
  test(`T50 invalid own ${field} pending version refuses ${JSON.stringify(version)}`, () => {
    const context = fixture(); context.add(field, [{ ...automatic, status: 'pending', version }]); const before = context.bytes();
    assert.throws(() => context.decode(), /invalid_legacy_report_version/); assert.deepEqual(context.bytes(), before);
  });
for (const field of ['combatEvents', 'achievementReports']) test(`T51 unconsumed ${field} version extra remains opaque`, () => {
  const context = fixture(); context.add(field, [{ ...automatic, version: { opaque: true } }]);
  assert.equal(Object.hasOwn(rows(context.decode())[0].reference, 'version'), false);
});
test('T52 conversion man', () => {
  const context = fixture(), first = context.add('combatReports', [{ ...automatic, id: 'A' }]);
  const second = context.add('combatReports', [{ ...automatic, id: 'B' }]); context.sources.push(first);
  const invalid = context.add('combatReports', [{ ...automatic, damage: 'invalid' }]);
  const foreign = context.add('combatReports', [automatic], 'legacy_automatic', { ...scope, gameUuid: 'foreign' });
  const unused = context.add('ingestRuleObservations', { rawOnly: true });
  const transaction = context.repository.begin(), sidecar = transaction.stage({ kind: 'penalty_inputs', payload: {} });
  transaction.commit(); context.sources.push(sidecar, second);
  const before = context.bytes(), document = context.decode();
  assert.deepEqual(document.payload.legacySources, [first, second, invalid, foreign, unused]);
  assert.equal(rows(document)[0].origin.source.documentHash, second.documentHash);
  assert.equal(document.payload.originals.some(ref => ref.documentHash === invalid.documentHash), false);
  assert.equal(document.payload.originals.some(ref => ref.documentHash === foreign.documentHash), false);
  assert.equal(document.payload.legacySources.some(ref => ref.documentHash === sidecar.documentHash), false);
  assert.deepEqual(context.bytes(), before); assert.ok(Object.isFrozen(document.payload.legacySources));
});
test('T53 empty conversi', () => {
  const context = fixture(); assert.deepEqual(context.decode().payload.legacySources, []);
});
for (const metadata of [
  {}, { createdAt: 'original-create', updatedAt: 'original-update' }, { submittedBy: null },
  { submittedBy: {} }, { submittedBy: { id: 'judge', name: 'Original', role: 'judge', playerId: null } },
]) test(`T54 source metadat ${JSON.stringify(metadata)}`, () => {
  const context = fixture(), saved = { ...automatic, ...metadata };
  if (saved.submittedBy) saved.submittedBy.auditExtra = { opaque: ['unchanged'] };
  context.add('upgradeAssessments', [saved], 'legacy_unique_formal'); const before = context.bytes(), [row] = rows(context.decode());
  assert.equal(Object.hasOwn(row, 'metadata'), Object.keys(metadata).length > 0);
  if (Object.keys(metadata).length) {
    const expected = structuredClone(metadata);
    if (expected.submittedBy) delete expected.submittedBy.auditExtra;
    assert.deepEqual(row.metadata, expected);
  }
  assert.deepEqual(context.bytes(), before);
});
for (const metadata of [
  { createdAt: 2 }, { updatedAt: {} }, { submittedBy: false }, { submittedBy: [] }, { submittedBy: 'actor' },
  { submittedBy: { id: 1 } }, { submittedBy: { name: {} } }, { submittedBy: { role: false } }, { submittedBy: { playerId: [] } },
]) test(`T55 wrong typed na ${JSON.stringify(metadata)}`, () => {
  const context = fixture(); context.add('upgradeAssessments', [{ source: 'judge', ...metadata }], 'legacy_unique_formal');
  const before = context.bytes(); assert.throws(() => context.decode(), /invalid_legacy_source_metadata/);
  assert.deepEqual(context.bytes(), before);
});
test('T56 metadata nulla', () => {
  const context = fixture(); context.add('upgradeAssessments', [{ source: 'judge', createdAt: null, updatedAt: null,
    submittedBy: { id: null, name: null, role: null, playerId: null, audit: true } }], 'legacy_unique_formal');
  const [row] = rows(context.decode());
  assert.deepEqual(row.metadata, { createdAt: null, updatedAt: null, submittedBy: { id: null, name: null, role: null, playerId: null } });
});
test('T57 combat claim o', () => {
  const context = fixture(), source = context.add('combatReports', [{ ...automatic, id: 'report-id', eventId: 'event-link', version: 3 }]);
  const before = context.bytes(), [row] = rows(context.decode());
  assert.deepEqual(row.reference.identity, { reportId: 'report-id', eventId: 'event-link' });
  assert.deepEqual(row.reference.key, { id: 'report-id', eventId: 'event-link' }); assert.equal(row.reference.version, 3);
  assert.equal(row.origin.source.documentHash, source.documentHash); assert.deepEqual(context.bytes(), before);
});
test('T58 missing gameNa', () => {
  const context = fixture(), version = context.add('version', 2, 'legacy_unique_formal');
  const before = context.bytes(), [row] = rows(context.decode());
  assert.equal(row.kind, 'context'); assert.deepEqual(row.data, { version: 2 });
  assert.equal(Object.hasOwn(row.data, 'gameNames'), false);
  assert.deepEqual(row.reference.dependencies, [{ source: version, path: ['payload', 'value'] }]);
  assert.deepEqual(context.bytes(), before);
});
for (const [label, value, expected] of [
  ['null-clear', null, null], ['empty-dictionary', {}, {}], ['empty-entry', { A: {} }, { A: {} }],
  ['name-only', { A: { gameName: 'Original' } }, { A: { gameName: 'Original' } }],
  ['evidence-only', { A: { evidenceFactId: 'original-proof' } }, { A: { evidenceFactId: 'original-proof' } }],
  ['empty-strings', { A: { gameName: '', evidenceFactId: '' } }, { A: { gameName: '', evidenceFactId: '' } }],
  ['whitespace-name', { A: { gameName: '  Original  ', evidenceFactId: 'original-proof' } },
    { A: { gameName: '  Original  ', evidenceFactId: 'original-proof' } }],
  ['empty-evidence', { A: { gameName: 'Original', evidenceFactId: '' } }, { A: { gameName: 'Original', evidenceFactId: '' } }],
  ['extra-raw-only', { A: { gameName: 'Original', evidenceFactId: 'original-proof', cache: { approved: true, name: 'Other' } } },
    { A: { gameName: 'Original', evidenceFactId: 'original-proof' } }],
  ['original-dictionary-keys', { '': { gameName: 'Empty key', evidenceFactId: 'empty-key-proof' }, B: {} },
    { '': { gameName: 'Empty key', evidenceFactId: 'empty-key-proof' }, B: {} }],
]) test(`T59 formal gameNam ${label} preserves exactly the original own optional named leaves`, () => {
  const context = fixture(), source = context.add('gameNames', value, 'legacy_unique_formal');
  const before = context.bytes(), refs = structuredClone(context.sources), document = context.decode(), [row] = rows(document);
  assert.equal(rows(document).length, 1); assert.equal(row.kind, 'context');
  assert.deepEqual(row.data, { gameNames: expected });
  assert.deepEqual(row.origin, { source, path: ['payload', 'value'] });
  assert.deepEqual(row.reference.dependencies, [{ source, path: ['payload', 'value'] }]);
  assert.deepEqual(document.payload.originals, [source]); assert.deepEqual(document.payload.legacySources, [source]);
  assert.deepEqual(row.binding, {}); assert.deepEqual(row.coordinates, {});
  assert.deepEqual(context.bytes(), before); assert.deepEqual(context.sources, refs);
  assert.equal(contentHash(context.repository.resolve(source)), source.documentHash);
  assert.deepEqual(context.decode(), document); assert.ok(Object.isFrozen(row.data));
});
for (const value of [
  [], 'not-a-dictionary', 0, false, { A: null }, { A: [] }, { A: 'not-an-entry' }, { A: 7 },
  { A: { gameName: null } }, { A: { gameName: 7 } }, { A: { evidenceFactId: false } }, { A: { evidenceFactId: {} } },
]) test(`T60 invalid origin ${JSON.stringify(value)}`, () => {
  const context = fixture(), source = context.add('gameNames', value, 'legacy_unique_formal');
  const before = context.bytes(), refs = structuredClone(context.sources);
  assert.throws(() => context.decode(), /invalid_legacy_source_field/);
  assert.deepEqual(context.bytes(), before); assert.deepEqual(context.sources, refs);
  assert.equal(contentHash(context.repository.resolve(source)), source.documentHash);
});
test('T61 gameNames last', () => {
  const context = fixture(), valid = context.add('gameNames', { A: { gameName: 'Original' } }, 'legacy_unique_formal');
  const invalid = context.add('gameNames', { A: { evidenceFactId: null } }, 'legacy_unique_formal');
  const foreign = context.add('gameNames', { A: { gameName: 'Other', evidenceFactId: 'other' } },
    'legacy_unique_formal', { ...scope, gameUuid: 'foreign' });
  const before = context.bytes(), document = context.decode(), [row] = rows(document);
  assert.deepEqual(row.data, { gameNames: { A: { gameName: 'Original' } } });
  assert.deepEqual(row.origin.source, valid); assert.deepEqual(document.payload.originals, [valid]);
  assert.deepEqual(document.payload.legacySources, [valid, invalid, foreign]); assert.deepEqual(context.bytes(), before);
});
test('T62 gameNames firs', () => {
  const context = fixture(), first = context.add('gameNames', { A: { gameName: 'Old', evidenceFactId: 'old' } }, 'legacy_unique_formal');
  const second = context.add('gameNames', { A: { evidenceFactId: 'new' } }, 'legacy_unique_formal'); context.sources.push(first);
  const before = context.bytes(), document = context.decode(), [row] = rows(document);
  assert.deepEqual(row.data, { gameNames: { A: { evidenceFactId: 'new' } } });
  assert.deepEqual(row.origin.source, second); assert.deepEqual(document.payload.legacySources, [first, second]);
  assert.deepEqual(document.payload.originals, [second]); assert.deepEqual(context.bytes(), before);
});
test('T63 explicit null', () => {
  const context = fixture(), old = context.add('gameNames', { A: { gameName: 'Old', evidenceFactId: 'old' } }, 'legacy_unique_formal');
  const clear = context.add('gameNames', null, 'legacy_unique_formal'), before = context.bytes(), document = context.decode();
  assert.deepEqual(rows(document).map(row => row.data), [{ gameNames: null }]);
  assert.deepEqual(document.payload.originals, [clear]); assert.deepEqual(document.payload.legacySources, [old, clear]);
  assert.deepEqual(context.bytes(), before);
});
test('T64 one context cl', () => {
  const context = fixture(), originals = [
    context.add('version', 2, 'legacy_unique_formal'), context.add('roomRound', scope.roomRound, 'legacy_unique_formal'),
    context.add('gameUuid', scope.gameUuid, 'legacy_unique_formal'), context.add('enabled', true, 'legacy_unique_formal'),
    context.add('gameNames', { A: { gameName: 'Original', evidenceFactId: 'original-proof' } }, 'legacy_unique_formal'),
  ];
  const before = context.bytes(), document = context.decode(), [row] = rows(document);
  assert.equal(rows(document).length, 1); assert.deepEqual(row.origin.source, originals[0]);
  assert.deepEqual(row.data, { version: 2, roomRound: scope.roomRound, gameUuid: scope.gameUuid, enabled: true,
    gameNames: { A: { gameName: 'Original', evidenceFactId: 'original-proof' } } });
  assert.deepEqual(row.reference.dependencies, originals.map(source => ({ source, path: ['payload', 'value'] })));
  assert.deepEqual(evidenceValues(context, row.reference.dependencies), [2, scope.roomRound, scope.gameUuid, true,
    { A: { gameName: 'Original', evidenceFactId: 'original-proof' } }]);
  assert.deepEqual(document.payload.originals, originals); assert.deepEqual(document.payload.legacySources, originals);
  assert.deepEqual(context.bytes(), before);
});
test('T65 gameNames orig', () => {
  const context = fixture(), unbound = { ...scope, gameUuid: null };
  const source = context.add('gameNames', { A: { gameName: 'Original', evidenceFactId: 'original-proof' } }, 'legacy_unique_formal', unbound);
  const before = context.bytes(); assert.throws(() => context.decode(), /invalid_legacy_source_field/);
  const document = context.decode({ allowUnboundGame: true }), [row] = rows(document);
  assert.deepEqual(document.payload.scope, scope); assert.deepEqual(context.repository.resolve(source).payload.scope, unbound);
  assert.deepEqual(row.origin.source, source); assert.deepEqual(row.binding, {}); assert.deepEqual(row.coordinates, {});
  assert.deepEqual(document.payload.originals, [source]); assert.deepEqual(document.payload.legacySources, [source]);
  assert.equal(contentHash(context.repository.resolve(source)), source.documentHash); assert.deepEqual(context.bytes(), before);
});

function assertTriggerProjection(extra, expected) {
  const context = fixture(), source = context.add('combatEvents', [{ ...automatic, ...extra }]);
  const before = context.bytes(), refs = structuredClone(context.sources), document = context.decode(), [row] = rows(document);
  assert.deepEqual(row.data, { triggerEvidence: expected });
  assert.deepEqual(row.origin, { source, path: ['payload', 'value', 0] });
  assert.deepEqual(evidenceValues(context, [row.origin]), [{ ...automatic, ...extra }]);
  assert.deepEqual(document.payload.originals, [source]); assert.deepEqual(document.payload.legacySources, [source]);
  assert.equal(contentHash(context.repository.resolve(source)), source.documentHash);
  assert.deepEqual(context.bytes(), before); assert.deepEqual(context.sources, refs);
  assert.deepEqual(context.decode(), document); assert.ok(Object.isFrozen(row.data.triggerEvidence));
}
for (const manual of [null, false, 0, '', true, 7, 'original-manual', {}, []])
  test(`T66 archive manual ${JSON.stringify(manual)}`, () => {
    assertTriggerProjection({ ingestPufferfishManualTrigger: manual }, { manual: Boolean(manual) });
  });
for (const saved of [null, false, 0, ''])
  test(`T67 archive falsy ${JSON.stringify(saved)}`, () => {
    assertTriggerProjection({ ingestPufferfishTrigger: saved }, { manual: false, trigger: saved });
  });
for (const saved of [true, 7, 'original-trigger', [], {}, { opaque: true }, { alivePlayerIds: null },
  { alivePlayerIds: false }, { alivePlayerIds: 0 }, { alivePlayerIds: {} }])
  test(`T68 archive nonite ${JSON.stringify(saved)}`, () => {
    assertTriggerProjection({ ingestPufferfishTrigger: saved }, { manual: false, trigger: { kind: 'unusable' } });
  });
for (const alivePlayerIds of ['', 'AB', 'AliceBob', [], ['A', 'B'], [1, false, null, 'B']])
  test(`T69 archive iterab ${JSON.stringify(alivePlayerIds)}`, () => {
    assertTriggerProjection({ ingestPufferfishTrigger: { alivePlayerIds, opaque: { keep: 'raw-only' } } },
      { manual: false, trigger: { alivePlayerIds } });
  });
for (const alivePlayerIds of [[{}], [[]], ['A', { original: 'object-player' }]])
  test(`T70 archive object ${JSON.stringify(alivePlayerIds)}`, () => {
    const context = fixture(), source = context.add('combatEvents', [{ ...automatic,
      ingestPufferfishTrigger: { alivePlayerIds }, ingestPufferfish: { state: 'inactive' } }]);
    const before = context.bytes(), refs = structuredClone(context.sources);
    assert.throws(() => context.decode(), { name: 'TypeError', message: 'invalid_legacy_trigger_evidence' });
    assert.equal(contentHash(context.repository.resolve(source)), source.documentHash);
    assert.deepEqual(context.bytes(), before); assert.deepEqual(context.sources, refs);
  });
for (const saved of [null, false, 0, ''])
  test(`T71 archive falsy ${JSON.stringify(saved)}`, () => {
    assertTriggerProjection({ ingestPufferfish: saved }, { manual: false, marker: null });
  });
for (const saved of [true, 7, 'original-marker', []])
  test(`T72 archive truthy ${JSON.stringify(saved)}`, () => {
    assertTriggerProjection({ ingestPufferfish: saved }, { manual: false, marker: { kind: 'unusable' } });
  });
for (const marker of [{}, { state: 'active' }, { state: 'inactive', authority: 'human' },
  { state: 'active', authority: 'human', scopeKey: null }, { state: false, authority: 7, scopeKey: 'original-scope' }])
  test(`T73 archive marker ${JSON.stringify(marker)}`, () => {
    assertTriggerProjection({ ingestPufferfish: { ...marker, opaque: { keep: 'raw-only' } } }, { manual: false, marker });
  });
for (const name of ['state', 'authority', 'scopeKey']) for (const unusable of [{}, []])
  test(`T74 archive marker ${name} remains unusable ${JSON.stringify(unusable)}`, () => {
    assertTriggerProjection({ ingestPufferfish: { [name]: unusable } },
      { manual: false, marker: { [name]: { kind: 'unusable' } } });
  });
for (const ingestCombat of [{}, { authority: 'human' }, { authority: 'ingest_auto' }, { state: 'active' },
  { authority: 'human', state: 'active', opaque: { keep: 'raw-only' } }])
  test(`T75 archive origin ${JSON.stringify(ingestCombat)}`, () => {
    const combatMarker = Object.hasOwn(ingestCombat, 'authority') ? { authority: ingestCombat.authority } : {};
    assertTriggerProjection({ ingestCombat }, { manual: false, combatMarker });
  });
for (const ingestCombat of [null, false, 7, [], { authority: null }, { authority: 7 }, { state: null }])
  test(`T76 declared origi ${JSON.stringify(ingestCombat)}`, () => {
    const context = fixture(), source = context.add('combatEvents', [{ ...automatic, ingestCombat }]), before = context.bytes();
    assert.throws(() => context.decode(), /invalid_legacy_source_field/);
    assert.equal(contentHash(context.repository.resolve(source)), source.documentHash); assert.deepEqual(context.bytes(), before);
  });
test('T77 archive trigge', () => {
  assertTriggerProjection({ ingestPufferfishManualTrigger: {}, ingestPufferfishTrigger: { alivePlayerIds: 'AliceBob' },
    ingestPufferfish: { state: 'inactive', authority: 'human', scopeKey: 'original-only' },
    ingestCombat: { state: 'active', authority: 'ingest_auto' } }, { manual: true, trigger: { alivePlayerIds: 'AliceBob' },
    marker: { state: 'inactive', authority: 'human', scopeKey: 'original-only' }, combatMarker: { authority: 'ingest_auto' } });
});
test('T78 archive invali', () => {
  assertTriggerProjection({ ingestPufferfishTrigger: {}, ingestPufferfish: { state: 'inactive' } },
    { manual: false, trigger: { kind: 'unusable' }, marker: { state: 'inactive' } });
});
test('T79 archive proof', () => {
  const context = fixture();
  context.add('combatReports', [{ ...automatic, ingestPufferfishManualTrigger: true,
    ingestPufferfishTrigger: { alivePlayerIds: 'AB' }, ingestPufferfish: { state: 'active', authority: 'human' } }]);
  context.add('combatEvents', [{ ingestPufferfishManualTrigger: true, ingestPufferfishTrigger: { alivePlayerIds: ['A'] } }]);
  const before = context.bytes(), document = context.decode();
  assert.deepEqual(rows(document).map(row => row.kind), ['combat-claim']); assert.deepEqual(rows(document)[0].data, {});
  assert.deepEqual(context.bytes(), before);
});
test('T80 archive trigge', () => {
  const context = fixture(), first = context.add('combatEvents', [{ ...automatic, ingestPufferfishTrigger: { alivePlayerIds: ['A'] } }]);
  const selected = context.add('combatEvents', [{ ...automatic, ingestPufferfishTrigger: { alivePlayerIds: 'AB' } }]);
  context.sources.push(first); const invalid = context.add('combatEvents', [{ ...automatic, ingestCombat: null }]);
  const before = context.bytes(), document = context.decode();
  assert.deepEqual(rows(document)[0].data, { triggerEvidence: { manual: false, trigger: { alivePlayerIds: 'AB' } } });
  assert.deepEqual(document.payload.originals, [selected]); assert.deepEqual(document.payload.legacySources, [first, selected, invalid]);
  assert.deepEqual(context.bytes(), before);
});

for (const trigger of [false, 0, '']) for (const count of [1, 2])
  test(`T81 archive ${count} candidate event retains falsy trigger ${JSON.stringify(trigger)} and original sort failure timing`, () => {
    const context = fixture();
    const events = Array.from({ length: count }, (_, index) => ({ ...automatic, id: `original-event-${index}`,
      gameRound: 4, killerId: 'A', victimId: index ? 'C' : 'B', ingestPufferfishManualTrigger: true,
      ingestPufferfishTrigger: trigger }));
    const source = context.add('combatEvents', events), before = context.bytes(), refs = structuredClone(context.sources);
    const decoded = rows(context.decode());
    assert.equal(decoded.length, count);
    for (const row of decoded) {
      assert.deepEqual(row.data.triggerEvidence, { manual: true, trigger });
      assert.equal(row.data.triggerEvidence.trigger, trigger);
    }
    // Original optional access skips nullish triggers, not false/0/empty-string.
    // A single selected event never calls the comparator and retains survivor fallback.
    const originalComparator = (left, right) => Number(left.ingestPufferfishTrigger?.alivePlayerIds.includes(right.victimId))
      - Number(right.ingestPufferfishTrigger?.alivePlayerIds.includes(left.victimId));
    if (count === 1) assert.deepEqual([...events].sort(originalComparator), events);
    else assert.throws(() => [...events].sort(originalComparator), TypeError);
    assert.deepEqual(decoded.map(row => row.data.triggerEvidence.trigger), events.map(row => row.ingestPufferfishTrigger));
    assert.equal(contentHash(context.repository.resolve(source)), source.documentHash);
    assert.deepEqual(context.bytes(), before); assert.deepEqual(context.sources, refs);
  });

for (const saved of [{ source: 'companion' }, { source: 'ingest_auto' }, { authority: 'ingest_auto' },
  { source: 'companion', ingestCombat: { authority: 'ingest_auto' } }, { source: 'companion', authority: 'human' }])
  test(`T82 legacy coin re ${JSON.stringify(saved)}`, () => {
    const context = fixture(), original = { ...saved, id: 'recorded-report', playerId: 'A', playerName: 'Original A',
      revision: 7, evidenceDigest: 'original-signed-digest', coinCap: 12, createdAt: 'original-created', status: 'approved' };
    const source = context.add('achievementReports', [original]), before = context.bytes(), refs = structuredClone(context.sources);
    const [row] = rows(context.decode());
    assert.deepEqual(row.data, { coinCap: 12, revision: 7, playerName: 'Original A', evidenceDigest: 'original-signed-digest',
      replaySeed: saved.authority === 'ingest_auto' });
    assert.equal(row.reference.identity.reportId, original.id); assert.equal(row.reference.key.id, original.id);
    assert.deepEqual(row.metadata, { createdAt: 'original-created' }); assert.equal(row.sourceState.status, 'approved');
    assert.deepEqual(evidenceValues(context, [row.origin]), [original]);
    assert.equal(contentHash(context.repository.resolve(source)), source.documentHash);
    assert.deepEqual(context.bytes(), before); assert.deepEqual(context.sources, refs);
  });
for (const digest of [null, false, 7, {}, []]) test(`T83 named invalid ${JSON.stringify(digest)}`, () => {
  const context = fixture(), source = context.add('achievementReports', [{ ...automatic, evidenceDigest: digest }]);
  const before = context.bytes(), refs = structuredClone(context.sources);
  assert.throws(() => context.decode(), { name: 'TypeError', message: 'invalid_legacy_source_field' });
  assert.equal(contentHash(context.repository.resolve(source)), source.documentHash);
  assert.deepEqual(context.bytes(), before); assert.deepEqual(context.sources, refs);
});
test('T84 legacy partial', () => {
  const context = fixture(); context.add('achievementReports', [{ authority: 'ingest_auto' }]);
  assert.deepEqual(rows(context.decode())[0].data, { replaySeed: true });
});
