import { observationInputRoom, authorAutomaticField, resolvedObservationRoom } from '#test/server/support/observation-inputs.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { seedObservationSources } from '#test/server/support/observation-fixtures.mjs';
import { decodeLegacySourceSet } from '#scripts/maintenance/room-record-conversion/source-input-decoder.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { setReportCases, appendReportCase } from '#test/server/support/fact-fixtures.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts, loadRuleSet, registryErrors, BETA_SOURCE_CATALOG, at } from '#server/engine/rules/index.mjs';
import { sourceScenario } from '#test/server/support/room.mjs';

// Explicit persisted adapter boundary; public approval workflows are covered by rooster-skills.
const room = repository => (observationInputRoom({ id: 'courage-facts', meta: { gameNumber: 1 }, players: [{ id: 'self' }, { id: 'opponent' }],
  current: { records: { decisions: createDecisionRecords(),  facts: { ...createFactRecords(), eliminationRounds: {} } }, battleReports: [], combatEvents: [], rankings: []} }, { scope: { roomId: 'courage-facts', roomRound: 1, attemptId: null, gameUuid: null }, automatic: { combatEvents: [], battleReports: [], damageReports: [] } }, repository));
const report = (id, { claim = {}, review = {}, observation = null } = {}) => ({
  claim: claim === null ? null : { id, skillRequestId: 'rooster-use', playerId: 'self', opponentId: 'opponent',
    metric: 'courage', gameRound: 10, selfHealth: 10, opponentHealth: 20, damage: 10, ...claim },
  review: review === null ? null : { id, status: 'approved', ...review }, observation: observation ? { id, ...observation } : null });
const scope = value => ({ roomId: value.id, roomRound: value.meta.gameNumber, attemptId: null, gameUuid: null });
const read = (value, key = {}) => createRoomFacts(value).get('battle.courage', key);

test('courage source registration binds the real form, health/damage producer and private opening section', () => {
  const rules = loadRuleSet(), fact = rules.facts.find(value => value.kind === 'battle.courage');
  assert.ok(fact);
  assert.deepEqual(registryErrors(rules), []);
  const manual = BETA_SOURCE_CATALOG.manual.find(value => value.formKey === fact.sources.manual.formKey);
  assert.equal(typeof manual.validate, 'function');
  assert.ok(manual.readers.includes(fact.read));
  const ingest = BETA_SOURCE_CATALOG.ingest.find(value => value.readers.includes(fact.read));
  assert.ok(ingest.claimKinds.includes('player.health_observed'));
  assert.ok(ingest.claimKinds.includes('battle.damage'));
  assert.ok(ingest.sections.includes('combatOpenings'));
  assert.ok(ingest.claimKinds.every(kind => ingest.producer.claimKinds.includes(kind)));
});

test('courage raw observations preserve health and actual damage without applying animal thresholds', () => {
  const value = room();
  setReportCases(value, 'battleClaims', [report('raw', { claim: { selfHealth: 40, opponentHealth: 20, damage: 0 } })]);
  const before = structuredClone(value), result = read(value, { id: 'raw' });
  assert.equal(result.state, 'known');
  assert.deepEqual(result.value, { playerId: 'self', opponentId: 'opponent', gameRound: 10,
    selfHealth: 40, opponentHealth: 20, damage: 0 });
  assert.deepEqual(result.refs[0].identity, { reportId: 'raw', requestId: 'rooster-use' });
  assert.deepEqual(createRoomFacts(value).list('battle.courage', at(10)).items, [result]);
  assert.deepEqual(value, before);
});

for (const field of ['selfHealth', 'opponentHealth', 'damage'])
  test(`courage missing or invalid ${field} remains unknown instead of zero`, () => {
    const invalid = [undefined, null, '', NaN, Infinity, -1, ...(field === 'damage' ? [] : [0])];
    const results = invalid.map(missing => {
      const value = room(); setReportCases(value, 'battleClaims', [report('incomplete', { claim: { [field]: missing } })]);
      return read(value, { id: 'incomplete' });
    });
    assert.deepEqual(results.map(result => result.state), invalid.map(() => 'unknown'));
    for (const result of results) {
      assert.equal(result.state, 'unknown'); assert.equal(result.value, null);
      assert.equal(result.refs[0].identity.reportId, 'incomplete');
    }
  });

test('courage positive opening health above the manual form limit remains a raw observation', () => {
  const value = room(); setReportCases(value, 'battleClaims', [report('high-health', { claim: { selfHealth: 120, opponentHealth: 150 } })]);
  const result = read(value, { id: 'high-health' });
  assert.equal(result.state, 'known');
  assert.equal(result.value.selfHealth, 120); assert.equal(result.value.opponentHealth, 150);
});

test('courage never fabricates opening health from a combat damage event or a different report metric', () => {
  const value = room();
  setReportCases(value, 'combatEvents', [{ claim: { id: 'damage', killerId: 'self', victimId: 'opponent', gameRound: 10, damage: 20 } }]);
  setReportCases(value, 'battleClaims', [report('owl', { claim: { metric: undefined, outcome: 'win' } })]);
  assert.equal(read(value).state, 'unknown');
  assert.equal(createRoomFacts(value).list('battle.courage', at(10)).state, 'unknown');
});

for (const [status, expected] of [['pending', 'unknown'], ['conflict', 'conflict'], ['suspended', 'conflict']])
  test(`courage current ${status} preserves ${expected} and both get/list source locations`, () => {
    const value = room(); setReportCases(value, 'battleClaims', [report('unresolved', { review: { status } })]);
    const result = read(value), listed = createRoomFacts(value).list('battle.courage', at(10));
    assert.equal(result.state, expected); assert.equal(listed.state, expected);
    assert.equal(result.refs[0].identity.reportId, 'unresolved');
    assert.deepEqual(listed.items[0].refs, result.refs);
  });

for (const retired of [{ review: { status: 'rejected' } }, { review: { status: 'withdrawn' } }, { observation: { withdrawn: true } },
  { observation: { ingestCombat: { state: 'suspended', authority: 'ingest_auto' } } }])
  test(`courage retired ${JSON.stringify({ ...retired.review, ...retired.observation })} is absent without removing the saved audit`, () => {
    const value = room(); setReportCases(value, 'battleClaims', [report('old', retired.observation ? { claim: null, review: null, observation: { skillRequestId: 'rooster-use', playerId: 'self', opponentId: 'opponent',
      metric: 'courage', gameRound: 10, selfHealth: 10, opponentHealth: 20, damage: 10, status: 'approved', authority: 'ingest_auto', ...retired.observation } } : retired), report('replacement')]);
    const before = structuredClone(value), facts = createRoomFacts(value);
    assert.equal(facts.get('battle.courage', { id: 'old' }).state, 'unknown');
    assert.deepEqual(facts.list('battle.courage', at(10)).items.map(item => item.refs[0].identity.reportId), ['replacement']);
    assert.deepEqual(value, before);
  });

test('courage independent conflicting values keep both identities in either record order', () => {
  const value = room(); setReportCases(value, 'battleClaims', [report('first'), report('second', { claim: { selfHealth: 11 } })]);
  const first = read(value, { requestId: 'rooster-use', gameRound: 10 });
  assert.equal(first.state, 'conflict');
  assert.deepEqual(first.refs.map(ref => ref.identity.reportId), ['first', 'second']);
  value.current.records.facts.battleClaims.reverse();
  assert.deepEqual(read(value, { requestId: 'rooster-use', gameRound: 10 }), first);
});

test('courage human authority overrides auto values and stable refs retain current ingest proofs', () => {
  const repository = createObservationRepository(), logicalKey = 'battle:rooster-use:courage';
  let value = room(repository);
  setReportCases(value, 'battleClaims', [report('auto', { claim: null, observation: { skillRequestId: 'rooster-use', playerId: 'self', opponentId: 'opponent', metric: 'courage', gameRound: 10, selfHealth: 10, opponentHealth: 20, damage: 10, ingestCombat: { state: 'active', authority: 'ingest_auto', logicalKey,
    evidenceRefs: [{ eventId: 'opening-proof' }] }, evidenceRefs: [{ eventId: 'report-proof' }] } })]);
  const ledger = { scope: scope(value), registrations: { [logicalKey]: {
    recordId: 'auto', logicalKey, appliedPlan: { evidenceRefs: [{ eventId: 'damage-proof' }] },
  } } };
  authorAutomaticField(value, 'ingestCombatLedger', ledger);
  const automatic = read(value, { id: 'auto' });
  assert.equal(automatic.state, 'known');
  assert.deepEqual(automatic.refs[0].evidenceRefs.map(ref => ref.eventId), ['damage-proof', 'opening-proof', 'report-proof']);
  assert.deepEqual(read(value, automatic.refs[0].key).value, automatic.value);
  appendReportCase(value, 'battleClaims', report('human', { claim: { selfHealth: 12 } }));
  const human = read(value, { requestId: 'rooster-use' });
  assert.equal(human.state, 'known'); assert.equal(human.value.selfHealth, 12);
  assert.deepEqual(human.refs.map(ref => ref.identity.reportId), ['human']);
  ledger.scope.roomRound++;
  // Preserve the complete wrong-round original in the repository, but do not
  // admit its reference into current O. Current report originals stay selected.
  const [staleReference] = seedObservationSources(repository, [{ kind: 'legacy_automatic',
    payload: { scope: ledger.scope, field: 'ingestCombatLedger', value: ledger } }]);
  const currentScope = scope(value);
  const retained = value.current.records.observations.sources.filter(reference => {
    const original = repository.resolve(reference);
    return !(original.kind === 'legacy_automatic' && original.payload.field === 'ingestCombatLedger')
      && !(original.kind === 'source_inputs' && original.payload.owner.kind === 'conversion');
  });
  value.current.records.observations.sources = [...retained, ...seedObservationSources(repository,
    [decodeLegacySourceSet({ scope: currentScope, sources: retained, resolve: reference => repository.resolve(reference) })])];
  value = resolvedObservationRoom(value, repository);
  assert.deepEqual(repository.resolve(staleReference).payload.value, ledger);
  const stale = read(value, { id: 'auto' });
  assert.deepEqual(stale.refs[0].evidenceRefs.map(ref => ref.eventId), ['opening-proof', 'report-proof']);
});

test('R1.5 courage coverage: old request verdict cannot certify a physical range; explicit generic confirmation can', () => {
  const value = room(), key = { requestId: 'rooster-use' };
  assert.equal(createRoomFacts(value).list('battle.courage', at(10), key).state, 'unknown');
  authorAutomaticField(value, 'ingestCombatLedger', { scope: scope(value), evaluations: [{ ...key, metric: 'courage', verdict: {
    state: 'no_trigger', window: { closed: true, fromRound: 1, throughRound: 20 }, evidence: { complete: true },
  } }] });
  assert.equal(createRoomFacts(value).coverage('battle.courage', at(10), key).state, 'unknown');
  const s = sourceScenario('deer', 'native'), playerId = s.id(0);
  s.act('record_rule_fact', { kind: 'kill.coverage', key: { playerId, metric: 'courage', fromRound: 1, throughRound: 20 },
    value: { closed: true, complete: true, noTrigger: true }, operationId: 'courage-physical-range' });
  const facts = createRoomFacts(s.privateRoom());
  assert.equal(facts.coverage('battle.courage', at(10), { playerId }).state, 'known');
  assert.deepEqual(facts.list('battle.courage', at(10), { playerId }).value, []);
});
