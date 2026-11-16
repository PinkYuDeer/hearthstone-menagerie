import assert from 'node:assert/strict';
import test from 'node:test';
import { convertFactsSection } from '#scripts/maintenance/room-record-conversion/facts.mjs';
import { convertDecisionsSection } from '#scripts/maintenance/room-record-conversion/decisions.mjs';
import { convertRoomRecords } from '#scripts/maintenance/room-record-conversion/convert-room-records.mjs';
import { archiveTriggerEvidence } from '#scripts/maintenance/room-record-conversion/source-input-rows.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { finishedGameRoundFor } from '#server/engine/rules/adapters/archived-effects.mjs';
import { effectiveCombatEvents, combatScope } from '#server/ingest/combat/ingest-combat-state.mjs';
import { coverageFingerprint } from '#server/engine/rules/adapters/coverage-records.mjs';
import { factSignatureMaterial } from '#server/engine/rules/shared/fact-records.mjs';
import { contentHash } from '#server/ingest/service/store.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';

const clone = structuredClone, own = (value, key) => Object.hasOwn(value, key);
const ids = ['A', 'B1', 'C', 'D', 'E', 'F', 'G', 'H'];
const flags = ['ingestPufferfishManualTrigger', 'ingestPufferfishTrigger', 'ingestPufferfish', 'ingestCombat'];
const death = (proof = {}, extra = {}) => ({ id: 'death-A', killerId: 'F', victimId: 'A', gameRound: 8,
  lethal: true, alivePlayerIds: ['C'], ...clone(proof), ...extra });
function fixture(events, { existing = false, copied = false, bears = false } = {}) {
  const scope = { roomId: 'human-trigger', roomRound: 2, attemptId: null, gameUuid: null };
  const picks = { A: 'pufferfish', ...(copied ? { B1: 'parrot' } : {}), ...(bears ? { C: 'bear', D: 'bear' } : {}) };
  const use = submittedUse({ id: 'original-copy', playerId: 'B1', animalKey: 'parrot', kind: 'copy',
    payload: { copiedAnimalKey: 'pufferfish', targetId: 'A' } });
  const section = { number: 2, confirmedAt: '2026-11-15T12:00:00.000Z',
    rankings: ['C', 'H', 'A', 'B1', 'D', 'E', 'F', 'G'], results: ids.map(playerId => ({ playerId, finalScore: 7 })),
    godResult: { finalScore: 0, originalHash: 'saved-result-hash' }, skillTrace: { original: ['untouched'] },
    records: { draft: { ...createDraftRecords(), picks }, declarations: { ...createDeclarationRecords(), uses: copied ? [use] : [] },
      observations: { ...createObservationRecords(), scope } } };
  const room = { id: scope.roomId, roundNumber: 2, phase: 'finished', rounds: [],
    players: ids.map((id, index) => ({ id, name: id, number: index + 1 })), current: section };
  if (existing) {
    section.records.facts = { eliminationRounds: { H: 20 }, combatEvents: events.map(row => Object.fromEntries(
      Object.entries(clone(row)).filter(([key]) => !flags.includes(key)))) };
    section.records.decisions = { reportReviews: { combatEvents: events.map(row => ({ id: row.id,
      ...Object.fromEntries(flags.filter(key => own(row, key)).map(key => [key, clone(row[key])])) })) },
      ...(copied ? { declarationReviews: [{ id: use.id, status: 'approved', reviewAuthority: 'human' }] } : {}) };
  } else {
    section.eliminationRounds = { H: 20 }; section.combatEvents = clone(events);
    if (copied) section.skills = [{ id: use.id, status: 'approved' }];
  }
  return { room, section };
}
const settings = value => ({ room: value.room, roomRound: 2, sectionKind: 'archive', label: 'handwritten.human' });
function convert(value) {
  const audit = [];
  assert.equal(convertFactsSection(value.section, { ...settings(value), discarded: audit }), true);
  convertDecisionsSection(value.section, { ...settings(value), discarded: audit });
  const before = clone(value), previousAudit = clone(audit);
  assert.equal(convertFactsSection(value.section, { ...settings(value), discarded: audit }), false);
  assert.equal(convertDecisionsSection(value.section, { ...settings(value), discarded: audit }), false);
  assert.deepEqual(value, before); assert.deepEqual(audit, previousAudit);
  return audit;
}
function archive(value) {
  const before = clone(value), result = finishedGameRoundFor(value.room);
  assert.deepEqual(value, before); return result;
}
const dependencies = { requestId: 'original-copy', factKinds: ['kill'] };

test('human raw and existing F/J compile the same finite proof once without moving raw audit into F or O', () => {
  const variants = [
    [{ ingestPufferfishManualTrigger: {} }, { manual: true }],
    [{ ingestPufferfishManualTrigger: null }, { manual: false }],
    [{ ingestPufferfishTrigger: null }, { manual: false, trigger: null }],
    ...[false, 0, ''].map(trigger => [{ ingestPufferfishTrigger: trigger }, { manual: false, trigger }]),
    [{ ingestPufferfishTrigger: { alivePlayerIds: 'B10', originalHash: 'opaque' } },
      { manual: false, trigger: { alivePlayerIds: 'B10' } }],
    [{ ingestPufferfishTrigger: { alivePlayerIds: [null, false, 0, 'C', 1.5] } },
      { manual: false, trigger: { alivePlayerIds: [null, false, 0, 'C', 1.5] } }],
    [{ ingestPufferfish: { state: 'active', authority: 'human', scopeKey: 0, rawSignature: 'do-not-rehash' } },
      { manual: false, marker: { state: 'active', authority: 'human', scopeKey: 0 } }],
    [{ ingestPufferfish: false }, { manual: false, marker: null }],
    [{ ingestCombat: { state: 'active', authority: 'human', originalHash: 'combat-hash' } },
      { manual: false, combatMarker: { authority: 'human' } }],
  ];
  for (const [original, expected] of variants) for (const existing of [false, true]) {
    const raw = death(original), savedHash = contentHash(raw), value = fixture([raw], { existing });
    const observations = clone(value.section.records.observations), savedResults = clone(value.section.results);
    convert(value);
    const fact = value.section.records.facts.combatEvents[0], review = value.section.records.decisions.reportReviews.combatEvents[0];
    assert.deepEqual(fact.triggerEvidence, expected);
    assert.deepEqual(archiveTriggerEvidence(original), { triggerEvidence: expected });
    for (const flag of flags) {
      assert.equal(own(fact, flag), false);
      assert.equal(own(review, flag), own(original, flag));
      if (own(original, flag)) assert.deepEqual(review[flag], original[flag]);
    }
    assert.deepEqual(value.section.records.facts.signatureOriginals, [{ path: ['combatEvents', 0, 'triggerEvidence'],
      original: { present: false }, normalized: { present: true, value: expected } }]);
    assert.equal(own(factSignatureMaterial(value.room).combatEvents[0], 'triggerEvidence'), false);
    assert.deepEqual(value.section.records.observations, observations); assert.deepEqual(value.section.results, savedResults);
    assert.equal(contentHash(raw), savedHash);
    assert.equal(own(value.section, 'automatic'), false); assert.equal(own(value.room, 'observationInputs'), false);
  }
});

test('human F proof preserves the exact legacy coverage signature domain and invalidates only a genuinely changed leaf', () => {
  const raw = death({ ingestPufferfishManualTrigger: true,
    ingestPufferfishTrigger: { alivePlayerIds: ['C'], originalHash: 'trigger-hash' },
    ingestPufferfish: { state: 'active', authority: 'human', originalHash: 'marker-hash' },
    ingestCombat: { state: 'active', authority: 'human', originalHash: 'combat-hash' } });
  const value = fixture([raw], { existing: true }), originalFacts = clone(value.section.records.facts);
  const hash = coverageFingerprint(value.room, dependencies), originalJ = clone(value.section.records.decisions);
  convert(value);
  assert.deepEqual(factSignatureMaterial(value.room), originalFacts);
  assert.deepEqual(value.section.records.decisions, originalJ);
  assert.equal(coverageFingerprint(value.room, dependencies), hash);
  const event = value.section.records.facts.combatEvents[0];
  event.triggerEvidence.trigger.alivePlayerIds.push('D');
  assert.notEqual(coverageFingerprint(value.room, dependencies), hash);
  assert.deepEqual(factSignatureMaterial(value.room).combatEvents[0].triggerEvidence, event.triggerEvidence);
  event.triggerEvidence.trigger.alivePlayerIds.pop();
  assert.equal(coverageFingerprint(value.room, dependencies), hash);
  assert.equal(archive(value), 8);
});

test('original human history remains an exact split audit, never a replayed current trigger proof', () => {
  const previous = { killerId: 'E', gameRound: 7, damage: 0, ingestPufferfishManualTrigger: false,
    ingestPufferfishTrigger: { alivePlayerIds: 'old-history', originalHash: 'history-hash' } };
  const raw = death({ ingestPufferfishManualTrigger: true, manualHistory: [{ id: 'old', kind: 'revise', at: 'old-time',
    actor: { role: 'judge', id: 'J' }, previous }] });
  const value = fixture([raw]); convert(value);
  const fact = value.section.records.facts.combatEvents[0], review = value.section.records.decisions.reportReviews.combatEvents[0];
  assert.deepEqual(fact.triggerEvidence, { manual: true });
  assert.equal(own(fact.manualHistory[0].previous, 'triggerEvidence'), false);
  assert.deepEqual({ ...fact.manualHistory[0].previous, ...review.manualHistory[0].previous }, previous);
  assert.deepEqual(review.manualHistory[0].previous.ingestPufferfishTrigger, previous.ingestPufferfishTrigger);
  assert.equal(archive(value), 8);
});

test('F without an original carrier stays absent; a legal stored typed leaf stays exact and is not guessed from O', () => {
  const value = fixture([death()], { existing: true });
  value.room.observationInputs = { scope: value.section.records.observations.scope, diagnostics: [], sourceInputs: [{ kind: 'combat-event',
    reference: { key: { id: 'death-A' } }, data: { triggerEvidence: { manual: true } } }] };
  assert.equal(convertFactsSection(value.section, settings(value)), false);
  assert.equal(own(value.section.records.facts.combatEvents[0], 'triggerEvidence'), false);
  assert.equal(own(value.section.records.facts, 'signatureOriginals'), false);
  delete value.room.observationInputs;
  value.section.records.facts.combatEvents[0].triggerEvidence = { manual: false, trigger: null };
  const before = clone(value);
  assert.equal(convertFactsSection(value.section, settings(value)), false); assert.deepEqual(value, before);
  assert.equal(archive(value), 8);
});

test('finite conversion rejects conflicting/ambiguous/malformed trigger proof atomically without dropping original audit', () => {
  const proof = { ingestPufferfishManualTrigger: true };
  const rejects = value => {
    const before = clone(value), discarded = [{ originalAudit: true }];
    assert.throws(() => convertFactsSection(value.section, { ...settings(value), discarded }), /trigger|signature audit/);
    assert.deepEqual(value, before); assert.deepEqual(discarded, [{ originalAudit: true }]);
  };
  const conflict = fixture([death(proof)], { existing: true });
  conflict.section.records.facts.combatEvents[0].triggerEvidence = { manual: false }; rejects(conflict);
  const duplicate = fixture([death(proof)], { existing: true });
  duplicate.section.records.decisions.reportReviews.combatEvents.push(clone(duplicate.section.records.decisions.reportReviews.combatEvents[0]));
  rejects(duplicate);
  for (const alivePlayerIds of [[{}], [['C']]]) rejects(fixture([death({ ingestPufferfishTrigger: { alivePlayerIds } })]));
  for (const triggerEvidence of [null, {}, { manual: 1 }, { manual: false, trigger: [] }, { manual: false, eligible: true }]) {
    const value = fixture([death()], { existing: true }); value.section.records.facts.combatEvents[0].triggerEvidence = triggerEvidence; rejects(value);
  }
  const audit = fixture([death()], { existing: true });
  audit.section.records.facts.signatureOriginals = [{ path: ['combatEvents', 0, 'triggerEvidence'], original: { present: false },
    normalized: { present: true, value: { manual: false, eligible: true } } }]; rejects(audit);
});

test('converted F-only original proof reaches the real archive owner with marker/manual priority and lazy failures', () => {
  const cases = [[{ ingestPufferfishManualTrigger: true }, 8], [{ ingestPufferfishManualTrigger: null }, 8],
    [{ ingestPufferfish: { state: 'inactive' }, ingestPufferfishTrigger: {} }, 20],
    [{ ingestPufferfish: { state: 'active', authority: 'human' } }, 8],
    [{ ingestPufferfish: { state: 'active', authority: false, scopeKey: 0 } }, 20],
    [{ ingestPufferfishTrigger: null }, 8], [{ ingestPufferfishTrigger: { alivePlayerIds: [null, false, 0, 'C'] } }, 8]];
  for (const [proof, expected] of cases) for (const existing of [false, true]) {
    const value = fixture([death(proof)], { existing }); convert(value);
    assert.deepEqual(effectiveCombatEvents(value.room)[0], value.section.records.facts.combatEvents[0]);
    assert.equal(archive(value), expected);
  }
  const exactScope = combatScope(fixture([]).room);
  for (const [scopeKey, expected] of [[JSON.stringify(exactScope), 8], [exactScope, 20],
    [JSON.stringify({ gameUuid: null, attemptId: null, roomRound: 2, roomId: exactScope.roomId }), 20]]) {
    const value = fixture([death({ ingestPufferfish: { state: 'active', authority: 'automatic', scopeKey } })]);
    convert(value); assert.equal(archive(value), expected);
  }
  for (const ingestPufferfishTrigger of [false, 0, '']) {
    const first = death({ ingestPufferfishManualTrigger: true, ingestPufferfishTrigger, ingestPufferfish: { state: 'inactive' } });
    const single = fixture([first], { copied: true }); convert(single); assert.equal(archive(single), 8);
    const second = death({ ingestPufferfishManualTrigger: true }, { id: 'death-B1', victimId: 'B1' });
    for (const events of [[first, second], [second, first]]) {
      const dual = fixture(events, { copied: true }); convert(dual);
      assert.throws(() => archive(dual), { name: 'TypeError' });
    }
  }
  const unusable = fixture([death({ ingestPufferfishTrigger: {} })]); convert(unusable);
  assert.throws(() => archive(unusable), { name: 'TypeError' });
});

test('converted F-only same-round events retain string substring ordering instead of tokenizing first survivors', () => {
  const first = death({ ingestPufferfishTrigger: { alivePlayerIds: 'B10' } });
  const second = death({ ingestPufferfishTrigger: { alivePlayerIds: ['C', 'D'] } }, { id: 'death-B1', victimId: 'B1' });
  for (const existing of [false, true]) for (const events of [[first, second], [second, first]]) {
    const value = fixture(events, { existing, copied: true, bears: true }); convert(value); assert.equal(archive(value), 8);
    assert.equal(value.section.records.facts.combatEvents.find(row => row.id === first.id).triggerEvidence.trigger.alivePlayerIds, 'B10');
  }
});

test('complete room conversion changes only the finite input/proof, preserves saved outputs and creates no O document', () => {
  const value = fixture([death()], { existing: true }), repository = createObservationRepository().begin();
  // Establish the ordinary existing source_inputs document without any trigger proof.
  const baseline = convertRoomRecords({ ...value.room, current: null, rounds: [value.section],
    totals: [{ playerId: 'A', total: 7 }], betaGameAttempts: [{ originalHash: 'deferred-attempt' }] }, { sourceView: repository });
  const input = clone(baseline.room);
  input.rounds[0].records.decisions.reportReviews.combatEvents[0].ingestPufferfishManualTrigger = true;
  const before = clone(input), result = convertRoomRecords(input, { sourceView: repository });
  assert.equal(result.changed, true); assert.deepEqual(input, before);
  assert.deepEqual(result.room.rounds[0].results, before.rounds[0].results);
  assert.deepEqual(result.room.rounds[0].godResult, before.rounds[0].godResult);
  assert.deepEqual(result.room.rounds[0].rankings, before.rounds[0].rankings);
  assert.deepEqual(result.room.rounds[0].skillTrace, before.rounds[0].skillTrace);
  assert.deepEqual(result.room.rounds[0].records.observations, before.rounds[0].records.observations);
  assert.deepEqual(result.room.totals, before.totals); assert.deepEqual(result.room.meta.discardedAttempts, before.meta.discardedAttempts);
  assert.deepEqual(result.references, baseline.references);
  const second = convertRoomRecords(result.room, { sourceView: repository });
  assert.equal(second.changed, false); assert.deepEqual(second.discarded, []);
});
