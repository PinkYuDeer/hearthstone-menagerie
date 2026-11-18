import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { room, sessions, ids, at, physicalFact } from '#test/server/engine/room/support/fixture.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

function fixture({ forcePostgame = false, weasel = false, incomplete = false } = {}) {
  const input = room(); stored(input).facts.physicalPlacements = incomplete ? [null, ...ids.slice(1, 7)] : [...ids];
  if (weasel) stored(input).draft.picks.A = 'weasel';
  physicalFact(input, 'game.terminal', { kind: 'rules' }, { gameRound: 20 });
  let calls = 0, counter = 0;
  const engine = new RoomEngine({ sessions: sessions(), rooms: { room: input } }, { now: () => at,
    id: () => `postgame-server-${++counter}`, ...(forcePostgame ? { formalSettlementGuard() {} } : {}),
    derive(set, value) { calls++; return deriveScores(set, value); } });
  const raw = () => engine.getPrivateRoom('room');
  const act = (type, payload = {}, token = 'judge') => engine.action('room', token, { type, revision: engine.roomRevision('room'), ...payload });
  return { engine, raw, act, calls: () => calls };
}
function unchanged(f, action, status = 409) {
  const before = f.engine.serialize(), calls = f.calls(); assert.throws(action, { status });
  assert.deepEqual(f.engine.serialize(), before); assert.equal(f.calls(), calls);
}

test('finish without postgame work: previous gate and fresh derivation both allow settlement → eight nonempty results, at most two derivations', () => {
  const f = fixture(), before = f.calls();
  f.act('finish_game'); assert.equal(stored(f.raw()).phase, 'settlement'); assert.equal(f.calls() - before, 2);
  assert.equal(stored(f.raw()).live.skillResults.length, 8); assert.equal(stored(f.raw()).live.postgameSkipped, true);
  assert.equal(stored(f.raw()).decisions.phaseTransitions[0].action, 'finish_game');
  const count = f.calls(), state = f.engine.serialize(); f.engine.getRoomPage('room', 'judge'); f.engine.getRoomPage('room');
  assert.equal(f.calls(), count); assert.deepEqual(f.engine.serialize(), state);
});

test('postgame declarations: finish enters postgame, real weasel declaration → prepare uses same complete facts and cannot produce empty settlement', () => {
  const f = fixture({ weasel: true, forcePostgame: true }); f.act('finish_game'); assert.equal(stored(f.raw()).phase, 'postgame');
  f.act('request_skill', { payload: { targetId: 'B' } }, 'player-A');
  const before = f.calls(); f.act('prepare_settlement'); assert.equal(stored(f.raw()).phase, 'settlement');
  assert.equal(f.calls() - before, 2); assert.equal(stored(f.raw()).live.skillResults.length, 8);
  assert.equal(stored(f.raw()).live.skillResults.find(row => row.playerId === 'A').skillScore, 1);
  assert.equal(stored(f.raw()).live.skillResults.find(row => row.playerId === 'B').skillScore, -1);
});

test('finish blocks missing physical ranks and browser-forged force/phase, all failed transactions retain original records', () => {
  const f = fixture({ incomplete: true }); unchanged(f, () => f.act('finish_game'));
  const g = fixture(); unchanged(g, () => g.act('finish_game', { forcePostgame: true }), 400);
  unchanged(g, () => g.act('finish_game', {}, 'player-A'), 403);
});

test('exact postgame opt-out: stale or extra owner list rejected; matching declaration only waiver yields nonempty settlement and preserves receipt identity', () => {
  const f = fixture({ weasel: true }); f.act('finish_game'); assert.equal(stored(f.raw()).phase, 'postgame');
  unchanged(f, () => f.act('prepare_settlement', { skipPostgamePlayerIds: [] }));
  unchanged(f, () => f.act('prepare_settlement', { skipPostgamePlayerIds: ['A', 'B'] }));
  f.act('prepare_settlement', { skipPostgamePlayerIds: ['A'] });
  assert.equal(stored(f.raw()).phase, 'settlement'); assert.equal(stored(f.raw()).live.skillResults.length, 8);
  const waived = Object.values(stored(f.raw()).live.obligations).find(row => row.kind === 'review'
    && row.content?.purpose === 'declaration' && row.content.ownerId === 'A' && row.content.stage === 'post');
  assert.equal(waived.state, 'completed'); assert.equal(waived.receipts[0].actorRole, 'judge');
  assert.deepEqual(stored(f.raw()).receipts.executionConfirmations ?? [], []);
});

test('prepare refuses missing skill evidence even when eight placements exist, and a return to postgame revalidates after real correction', () => {
  const f = fixture({ forcePostgame: true }); f.act('finish_game'); f.act('prepare_settlement'); f.act('back_to_results');
  f.act('rank', { rank: 3, playerId: null });
  unchanged(f, () => f.act('prepare_settlement'));
  f.act('rank', { rank: 3, playerId: 'C' }); f.act('prepare_settlement');
  assert.equal(stored(f.raw()).live.skillResults.length, 8);
});


// The physical result conflicts the rules derived for the current game, with their source records.
const conflictsOf = f => stored(f.raw()).live.ruleProjection.lifecycle.physicalConflicts ?? [];

test('physical finish conflict preserves contradictory rank and timing records, exposes details only to the judge, and is correctable', () => {
  const f = fixture({ forcePostgame: true });
  f.act('set_elimination_round', { playerId: 'B', gameRound: 12 });
  f.act('set_elimination_round', { playerId: 'C', gameRound: 20 });
  const conflict = { code: 'elimination_order_disagrees', earlier: { playerId: 'B', rank: 2, gameRound: 12 },
    later: { playerId: 'C', rank: 3, gameRound: 20 } };
  const details = conflictsOf(f);
  assert.deepEqual(details.map(({ registrations, ...value }) => value), [conflict]);
  assert.deepEqual(details[0].registrations.map(({ kind, key, value, source }) => ({ kind, key, value, source })), [
    { kind: 'placement.final', key: { playerId: 'B' }, value: 2, source: 'physicalRankings' },
    { kind: 'eliminationRound', key: { playerId: 'B' }, value: 12, source: 'human' },
    { kind: 'placement.final', key: { playerId: 'C' }, value: 3, source: 'physicalRankings' },
    { kind: 'eliminationRound', key: { playerId: 'C' }, value: 20, source: 'human' },
  ]);
  assert.deepEqual(f.engine.getRoomPage('room', 'judge').display.resultConflicts, [conflict]);
  assert.deepEqual(f.engine.getRoomPage('room', 'player-A').display.resultConflicts, []);
  assert.deepEqual(f.engine.getRoomPage('room').display.resultConflicts, []);
  assert.deepEqual(stored(f.raw()).facts.eliminationRounds, { B: 12, C: 20 });
  unchanged(f, () => f.act('finish_game'));
  f.act('set_elimination_round', { playerId: 'C', gameRound: 12 });
  assert.deepEqual(conflictsOf(f), []);
  f.act('finish_game');
  assert.equal(stored(f.raw()).phase, 'postgame');
});

test('canonical manual facts cannot bypass the physical finish or archive gate', () => {
  const f = fixture({ forcePostgame: true });
  f.act('finish_game');
  f.act('record_rule_fact', { kind: 'eliminationRound', key: { playerId: 'A' },
    value: { gameRound: 14 }, operationId: 'winner-recorded-dead-001' });
  const fact = stored(f.raw()).facts.entries.find(row => row.kind === 'eliminationRound');
  assert.deepEqual(conflictsOf(f).map(({ registrations, ...value }) => value),
    [{ code: 'winner_eliminated', playerId: 'A', rank: 1, gameRound: 14 }]);
  const sources = conflictsOf(f)[0].registrations;
  assert.deepEqual(sources.find(row => row.kind === 'eliminationRound').refs[0].identity, { factId: fact.id, version: fact.version });
  unchanged(f, () => f.act('prepare_settlement'));
  f.act('withdraw_rule_fact', { factId: fact.id, version: fact.version, note: '误录冠军为出局', operationId: 'winner-withdrawal-001' });
  f.act('prepare_settlement');
  f.act('record_rule_fact', { kind: 'eliminationRound', key: { playerId: 'C' },
    value: { gameRound: 21 }, operationId: 'death-after-game-end-001' });
  assert.deepEqual(conflictsOf(f).map(({ registrations, ...value }) => value),
    [{ code: 'elimination_after_terminal', playerId: 'C', rank: 3, gameRound: 21, terminalRound: 20 }]);
  unchanged(f, () => f.act('confirm_settlement'));
  assert.deepEqual(stored(f.raw()).games, []);
});
