import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { applyProductionFact } from '#test/server/engine/rules/kit/production-facts.mjs';
import { observationInputRoom, authorAutomaticField, resolvedObservationRoom } from '#test/server/support/observation-inputs.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { setObservationRecords } from '#test/server/support/observation-fixtures.mjs';
import { sourcesOf, sourceValue } from '#server/engine/rules/adapters/fact-readers/source-inputs.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { appendReportCase, setReportCases } from '#test/server/support/fact-fixtures.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { submittedUse, setDeclarations } from '#test/server/support/declaration-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { FACT_DEFINITIONS, defineFact, createRoomFacts, buildRoomTimeline, KERNEL_PARAMS,
  at, whole, rounds, intersect } from '#server/engine/rules/index.mjs';

// Pure adapter unit fixtures: persisted fields are the input contract under test.
const ids = Array.from({ length: 8 }, (_, index) => `p${index + 1}`);
function room() {
  return observationInputRoom({ id: 'fact-room', meta: { phase: 'postgame', gameNumber: 2 }, players: ids.map((id, index) => ({ id, seat: index + 1 })),
    current: { records: { receipts: createReceiptRecords(), observations: { scope: { roomId: 'fact-room', roomRound: 2, attemptId: null, gameUuid: null } }, decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: { ...createDraftRecords({ rulesVersion: '1013' }),
      picks: Object.fromEntries(ids.map(id => [id, 'deer'])) } , facts: { ...createFactRecords(), physicalPlacements: [], eliminationRounds: {} }},
        combatEvents: [], battleReports: [], damageReports: [],
      formalExecutionEvidence: [], formalUpgradeAssessments: [] } }, { scope: { roomId: 'fact-room', roomRound: 2, attemptId: null, gameUuid: null }, automatic: { combatEvents: [], battleReports: [], damageReports: [] }, formal: { upgradeAssessments: [] } });
}
const scope = value => ({ roomId: value.id, roomRound: value.meta.gameNumber, attemptId: null, gameUuid: null });
const board = () => ({ gameRound: 4, phase: 'recruit', boundary: 'round_start',
  players: ids.map((playerId, index) => ({ playerId, place: index + 1, health: 30 - index })) });
const accepted = (value, content) => ({ scope: scope(value), value: content, status: 'accepted', authority: 'ingest_auto',
  eventId: 'event', sealId: 'seal', cursor: 1, roomRev: 1, contextRevision: 1 });
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const hash = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
function lionFact(value, content, id = 'lion-boundary') {
  return applyProductionFact(value, { type: 'record_rule_fact', operationId: `record-fact-${id}`, kind: 'board.recruitStart',
    key: { gameRound: content.gameRound }, value: { players: content.players } }, { isJudge: true, name: 'Judge' },
  { id: () => id, now: () => '2026-11-15T00:00:00.000Z' });
}
function withdrawLion(value, record) {
  return applyProductionFact(value, { type: 'withdraw_rule_fact', operationId: `withdraw-fact-${record.factId}`,
    factId: record.factId, version: 1, note: '撤回原始人工榜单' }, { isJudge: true, name: 'Judge' },
  { now: () => '2026-11-15T00:01:00.000Z' });
}

function samples() {
  return [
    ['placement.final', { playerId: 'p1' }, value => { value.current.records.facts.physicalPlacements = ['p1']; }, value => { value.current.records.facts.physicalPlacements = ['p1', 'p1']; }],
    ['eliminationRound', { playerId: 'p1' }, value => { value.current.records.facts.eliminationRounds.p1 = 4; }, value => { value.current.records.facts.eliminationRounds.p1 = 0; }],
    ['kill', { id: 'kill' }, value => { appendReportCase(value, 'combatEvents', { claim: { id: 'kill', killerId: 'p2', victimId: 'p1', gameRound: 4 }, review: { id: 'kill' } }); },
      value => { appendReportCase(value, 'combatEvents', { claim: { id: value.current.records.facts.combatEvents[0].id, ...value.current.records.facts.combatEvents[0], killerId: 'p3' }, review: { id: value.current.records.facts.combatEvents[0].id } }); }],
    ['damage', { reportId: 'damage' }, value => { appendReportCase(value, 'damageClaims', { claim: { id: 'damage', playerId: 'p1', entries: [{ gameRound: 4, killerId: 'p2', damage: 10 }] }, review: { id: 'damage', status: 'approved' } }); }, value => { value.current.records.decisions.reportReviews.damageClaims[0].status = 'conflict'; }],
    ['battle.result', { id: 'battle' }, value => { appendReportCase(value, 'battleClaims', { claim: { id: 'battle', playerId: 'p1', opponentId: 'p2', gameRound: 4, outcome: 'tie' }, review: { id: 'battle', status: 'approved' } }); }, value => { value.current.records.decisions.reportReviews.battleClaims[0].status = 'conflict'; }],
    ['opponent.actual', { id: 'battle' }, value => { appendReportCase(value, 'battleClaims', { claim: { id: 'battle', playerId: 'p1', opponentId: 'p2', gameRound: 4 }, review: { id: 'battle', status: 'approved' } }); },
      value => { value.current.records.decisions.reportReviews.battleClaims[0].status = 'conflict'; }],
    ['board.recruitStart', { gameRound: 4 }, value => { authorAutomaticField(value, 'ingestSettlementLedger',
      { scope: scope(value), acceptedFacts: { roundStartBoards: { 4: accepted(value, board()) } } }); },
    value => { const original = sourcesOf(value, 'accepted-physical')[0].origin.source;
      const ledger = structuredClone(sourceValue(value, { source: original, path: ['payload', 'value'] }));
      ledger.acceptedFacts.roundStartBoards[4].dispute = { reason: 'source_conflict' };
      authorAutomaticField(value, 'ingestSettlementLedger', ledger); }],
    ['armor.initial', {}, value => { value.current.records.facts.entries = [{ id: 'armor', kind: 'armor.initial', status: 'accepted',
      scope: scope(value), version: 1, key: {}, value: { initialArmorByPlayer: Object.fromEntries(ids.map(id => [id, 0])) } }]; },
    value => { value.current.records.facts.entries.push({ ...value.current.records.facts.entries[0], id: 'other-armor',
      value: { initialArmorByPlayer: Object.fromEntries(ids.map(id => [id, 1])) } }); }],
    ['armor.terminal', { id: 'armor' }, value => { appendReportCase(value, 'battleClaims', { claim: { id: 'armor', playerId: 'p1', gameRound: 4, metric: 'armored_win', armor: 0 }, review: { id: 'armor', status: 'approved' } }); },
      value => { value.current.records.decisions.reportReviews.battleClaims[0].status = 'conflict'; }],
    ['survival.killable', { id: 'survival' }, value => { appendReportCase(value, 'battleClaims', { claim: { id: 'survival', playerId: 'p1', metric: 'survival', opponentId: 'p2', gameRound: 4, killable: true, survived: true, hasIceBlock: false }, review: { id: 'survival', status: 'approved' } }); }, value => { value.current.records.decisions.reportReviews.battleClaims[0].status = 'conflict'; }],
    ['tribe.count', { id: 'tribe' }, value => { appendReportCase(value, 'battleClaims', { claim: { id: 'tribe', playerId: 'p1', opponentId: 'p2', gameRound: 4, tribes: ['野兽'], selfCount: 0, opponentCount: 2 }, review: { id: 'tribe', status: 'approved' } }); },
      value => { value.current.records.decisions.reportReviews.battleClaims[0].status = 'conflict'; }],
    ['tavern.upgrade', { requestId: 'upgrade' }, value => { value.current.records.decisions.observationReviews.formalExecutionEvidence.push({ source: 'judge', requestId: 'upgrade', playerId: 'p1', gameRound: 4,
      requirement: 'upgrade_tavern', verdict: 'satisfied', details: { fromTier: 2, toTier: 2, windowClosed: true, cannotUpgrade: true } }); },
      value => { value.current.records.decisions.observationReviews.formalExecutionEvidence[0].status = 'conflict'; }],
    ['tavern.affordability', { requestId: 'capacity' }, value => observationInputRoom(value, { scope: scope(value),
      formal: { upgradeAssessments: [{ requestId: 'capacity', playerId: 'p1', gameRound: 4,
        canUpgrade: false, atMaximumTier: true, source: 'judge' }] } }),
    value => observationInputRoom(value, { scope: scope(value), formal: { upgradeAssessments: [{ requestId: 'capacity',
      playerId: 'p1', gameRound: 4, canUpgrade: false, atMaximumTier: true, source: 'judge', status: 'conflict' }] } })],
    ['minion.play', { requestId: 'opening' }, opening, openingConflict],
    ['darkGift.count', { requestId: 'gifts' }, value => { value.current.records.decisions.observationReviews.formalExecutionEvidence.push({ source: 'judge', requestId: 'gifts', playerId: 'p1',
      requirement: 'maximum_two_dark_gifts', verdict: 'satisfied', details: { used: 0, windowClosed: true, effectFromRound: 4, observedThroughRound: 4 } }); },
      value => { value.current.records.decisions.observationReviews.formalExecutionEvidence[0].status = 'conflict'; }],
    ['board.minionCount', { requestId: 'opening' }, opening, openingConflict],
    ['game.terminal', {}, value => { value.current.records.facts.physicalPlacements = ['p1', 'p2']; value.current.records.facts.eliminationRounds.p2 = 4; },
      value => { value.current.records.facts.eliminationRounds.p2 = 0; }],
    // R1.5 persisted input contract: physical generic scope replaces request verdicts.
    ['kill.coverage', { playerId: 'p1', metric: 'kills', fromRound: 1, throughRound: 4 }, value => {
      value.current.records.facts.entries = [{ id: 'covered', kind: 'kill.coverage', status: 'accepted', scope: scope(value), version: 1,
        key: { playerId: 'p1', metric: 'kills', fromRound: 1, throughRound: 4 },
        value: { closed: true, complete: true, noTrigger: true } }]; },
    value => { value.current.records.facts.entries.push({ ...value.current.records.facts.entries[0], id: 'other',
      value: { closed: true, complete: true, noTrigger: false } }); }],
  ];
}
function opening(value) {
  value.current.records.decisions.observationReviews.formalExecutionEvidence.push({ source: 'judge', requestId: 'opening', playerId: 'p1', gameRound: 4, requirement: 'play_minion', verdict: 'satisfied',
    details: { boardComplete: true, windowClosed: true, observedCount: 0, cannotPlay: true } });
}
function openingConflict(value) { value.current.records.decisions.observationReviews.formalExecutionEvidence[0].status = 'conflict'; }

for (const [kind, key, fill, contradict] of samples()) test(`facts ${kind} architecture §15.2: missing → unknown; accepted → known; contradictory → conflict`, () => {
  let value = room();
  assert.equal(createRoomFacts(value).get(kind, key).state, 'unknown');
  value = fill(value) ?? value;
  const before = structuredClone(value), facts = createRoomFacts(value);
  assert.equal(facts.get(kind, key).state, 'known');
  assert.deepEqual(value, before);
  value = contradict(value) ?? value;
  assert.equal(createRoomFacts(value).get(kind, key).state, 'conflict');
  assert.equal(facts.get(kind, key).state, 'known');
});

test('facts architecture §15.2: configured additional definition → queries work without kernel edits', () => {
  const added = defineFact({ kind: 'test.refreshCount', scope: 'turnPlayer', shape: { count: 'integer' }, boundary: 'recruitStart', coverage: null,
    visibility: 'owner_private', sources: { manual: { formKey: 'refresh-count', authority: 'judge' } }, merge: 'humanOverAuto',
    keys: () => [{ playerId: 'p1', gameRound: 4 }], read: (_room, key) => ({ state: 'known', value: { ...key, count: 0 }, source: 'human' }) });
  const facts = createRoomFacts(room(), { catalog: [...FACT_DEFINITIONS, added], uses: [added.kind] });
  assert.equal(facts.get(added.kind, { playerId: 'p1' }).value.count, 0);
  assert.equal(facts.list(added.kind, at(4)).value.length, 1);
  assert.throws(() => facts.get('kill'), /Undeclared/);
  assert.throws(() => createRoomFacts(room(), { catalog: [added, added] }), /Duplicate/);
  assert.throws(() => defineFact({ ...added, sources: {} }), /source/);
});

test('facts humanOverAuto: explicit human clear → automatic placement and death remain unavailable', () => {
  const value = room(); appendReportCase(value, 'combatEvents', { observation: { id: 'timeline-input-1', killerId: 'p2', victimId: 'p1', gameRound: 4, authority: 'ingest_auto', ingestCombat: { state: 'active' } } });
  value.current.records.facts.settlementOwnership = { scope: scope(value), placements: { p1: { authority: 'human', value: null } },
    slots: {}, eliminations: { p1: { authority: 'human', value: null } } };
  authorAutomaticField(value, 'ingestSettlementLedger', { scope: scope(value),
    acceptedFacts: { placements: { p1: accepted(value, 8) } } });
  const timeline = buildRoomTimeline(value);
  assert.equal(timeline.finalPlacement('p1').reason, 'human_cleared');
  assert.equal(timeline.eliminationRound('p1').reason, 'human_cleared');
  assert.equal(timeline.eliminationRoundFor('p1'), undefined);
});

test('facts humanOverAuto: cleared scalar timing plus independent manual death → manual death remains known', () => {
  const value = room();
  value.current.records.facts.settlementOwnership = { scope: scope(value), placements: {}, slots: {},
    eliminations: { p1: { authority: 'human', value: null } } };
  setReportCases(value, 'combatEvents', [{ claim: { id: 'manual', killerId: 'p2', victimId: 'p1', gameRound: 4, directRecorded: true, recordedBy: { role: 'judge' } }, review: { id: 'manual' } }]);
  assert.equal(buildRoomTimeline(value).eliminationRound('p1').value, 4);
});

test('facts D4: earlier death → later kills and ghost survival withheld; withdrawal → remaining records restored', () => {
  const value = room();
  setReportCases(value, 'combatEvents', [{ observation: { id: 'late', killerId: 'p3', victimId: 'p1', gameRound: 10, ingestCombat: { state: 'active', authority: 'ingest_auto' } } },
    { observation: { id: 'early', killerId: 'p2', victimId: 'p1', gameRound: 6, ingestCombat: { state: 'active', authority: 'ingest_auto' } } },
    { observation: { id: 'ghost', killerId: 'p4', victimId: 'p1', gameRound: 8, lethal: false, couldBeKilled: true, ingestCombat: { state: 'active', authority: 'ingest_auto' } } },
    { observation: { id: 'survived', killerId: 'p5', victimId: 'p1', gameRound: 5, lethal: false, couldBeKilled: true, ingestCombat: { state: 'active', authority: 'ingest_auto' } } }]);
  const before = structuredClone(value), facts = createRoomFacts(value);
  assert.deepEqual(facts.list('kill').value.map(row => row.id), ['early']);
  assert.equal(facts.get('kill', { id: 'late' }).state, 'unknown');
  assert.deepEqual(facts.list('survival.killable').value.map(row => row.gameRound), [5]);
  assert.equal(facts.get('survival.killable', { id: 'ghost' }).state, 'unknown');
  assert.deepEqual(value, before);
  const original = sourcesOf(value, 'combat-event')[0].origin.source;
  const events = structuredClone(sourceValue(value, { source: original, path: ['payload', 'value'] }));
  events.find(row => row.id === 'early').ingestCombat.state = 'withdrawn';
  authorAutomaticField(value, 'combatEvents', events);
  const restored = createRoomFacts(value);
  assert.deepEqual(restored.list('kill').value.map(row => row.id), ['late']);
  assert.deepEqual(restored.list('survival.killable').value.map(row => row.gameRound), [8, 5]);
  assert.deepEqual(facts.list('kill').value.map(row => row.id), ['early']);
});

test('R1.5 elephant: contradictory declarations do not become physical elimination observations', () => {
  const value = room();
  value.current.records.decisions.declarationReviews = [6, 10].map(gameRound => ({ id: `elephant-${gameRound}`, status: 'approved',
    abilityRef: { playerId: 'p1', ownerId: 'p1', actorType: 'player', animalKey: 'elephant' } }));
  value.current.skills = [6, 10].map(gameRound => ({ id: `elephant-${gameRound}`, payload: { gameRound } }));
  assert.equal(buildRoomTimeline(value).eliminationRound('p1').state, 'unknown');
});

test('facts D4 humanOverAuto: earlier automatic event → human death remains the strict kill and timing fact', () => {
  const value = room();
  setReportCases(value, 'combatEvents', [{ observation: { id: 'auto', killerId: 'p2', victimId: 'p1', gameRound: 6, ingestCombat: { state: 'active', authority: 'ingest_auto' } } },
    { claim: { id: 'human', killerId: 'p3', victimId: 'p1', gameRound: 10 }, review: { id: 'human' } }]);
  const facts = createRoomFacts(value);
  assert.equal(facts.get('eliminationRound', { playerId: 'p1' }).value, 10);
  assert.equal(facts.get('kill', { victimId: 'p1' }).value.gameRound, 10);
  assert.deepEqual(facts.list('kill').value.map(row => row.id), ['human']);
});

test('facts D4 availability: later pending or disputed death → incomplete or conflicting kill set remains visible', () => {
  for (const [status, state] of [['pending', 'unknown'], ['conflict', 'conflict']]) {
    const value = room();
    setReportCases(value, 'combatEvents', [{ claim: { id: 'early', killerId: 'p2', victimId: 'p1', gameRound: 6 }, review: { id: 'early' } },
    { claim: { id: 'late', killerId: 'p3', victimId: 'p1', gameRound: 10 }, review: { id: 'late', status } }]);
    const facts = createRoomFacts(value);
    assert.equal(facts.get('kill', { victimId: 'p1' }).state, state);
    assert.equal(facts.list('kill').state, state);
    assert.equal(facts.get('eliminationRound', { playerId: 'p1' }).state, state);
  }
});

for (const [status, state] of [['pending', 'unknown'], ['conflict', 'conflict']])
  test(`facts D5 persisted contract: auto scalar 12 cannot bypass human death 6 and ${status} later death`, () => {
    // Deliberately unresolved persisted shapes test the pure read contract.
    // They are not asserted to be a reachable approved public combat workflow.
    const value = room();
    authorAutomaticField(value, 'ingestSettlementLedger', { scope: scope(value), automaticEliminationRounds: { p1: 12 },
      ownership: { eliminations: { p1: { authority: 'ingest_auto', value: 12 } } },
      acceptedFacts: { eliminations: { p1: accepted(value, 12) } } });
    setReportCases(value, 'combatEvents', [{ claim: { id: 'early-human', killerId: 'p2', victimId: 'p1', gameRound: 6 }, review: { id: 'early-human' } },
    { claim: { id: 'unresolved-human', killerId: 'p3', victimId: 'p1', gameRound: 10 }, review: { id: 'unresolved-human', status } }]);
    const before = structuredClone(value), facts = createRoomFacts(value);
    const elimination = facts.get('eliminationRound', { playerId: 'p1' });
    assert.equal(elimination.state, state);
    assert.equal(elimination.value, null);
    assert.equal(facts.get('kill', { victimId: 'p1' }).state, state);
    assert.equal(facts.list('kill').state, state);
    assert.deepEqual(value, before, 'decoding cannot resolve pending evidence or rewrite the scalar');
  });

test('facts D4 availability: pending or withdrawn invalid timing → unavailable before value validation', () => {
  for (const status of ['pending', 'withdrawn']) {
    const value = room();
    setReportCases(value, 'combatEvents', [{ claim: { id: 'timeline-input-2', killerId: 'p2', victimId: 'p1', gameRound: 0 }, review: { id: 'timeline-input-2', status } }]);
    assert.equal(createRoomFacts(value).get('eliminationRound', { playerId: 'p1' }).state, 'unknown');
  }
});

test('facts D4: already dead killer → ghost cannot eliminate another player; later real death and withdrawal recompute', () => {
  const value = room();
  setReportCases(value, 'combatEvents', [{ observation: { id: 'out', killerId: 'p2', victimId: 'p1', gameRound: 6, ingestCombat: { state: 'active', authority: 'ingest_auto' } } },
    { observation: { id: 'ghost', killerId: 'p1', victimId: 'p3', gameRound: 10, ingestCombat: { state: 'active', authority: 'ingest_auto' } } },
    { observation: { id: 'actual', killerId: 'p4', victimId: 'p3', gameRound: 12, ingestCombat: { state: 'active', authority: 'ingest_auto' } } }]);
  const before = structuredClone(value), timeline = buildRoomTimeline(value);
  assert.equal(timeline.eliminationRound('p3').value, 12);
  assert.equal(timeline.eliminationRoundFor('p3'), 12);
  assert.deepEqual(timeline.facts.list('kill').value.map(row => row.id), ['out', 'actual']);
  assert.deepEqual(value, before);
  const original = sourcesOf(value, 'combat-event')[0].origin.source;
  const events = structuredClone(sourceValue(value, { source: original, path: ['payload', 'value'] }));
  events[0].ingestCombat.state = 'withdrawn';
  authorAutomaticField(value, 'combatEvents', events);
  assert.equal(buildRoomTimeline(value).eliminationRound('p3').value, 10);
  assert.deepEqual(createRoomFacts(value).list('kill').value.map(row => row.id), ['ghost']);
});

test('facts lion architecture §4.3: withdrawn human boundary → no automatic or latest-board fallback', () => {
  const value = room(), content = board();
  authorAutomaticField(value, 'ingestSettlementLedger', { scope: scope(value),
    acceptedFacts: { roundStartBoards: { 4: accepted(value, content) } } });
  const fact = lionFact(value, content);
  withdrawLion(value, fact);
  assert.equal(createRoomFacts(value).get('board.recruitStart', { gameRound: 4 }).reason, 'human_board_withdrawn');
  const withdrawn = structuredClone(value.current.records.facts.entries[0]);
  value.current.records.facts.entries = [];
  const otherScope = observationInputRoom(structuredClone(value), { scope: scope(value), automatic: {
    ingestSettlementLedger: { scope: scope(value), acceptedFacts: { roundStartBoards: { 4: accepted(value, content) } } },
  } });
  otherScope.current.records.facts.entries = [{ ...withdrawn, scope: { ...withdrawn.scope, roomRound: 1 } }];
  assert.equal(buildRoomTimeline(otherScope).boundary(4).state, 'known');
  assert.equal(buildRoomTimeline(value).boundary(4).state, 'known');
  assert.equal(buildRoomTimeline(value).boundary(5).state, 'unknown');
});

test('facts lion: per-request human board → listable; withdrawing it cannot restore history', () => {
  const value = room(), content = board();
  const saved = lionFact(value, content);
  assert.equal(createRoomFacts(value).list('board.recruitStart', at(4), { requestId: 'lion' }).state, 'known');
  withdrawLion(value, saved);
  assert.equal(createRoomFacts(value).get('board.recruitStart', { gameRound: 4, requestId: 'lion' }).reason, 'human_board_withdrawn');
  lionFact(value, content, 'lion-new-accepted');
  assert.equal(createRoomFacts(value).get('board.recruitStart', { gameRound: 4, requestId: 'lion' }).state, 'known');
  assert.equal(value.current.records.facts.entries.find(row => row.id === saved.factId).status, 'withdrawn');
});

test('04初始护甲：动物申请不代观测；人工完整八人表 → 零值，撤回 → unknown，独立异值 → conflict', () => {
  const value = room(), initialArmorByPlayer = Object.fromEntries(ids.map(id => [id, 0]));
  value.current.records.declarations.uses.push(submittedUse({ id: 'hawk', playerId: 'p1', animalKey: 'goshawk', payload: {} }));
  value.current.records.decisions.declarationReviews.push({ id: 'hawk', status: 'approved' });
  value.current.skills = [{ id: 'hawk', payload: { initialArmorByPlayer } }];
  const read = key => createRoomFacts(value).get('armor.initial', key);
  assert.equal(read({}).state, 'unknown');
  const observation = { id: 'armor', kind: 'armor.initial', status: 'accepted', scope: scope(value), version: 1,
    key: {}, value: { initialArmorByPlayer } };
  value.current.records.facts.entries = [observation];
  assert.equal(read({ playerId: 'p1' }).value, 0);
  assert.equal(read({}).source, 'human');
  observation.status = 'withdrawn';
  assert.equal(read({}).state, 'unknown');
  observation.status = 'accepted';
  value.current.records.facts.entries.push({ ...observation, id: 'other-armor',
    value: { initialArmorByPlayer: { ...initialArmorByPlayer, p1: 1 } } });
  assert.equal(read({}).state, 'conflict');
});

test('facts coverage architecture §8.5: zero kills → unknown until exact finite window closes', () => {
  const value = room(), setup = samples().find(([kind]) => kind === 'kill.coverage'); setup[2](value);
  const facts = createRoomFacts(value);
  assert.equal(facts.coverage('kill.coverage', at(4), { playerId: 'p1' }).state, 'known');
  assert.equal(facts.coverage('kill.coverage', whole(), { playerId: 'p1' }).state, 'unknown');
  assert.deepEqual(facts.list('kill', at(4), { playerId: 'p1' }).value, []);
  assert.equal(facts.coverage('kill', rounds([2, 4]), { playerId: 'p1' }).state, 'known');
  assert.equal(facts.coverage('kill', rounds([2, 5]), { playerId: 'p1' }).state, 'unknown');
  assert.deepEqual(facts.list('kill', intersect(at(4), at(5))).value, []);
  value.current.records.facts.entries[0].value.complete = false;
  assert.equal(createRoomFacts(value).list('kill', at(4), { playerId: 'p1' }).state, 'unknown');
  value.current.records.facts.entries[0].value.complete = true;
  value.current.records.facts.entries[0].scope.roomRound--;
  assert.equal(createRoomFacts(value).coverage('kill', at(4), { playerId: 'p1' }).state, 'unknown');
});

test('facts coverage: a closed flag without observed round bounds → no proof of a whole game', () => {
  const value = room(); opening(value);
  const catalog = FACT_DEFINITIONS.map(definition => definition.kind === 'minion.play'
    ? defineFact({ ...definition, coverage: 'test.opening' }) : definition);
  const facts = createRoomFacts(value, { catalog });
  assert.equal(facts.coverage('minion.play', at(4), { requestId: 'opening' }).state, 'known');
  assert.equal(facts.coverage('minion.play', whole(), { requestId: 'opening' }).state, 'unknown');
  delete value.current.records.decisions.observationReviews.formalExecutionEvidence[0].gameRound;
  assert.equal(createRoomFacts(value, { catalog }).coverage('minion.play', at(4), { requestId: 'opening' }).state, 'unknown');
});

test('facts survival: trusted false and Ice Block → known observations rather than absent trigger', () => {
  const value = room();
  setReportCases(value, 'battleClaims', [{ claim: { id: 'dog', playerId: 'p1', gameRound: 4, metric: 'survival', opponentId: 'p2', killable: false, survived: false, hasIceBlock: true }, review: { id: 'dog', status: 'approved' } }]);
  const observed = createRoomFacts(value).get('survival.killable', { id: 'dog' });
  assert.equal(observed.state, 'known');
  assert.deepEqual([observed.value.killable, observed.value.survived, observed.value.hasIceBlock], [false, false, true]);
  setReportCases(value, 'battleClaims', []);
  setReportCases(value, 'combatEvents', [{ claim: { id: 'nonlethal', killerId: 'p2', victimId: 'p1', gameRound: 4, lethal: false, couldBeKilled: true }, review: { id: 'nonlethal' } }]);
  const legacy = createRoomFacts(value).list('survival.killable', at(4), { playerId: 'p1' });
  assert.equal(legacy.state, 'known');
  assert.deepEqual([legacy.value[0].killable, legacy.value[0].survived, legacy.value[0].hasIceBlock], [true, true, null]);
});

test('04阵容测量：已确认完整阵容 → 零值；缺窗口或完整性 → unknown，不按动物要求放宽', () => {
  const value = room();
  value.current.records.decisions.observationReviews.formalExecutionEvidence = [{ requestId: 'fox', playerId: 'p1', gameRound: 4, requirement: 'maximum_six_minions',
    verdict: 'satisfied', source: 'judge', details: { observedCount: 0, boardComplete: true, windowClosed: true } }];
  assert.equal(createRoomFacts(value).get('board.minionCount', { requestId: 'fox' }).value.count, 0);
  delete value.current.records.decisions.observationReviews.formalExecutionEvidence[0].details.windowClosed;
  assert.equal(createRoomFacts(value).get('board.minionCount', { requestId: 'fox' }).state, 'unknown');
  value.current.records.decisions.observationReviews.formalExecutionEvidence[0].details.windowClosed = true;
  delete value.current.records.decisions.observationReviews.formalExecutionEvidence[0].details.boardComplete;
  for (const requirement of ['maximum_six_minions', 'do_not_play_minion']) {
    value.current.records.decisions.observationReviews.formalExecutionEvidence[0].requirement = requirement;
    assert.equal(createRoomFacts(value).get('board.minionCount', { requestId: 'fox' }).state, 'unknown');
  }
});

test('facts list: unrelated reports → each fact enumerates only its own source rows and requested round', () => {
  const value = room();
  setReportCases(value, 'battleClaims', [{ claim: { id: 'owl', playerId: 'p1', opponentId: 'p2', gameRound: 4, outcome: 'tie' }, review: { id: 'owl', status: 'approved' } },
    { claim: { id: 'armor', playerId: 'p3', gameRound: 4, metric: 'armored_win', armor: 1 }, review: { id: 'armor', status: 'approved' } },
    { claim: { id: 'tribe', playerId: 'p4', opponentId: 'p5', gameRound: 5, tribes: ['野兽'], selfCount: 2, opponentCount: 0 }, review: { id: 'tribe', status: 'approved' } }]);
  setReportCases(value, 'damageClaims', [{ claim: { id: 'damage', playerId: 'p1', skillRequestId: 'skunk', entries: [{ gameRound: 4, killerId: 'p2', damage: 10 }, { gameRound: 5, killerId: 'p3', damage: 11 }] }, review: { id: 'damage', status: 'approved' } }]);
  setReportCases(value, 'combatEvents', [{ claim: { id: 'kill', gameRound: 4, killerId: 'p2', victimId: 'p1' }, review: { id: 'kill' } },
    { claim: { id: 'nonlethal', gameRound: 4, killerId: 'p2', victimId: 'p3', lethal: false }, review: { id: 'nonlethal' } }]);
  opening(value);
  value.current.records.decisions.observationReviews.formalExecutionEvidence.push({ source: 'judge', requestId: 'gifts', playerId: 'p2', requirement: 'maximum_two_dark_gifts',
    verdict: 'satisfied', details: { used: 1, windowClosed: true, effectFromRound: 4, observedThroughRound: 4 } });
  const facts = createRoomFacts(value);
  assert.deepEqual(facts.list('battle.result', at(4)).value.map(row => row.outcome), ['tie']);
  assert.deepEqual(facts.list('armor.terminal', at(4)).value.map(row => row.armor), [1]);
  assert.deepEqual(facts.list('tribe.count', at(5)).value.map(row => row.selfCount), [2]);
  assert.deepEqual(facts.list('damage', at(5), { requestId: 'skunk' }).value.map(row => row.damage), [11]);
  assert.deepEqual(facts.list('kill', at(4), { killerId: 'p2' }).value.map(row => row.victimId), ['p1']);
  assert.deepEqual(facts.list('minion.play', at(4)).value.map(row => row.count), [0]);
  assert.deepEqual(facts.list('darkGift.count').value.map(row => row.used), [1]);
});

test('timeline combats architecture §4.3: results, damage and kills → immutable typed events', () => {
  const value = room();
  setReportCases(value, 'battleClaims', [{ claim: { id: 'battle', playerId: 'p1', opponentId: 'p2', gameRound: 4, outcome: 'loss' }, review: { id: 'battle', status: 'approved' } }]);
  setReportCases(value, 'damageClaims', [{ claim: { id: 'damage', playerId: 'p1', entries: [{ gameRound: 4, damage: 10 }] }, review: { id: 'damage', status: 'approved' } }]);
  setReportCases(value, 'combatEvents', [{ claim: { id: 'kill', gameRound: 4, killerId: 'p2', victimId: 'p1' }, review: { id: 'kill' } }]);
  const result = buildRoomTimeline(value).combats(at(4));
  assert.equal(result.state, 'known');
  assert.deepEqual(result.value.map(row => row.kind), ['battle.result', 'damage', 'kill']);
  assert.throws(() => result.value.push({}), TypeError);
  assert.throws(() => { result.value[0].outcome = 'win'; }, TypeError);
  assert.equal(buildRoomTimeline(room()).combats(at(4)).state, 'unknown');
});

test('facts humanOverAuto: matching manual event → automatic contradictory copy cannot overwrite it', () => {
  const value = room(); setReportCases(value, 'combatEvents', [{ claim: { id: 'kill', gameRound: 4, killerId: 'p2', victimId: 'p1' }, review: { id: 'kill' }, observation: { id: 'kill', authority: 'human' } },
    { observation: { id: 'kill', gameRound: 4, killerId: 'p3', victimId: 'p1', authority: 'ingest_auto', ingestCombat: { state: 'active' } } }]);
  assert.equal(createRoomFacts(value).get('kill', { id: 'kill' }).value.killerId, 'p2');
  value.current.records.decisions.reportReviews.combatEvents[0].status = 'withdrawn';
  assert.equal(createRoomFacts(value).get('kill', { id: 'kill' }).state, 'unknown');
});

test('04死亡时点：人工登记/最早真实致死可用；已批准大象申请不代死亡', () => {
  const value = room(); setReportCases(value, 'combatEvents', [{ claim: { id: 'timeline-input-3', killerId: 'p2', victimId: 'p1', gameRound: 8 }, review: { id: 'timeline-input-3' }, observation: { id: 'timeline-input-3', ingestCombat: { state: 'suspended' } } },
    { claim: { id: 'timeline-input-4', killerId: 'p2', victimId: 'p1', gameRound: 7 }, review: { id: 'timeline-input-4' } },
    { claim: { id: 'timeline-input-5', killerId: 'p2', victimId: 'p1', gameRound: 6 }, review: { id: 'timeline-input-5' } }]);
  assert.equal(buildRoomTimeline(value).eliminationRoundFor('p1'), 6);
  assert.equal(buildRoomTimeline(value).eliminationRound('p1').value, 6);
  const before = structuredClone(value);
  const original = value.current.records.observations.sources.find(reference => reference.kind === 'legacy_automatic'
    && sourceValue(value, { source: reference, path: ['payload', 'field'] }) === 'combatEvents');
  const events = sourceValue(value, { source: original, path: ['payload', 'value'] });
  value.current.records.facts.combatEvents.reverse();
  authorAutomaticField(value, 'combatEvents', [...events].reverse());
  assert.equal(buildRoomTimeline(value).eliminationRoundFor('p1'), 6);
  assert.equal(buildRoomTimeline(value).eliminationRound('p1').value, 6);
  value.current.records.facts.combatEvents.reverse();
  authorAutomaticField(value, 'combatEvents', events);
  assert.deepEqual(value, before);
  value.current.records.facts.eliminationRounds.p1 = 5;
  assert.equal(buildRoomTimeline(value).eliminationRoundFor('p1'), 5);
  assert.equal(buildRoomTimeline(value).eliminationRound('p1').value, 5);
  setReportCases(value, 'combatEvents', []); delete value.current.records.facts.eliminationRounds.p1;
  setDeclarations(value, { uses: [], reviews: [{ id: "elephant", status: 'approved', abilityRef: { playerId: 'p1', ownerId: 'p1', actorType: 'player', animalKey: 'elephant' } }] });
  assert.equal(buildRoomTimeline(value).eliminationRoundFor('p1'), undefined);
  assert.equal(buildRoomTimeline(value).eliminationRound('p1').state, 'unknown');
});

test('timeline elimination: no observation → unknown; duplicate matching deaths → known; human wins over auto', () => {
  const value = room();
  assert.equal(buildRoomTimeline(value).eliminationRound('p1').state, 'unknown');
  assert.equal(buildRoomTimeline(value).eliminationRoundFor('p1'), undefined);
  setReportCases(value, 'combatEvents', [{ claim: { id: 'timeline-input-6', killerId: 'p2', victimId: 'p1', gameRound: 4 }, review: { id: 'timeline-input-6' } },
    { claim: { id: 'timeline-input-7', killerId: 'p3', victimId: 'p1', gameRound: '4' }, review: { id: 'timeline-input-7' } }]);
  assert.equal(buildRoomTimeline(value).eliminationRound('p1').value, 4);
  value.current.records.facts.combatEvents.splice(1, 1);
  authorAutomaticField(value, 'combatEvents', [{ id: 'timeline-input-7', killerId: 'p3', victimId: 'p1', gameRound: 5,
    authority: 'ingest_auto', ingestCombat: { state: 'active', authority: 'ingest_auto' } }]);
  assert.equal(buildRoomTimeline(value).eliminationRound('p1').value, 4);
  value.current.records.facts.combatEvents[0].gameRound = 0;
  assert.equal(buildRoomTimeline(value).eliminationRound('p1').state, 'conflict');
});

test('timeline game.clock: bound complete clock → separate timing fact; rule terminal stays unknown', () => {
  const base = room(), currentScope = { ...scope(base), gameUuid: 'game' }, repository = createObservationRepository();
  const value = observationInputRoom(base, { scope: currentScope, formal: {
    version: 2, roomRound: base.meta.gameNumber, gameUuid: 'game', gameClockRevision: 1,
    gameClockBinding: { roomRound: base.meta.gameNumber, gameUuid: 'game' },
    gameClock: { gameRound: KERNEL_PARAMS.symbiosisFirstRound - 1, phase: 'complete', evidenceFactId: 'clock' },
  } }, repository);
  assert.equal(buildRoomTimeline(value).gameClock().value.phase, 'complete');
  assert.equal(buildRoomTimeline(value).finishedGameRoundFor(), undefined);
  // Re-author persistent O for a different game; the old closed clock sources
  // and their original documents are unchanged, never mutated through RAM.
  const differentGame = structuredClone(value);
  setObservationRecords(differentGame, { ...differentGame.current.records.observations,
    scope: { ...currentScope, gameUuid: 'old-game' } });
  assert.equal(buildRoomTimeline(resolvedObservationRoom(differentGame, repository)).gameClock().state, 'unknown');
});

test('timeline early end: saved flag alone → unknown; matching current human evidence → known; corrected timing → unknown', () => {
  const base = room(); base.meta.gameNumber = 1; base.meta.phase = 'playing';
  const currentScope = { ...scope(base), gameUuid: 'game' };
  const value = observationInputRoom(base, { scope: currentScope,
    formal: { version: 2, roomRound: 1, gameUuid: 'game' } });
  value.current.records.draft.godAnimalKey = 'deer'; value.current.god = {};
  value.current.records.facts.physicalPlacements = [...ids];
  value.current.records.decisions.earlyEndDecision = { decision: 'confirm', scope: currentScope, evidenceDigest: 'saved' };
  assert.equal(createRoomFacts(value).get('game.terminal', { kind: 'manualEarlyEnd' }).state, 'unknown');
  value.current.records.facts.eliminationRounds = Object.fromEntries(ids.slice(1).map(id => [id, 8]));
  const ownership = { placements: Object.fromEntries(ids.map((id, index) => [id, { authority: 'human', value: index + 1 }])),
    slots: Object.fromEntries(ids.map((id, index) => [index + 1, { authority: 'human', value: id }])),
    eliminations: Object.fromEntries(ids.slice(1).map(id => [id, { authority: 'human', value: 8 }])) };
  value.current.records.facts.settlementOwnership = { scope: currentScope, ...ownership };
  value.current.records.decisions.earlyEndDecision.evidenceDigest = hash({ scope: currentScope, rulesVersion: '1013', roster: ids, rankings: ids,
    deaths: value.current.records.facts.eliminationRounds, ownership, generation: 0, knownRound: 0, borrowedAnimalKey: 'deer',
    godDeclarations: [], records: [] });
  assert.equal(createRoomFacts(value).get('game.terminal', { kind: 'manualEarlyEnd' }).value.gameRound, 8);
  value.current.records.facts.eliminationRounds.p8 = 7;
  value.current.records.facts.settlementOwnership.eliminations.p8.value = 7;
  assert.equal(createRoomFacts(value).get('game.terminal', { kind: 'manualEarlyEnd' }).state, 'unknown');
});

test('timeline early end: eight independently accepted outcomes → known; later recruit boundary → unknown', () => {
  const base = room(); base.meta.gameNumber = 1;
  const currentScope = { ...scope(base), gameUuid: 'game' };
  const value = observationInputRoom(base, { scope: currentScope,
    formal: { version: 2, roomRound: 1, gameUuid: 'game' } });
  value.current.records.facts.physicalPlacements = [...ids];
  const fact = data => ({ ...accepted(value, data), scope: currentScope });
  const ledger = { scope: currentScope,
    proof: { scope: currentScope, snapshotRef: { digest: 'a'.repeat(64) },
      verifiedOutcomes: ids.map((playerId, index) => ({ playerId, rank: index + 1,
        ...(index ? { eliminationRound: 8 } : {}), evidenceRefs: ['sealed'] })) },
    acceptedFacts: { placements: Object.fromEntries(ids.map((id, index) => [id, fact(index + 1)])),
      eliminations: Object.fromEntries(ids.slice(1).map(id => [id, fact(8)])) } };
  authorAutomaticField(value, 'ingestSettlementLedger', ledger);
  assert.equal(createRoomFacts(value).get('game.terminal', { kind: 'acceptedEarlyEnd' }).value.gameRound, 8);
  // This is an independently authored accepted recruit-start measurement,
  // not a status-only placeholder or a cached early-end conclusion.
  ledger.acceptedFacts.roundStartBoards = { 9: fact({ ...board(), gameRound: 9 }) };
  authorAutomaticField(value, 'ingestSettlementLedger', ledger);
  assert.equal(createRoomFacts(value).get('game.terminal', { kind: 'acceptedEarlyEnd' }).state, 'unknown');
});
