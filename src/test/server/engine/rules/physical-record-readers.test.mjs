import { authorAutomaticField, observationInputRoom } from '#test/server/support/observation-inputs.mjs';
import { factInput } from '#server/engine/rules/shared/fact-records.mjs';
import { setReportCases } from '#test/server/support/fact-fixtures.mjs';
import { submittedUse, setDeclarations } from '#test/server/support/declaration-fixtures.mjs';
import { buildRoom, stored } from '#test/server/support/room-builder.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts, buildRoomTimeline } from '#server/engine/rules/kernel/fact-query.mjs';
import { effectiveEvents, effectiveFactEvents } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { formalOwnEliminated, formalNativeContext } from '#server/engine/room/companion-context.mjs';
import { terminal } from '#server/engine/rules/facts/game-terminal.mjs';
import initialArmor from '#server/engine/rules/facts/armor-initial.mjs';
import terminalArmor from '#server/engine/rules/facts/armor-terminal.mjs';
import { applyProductionFact } from '#test/server/engine/rules/kit/production-facts.mjs';

const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const at = '2026-11-08T11:30:00.000Z';
function room() {
  return observationInputRoom(buildRoom({ id: 'physical-record-room', phase: 'playing', game: 1, baseScores: [9, 7, 6, 5, 4, 3, 2, 1], settings: {}, players: ids.map((id, index) => ({ id, seat: index + 1 })),
    games: [], rulesVersion: '1013', facts: { physicalPlacements: [], eliminationRounds: {}, entries: [] }, binding: {},
    live: { rankings: [], combatEvents: [], battleReports: [], adjustments: {}, notes: {} } }), { scope: { roomId: 'physical-record-room', roomRound: 1, attemptId: null, gameUuid: null }, automatic: { combatEvents: [], battleReports: [], damageReports: [] } });
}
function fact(input, kind, key, value, id = kind) {
  applyProductionFact(input, { type: 'record_rule_fact', operationId: `physical-record-${stored(input).facts.entries.length}`,
    kind, key, value }, { isJudge: true, name: 'Judge' }, { id: () => id, now: () => at });
}
const event = (id, killerId, victimId, gameRound) => ({ id, killerId, victimId, gameRound,
  lethal: true, createdAt: at });

test('physical placements are independent from public ranked projection, and projection-only placements remain unknown', () => {
  const input = room(); stored(input).facts.physicalPlacements = [...ids]; stored(input).live.rankings = [...ids].reverse();
  const before = structuredClone(input), facts = createRoomFacts(input);
  assert.equal(facts.get('placement.final', { playerId: 'B' }).value, 2);
  assert.deepEqual(input, before);
  stored(input).facts.physicalPlacements = [];
  assert.equal(createRoomFacts(input).get('placement.final', { playerId: 'B' }).state, 'unknown');
});

test('duplicate physical placement is conflict while contradictory public rankings never choose the physical result', () => {
  const input = room(); stored(input).facts.physicalPlacements = ['A', 'B', 'B']; stored(input).live.rankings = [...ids];
  assert.equal(createRoomFacts(input).get('placement.final', { playerId: 'B' }).state, 'conflict');
});

test('a declaration is not a death: elephant approval cannot become a timeline elimination', () => {
  const input = room(); stored(input).draft.picks.B = 'elephant';
  setDeclarations(input, { uses: [], reviews: [{ id: 'elephant-approval', status: 'approved', abilityRef: { playerId: 'B', ownerId: 'B', actorType: 'player', animalKey: 'elephant' } }] });
  const timeline = buildRoomTimeline(input);
  assert.equal(timeline.eliminationRound('B').state, 'unknown');
  assert.equal(timeline.eliminationRoundFor('B'), undefined);
});

test('human scalar correction has priority over incompatible actual deaths and original events remain auditable', () => {
  const input = room(); stored(input).facts.eliminationRounds.B = 7;
  setReportCases(input, 'combatEvents', [{ claim: event('old-death', 'A', 'B', 3) },
    { claim: event('correct-death', 'C', 'B', 7) }, { claim: event('later-ghost', 'B', 'D', 9) }]);
  const before = structuredClone(input), facts = createRoomFacts(input);
  assert.equal(facts.get('eliminationRound', { playerId: 'B' }).value, 7);
  assert.deepEqual(effectiveEvents(input).map(row => factInput(row).id), ['correct-death']);
  assert.deepEqual(input, before);
});

test('source-active real deaths choose the earliest round, but later ghost battles cannot create another physical death', () => {
  const input = room(); setReportCases(input, 'combatEvents', [{ claim: event('late', 'A', 'B', 8) }, { claim: event('early', 'C', 'B', 4) },
    { claim: event('ghost', 'B', 'D', 6) }, { observation: { ...event('inactive', 'A', 'E', 2), ingestCombat: { state: 'withdrawn', authority: 'ingest_auto' } } }]);
  const facts = createRoomFacts(input);
  assert.equal(facts.get('eliminationRound', { playerId: 'B' }).value, 4);
  assert.equal(facts.get('eliminationRound', { playerId: 'D' }).state, 'unknown');
  assert.equal(facts.get('eliminationRound', { playerId: 'E' }).state, 'unknown');
});

test('record combat filtering never reads a retired blast cache, including when manual scalar exists', () => {
  const input = room(); stored(input).facts.eliminationRounds.B = 7;
  setReportCases(input, 'combatEvents', [{ claim: event('wrong', 'A', 'B', 3) }, { claim: event('correct', 'A', 'B', 7) }]);
  Object.defineProperty(stored(input).live, 'pufferfishAutomaticEliminations', { enumerable: true,
    get() { throw new Error('retired blast cache was read'); } });
  assert.doesNotThrow(() => effectiveEvents(input));
  assert.deepEqual(effectiveFactEvents(input).map(row => factInput(row).id), ['correct']);
});

test('default and exported terminal use physical runner-up death, never public ranking or old blast metadata', () => {
  const input = room(); stored(input).facts.physicalPlacements = [...ids]; stored(input).live.rankings = ['H', 'G', 'F', 'E', 'D', 'C', 'B', 'A'];
  stored(input).facts.eliminationRounds = { B: 15, G: 2 };
  stored(input).live.pufferfishEndedRound = 1; stored(input).live.pufferfishPlayerId = 'H';
  const before = structuredClone(input);
  assert.equal(createRoomFacts(input).get('game.terminal', { kind: 'rules' }).value, 15);
  assert.equal(terminal(input).value, 15); assert.deepEqual(input, before);
  stored(input).facts.physicalPlacements = [];
  assert.equal(terminal(input).state, 'unknown');
});

test('explicit terminal fact is authoritative for exported and default readers without a public or physical complete ranking', () => {
  const input = room(); fact(input, 'game.terminal', { kind: 'rules' }, { gameRound: 12 });
  assert.equal(terminal(input).value, 12);
  assert.equal(createRoomFacts(input).get('game.terminal', { kind: 'rules' }).value, 12);
});

test('sealed physical placement and death pool determine terminal without a persisted ranking projection', () => {
  const input = room();
  const scope = { roomId: input.id, roomRound: 1, attemptId: null, gameUuid: null };
  authorAutomaticField(input, 'ingestSettlementLedger', { scope, automaticPlacements: [null, 'B'],
    automaticEliminationRounds: { B: 20 } }, scope);
  const before = structuredClone(input), facts = createRoomFacts(input);
  assert.equal(facts.get('placement.final', { playerId: 'B' }).value, 2);
  assert.equal(facts.get('eliminationRound', { playerId: 'B' }).value, 20);
  assert.equal(facts.get('game.terminal', { kind: 'rules' }).value, 20);
  assert.deepEqual(input, before);
});

test('initial armor never derives a physical opening from approved declaration payload, even on an old query coordinate', () => {
  const input = room(); stored(input).draft.picks.A = 'goshawk';
  setDeclarations(input, { uses: [submittedUse({ id: 'hawk', playerId: 'A', animalKey: 'goshawk', kind: 'use', payload: {} })], reviews: [{ id: 'hawk', status: 'approved' }] });
  stored(input).live.skills = [{ id: 'hawk', payload: { initialArmorByPlayer: Object.fromEntries(ids.map(id => [id, 3])) } }];
  assert.equal(initialArmor.read(input, { requestId: 'hawk', compatibility: true }).state, 'unknown');
  fact(input, 'armor.initial', {}, { initialArmorByPlayer: Object.fromEntries(ids.map(id => [id, 3])) });
  assert.equal(createRoomFacts(input).get('armor.initial', { playerId: 'B' }).value, 3);
});

test('terminal armor report context binds physical champion/runner-up and terminal, not public result projection', () => {
  const input = room(); stored(input).facts.physicalPlacements = [...ids]; stored(input).live.rankings = [...ids].reverse();
  stored(input).facts.eliminationRounds.B = 15;
  setReportCases(input, 'battleClaims', [{ claim: { id: 'armor', playerId: 'A', metric: 'armored_win', gameRound: 15, armor: 3,
    armorContext: JSON.stringify(['A', 'B', 15]) }, review: { id: 'armor', status: 'approved' } }]);
  const result = terminalArmor.read(input, { playerId: 'A', gameRound: 15 });
  assert.equal(result.state, 'known'); assert.equal(result.value.armor, 3);
});


test('companion lifecycle consumes known physical death only, never approved elephant, projection or blast cache', () => {
  const input = room(); stored(input).draft.picks.B = 'elephant';
  setDeclarations(input, { uses: [submittedUse({ id: 'elephant-use', playerId: 'B', animalKey: 'elephant',
    kind: 'use', payload: { gameRound: 7 } })], reviews: [{ id: 'elephant-use', status: 'approved' }] });
  stored(input).live.ruleProjection = { eliminationRounds: { B: 7 } };
  stored(input).live.pufferfishAutomaticEliminations = { B: 7 };
  stored(input).live.pufferfishAdditionalEliminations = { B: 7 };
  for (const [value, state] of [[undefined, 'unknown'], [0, 'conflict'], [7, 'known']]) {
    if (value === undefined) delete stored(input).facts.eliminationRounds.B;
    else stored(input).facts.eliminationRounds.B = value;
    const before = structuredClone(input);
    assert.equal(createRoomFacts(input).get('eliminationRound', { playerId: 'B' }).state, state);
    assert.equal(formalOwnEliminated(input, 'B'), state === 'known', state);
    assert.equal(formalNativeContext({ room: input, playerId: 'B' }).lifecycleState,
      state === 'known' ? 'waiting_players' : 'playing', state);
    assert.deepEqual(input, before);
  }
});
