import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { FACT_DEFINITIONS, defineFact, createRoomFacts, buildRoomTimeline, legacyIdFor, KERNEL_PARAMS,
  at, whole, rounds, intersect } from '#server/engine/rules/index.mjs';
import { finishedGameRoundFor, pufferfishExplosions, roleForSkill } from '#server/engine/skills.mjs';
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';

// Pure adapter unit fixtures: persisted fields are the input contract under test.
const ids = Array.from({ length: 8 }, (_, index) => `p${index + 1}`);
function room() {
  return { id: 'fact-room', workflowVersion: 2, roundNumber: 2, phase: 'postgame', players: ids.map((id, index) => ({ id, seat: index + 1 })),
    current: { rulesVersion: '1013', picks: Object.fromEntries(ids.map(id => [id, legacyIdFor('deer')])),
      physicalRankings: [], eliminationRounds: {}, skills: [], combatEvents: [], battleReports: [], damageReports: [],
      formalExecutionEvidence: [], formalUpgradeAssessments: [] } };
}
const scope = value => ({ roomId: value.id, roomRound: value.roundNumber, attemptId: null, gameUuid: null });
const board = () => ({ gameRound: 4, phase: 'recruit', boundary: 'round_start',
  players: ids.map((playerId, index) => ({ playerId, place: index + 1, health: 30 - index })) });
const accepted = (value, content) => ({ scope: scope(value), value: content, status: 'accepted', authority: 'ingest_auto',
  eventId: 'event', sealId: 'seal', cursor: 1, roomRev: 1, contextRevision: 1 });
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const hash = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
function samples() {
  return [
    ['placement.final', { playerId: 'p1' }, value => { value.current.physicalRankings = ['p1']; }, value => { value.current.physicalRankings = ['p1', 'p1']; }],
    ['eliminationRound', { playerId: 'p1' }, value => { value.current.eliminationRounds.p1 = 4; }, value => { value.current.eliminationRounds.p1 = 0; }],
    ['kill', { id: 'kill' }, value => { value.current.combatEvents.push({ id: 'kill', killerId: 'p2', victimId: 'p1', gameRound: 4 }); },
      value => { value.current.combatEvents.push({ ...value.current.combatEvents[0], killerId: 'p3' }); }],
    ['damage', { reportId: 'damage' }, value => { value.current.damageReports.push({ id: 'damage', status: 'approved', playerId: 'p1',
      entries: [{ gameRound: 4, killerId: 'p2', damage: 10 }] }); }, value => { value.current.damageReports[0].status = 'conflict'; }],
    ['battle.result', { id: 'battle' }, value => { value.current.battleReports.push({ id: 'battle', status: 'approved', playerId: 'p1',
      opponentId: 'p2', gameRound: 4, outcome: 'tie' }); }, value => { value.current.battleReports[0].status = 'conflict'; }],
    ['opponent.actual', { id: 'battle' }, value => { value.current.battleReports.push({ id: 'battle', status: 'approved', playerId: 'p1', opponentId: 'p2', gameRound: 4 }); },
      value => { value.current.battleReports[0].status = 'conflict'; }],
    ['board.recruitStart', { gameRound: 4 }, value => { value.current.ingestSettlementLedger = { acceptedFacts: { roundStartBoards: { 4: accepted(value, board()) } } }; },
      value => { value.current.ingestSettlementLedger.acceptedFacts.roundStartBoards[4].dispute = { reason: 'source_conflict' }; }],
    ['armor.initial', {}, value => { value.current.ruleFacts = [{ id: 'armor', kind: 'armor.initial', status: 'accepted',
      scope: scope(value), version: 1, key: {}, value: { initialArmorByPlayer: Object.fromEntries(ids.map(id => [id, 0])) } }]; },
    value => { value.current.ruleFacts.push({ ...value.current.ruleFacts[0], id: 'other-armor',
      value: { initialArmorByPlayer: Object.fromEntries(ids.map(id => [id, 1])) } }); }],
    ['armor.terminal', { id: 'armor' }, value => { value.current.battleReports.push({ id: 'armor', status: 'approved', playerId: 'p1', gameRound: 4, metric: 'armored_win', armor: 0 }); },
      value => { value.current.battleReports[0].status = 'conflict'; }],
    ['survival.killable', { id: 'survival' }, value => { value.current.battleReports.push({ id: 'survival', status: 'approved', playerId: 'p1', metric: 'survival',
      opponentId: 'p2', gameRound: 4, killable: true, survived: true, hasIceBlock: false }); }, value => { value.current.battleReports[0].status = 'conflict'; }],
    ['tribe.count', { id: 'tribe' }, value => { value.current.battleReports.push({ id: 'tribe', status: 'approved', playerId: 'p1', opponentId: 'p2', gameRound: 4, tribes: ['野兽'], selfCount: 0, opponentCount: 2 }); },
      value => { value.current.battleReports[0].status = 'conflict'; }],
    ['tavern.upgrade', { requestId: 'upgrade' }, value => { value.current.formalExecutionEvidence.push({ requestId: 'upgrade', playerId: 'p1', gameRound: 4,
      requirement: 'upgrade_tavern', verdict: 'satisfied', details: { fromTier: 2, toTier: 2, windowClosed: true, cannotUpgrade: true } }); },
      value => { value.current.formalExecutionEvidence[0].status = 'conflict'; }],
    ['tavern.affordability', { requestId: 'capacity' }, value => { value.current.formalUpgradeAssessments.push({ requestId: 'capacity', playerId: 'p1',
      gameRound: 4, canUpgrade: false, atMaximumTier: true, source: 'judge' }); }, value => { value.current.formalUpgradeAssessments[0].status = 'conflict'; }],
    ['minion.play', { requestId: 'opening' }, opening, openingConflict],
    ['darkGift.count', { requestId: 'gifts' }, value => { value.current.formalExecutionEvidence.push({ requestId: 'gifts', playerId: 'p1',
      requirement: 'maximum_two_dark_gifts', verdict: 'satisfied', details: { used: 0, windowClosed: true, effectFromRound: 4, observedThroughRound: 4 } }); },
      value => { value.current.formalExecutionEvidence[0].status = 'conflict'; }],
    ['board.minionCount', { requestId: 'opening' }, opening, openingConflict],
    ['game.terminal', {}, value => { value.current.physicalRankings = ['p1', 'p2']; value.current.eliminationRounds.p2 = 4; },
      value => { value.current.eliminationRounds.p2 = 0; }],
    // R1.5 persisted input contract: physical generic scope replaces request verdicts.
    ['kill.coverage', { playerId: 'p1', metric: 'kills', fromRound: 1, throughRound: 4 }, value => {
      value.current.ruleFacts = [{ id: 'covered', kind: 'kill.coverage', status: 'accepted', scope: scope(value), version: 1,
        key: { playerId: 'p1', metric: 'kills', fromRound: 1, throughRound: 4 },
        value: { closed: true, complete: true, noTrigger: true } }]; },
    value => { value.current.ruleFacts.push({ ...value.current.ruleFacts[0], id: 'other',
      value: { closed: true, complete: true, noTrigger: false } }); }],
  ];
}
function opening(value) {
  value.current.formalExecutionEvidence.push({ requestId: 'opening', playerId: 'p1', gameRound: 4, requirement: 'play_minion', verdict: 'satisfied',
    details: { boardComplete: true, windowClosed: true, observedCount: 0, cannotPlay: true } });
}
function openingConflict(value) { value.current.formalExecutionEvidence[0].status = 'conflict'; }

for (const [kind, key, fill, contradict] of samples()) test(`facts ${kind} architecture §15.2: missing → unknown; accepted → known; contradictory → conflict`, () => {
  const value = room();
  assert.equal(createRoomFacts(value).get(kind, key).state, 'unknown');
  fill(value);
  const before = structuredClone(value), facts = createRoomFacts(value);
  assert.equal(facts.get(kind, key).state, 'known');
  assert.deepEqual(value, before);
  contradict(value);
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
  const value = room(); value.current.combatEvents.push({ killerId: 'p2', victimId: 'p1', gameRound: 4,
    authority: 'ingest_auto', ingestCombat: { state: 'active' } });
  value.current.ingestSettlementLedger = { scope: scope(value), ownership: { placements: { p1: { authority: 'human', value: null } },
    eliminations: { p1: { authority: 'human', value: null } } }, acceptedFacts: { placements: { p1: accepted(value, 8) } } };
  const timeline = buildRoomTimeline(value);
  assert.equal(timeline.finalPlacement('p1').reason, 'human_cleared');
  assert.equal(timeline.eliminationRound('p1').reason, 'human_cleared');
  assert.equal(timeline.eliminationRoundFor('p1'), undefined);
});

test('facts humanOverAuto: cleared scalar timing plus independent manual death → manual death remains known', () => {
  const value = room();
  value.current.ingestSettlementLedger = { scope: scope(value), ownership: { eliminations: { p1: { authority: 'human', value: null } } } };
  value.current.combatEvents = [{ id: 'manual', killerId: 'p2', victimId: 'p1', gameRound: 4, directRecorded: true,
    recordedBy: { role: 'judge' } }];
  assert.equal(buildRoomTimeline(value).eliminationRound('p1').value, 4);
});

test('facts D4: earlier death → later kills and ghost survival withheld; withdrawal → remaining records restored', () => {
  const value = room();
  value.current.combatEvents = [
    { id: 'late', killerId: 'p3', victimId: 'p1', gameRound: 10 },
    { id: 'early', killerId: 'p2', victimId: 'p1', gameRound: 6 },
    { id: 'ghost', killerId: 'p4', victimId: 'p1', gameRound: 8, lethal: false, couldBeKilled: true },
    { id: 'survived', killerId: 'p5', victimId: 'p1', gameRound: 5, lethal: false, couldBeKilled: true },
  ];
  const before = structuredClone(value), facts = createRoomFacts(value);
  assert.deepEqual(facts.list('kill').value.map(row => row.id), ['early']);
  assert.equal(facts.get('kill', { id: 'late' }).state, 'unknown');
  assert.deepEqual(facts.list('survival.killable').value.map(row => row.gameRound), [5]);
  assert.equal(facts.get('survival.killable', { id: 'ghost' }).state, 'unknown');
  assert.deepEqual(value, before);
  value.current.combatEvents.find(row => row.id === 'early').ingestCombat = { state: 'withdrawn' };
  const restored = createRoomFacts(value);
  assert.deepEqual(restored.list('kill').value.map(row => row.id), ['late']);
  assert.deepEqual(restored.list('survival.killable').value.map(row => row.gameRound), [8, 5]);
  assert.deepEqual(facts.list('kill').value.map(row => row.id), ['early']);
});

test('R1.5 elephant: contradictory declarations do not become physical elimination observations', () => {
  const value = room();
  value.current.skills = [6, 10].map(gameRound => ({ id: `elephant-${gameRound}`, playerId: 'p1',
    roleId: legacyIdFor('elephant'), status: 'approved', payload: { gameRound } }));
  assert.equal(buildRoomTimeline(value).eliminationRound('p1').state, 'unknown');
});

test('facts D4 humanOverAuto: earlier automatic event → human death remains the strict kill and timing fact', () => {
  const value = room();
  value.current.combatEvents = [
    { id: 'auto', killerId: 'p2', victimId: 'p1', gameRound: 6, ingestCombat: { state: 'active', authority: 'ingest_auto' } },
    { id: 'human', killerId: 'p3', victimId: 'p1', gameRound: 10 },
  ];
  const facts = createRoomFacts(value);
  assert.equal(facts.get('eliminationRound', { playerId: 'p1' }).value, 10);
  assert.equal(facts.get('kill', { victimId: 'p1' }).value.gameRound, 10);
  assert.deepEqual(facts.list('kill').value.map(row => row.id), ['human']);
});

test('facts D4 availability: later pending or disputed death → incomplete or conflicting kill set remains visible', () => {
  for (const [status, state] of [['pending', 'unknown'], ['conflict', 'conflict']]) {
    const value = room();
    value.current.combatEvents = [
      { id: 'early', killerId: 'p2', victimId: 'p1', gameRound: 6 },
      { id: 'late', killerId: 'p3', victimId: 'p1', gameRound: 10, status },
    ];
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
    value.current.eliminationRounds.p1 = 12;
    value.current.ingestSettlementLedger = { scope: scope(value),
      ownership: { eliminations: { p1: { authority: 'ingest_auto', value: 12 } } },
      acceptedFacts: { eliminations: { p1: accepted(value, 12) } } };
    value.current.combatEvents = [
      { id: 'early-human', killerId: 'p2', victimId: 'p1', gameRound: 6 },
      { id: 'unresolved-human', killerId: 'p3', victimId: 'p1', gameRound: 10, status },
    ];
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
    value.current.combatEvents = [{ killerId: 'p2', victimId: 'p1', gameRound: 0, status }];
    assert.equal(createRoomFacts(value).get('eliminationRound', { playerId: 'p1' }).state, 'unknown');
  }
});

test('facts D4: already dead killer → ghost cannot eliminate another player; later real death and withdrawal recompute', () => {
  const value = room();
  value.current.combatEvents = [
    { id: 'out', killerId: 'p2', victimId: 'p1', gameRound: 6 },
    { id: 'ghost', killerId: 'p1', victimId: 'p3', gameRound: 10 },
    { id: 'actual', killerId: 'p4', victimId: 'p3', gameRound: 12 },
  ];
  const before = structuredClone(value), timeline = buildRoomTimeline(value);
  assert.equal(timeline.eliminationRound('p3').value, 12);
  assert.equal(timeline.eliminationRoundFor('p3'), 12);
  assert.deepEqual(timeline.facts.list('kill').value.map(row => row.id), ['out', 'actual']);
  assert.deepEqual(value, before);
  value.current.combatEvents[0].ingestCombat = { state: 'withdrawn' };
  assert.equal(buildRoomTimeline(value).eliminationRound('p3').value, 10);
  assert.deepEqual(createRoomFacts(value).list('kill').value.map(row => row.id), ['ghost']);
});

test('facts lion architecture §4.3: withdrawn human boundary → no automatic or latest-board fallback', () => {
  const value = room(), content = board();
  value.current.ingestSettlementLedger = { acceptedFacts: { roundStartBoards: { 4: accepted(value, content) } } };
  value.current.lionSurvivorBoards = { 4: { authority: 'human', scope: scope(value), board: content,
    boardDigest: hash({ scope: scope(value), board: content }), withdrawn: true } };
  assert.equal(createRoomFacts(value).get('board.recruitStart', { gameRound: 4 }).reason, 'human_board_withdrawn');
  delete value.current.lionSurvivorBoards[4];
  assert.equal(buildRoomTimeline(value).boundary(4).state, 'known');
  assert.equal(buildRoomTimeline(value).boundary(5).state, 'unknown');
});

test('facts lion: per-request human board → listable; withdrawing it cannot restore history', () => {
  const value = room(), content = board(), saved = { authority: 'human', scope: scope(value), board: content,
    boardDigest: hash({ scope: scope(value), board: content }) };
  value.current.formalLionTargets = { 4: { byRequestId: { lion: saved } } };
  assert.equal(createRoomFacts(value).list('board.recruitStart', at(4), { requestId: 'lion' }).state, 'known');
  value.current.formalLionTargets[4].byRequestId.lion = { authority: 'human', scope: scope(value), withdrawn: true, history: [saved] };
  assert.equal(createRoomFacts(value).get('board.recruitStart', { gameRound: 4, requestId: 'lion' }).reason, 'human_board_withdrawn');
});

test('04初始护甲：动物申请不代观测；人工完整八人表 → 零值，撤回 → unknown，独立异值 → conflict', () => {
  const value = room(), initialArmorByPlayer = Object.fromEntries(ids.map(id => [id, 0]));
  value.current.skills.push({ id: 'hawk', status: 'approved', playerId: 'p1', roleId: legacyIdFor('goshawk'),
    payload: { initialArmorByPlayer } });
  const read = key => createRoomFacts(value).get('armor.initial', key);
  assert.equal(read({}).state, 'unknown');
  const observation = { id: 'armor', kind: 'armor.initial', status: 'accepted', scope: scope(value), version: 1,
    key: {}, value: { initialArmorByPlayer } };
  value.current.ruleFacts = [observation];
  assert.equal(read({ playerId: 'p1' }).value, 0);
  assert.equal(read({}).source, 'human');
  observation.status = 'withdrawn';
  assert.equal(read({}).state, 'unknown');
  observation.status = 'accepted';
  value.current.ruleFacts.push({ ...observation, id: 'other-armor',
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
  value.current.ruleFacts[0].value.complete = false;
  assert.equal(createRoomFacts(value).list('kill', at(4), { playerId: 'p1' }).state, 'unknown');
  value.current.ruleFacts[0].value.complete = true;
  value.current.ruleFacts[0].scope.roomRound--;
  assert.equal(createRoomFacts(value).coverage('kill', at(4), { playerId: 'p1' }).state, 'unknown');
});

test('facts coverage: a closed flag without observed round bounds → no proof of a whole game', () => {
  const value = room(); opening(value);
  const catalog = FACT_DEFINITIONS.map(definition => definition.kind === 'minion.play'
    ? defineFact({ ...definition, coverage: 'test.opening' }) : definition);
  const facts = createRoomFacts(value, { catalog });
  assert.equal(facts.coverage('minion.play', at(4), { requestId: 'opening' }).state, 'known');
  assert.equal(facts.coverage('minion.play', whole(), { requestId: 'opening' }).state, 'unknown');
  delete value.current.formalExecutionEvidence[0].gameRound;
  assert.equal(createRoomFacts(value, { catalog }).coverage('minion.play', at(4), { requestId: 'opening' }).state, 'unknown');
});

test('facts survival: trusted false and Ice Block → known observations rather than absent trigger', () => {
  const value = room();
  value.current.battleReports = [{ id: 'dog', status: 'approved', playerId: 'p1', gameRound: 4, metric: 'survival',
    opponentId: 'p2', killable: false, survived: false, hasIceBlock: true }];
  const observed = createRoomFacts(value).get('survival.killable', { id: 'dog' });
  assert.equal(observed.state, 'known');
  assert.deepEqual([observed.value.killable, observed.value.survived, observed.value.hasIceBlock], [false, false, true]);
  value.current.battleReports = [];
  value.current.combatEvents = [{ id: 'nonlethal', killerId: 'p2', victimId: 'p1', gameRound: 4, lethal: false, couldBeKilled: true }];
  const legacy = createRoomFacts(value).list('survival.killable', at(4), { playerId: 'p1' });
  assert.equal(legacy.state, 'known');
  assert.deepEqual([legacy.value[0].killable, legacy.value[0].survived, legacy.value[0].hasIceBlock], [true, true, null]);
});

test('04阵容测量：已确认完整阵容 → 零值；缺窗口或完整性 → unknown，不按动物要求放宽', () => {
  const value = room();
  value.current.formalExecutionEvidence = [{ requestId: 'fox', playerId: 'p1', gameRound: 4, requirement: 'maximum_six_minions',
    verdict: 'satisfied', source: 'judge', details: { observedCount: 0, boardComplete: true, windowClosed: true } }];
  assert.equal(createRoomFacts(value).get('board.minionCount', { requestId: 'fox' }).value.count, 0);
  delete value.current.formalExecutionEvidence[0].details.windowClosed;
  assert.equal(createRoomFacts(value).get('board.minionCount', { requestId: 'fox' }).state, 'unknown');
  value.current.formalExecutionEvidence[0].details.windowClosed = true;
  delete value.current.formalExecutionEvidence[0].details.boardComplete;
  for (const requirement of ['maximum_six_minions', 'do_not_play_minion']) {
    value.current.formalExecutionEvidence[0].requirement = requirement;
    assert.equal(createRoomFacts(value).get('board.minionCount', { requestId: 'fox' }).state, 'unknown');
  }
});

test('facts list: unrelated reports → each fact enumerates only its own source rows and requested round', () => {
  const value = room();
  value.current.battleReports = [
    { id: 'owl', playerId: 'p1', opponentId: 'p2', gameRound: 4, outcome: 'tie', status: 'approved' },
    { id: 'armor', playerId: 'p3', gameRound: 4, metric: 'armored_win', armor: 1, status: 'approved' },
    { id: 'tribe', playerId: 'p4', opponentId: 'p5', gameRound: 5, tribes: ['野兽'], selfCount: 2, opponentCount: 0, status: 'approved' },
  ];
  value.current.damageReports = [{ id: 'damage', playerId: 'p1', skillRequestId: 'skunk', status: 'approved',
    entries: [{ gameRound: 4, killerId: 'p2', damage: 10 }, { gameRound: 5, killerId: 'p3', damage: 11 }] }];
  value.current.combatEvents = [{ id: 'kill', gameRound: 4, killerId: 'p2', victimId: 'p1' },
    { id: 'nonlethal', gameRound: 4, killerId: 'p2', victimId: 'p3', lethal: false }];
  opening(value);
  value.current.formalExecutionEvidence.push({ requestId: 'gifts', playerId: 'p2', requirement: 'maximum_two_dark_gifts',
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
  value.current.battleReports = [{ id: 'battle', playerId: 'p1', opponentId: 'p2', gameRound: 4, outcome: 'loss', status: 'approved' }];
  value.current.damageReports = [{ id: 'damage', playerId: 'p1', status: 'approved', entries: [{ gameRound: 4, damage: 10 }] }];
  value.current.combatEvents = [{ id: 'kill', gameRound: 4, killerId: 'p2', victimId: 'p1' }];
  const result = buildRoomTimeline(value).combats(at(4));
  assert.equal(result.state, 'known');
  assert.deepEqual(result.value.map(row => row.kind), ['battle.result', 'damage', 'kill']);
  assert.throws(() => result.value.push({}), TypeError);
  assert.throws(() => { result.value[0].outcome = 'win'; }, TypeError);
  assert.equal(buildRoomTimeline(room()).combats(at(4)).state, 'unknown');
});

test('facts humanOverAuto: matching manual event → automatic contradictory copy cannot overwrite it', () => {
  const value = room(); value.current.combatEvents = [
    { id: 'kill', gameRound: 4, killerId: 'p2', victimId: 'p1', authority: 'human' },
    { id: 'kill', gameRound: 4, killerId: 'p3', victimId: 'p1', authority: 'ingest_auto', ingestCombat: { state: 'active' } },
  ];
  assert.equal(createRoomFacts(value).get('kill', { id: 'kill' }).value.killerId, 'p2');
  value.current.combatEvents[0].withdrawn = true;
  assert.equal(createRoomFacts(value).get('kill', { id: 'kill' }).state, 'unknown');
});

test('04死亡时点：人工登记/最早真实致死可用；已批准大象申请不代死亡', () => {
  const value = room(); value.current.combatEvents = [
    { killerId: 'p2', victimId: 'p1', gameRound: 8, ingestCombat: { state: 'suspended' } },
    { killerId: 'p2', victimId: 'p1', gameRound: 7 }, { killerId: 'p2', victimId: 'p1', gameRound: 6 },
  ];
  assert.equal(buildRoomTimeline(value).eliminationRoundFor('p1'), 6);
  assert.equal(buildRoomTimeline(value).eliminationRound('p1').value, 6);
  const before = structuredClone(value);
  value.current.combatEvents.reverse();
  assert.equal(buildRoomTimeline(value).eliminationRoundFor('p1'), 6);
  assert.equal(buildRoomTimeline(value).eliminationRound('p1').value, 6);
  value.current.combatEvents.reverse();
  assert.deepEqual(value, before);
  value.current.eliminationRounds.p1 = '5';
  assert.equal(buildRoomTimeline(value).eliminationRoundFor('p1'), 5);
  assert.equal(buildRoomTimeline(value).eliminationRound('p1').value, 5);
  value.current.combatEvents = []; delete value.current.eliminationRounds.p1;
  value.current.skills = [{ id: 'elephant', roleId: legacyIdFor('elephant'), playerId: 'p1', status: 'approved', payload: { gameRound: 4 } }];
  assert.equal(buildRoomTimeline(value).eliminationRoundFor('p1'), undefined);
  assert.equal(buildRoomTimeline(value).eliminationRound('p1').state, 'unknown');
});

test('timeline elimination: no observation → unknown; duplicate matching deaths → known; human wins over auto', () => {
  const value = room();
  assert.equal(buildRoomTimeline(value).eliminationRound('p1').state, 'unknown');
  assert.equal(buildRoomTimeline(value).eliminationRoundFor('p1'), undefined);
  value.current.combatEvents = [{ killerId: 'p2', victimId: 'p1', gameRound: 4 },
    { killerId: 'p3', victimId: 'p1', gameRound: '4' }];
  assert.equal(buildRoomTimeline(value).eliminationRound('p1').value, 4);
  value.current.combatEvents[1] = { killerId: 'p3', victimId: 'p1', gameRound: 5,
    authority: 'ingest_auto', ingestCombat: { state: 'active', authority: 'ingest_auto' } };
  assert.equal(buildRoomTimeline(value).eliminationRound('p1').value, 4);
  value.current.combatEvents[0].gameRound = 0;
  assert.equal(buildRoomTimeline(value).eliminationRound('p1').state, 'conflict');
});

test('timeline game.clock: bound complete clock → separate timing fact; rule terminal stays unknown', () => {
  const value = room();
  value.formalCompanion = { version: 2, roomRound: value.roundNumber, gameUuid: 'game', gameClockRevision: 1,
    gameClockBinding: { roomRound: value.roundNumber, gameUuid: 'game' }, gameClock: { gameRound: KERNEL_PARAMS.symbiosisFirstRound - 1,
      phase: 'complete', evidenceFactId: 'clock' } };
  assert.equal(buildRoomTimeline(value).gameClock().value.phase, 'complete');
  assert.equal(buildRoomTimeline(value).finishedGameRoundFor(), undefined);
  value.formalCompanion.gameClockBinding.gameUuid = 'old-game';
  assert.equal(buildRoomTimeline(value).gameClock().state, 'unknown');
});

test('timeline early end: saved flag alone → unknown; matching current human evidence → known; corrected timing → unknown', () => {
  const value = room(); value.roundNumber = 1; value.phase = 'playing';
  value.current.god = { borrowedRoleId: legacyIdFor('deer') };
  value.formalCompanion = { roomRound: 1, gameUuid: 'game' };
  value.current.physicalRankings = [...ids];
  const currentScope = { ...scope(value), gameUuid: 'game' };
  value.current.manualEarlyGameEnd = { decision: 'confirm', scope: currentScope, evidenceDigest: 'saved' };
  assert.equal(createRoomFacts(value).get('game.terminal', { kind: 'manualEarlyEnd' }).state, 'unknown');
  value.current.eliminationRounds = Object.fromEntries(ids.slice(1).map(id => [id, 8]));
  const ownership = { placements: Object.fromEntries(ids.map((id, index) => [id, { authority: 'human', value: index + 1 }])),
    slots: Object.fromEntries(ids.map((id, index) => [index + 1, { authority: 'human', value: id }])),
    eliminations: Object.fromEntries(ids.slice(1).map(id => [id, { authority: 'human', value: 8 }])) };
  value.current.ingestSettlementLedger = { scope: currentScope, ownership };
  value.current.manualEarlyGameEnd.evidenceDigest = hash({ scope: currentScope, rulesVersion: '1013', roster: ids, rankings: ids,
    deaths: value.current.eliminationRounds, ownership, generation: 0, knownRound: 0, borrowedRoleId: legacyIdFor('deer'),
    godDeclarations: [], records: [] });
  assert.equal(createRoomFacts(value).get('game.terminal', { kind: 'manualEarlyEnd' }).value.gameRound, 8);
  value.current.eliminationRounds.p8 = 7;
  value.current.ingestSettlementLedger.ownership.eliminations.p8.value = 7;
  assert.equal(createRoomFacts(value).get('game.terminal', { kind: 'manualEarlyEnd' }).state, 'unknown');
});

test('timeline early end: eight independently accepted outcomes → known; later recruit boundary → unknown', () => {
  const value = room(); value.roundNumber = 1; value.current.physicalRankings = [...ids];
  value.formalCompanion = { roomRound: 1, gameUuid: 'game' };
  const currentScope = { ...scope(value), gameUuid: 'game' };
  const fact = data => ({ ...accepted(value, data), scope: currentScope });
  value.current.ingestSettlementLedger = { scope: currentScope,
    proof: { scope: currentScope, snapshotRef: { digest: 'a'.repeat(64) },
      verifiedOutcomes: ids.map((playerId, index) => ({ playerId, rank: index + 1,
        ...(index ? { eliminationRound: 8 } : {}), evidenceRefs: ['sealed'] })) },
    acceptedFacts: { placements: Object.fromEntries(ids.map((id, index) => [id, fact(index + 1)])),
      eliminations: Object.fromEntries(ids.slice(1).map(id => [id, fact(8)])) } };
  assert.equal(createRoomFacts(value).get('game.terminal', { kind: 'acceptedEarlyEnd' }).value.gameRound, 8);
  value.current.ingestSettlementLedger.acceptedFacts.roundStartBoards = { 9: { status: 'accepted' } };
  assert.equal(createRoomFacts(value).get('game.terminal', { kind: 'acceptedEarlyEnd' }).state, 'unknown');
});

test('timeline pufferfish architecture §7: copied second blast → surviving chain never revives an earlier victim', () => {
  const game = publicCombatGame({ picks: { 0: 'pufferfish', 1: 'skunk', 2: 'parrot', 7: 'bear' } });
  game.declare(1, { targetId: game.ids[2] });
  game.declare(2, { mode: 'copy', targetId: game.ids[0] });
  game.start();
  const earlyId = game.combat(7, 3, 9);
  const firstId = game.combat(7, 0, 10);
  game.action(game.judge, 'record_pufferfish_order', {
    rankings: [7, 2, 1, 4, 5, 6, 0, 3].map(index => game.ids[index]),
  });
  const first = pufferfishExplosions(game.room());
  assert.equal(first.length, 1);
  assert.deepEqual(new Set(first[0].protectedPlayerIds), new Set([game.ids[2], game.ids[7]]));
  assert.equal(game.room().phase, 'playing', 'bear and reflected copy must both survive before the next battle');
  assert.equal(buildRoomTimeline(game.room()).finalRound().state, 'unknown');
  const secondId = game.combat(7, 2, 11);
  const value = game.room(), before = structuredClone(value), blasts = pufferfishExplosions(value);
  const uses = value.current.skills.filter(row => row.status === 'approved' && row.kind !== 'copy'
    && roleForSkill(value, row) === legacyIdFor('pufferfish'));
  assert.deepEqual(new Set(uses.map(row => row.playerId)), new Set([game.ids[0], game.ids[2]]));
  assert.equal(blasts.length, 2);
  assert.deepEqual(blasts.map(blast => blast.event.id), [firstId, secondId]);
  assert.deepEqual(blasts[1].alivePlayerIds, [game.ids[7]]);
  assert.ok(blasts.every(blast => !blast.alivePlayerIds.includes(game.ids[3])), 'round-9 victim stays out of both blasts');
  assert.equal(finishedGameRoundFor(value), 11);
  const timeline = buildRoomTimeline(value);
  assert.equal(timeline.finalRound().state, 'known');
  assert.equal(timeline.finishedGameRoundFor(), 11);
  assert.deepEqual(value.current.rankings.slice(0, 2), [game.ids[7], game.ids[2]]);
  assert.equal(timeline.finalPlacement(game.ids[3]).value, 8);
  for (const [playerId, gameRound] of [[game.ids[3], 9], [game.ids[0], 10], [game.ids[2], 11]]) {
    const death = timeline.eliminationRound(playerId);
    assert.equal(death.state, 'known');
    assert.equal(death.value, gameRound);
  }
  assert.equal(timeline.facts.get('kill', { id: earlyId }).value.victimId, game.ids[3]);
  assert.equal(timeline.facts.get('kill', { id: secondId }).value.victimId, game.ids[2]);
  assert.deepEqual(value, before);
});
