import { observationInputRoom } from '#test/server/support/observation-inputs.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { submittedUse, setDeclarations } from '#test/server/support/declaration-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts } from '#server/engine/rules/adapters/room-timeline.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import dog from '#server/engine/rules/animals/dog.mjs';
import hedgehog from '#server/engine/rules/animals/hedgehog.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { coverageFingerprint } from '#server/engine/rules/adapters/coverage-records.mjs';
import { readObligationReviews, postgameReviewDependencies } from '#server/engine/rules/adapters/obligation-reviews.mjs';
import { deriveGrants } from '#server/engine/rules/kernel/grants.mjs';

const roster = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const physical = () => (observationInputRoom({ id: 'physical', roundNumber: 1, phase: 'playing',
  players: roster.map(id => ({ id })), current: { records: { decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: createDraftRecords({ rulesVersion: '1013' }),
    facts: { ...createFactRecords(), physicalPlacements: roster, eliminationRounds: { B: 12 } } } } }, { scope: { roomId: 'physical', roomRound: 1, attemptId: null, gameUuid: null }, automatic: { combatEvents: [], battleReports: [], damageReports: [] } }));

test('fact facade requires canonical coordinates and never exposes legacy timing queries', () => {
  const room = physical(), before = structuredClone(room), facts = createRoomFacts(room);
  assert.throws(() => facts.get('eliminationRound', { playerId: 'B', compatibility: true }), /canonical coordinates/);
  assert.equal(facts.get('eliminationRound', { playerId: 'B' }).value, 12);
  assert.deepEqual(room, before);
});

test('restored incomplete accepted initial armor is a conflict, never an authoritative partial opening frame', () => {
  const room = physical();
  room.current.records.facts.entries.push({ id: 'incomplete', kind: 'armor.initial', status: 'accepted', version: 1,
    scope: { roomId: room.id, roomRound: 1, attemptId: null }, key: {}, value: { initialArmorByPlayer: { A: 5 } } });
  const before = structuredClone(room), row = createRoomFacts(room).get('armor.initial', { playerId: 'A' });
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
  const input = { ...builder.build(rules), room, facts: createRoomFacts(room) };
  const result = runPipeline(input);
  assert.equal(result.effects.some(effect => effect.delta !== undefined), false);
  assert.ok(result.needs.some(need => need.query.kind === kind));
});

test('coverage fingerprint follows physical inputs and ignores derived score/old puffer caches', () => {
  const room = physical(), dependencies = { requestId: 'use', factKinds: ['kill'] };
  const baseline = coverageFingerprint(room, dependencies), changed = structuredClone(room);
  changed.current.rankings = roster.toReversed(); changed.current.pufferfishAutomaticEliminations = { B: 2 };
  changed.current.skillResults = [{ playerId: 'A', totalScore: 999 }];
  assert.equal(coverageFingerprint(changed, dependencies), baseline);
  changed.current.records.facts.physicalPlacements = roster.toReversed();
  assert.notEqual(coverageFingerprint(changed, dependencies), baseline);
  for (const author of [
    input => { input.current.records.facts.settlementOwnership = { scope: { roomId: room.id, roomRound: 1, attemptId: null, gameUuid: null },
      placements: {}, slots: {}, eliminations: { B: { authority: 'human', value: null } } }; },
    input => { input.observationInputs.automatic.ingestSettlementLedger = { acceptedFacts: { placements: { A: { value: 2 } } } }; },
    input => { input.observationInputs.automatic.ingestSettlementLedger = { scope: { roomRound: 2 } }; },
  ]) {
    const corrected = structuredClone(room); author(corrected);
    assert.notEqual(coverageFingerprint(corrected, dependencies), baseline, 'physical source and ownership changes retire coverage');
  }
});

test('coverage fingerprint: resealing unchanged observations with an unrelated fact preserves review, but a relevant value change retires it', () => {
  const room = physical(), dependencies = { requestId: 'use', factKinds: ['kill'] };
  const fact = { kind: 'kill', key: { victimId: 'B', gameRound: 12 }, state: 'known',
    value: { killerId: 'C', lethal: true }, refs: [{ kind: 'kill', identity: { eventId: 'physical-kill', seq: 1 },
      evidenceRefs: [{ eventId: 'physical-kill', seq: 1, snapshotDigest: 'first-seal' }] }] };
  room.observationInputs.factPool = { scope: { roomId: room.id, roomRound: 1, attemptId: null, gameUuid: null }, facts: [fact] };
  const baseline = coverageFingerprint(room, dependencies);
  fact.refs[0].evidenceRefs[0].snapshotDigest = 'next-seal';
  room.observationInputs.factPool.facts.push({ kind: 'tavern.upgrade', key: { playerId: 'A', gameRound: 12 },
    state: 'known', value: { upgraded: true } });
  assert.equal(coverageFingerprint(room, dependencies), baseline);
  fact.value.killerId = 'D';
  assert.notEqual(coverageFingerprint(room, dependencies), baseline);
});

function spider(room, noTrigger) {
  room.judges = [{ id: 'J', name: 'Judge' }];
  room.current.records.draft.picks.A = 'spider';
  setDeclarations(room, { uses: [submittedUse({ id: 'spider-use', animalKey: 'spider', playerId: 'A', kind: 'use', payload: { targetId: 'B' } })], reviews: [{ id: 'spider-use', status: 'approved', reviewAuthority: 'human' }] });
  const instance = deriveGrants(room).find(row => row.animalKey === 'spider');
  const provenance = [{ useId: 'spider-use', instanceId: instance.instanceId, animalKey: 'spider',
    ownerId: 'A', subjectId: 'A', actorType: 'player' }];
  const fingerprint = coverageFingerprint(room, postgameReviewDependencies('spider-use'));
  room.current.records.facts.coverageClaims = [{ id: 'check', skillRequestId: 'spider-use', playerId: 'A', noTrigger, fingerprint,
    submittedBy: { role: 'judge', id: 'J', name: 'Judge' },
    coverageBaseline: { checkId: 'check', requestId: 'spider-use',
      scope: { roomId: room.id, roomRound: 1, attemptId: null, gameUuid: null }, fingerprint } }];
  room.current.records.decisions.reportReviews.coverageClaims = [{ id: 'check', status: 'approved' }];
  return provenance;
}

test('human postgame attestation requires a current grant and exact physical fingerprint, not a saved legacy approval', () => {
  const room = physical(), provenance = spider(room, true);
  assert.equal(readObligationReviews(room, provenance).length, 1);
  const before = structuredClone(room); room.current.records.facts.physicalPlacements = roster.toReversed();
  assert.deepEqual(readObligationReviews(room, provenance), []);
  assert.deepEqual(readObligationReviews(before, provenance).map(row => row.checkId), ['check']);
});

test('physical authority correction changing the actual killer invalidates the old human attestation even when noTrigger stays false', () => {
  const room = physical();
  room.current.records.facts.settlementOwnership = { scope: { roomId: room.id, roomRound: 1, attemptId: null, gameUuid: null },
    placements: {}, slots: {}, eliminations: { B: { authority: 'human', value: 12 } } };
  room.observationInputs.automatic.ingestSettlementLedger = { scope: { roomId: room.id, roomRound: 1, attemptId: null, gameUuid: null },
    ownership: { eliminations: {} } };
  room.observationInputs.automatic.combatEvents = [
    { id: 'death-old', killerId: 'D', victimId: 'B', gameRound: 10, lethal: true,
      authority: 'ingest_auto', ingestCombat: { state: 'active', authority: 'ingest_auto' } },
    { id: 'death-current', killerId: 'C', victimId: 'B', gameRound: 12, lethal: true,
      authority: 'ingest_auto', ingestCombat: { state: 'active', authority: 'ingest_auto' } },
  ];
  const provenance = spider(room, false), before = structuredClone(room);
  assert.deepEqual(createRoomFacts(room).observe('kill').value.map(row => row.id), ['death-current']);
  assert.equal(readObligationReviews(room, provenance).length, 1);
  delete room.current.records.facts.settlementOwnership.eliminations.B;
  room.observationInputs.automatic.ingestSettlementLedger.ownership.eliminations.B = { authority: 'ingest_auto', value: 12 };
  assert.deepEqual(createRoomFacts(room).observe('kill').value.map(row => row.id), ['death-old']);
  assert.deepEqual(readObligationReviews(room, provenance), []);
  assert.equal(readObligationReviews(before, provenance).length, 1);
});
