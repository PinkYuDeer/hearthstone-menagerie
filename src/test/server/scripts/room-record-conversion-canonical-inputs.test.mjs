import assert from 'node:assert/strict';
import test from 'node:test';
import { convertFactsSection } from '#scripts/maintenance/room-record-conversion/facts.mjs';
import { convertDecisionsSection } from '#scripts/maintenance/room-record-conversion/decisions.mjs';
import { convertRoomRecords } from '#scripts/maintenance/room-record-conversion/convert-room-records.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { deriveGrants, symbiosisWindow } from '#server/engine/rules/kernel/grants.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { factSignatureMaterial } from '#server/engine/rules/shared/fact-records.mjs';
import { room, setup, command, ids } from '#test/server/engine/room/support/fixture.mjs';

const clone = structuredClone;
const judge = { role: 'judge', id: 'J', name: 'Original judge' };
const options = { sectionKind: 'current', roomRound: 2, label: 'handwritten.current', room: { id: 'room', judges: [{ id: 'J' }] } };
function section(facts, existing = true) {
  const input = { records: { draft: {}, declarations: {} } };
  if (existing) input.records.facts = clone(facts);
  else Object.assign(input, clone(facts));
  return input;
}
function twice(convert, input, extra = {}) {
  const discarded = [], settings = { ...options, ...extra, discarded };
  assert.equal(convert(input, settings), true);
  const before = clone(input), audit = clone(discarded);
  assert.equal(convert(input, settings), false);
  assert.deepEqual(input, before); assert.deepEqual(discarded, audit);
  return discarded;
}
function rejects(convert, input, pattern, extra = {}) {
  const before = clone(input), discarded = [{ original: true }];
  assert.throws(() => convert(input, { ...options, ...extra, discarded }), pattern);
  assert.deepEqual(input, before); assert.deepEqual(discarded, [{ original: true }]);
}

test('finite raw/current F upgrade records exact own-presence proof without traversing history, scope or basis', () => {
  for (const existing of [false, true]) {
    const manual = { id: 'manual', kind: 'kill', key: { gameRound: '08', victimId: 'B' }, value: { killerId: 'A', lethal: true },
      scope: { roomRound: '2' }, history: [{ key: { gameRound: '03' }, previousState: { gameRound: 'bad' } }] };
    const input = section(existing ? { eliminationRounds: { A: '009', B: null }, entries: [manual],
      battleClaims: [{ id: 'battle', requestId: 'use', gameRound: '08', selfCount: 0, damage: 0.25 }] }
      : { eliminationRounds: { A: '009', B: null }, ruleFacts: [manual],
        battleReports: [{ id: 'battle', requestId: 'use', gameRound: '08', selfCount: 0, damage: 0.25 }] }, existing);
    const originalF = existing ? clone(input.records.facts) : { eliminationRounds: clone(input.eliminationRounds),
      battleClaims: clone(input.battleReports), entries: clone(input.ruleFacts) };
    const discarded = twice(convertFactsSection, input), facts = input.records.facts;
    const signed = factSignatureMaterial({ current: input });
    for (const [key, value] of Object.entries(originalF)) assert.deepEqual(signed[key], value);
    assert.equal(Object.hasOwn(signed, 'signatureOriginals'), false);
    facts.battleClaims[0].gameRound = 10;
    assert.equal(factSignatureMaterial({ current: input }).battleClaims[0].gameRound, 10);
    facts.battleClaims[0].gameRound = 8;
    assert.deepEqual(facts.eliminationRounds, { A: 9, B: null });
    assert.equal(facts.battleClaims[0].gameRound, 8); assert.equal(facts.battleClaims[0].skillRequestId, 'use');
    assert.equal(Object.hasOwn(facts.battleClaims[0], 'requestId'), false);
    assert.equal(facts.battleClaims[0].selfCount, 0); assert.equal(facts.battleClaims[0].damage, 0.25);
    assert.deepEqual(facts.entries[0].history, manual.history); assert.deepEqual(facts.entries[0].scope, manual.scope);
    assert.equal(facts.entries[0].key.gameRound, 8);
    assert.deepEqual(facts.signatureOriginals.find(row => row.path.at(-1) === 'skillRequestId'), {
      path: ['battleClaims', 0, 'skillRequestId'], original: { present: false }, normalized: { present: true, value: 'use' } });
    assert.deepEqual(facts.signatureOriginals.find(row => row.path.at(-1) === 'requestId').original, { present: true, value: 'use' });
    assert.ok(discarded.some(row => row.value === '009'));
    assert.equal(Object.hasOwn(input, 'automatic'), false, 'human finite upgrades never become observations');
  }
});

test('finite coordinates include current damage, coverage, settlement, ownership and Koala input only', () => {
  const input = section({ damageClaims: [{ id: 'damage', skillRequestId: null, entries: [{ gameRound: '07', damage: 0 }] }],
    coverageClaims: [{ id: 'check', fromRound: '01', throughRound: '09', coverageBaseline: { scope: { roomRound: '2' } } }],
    settlementClaims: [{ id: 'settlement', roundNumber: '2', fact: { gameRound: '10', value: 0.125 }, history: [{ fact: { gameRound: '04' } }] }],
    settlementOwnership: { eliminations: { A: { authority: 'human', value: '10', at: 'raw' } } },
    abilityInputs: [{ animalKey: 'koala', registrationId: 'released', payload: { observedRound: '07' }, basis: { observedRound: 'raw' } }] });
  twice(convertFactsSection, input);
  const facts = input.records.facts;
  assert.equal(facts.damageClaims[0].entries[0].gameRound, 7); assert.equal(facts.damageClaims[0].entries[0].damage, 0);
  assert.equal(facts.coverageClaims[0].fromRound, 1); assert.equal(facts.coverageClaims[0].throughRound, 9);
  assert.equal(facts.coverageClaims[0].coverageBaseline.scope.roomRound, '2');
  assert.equal(facts.settlementClaims[0].roundNumber, 2); assert.equal(facts.settlementClaims[0].fact.gameRound, 10);
  assert.equal(facts.settlementClaims[0].history[0].fact.gameRound, '04'); assert.equal(facts.settlementClaims[0].fact.value, 0.125);
  assert.equal(facts.settlementOwnership.eliminations.A.value, 10);
  assert.equal(facts.abilityInputs[0].payload.observedRound, 7); assert.deepEqual(facts.abilityInputs[0].basis, { observedRound: 'raw' });
});

test('F upgrade preserves absence/null and rejects invalid domains/FK conflicts atomically', () => {
  const absent = section({ entries: [] }); assert.equal(convertFactsSection(absent), false);
  const cleared = section({ eliminationRounds: { A: null } }); assert.equal(convertFactsSection(cleared), false);
  for (const value of [0, 101, 1.5, '0', '1.5', '-1', '', false, null])
    rejects(convertFactsSection, section({ battleClaims: [{ id: 'valid', gameRound: '7' }, { id: 'invalid', gameRound: value }] }), /invalid fact coordinate/);
  for (const [skillRequestId, requestId] of [[null, 'u'], ['u', null], ['u', 'v']])
    rejects(convertFactsSection, section({ combatClaims: [{ id: 'claim', skillRequestId, requestId, gameRound: '7' }] }), /conflicting skillRequestId/);
  const equal = section({ damageClaims: [{ id: 'claim', skillRequestId: null, requestId: null, entries: [] }] });
  twice(convertFactsSection, equal); assert.equal(equal.records.facts.damageClaims[0].skillRequestId, null);
  rejects(convertFactsSection, section({ coverageClaims: [{ id: 'claim', fromRound: '9', throughRound: '1' }] }), /reversed/);
  rejects(convertFactsSection, section({ abilityInputs: [{ animalKey: 'koala', registrationId: 'released', payload: { observedRound: '8' } }] }), /invalid fact coordinate/);
});

test('signature audit accepts only finite explicit paths and never partially repairs malformed proof', () => {
  for (const signatureOriginals of [null, false, {}])
    rejects(convertFactsSection, section({ signatureOriginals }), /signature audit/);
  for (const path of [['entries', 0, 'history', 0, 'key', 'gameRound'], ['battleClaims', 0, 'damage'], ['signatureOriginals'], ['abilityInputs', 0, 'basis', 'observedRound']])
    rejects(convertFactsSection, section({ eliminationRounds: { A: '9' }, signatureOriginals: [{ path,
      original: { present: true, value: '9' }, normalized: { present: true, value: 9 } }] }), /signature audit/);
});

test('J coverage compiles the original gate once, retains exact audit and only materializes real judge fallback', () => {
  for (const gate of [null, false, 0, '', { authority: 'human', state: 'active', originalHash: 'unchanged' }, { authority: 'ingest_auto', state: 'active' }]) {
    const input = section({ coverageClaims: [{ id: 'check', submittedBy: judge }] });
    input.records.decisions = { reportReviews: { coverageClaims: [{ id: 'check', status: 'approved', resolvedBy: null, ingestCombat: clone(gate) }] } };
    twice(convertDecisionsSection, input);
    const review = input.records.decisions.reportReviews.coverageClaims[0];
    assert.equal(review.sourceEligibility, gate && (gate.authority !== 'human' || gate.state !== 'active') ? 'ineligible' : 'human-active');
    assert.deepEqual(review.ingestCombat, gate); assert.deepEqual(review.resolvedBy, judge);
  }
  for (const submittedBy of [{ role: 'player', id: 'J' }, { role: 'judge', id: 'other', name: judge.name }, null]) {
    const input = section({ coverageClaims: [{ id: 'check', submittedBy }] });
    input.records.decisions = { reportReviews: { coverageClaims: [{ id: 'check', status: 'approved', resolvedBy: null }] } };
    assert.equal(convertDecisionsSection(input, options), false);
    assert.equal(input.records.decisions.reportReviews.coverageClaims[0].resolvedBy, null);
  }
  const invalid = section({ coverageClaims: [] }); invalid.records.decisions = { reportReviews: { coverageClaims: [{ id: 'x', sourceEligibility: null }] } };
  rejects(convertDecisionsSection, invalid, /invalid coverage source/);
});

test('raw coverage F and J stay human carriers even when its old eligibility gate rejects it', () => {
  const gate = { authority: 'ingest_auto', state: 'active', raw: { originalHash: 'hash' } };
  const input = section({ postgameCombatChecks: [{ id: 'check', playerId: 'A', fromRound: '1', throughRound: '7',
    submittedBy: judge, status: 'approved', ingestCombat: gate }] }, false);
  twice(convertFactsSection, input);
  assert.equal(input.records.facts.coverageClaims[0].fromRound, 1);
  assert.equal(input.postgameCombatChecks[0].ingestCombat.raw.originalHash, 'hash');
  twice(convertDecisionsSection, input);
  assert.deepEqual(input.records.decisions.reportReviews.coverageClaims[0].ingestCombat, gate);
  assert.equal(input.records.decisions.reportReviews.coverageClaims[0].sourceEligibility, 'ineligible');
  assert.equal(Object.hasOwn(input.records, 'observations'), false);
});

test('room conversion upgrades archived actual windows without touching frozen outputs, source hashes or attempts', () => {
  const input = { id: 'room', roundNumber: 2, players: [], current: {}, rounds: [{ number: 1,
    god: { effectStartRound: '09' }, results: [{ playerId: 'A', finalScore: 777 }], rankings: ['A'], godResult: { effectStartRound: 'saved' } }],
  totals: { A: 777 }, betaGameAttempts: [{ god: { effectStartRound: 'original-attempt' } }] };
  const before = clone(input), sourceView = createObservationRepository().begin();
  const first = convertRoomRecords(input, { sourceView }); assert.deepEqual(input, before);
  assert.equal(first.room.games[0].god.effectStartRound, 9);
  for (const key of ['results', 'rankings', 'godResult']) assert.deepEqual(first.room.games[0][key], before.rounds[0][key]);
  assert.deepEqual(first.room.totals, before.totals); assert.deepEqual(first.room.meta.discardedAttempts, before.betaGameAttempts);
  const second = convertRoomRecords(first.room, { sourceView }); assert.equal(second.changed, false); assert.deepEqual(second.discarded, []);
  for (const value of [null, '0', 101, 1.5]) {
    const invalid = clone(input); invalid.rounds[0].god.effectStartRound = value;
    assert.throws(() => convertRoomRecords(invalid, { sourceView }), /invalid God effectStartRound/); assert.deepEqual(input, before);
  }
});

test('grants use manual J God binding, preserve actual copy identity, and never repair explicit invalid windows', () => {
  const input = room(); input.meta.gameNumber = 2; (input.roster ??= {}).god = { id: 'G' };
  input.current.records.draft.godAnimalKey = 'parrot'; input.current.records.draft.picks = { A: 'deer', B: 'bear' };
  input.current.records.facts.physicalPlacements = ids;
  input.current.records.decisions.godBinding = { playerId: 'A', actor: judge, gameRound: 8 };
  input.current.records.declarations.uses = [{ id: 'god-copy', actorType: 'god', ownerId: 'G', playerId: 'A', animalKey: 'parrot', kind: 'copy',
    payload: { copiedAnimalKey: 'turtle' }, withdrawal: { active: false }, revision: 0 }];
  input.current.records.decisions.declarationReviews = [{ id: 'god-copy', status: 'approved', reviewAuthority: 'human' },
    { id: 'passive', status: 'approved', abilityRef: { animalKey: 'parrot', actorType: 'god', ownerId: 'G', playerId: 'A', sourceUseId: 'god-copy' } }];
  const before = clone(input), grants = deriveGrants(input);
  const copied = grants.find(row => row.sourceUseId === 'god-copy');
  assert.equal(copied.state, 'active'); assert.equal(copied.subject, 'A'); assert.equal(copied.owner, 'G'); assert.equal(copied.grantWindow.from, 1);
  const actual = deriveScores(productionRuleSet(), input), automatic = clone(input);
  delete automatic.current.records.decisions.godBinding; automatic.current.god.boundPlayerId = 'A';
  assert.equal(actual.settlement.preview.length, 8);
  assert.equal(actual.activations.find(row => row.instance.sourceUseId === 'god-copy')?.instance.subject, 'A');
  assert.deepEqual(actual.settlement, deriveScores(productionRuleSet(), automatic).settlement);
  assert.deepEqual(input, before); assert.equal(Object.hasOwn(input.current.god, 'boundPlayerId'), false);
  assert.equal(symbiosisWindow(input).from, 1); input.meta.gameNumber = 1; assert.equal(symbiosisWindow(input).from, 9);
  for (const value of ['9', null, 0, 101, 1.5, undefined]) {
    input.current.god.effectStartRound = value;
    assert.throws(() => symbiosisWindow(input), /Window rounds/); assert.throws(() => deriveGrants(input), /Window rounds/);
  }
});

test('command write gate rejects aliases/unnormalized facts and allows finite source eligibility only', () => {
  for (const [path, value] of [
    ['current.records.facts.eliminationRounds', { A: '9' }],
    ['current.records.facts.combatClaims', [{ id: 'claim', requestId: 'use', gameRound: 9 }]],
    ['current.records.decisions.reportReviews', { coverageClaims: [{ id: 'review', sourceEligibility: 'inferred' }] }],
    ['current.records.decisions.reportReviews', { coverageClaims: [{ id: 'review', ingestCombat: null }] }],
  ]) {
    const f = setup([command('invalid', { recordPaths: [path], write: () => ({ patch: { [path]: value } }) })]);
    const before = f.engine.serialize(); assert.throws(() => f.act('invalid'), TypeError); assert.deepEqual(f.engine.serialize(), before);
  }
  const path = 'current.records.decisions.reportReviews';
  const f = setup([command('valid', { recordPaths: [path], write: () => ({ patch: { [path]: {
    coverageClaims: [{ id: 'review', status: 'pending', sourceEligibility: 'human-active' }] } } }) })]);
  f.act('valid'); assert.equal(f.engine.getPrivateRoom('room').current.records.decisions.reportReviews.coverageClaims[0].sourceEligibility, 'human-active');
});


test('coverage axis existing value is authoritative and archive judge fallback uses actual stored referees only', () => {
  const input = section({ coverageClaims: [{ id: 'check', submittedBy: judge }] });
  input.records.decisions = { referees: [{ id: 'J', role: 'god' }], reportReviews: { coverageClaims: [
    { id: 'check', status: 'approved', sourceEligibility: 'human-active', ingestCombat: { authority: 'ingest_auto', state: 'inactive' } }] } };
  twice(convertDecisionsSection, input, { sectionKind: 'archive', room: { judges: [{ id: 'Wrong-current' }] } });
  assert.equal(input.records.decisions.reportReviews.coverageClaims[0].sourceEligibility, 'human-active');
  assert.deepEqual(input.records.decisions.reportReviews.coverageClaims[0].resolvedBy, judge);
  const missing = section({ coverageClaims: [{ id: 'check', submittedBy: judge }] });
  missing.records.decisions = { reportReviews: { coverageClaims: [{ id: 'check', status: 'approved' }] } };
  assert.equal(convertDecisionsSection(missing, { ...options, sectionKind: 'archive', formalOwner: {} }), false);
  assert.equal(Object.hasOwn(missing.records.decisions.reportReviews.coverageClaims[0], 'resolvedBy'), false);
});

test('commands retain original proof leaves but cannot create or rewrite them', () => {
  const path = 'current.records.decisions.reportReviews';
  const input = room();
  input.current.records.decisions.reportReviews.coverageClaims = [{ id: 'saved', status: 'pending', ingestCombat: null }];
  input.current.records.decisions.reportReviews.combatEvents = [{ id: 'original-event', ingestCombat: { originalHash: 'same' } }];
  const f = setup([command('retain', { recordPaths: [path], write: previous => ({ patch: { [path]: previous.current.records.decisions.reportReviews } }) }),
    command('rewrite', { recordPaths: [path], write: () => ({ patch: { [path]: { coverageClaims: [{ id: 'saved', ingestCombat: {} }] } } }) })], {}, input);
  f.act('retain'); const before = f.engine.serialize();
  assert.throws(() => f.act('rewrite'), /signature audit is read-only/); assert.deepEqual(f.engine.serialize(), before);
  const full = 'current.records';
  const create = setup([command('forge', { recordPaths: [full], write: previous => {
    const records = clone(previous.current.records); records.facts.signatureOriginals = [];
    return { patch: { [full]: records } };
  } })]);
  const saved = create.engine.serialize(); assert.throws(() => create.act('forge'), /signature audit is read-only/);
  assert.deepEqual(create.engine.serialize(), saved);
});
