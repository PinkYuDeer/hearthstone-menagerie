import { observationInputRoom, authorAutomaticField } from '#test/server/support/observation-inputs.mjs';
import { sourcesOf, sourceValue } from '#server/engine/rules/adapters/fact-readers/source-inputs.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { setReportCases, appendReportCase } from '#test/server/support/fact-fixtures.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts, defineFact, at, intersect } from '#server/engine/rules/index.mjs';
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';

// Pure adapter boundary: explicit persisted records test the read-only contract.
// These fixtures do not claim to exercise or certify a public approval workflow.
const room = () => (observationInputRoom({ id: 'fact-ref-room', meta: { gameNumber: 1 }, players: ['p1', 'p2', 'p3'].map(id => ({ id })),
  current: { records: { decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: createDraftRecords() , facts: { ...createFactRecords(), eliminationRounds: {} }}, rankings: [],  combatEvents: [], battleReports: [], damageReports: [] } }, { scope: { roomId: 'fact-ref-room', roomRound: 1, attemptId: null, gameUuid: null }, automatic: { combatEvents: [], battleReports: [], damageReports: [] } }));
const report = (id, { claim = {}, review = {}, observation = null } = {}) => ({
  claim: claim === null ? null : { id, skillRequestId: `request-${id}`, playerId: 'p1', opponentId: 'p2',
    gameRound: 4, authority: 'human', ...claim },
  review: review === null ? null : { id, status: 'approved', ...review }, observation: observation ? { id, ...observation } : null });
const scope = value => ({ roomId: value.id, roomRound: value.meta.gameNumber, attemptId: null, gameUuid: null });
const identity = row => JSON.stringify(row.identity);
// Persisted adapter counterexamples intentionally retain historical omitted fields.
const historicalDog = () => {
  const value = room();
  value.current.records.draft.picks = { p1: 'dog', p2: 'cat' };
  value.current.records.decisions.declarationReviews = [{ id: 'dog-use', status: 'approved',
    abilityRef: { playerId: 'p1', ownerId: 'p1', actorType: 'player', animalKey: 'dog' } }];
  return value;
};

test('FactRef contract: equal battle values with different provenance → known value and both stable source identities', () => {
  const value = room();
  setReportCases(value, 'battleClaims', [report('a', { claim: { outcome: 'tie' }, observation: { id: 'a', skillRequestId: 'request-a', playerId: 'p1', opponentId: 'p2', gameRound: 4, outcome: 'tie', authority: 'ingest_auto', evidenceRefs: [{ eventId: 'proof-a' }] } }),
    report('b', { claim: { outcome: 'tie' }, observation: { id: 'b', skillRequestId: 'request-b', playerId: 'p1', opponentId: 'p2', gameRound: 4, outcome: 'tie', authority: 'ingest_auto', evidenceRefs: [{ eventId: 'proof-b' }] } })]);
  const facts = createRoomFacts(value), result = facts.get('battle.result', { playerId: 'p1', gameRound: 4 });
  assert.deepEqual(result.value, { id: JSON.stringify(['p1', 'p2', 4]), playerId: 'p1', opponentId: 'p2', gameRound: 4, outcome: 'tie' });
  assert.equal(result.state, 'known');
  assert.deepEqual(result.refs.map(row => row.identity), [
    { reportId: 'a', requestId: 'request-a' }, { reportId: 'b', requestId: 'request-b' },
  ]);
  assert.deepEqual(result.refs.map(row => row.evidenceRefs[0].eventId), ['proof-a', 'proof-b']);
  assert.ok(result.refs.every(ref => ref.kind === 'battle.result' && ref.visibility === 'judge'));
  const listed = facts.list('battle.result', at(4));
  assert.deepEqual(listed.value, listed.items.map(item => item.value));
  assert.deepEqual(listed.refs.map(identity), result.refs.map(identity));
  value.current.records.facts.battleClaims.reverse();
  const original = sourcesOf(value, 'battle-report')[0].origin.source;
  authorAutomaticField(value, 'battleReports', [...sourceValue(value, { source: original, path: ['payload', 'value'] })].reverse());
  assert.deepEqual(createRoomFacts(value).get('battle.result', { playerId: 'p1' }).refs, result.refs);
  assert.throws(() => { result.refs[0].identity.reportId = 'changed'; }, TypeError);
});

for (const [kind, fields, visibility] of [
  ['armor.terminal', { metric: 'armored_win', armor: 0 }, 'judge'],
  ['survival.killable', { metric: 'survival', killable: true, survived: true }, 'owner_private'],
  ['tribe.count', { tribes: ['野兽'], selfCount: 0, opponentCount: 2 }, 'owner_private'],
]) test(`FactRef contract ${kind}: persisted report → original report and request are recoverable`, () => {
  const value = room(); setReportCases(value, 'battleClaims', [report('original', { claim: fields })]);
  const facts = createRoomFacts(value), result = facts.get(kind, { id: 'original' });
  assert.equal(result.state, 'known');
  assert.deepEqual(result.refs[0].identity, { reportId: 'original', requestId: 'request-original' });
  assert.equal(result.refs[0].key.id, 'original');
  assert.equal(result.refs[0].visibility, visibility);
  assert.deepEqual(facts.get(kind, result.refs[0].key).value, result.value);
  assert.deepEqual(facts.list(kind, at(4)).items[0].refs, result.refs);
});

test('FactRef contract: kill projection → retains coverage annotations and current source proof', () => {
  const value = room();
  setReportCases(value, 'combatEvents', [{ observation: { id: 'kill', killerId: 'p2', victimId: 'p1', gameRound: 4, ingestEvidenceVersion: 2, ingestKillCoverageThroughRound: 4, alivePlayerIds: ['p2', 'p3'], ingestCombat: { state: 'active', authority: 'ingest_auto', logicalKey: 'kill:p1' } } }]);
  authorAutomaticField(value, 'ingestCombatLedger', { scope: scope(value), registrations: { 'kill:p1': {
    recordId: 'kill', logicalKey: 'kill:p1', appliedPlan: { evidenceRefs: [{ sealId: 'seal', eventId: 'evidence' }] },
  } } });
  const result = createRoomFacts(value).get('kill', { id: 'kill' });
  assert.equal(result.value.ingestEvidenceVersion, 2);
  assert.equal(result.value.ingestKillCoverageThroughRound, 4);
  assert.deepEqual(result.value.alivePlayerIds, ['p2', 'p3']);
  assert.deepEqual(result.refs[0].identity, { eventId: 'kill' });
  assert.deepEqual(result.refs[0].evidenceRefs, [{ eventId: 'evidence', sealId: 'seal' }]);
});

test('FactRef narrow persisted boundary: duplicate kill id with different coverage annotations → diagnostic conflict in either order', () => {
  // Duplicate independent ids are deliberately malformed persisted inputs, not a public registration scenario.
  const base = { id: 'duplicate', killerId: 'p2', victimId: 'p1', gameRound: 4,
    ingestEvidenceVersion: 2, ingestKillCoverageThroughRound: 4,
    ingestCombat: { state: 'active', authority: 'ingest_auto' } };
  for (const difference of [{ ingestEvidenceVersion: 1 }, { ingestKillCoverageThroughRound: 5 }]) {
    const rows = [base, { ...base, ...difference }];
    for (const combatEvents of [rows, [...rows].reverse()]) {
      const value = room(); authorAutomaticField(value, 'combatEvents', combatEvents);
      const facts = createRoomFacts(value);
      assert.equal(facts.get('kill', { id: 'duplicate' }).state, 'conflict');
      assert.equal(facts.get('kill', { id: 'duplicate' }).reason, 'independent_values');
      assert.equal(facts.list('kill').state, 'conflict');
    }
  }
});

test('FactRef damage boundary: blank approved entries → unresolved with unchanged raw audit identity', () => {
  const value = room();
  const entries = [{ killerId: 'p2', gameRound: null, damage: null, outcome: 'loss' },
    { killerId: 'p3', gameRound: 4, damage: 0, outcome: 'win' }];
  setReportCases(value, 'damageClaims', [report('damage', { claim: { entries } })]);
  const facts = createRoomFacts(value), result = facts.get('damage', { reportId: 'damage' });
  assert.equal(result.state, 'unknown'); assert.equal(result.reason, 'damage_timing_missing');
  assert.equal(result.value, null);
  assert.deepEqual(result.refs[0].qualification, { damageProvided: false, judgeApproved: true, timing: 'request_window' });
  assert.deepEqual(result.refs[0].identity, { entry: { damage: null, gameRound: null, killerId: 'p2', outcome: 'loss' },
    reportId: 'damage', requestId: 'request-damage' });
  assert.equal(Object.hasOwn(result.refs[0].key, 'entry'), false);
  assert.deepEqual(facts.get('damage', result.refs[0].key).value, result.value);
  const originalIdentity = identity(result.refs[0]);
  value.current.records.facts.damageClaims[0].entries.reverse();
  const reordered = createRoomFacts(value).get('damage', { reportId: 'damage', entry: 1 });
  assert.equal(identity(reordered.refs[0]), originalIdentity);
  assert.deepEqual(reordered.refs, result.refs);
  assert.deepEqual(createRoomFacts(value).get('damage', result.refs[0].key).value, result.value);
  const low = facts.get('damage', { reportId: 'damage', entry: 1 });
  assert.equal(low.value.damage, 0);
  assert.equal(low.value.outcome, 'win');
  assert.equal(low.refs[0].qualification.damageProvided, true);
});

test('FactRef damage boundary: existing entry id → stable identity independent of content and array position', () => {
  const value = room();
  setReportCases(value, 'damageClaims', [report('damage', { claim: { entries: [{ id: 'saved-entry', killerId: 'p2', damage: 12, gameRound: 4 }] } })]);
  assert.deepEqual(createRoomFacts(value).get('damage', { reportId: 'damage' }).refs[0].identity,
    { entryId: 'saved-entry', reportId: 'damage', requestId: 'request-damage' });
});

test('FactRef damage boundary: missing entry → unknown keeps query index only as a locator', () => {
  const result = createRoomFacts(room()).get('damage', { reportId: 'missing', entry: 3 });
  assert.equal(result.state, 'unknown');
  assert.deepEqual(result.refs[0].identity, { reportId: 'missing' });
  assert.equal(result.refs[0].key.entry, 3);
});

test('FactRef damage boundary: effective combat damage → enumerated alongside reports; suppressed ghost damage stays absent', () => {
  const value = room();
  setReportCases(value, 'combatEvents', [{ claim: { id: 'death', killerId: 'p2', victimId: 'p1', gameRound: 4 } },
    { claim: { id: 'ghost', killerId: 'p1', victimId: 'p3', gameRound: 5, damage: 12, lethal: false } },
    { claim: { id: 'hit', killerId: 'p2', victimId: 'p3', gameRound: 3, damage: 0, lethal: false } }]);
  setReportCases(value, 'damageClaims', [report('damage', { claim: { entries: [{ killerId: 'p2', damage: 9, gameRound: 3 }] } })]);
  const before = structuredClone(value), facts = createRoomFacts(value), result = facts.list('damage', at(3));
  assert.deepEqual(result.value.map(row => row.damage), [9, 0]);
  assert.deepEqual(result.items[1].refs[0].identity, { eventId: 'hit' });
  assert.equal(facts.get('damage', { id: 'ghost' }).state, 'unknown');
  assert.deepEqual(value, before);
});

test('survival.killable source contract: lethal Ice Block and retired combat → preserve current protection evidence without reviving audit rows', () => {
  const value = room();
  setReportCases(value, 'combatEvents', [{ claim: { id: 'lethal-block', killerId: 'p2', victimId: 'p1', gameRound: 4, lethal: true, hasIceBlock: true }, review: { id: 'lethal-block', status: 'approved' } }]);
  const before = structuredClone(value), result = createRoomFacts(value).list('survival.killable', at(4));
  assert.equal(result.state, 'known');
  assert.deepEqual(result.value, [{ playerId: 'p1', opponentId: 'p2', gameRound: 4,
    killable: null, survived: false, hasIceBlock: true }]);
  assert.equal(result.refs[0].identity.eventId, 'lethal-block');
  assert.deepEqual(value, before);
  for (const retirement of [{ review: { status: 'withdrawn' } }, { review: { status: 'rejected' } }, { review: { status: 'superseded' } },
    { review: { status: 'suspended' } }, { review: { status: 'revoked' } },
    { claim: null, observation: { id: 'retired', killerId: 'p2', victimId: 'p1', gameRound: 4, lethal: false, killable: true, authority: 'ingest_auto', withdrawn: true } },
    { claim: null, observation: { id: 'retired', killerId: 'p2', victimId: 'p1', gameRound: 4, lethal: false, killable: true, ingestCombat: { state: 'inactive', authority: 'ingest_auto' } } }]) {
    const input = room(); setReportCases(input, 'combatEvents', [{ claim: retirement.claim === null ? null : { id: 'retired', killerId: 'p2', victimId: 'p1', gameRound: 4, lethal: false, killable: true },
      review: retirement.review ? { id: 'retired', ...retirement.review } : null,
      observation: retirement.observation ? { id: 'retired', ...retirement.observation } : null }]);
    const listed = createRoomFacts(input).list('survival.killable', at(4));
    assert.deepEqual(listed.items, []);
    assert.equal(listed.refs.some(ref => ref.identity.eventId === 'retired'), false);
  }
});

test('survival.killable historical boundary: valid dog alias and omitted metric → recover current survival and unchanged provenance', () => {
  const value = historicalDog();
  setReportCases(value, 'battleClaims', [report('legacy', { claim: { skillRequestId: 'dog-use', killable: true, survived: true } })]);
  const before = structuredClone(value), facts = createRoomFacts(value);
  const result = facts.get('survival.killable', { playerId: 'p1', requestId: 'dog-use' });
  assert.equal(result.state, 'known');
  assert.deepEqual(result.value, { playerId: 'p1', opponentId: 'p2', gameRound: 4,
    killable: true, survived: true, hasIceBlock: null });
  assert.deepEqual(result.refs[0].identity, { reportId: 'legacy', requestId: 'dog-use' });
  assert.deepEqual(facts.get('survival.killable', result.refs[0].key), result);
  assert.deepEqual(facts.list('survival.killable', at(4), { playerId: 'p1' }).items, [result]);
  assert.deepEqual(value, before);
});

test('survival.killable historical boundary: valid dog alias with omitted subject and metric → retain Ice Block beside physical survival', () => {
  for (const physicalId of ['physical', undefined]) {
    const value = historicalDog();
    setReportCases(value, 'battleClaims', [report('legacy-block', { claim: { skillRequestId: 'dog-use', playerId: undefined, killable: true, survived: true, hasIceBlock: true } })]);
    value.current.records.facts.combatEvents = [{ id: physicalId, killerId: 'p2', victimId: 'p1', gameRound: 4,
      lethal: false, killable: true }];
    const before = structuredClone(value), facts = createRoomFacts(value);
    const listed = facts.list('survival.killable', at(4), { playerId: 'p1' });
    assert.equal(listed.state, 'known');
    assert.equal(listed.items.length, 1);
    assert.equal(listed.items.find(item => item.refs.some(ref => ref.identity.reportId === 'legacy-block')).value.hasIceBlock, true);
    const physical = listed.items.find(item => item.refs.some(ref => ref.key.killerId === 'p2'));
    assert.equal(physical.value.survived, true);
    assert.deepEqual(facts.get('survival.killable', physical.refs[0].key), physical);
    assert.deepEqual(value, before);
  }
});

test('survival.killable historical boundary: missing or ambiguous owner → unresolved; explicit physical subject survives ability changes', () => {
  const changes = [
    value => { value.current.records.facts.battleClaims[0].skillRequestId = 'missing'; },
    value => { value.current.records.decisions.declarationReviews.push({ ...value.current.records.decisions.declarationReviews[0] }); },
  ];
  for (const change of changes) {
    const value = historicalDog();
    setReportCases(value, 'battleClaims', [report('legacy', { claim: { playerId: undefined, skillRequestId: 'dog-use', killable: true, survived: true } })]);
    change(value);
    assert.equal(createRoomFacts(value).list('survival.killable', at(4)).items[0].reason, 'survival_subject_missing');
  }
  const abilityChanges = [
    value => { value.current.records.decisions.declarationReviews[0].status = 'pending'; },
    value => { value.current.records.decisions.declarationReviews[0].judgeUpdates = [{ kind: 'withdrawal', reason: 'owner withdrawal' }]; },
    value => { value.current.records.decisions.declarationReviews[0].judgeUpdates = [{ kind: 'withdrawal', at: 'historical' }]; },
    value => { value.current.records.decisions.declarationReviews[0].judgeUpdates = [{ kind: 'withdrawal' }]; },
    value => { value.current.records.decisions.declarationReviews[0].abilityRef.sourceUseId = 'missing-copy-grant'; },
    value => { value.current.records.draft.picks.p1 = 'cat'; },
    value => { value.current.records.decisions.declarationReviews[0].abilityRef.animalKey = 'cat'; },
    value => { value.players[0].managed = true; },
  ];
  for (const change of abilityChanges) {
    const value = historicalDog();
    setReportCases(value, 'battleClaims', [report('legacy', { claim: { skillRequestId: 'dog-use', killable: true, survived: true } })]);
    change(value);
    assert.equal(createRoomFacts(value).list('survival.killable', at(4)).items[0].state, 'known');
  }
});

test('survival.killable historical boundary: copied or God source withdrawal → physical observation retains its subject', () => {
  for (const god of [false, true]) {
    const value = historicalDog(), parrot = 'parrot';
    value.current.records.draft.picks.p2 = 'dog';
    const use = value.current.records.decisions.declarationReviews[0];
    use.abilityRef.animalKey = parrot; use.abilityRef.sourceUseId = 'copy-grant';
    if (god) {
      (value.roster ??= {}).god = { id: 'god-owner' };
      value.current.records.draft.godAnimalKey = parrot;
      value.current.god = { boundPlayerId: 'p1', effectStartRound: 1 };
      Object.assign(use.abilityRef, { actorType: 'god', ownerId: 'god-owner' });
    } else value.current.records.draft.picks.p1 = parrot;
    const copy = submittedUse({ ...use.abilityRef, id: 'copy-grant', kind: 'copy', payload: { targetId: 'p2', copiedAnimalKey: 'dog' } });
    delete copy.sourceUseId;
    value.current.records.declarations.uses.push(copy);
    value.current.records.decisions.declarationReviews.unshift({ id: copy.id, status: 'approved' });
    setReportCases(value, 'battleClaims', [report('legacy', { claim: { skillRequestId: 'dog-use', playerId: undefined, killable: true, survived: true } })]);
    assert.equal(createRoomFacts(value).list('survival.killable', at(4), { playerId: 'p1' }).items.length, 1);
    copy.withdrawal.active = true;
    assert.equal(createRoomFacts(value).list('survival.killable', at(4)).items[0].value.playerId, 'p1');
  }
});

test('kill source contract: public pending report → unknown; approval → one known event; rejection and retirement → absent', () => {
  const game = publicCombatGame({ picks: { 0: 'flamingo', 1: 'deer' } });
  const requestId = game.declare(0, { targetId: game.ids[1] }); game.start();
  const submit = (victim, gameRound) => {
    game.action(game.actors[0], 'record_combat', { skillRequestId: requestId,
      killerId: game.ids[1], victimId: game.ids[victim], gameRound, lethal: true });
    return game.room().current.records.decisions.reportReviews.combatClaims.at(-1).id;
  };
  const first = submit(5, 4), key = { killerId: game.ids[1], victimId: game.ids[5], gameRound: 4 };
  let facts = createRoomFacts(game.room()), pending = facts.list('kill', at(4), key);
  assert.equal(pending.state, 'unknown'); assert.equal(pending.items.length, 1);
  assert.equal(pending.items[0].state, 'unknown');
  assert.deepEqual(pending.refs[0].identity, { reportId: first, requestId });
  assert.equal(facts.get('kill', { id: first }).state, 'unknown');
  assert.deepEqual(facts.list('kill', at(4), { killerId: game.ids[2] }).items, []);
  assert.deepEqual(facts.list('kill', at(4), { victimId: game.ids[6] }).items, []);
  assert.deepEqual(facts.list('kill', at(5), { killerId: game.ids[1] }).items, []);
  game.action(game.judge, 'resolve_combat_report', { reportId: first, approved: true });
  facts = createRoomFacts(game.room());
  const approved = facts.list('kill', at(4), key), eventId = game.room().current.records.decisions.reportReviews.combatClaims.find(row => row.id === first).eventId;
  assert.equal(approved.state, 'known'); assert.equal(approved.items.length, 1);
  assert.equal(approved.value[0].id, eventId); assert.deepEqual(approved.refs[0].identity, { eventId });
  assert.deepEqual(facts.list('kill', at(4), { id: first }).items, []);
  game.action(game.judge, 'remove_combat', { eventId });
  assert.equal(game.room().current.records.decisions.reportReviews.combatClaims.find(row => row.id === first).status, 'revoked');
  assert.deepEqual(createRoomFacts(game.room()).list('kill', at(4), key).items, []);
  const rejected = submit(6, 5);
  game.action(game.judge, 'resolve_combat_report', { reportId: rejected, approved: false });
  assert.deepEqual(createRoomFacts(game.room()).list('kill', at(5)).items, []);
  const withdrawn = submit(7, 6);
  game.action(game.actors[0], 'remove_combat_report', { reportId: withdrawn });
  assert.deepEqual(createRoomFacts(game.room()).list('kill', at(6)).items, []);
});

for (const [kind, fields] of [['battle.result', { outcome: 'tie' }],
  ['survival.killable', { metric: 'survival', killable: true, survived: true }]])
  for (const [status, state] of [['pending', 'unknown'], ['conflict', 'conflict']])
  test(`FactRef ${kind}: ${status} persisted report → ${state} retains get and list source location`, () => {
    const value = room(); setReportCases(value, 'battleClaims', [report('unresolved', { claim: { ...fields }, review: { status } })]);
    const facts = createRoomFacts(value), result = facts.get(kind, { id: 'unresolved' });
    assert.equal(result.state, state); assert.equal(result.value, null);
    assert.equal(result.refs[0].identity.reportId, 'unresolved');
    const listed = facts.list(kind, at(4));
    assert.equal(listed.state, state); assert.equal(listed.value, null);
    assert.deepEqual(listed.items, [result]);
    assert.deepEqual(listed.refs, result.refs);
  });

for (const [kind, fields, collection = 'battleClaims'] of [['battle.result', { outcome: 'loss' }],
  ['survival.killable', { metric: 'survival', killable: true, survived: true }],
  ['tribe.count', { tribes: ['野兽'], selfCount: 2, opponentCount: 2 }],
  ['damage', { entries: [{ killerId: 'p2', targetId: 'p2', damage: 12, gameRound: 4 }] }, 'damageClaims']])
  test(`FactRef ${kind}: withdrawn or rejected history → approved replacement is the sole current source`, () => {
    for (const retirement of [{ review: { status: 'withdrawn' } }, { review: { status: 'rejected' } }, { review: { status: 'superseded' } },
      { review: { status: 'suspended' } }, { review: { status: 'revoked' } },
      { claim: null, review: null, observation: { id: 'old', skillRequestId: 'battle-use', playerId: 'p1', opponentId: 'p2', gameRound: 4, ...fields, status: 'approved', authority: 'ingest_auto', withdrawn: true } },
      { claim: null, review: null, observation: { id: 'old', skillRequestId: 'battle-use', playerId: 'p1', opponentId: 'p2', gameRound: 4, ...fields, status: 'approved', ingestCombat: { state: 'inactive', authority: 'ingest_auto' } } }]) {
      const value = room(), key = { requestId: 'battle-use', playerId: 'p1', gameRound: 4 };
      setReportCases(value, collection, [report('old', { claim: { skillRequestId: key.requestId, ...fields }, ...retirement }),
        report('replacement', { claim: { skillRequestId: key.requestId, ...fields } })]);
      const before = structuredClone(value), facts = createRoomFacts(value);
      for (const result of [facts.get(kind, key), facts.list(kind, at(4), key)]) {
        assert.equal(result.state, 'known');
        assert.deepEqual(result.refs.map(ref => ref.identity.reportId), ['replacement']);
      }
      assert.equal(facts.get(kind, { id: 'old' }).state, 'unknown');
      assert.deepEqual(value, before);
    }
  });

test('FactRef coverage contract: observed nonempty list → no implicit complete or closed window', () => {
  const value = room(); setReportCases(value, 'battleClaims', [report('battle', { claim: { outcome: 'tie' } })]);
  const facts = createRoomFacts(value), result = facts.list('battle.result', at(4));
  assert.equal(result.state, 'known'); assert.equal(result.value.length, 1);
  assert.equal(Object.hasOwn(result, 'complete'), false);
  assert.equal(facts.coverage('battle.result', at(4), { requestId: 'request-battle' }).state, 'unknown');
  assert.ok(facts.coverage('tribe.count', at(4)).refs.length);
});

test('armor.terminal context: champion, runner-up or final timing corrected → old approval is audit-only and a current replacement remains usable', () => {
  const value = room(); value.current.records.facts.physicalPlacements = ['p1', 'p2', 'p3']; value.current.records.facts.eliminationRounds = { p2: 20 };
  const armor = report('armor', { claim: { metric: 'armored_win', armor: 3, gameRound: 20 }, review: { armorContext: JSON.stringify(['p1', 'p2', 20]) } });
  setReportCases(value, 'battleClaims', [armor]);
  assert.equal(createRoomFacts(value).get('armor.terminal', { playerId: 'p1' }).state, 'known');
  for (const change of [input => { input.current.records.facts.physicalPlacements = ['p2', 'p1', 'p3']; },
    input => { input.current.records.facts.physicalPlacements = ['p1', 'p3', 'p2']; input.current.records.facts.eliminationRounds.p3 = 20; },
    input => { input.current.records.facts.eliminationRounds.p2 = 21; },
    input => { delete input.current.records.facts.eliminationRounds.p2; }]) {
    const changed = structuredClone(value); change(changed);
    assert.equal(createRoomFacts(changed).get('armor.terminal', { playerId: 'p1' }).state, 'unknown');
  }
  value.current.records.facts.eliminationRounds.p2 = 21;
  appendReportCase(value, 'battleClaims', { claim: { ...armor.claim, id: 'replacement', armor: 0, gameRound: 21 },
    review: { id: 'replacement', status: 'approved', armorContext: JSON.stringify(['p1', 'p2', 21]) } });
  const before = structuredClone(value), current = createRoomFacts(value).get('armor.terminal', { playerId: 'p1' });
  assert.equal(current.state, 'known'); assert.equal(current.value.armor, 0);
  assert.deepEqual(current.refs.map(ref => ref.identity.reportId), ['replacement']);
  assert.deepEqual(value, before);
});

test('armor.terminal context: unknown final becomes the matching recorded round or old report lacks context → retain the legitimate armor fact', () => {
  const value = room(); value.current.records.facts.physicalPlacements = ['p1', 'p2', 'p3'];
  setReportCases(value, 'battleClaims', [report('armor', { claim: { metric: 'armored_win', armor: 0, gameRound: 20 }, review: { armorContext: JSON.stringify(['p1', 'p2', null]) } })]);
  assert.equal(createRoomFacts(value).get('armor.terminal', { playerId: 'p1' }).state, 'known');
  value.current.records.facts.eliminationRounds.p2 = 20;
  assert.equal(createRoomFacts(value).get('armor.terminal', { playerId: 'p1' }).state, 'known');
  value.current.records.facts.eliminationRounds.p2 = 21;
  assert.equal(createRoomFacts(value).get('armor.terminal', { playerId: 'p1' }).state, 'unknown');
  delete value.current.records.decisions.reportReviews.battleClaims[0].armorContext;
  assert.equal(createRoomFacts(value).get('armor.terminal', { playerId: 'p1' }).state, 'known');
});

test('FactRef declaration boundary: restrict reuses frozen snapshot → all query paths enforce dependencies and forbid compatibility', () => {
  const seen = [], value = room(); value.current.marker = 1;
  const definition = defineFact({ kind: 'test.snapshot', scope: 'game', shape: { marker: 'integer' }, boundary: 'recruit',
    coverage: null, visibility: 'judge', sources: { manual: { formKey: 'snapshot' } }, merge: 'humanOverAuto',
    keys: () => [{}], read: snapshot => { seen.push(snapshot); return { state: 'known', value: snapshot.current.marker, source: 'human' }; } });
  const facts = createRoomFacts(value, { catalog: [definition] });
  assert.equal(facts.get(definition.kind).value, 1);
  const restricted = facts.restrict([definition.kind]); value.current.marker = 2;
  assert.equal(restricted.get(definition.kind).value, 1);
  assert.equal(seen[0], seen[1]); assert.equal(Object.isFrozen(seen[1].current), true);
  assert.equal(restricted.list(definition.kind).value[0], 1);
  const empty = intersect(at(1), at(2));
  for (const method of ['get', 'list', 'observe', 'coverage']) {
    assert.throws(() => restricted[method]('undeclared', empty), RangeError);
    assert.throws(() => method === 'get' ? restricted.get(definition.kind, { compatibility: true })
      : restricted[method](definition.kind, empty, { compatibility: true }), RangeError);
  }
  assert.throws(() => restricted.restrict(['undeclared']), RangeError);
  assert.throws(() => restricted.restrict([]).get(definition.kind), RangeError);
});

test('FactRef source contract: root and restricted consumers share canonical physical timing and both reject compatibility', () => {
  const value = room();
  setReportCases(value, 'combatEvents', [{ observation: { id: 'auto', killerId: 'p2', victimId: 'p1', gameRound: 4, ingestCombat: { state: 'active', authority: 'ingest_auto' } } },
    { claim: { id: 'manual', killerId: 'p3', victimId: 'p1', gameRound: 6 } }]);
  const facts = createRoomFacts(value), restricted = facts.restrict(['eliminationRound']);
  assert.equal(restricted.get('eliminationRound', { playerId: 'p1' }).value, 6);
  assert.equal(facts.get('eliminationRound', { playerId: 'p1' }).value, 6);
  assert.throws(() => facts.get('eliminationRound', { playerId: 'p1', compatibility: true }), RangeError);
  assert.throws(() => restricted.get('eliminationRound', { playerId: 'p1', compatibility: true }), RangeError);
});
