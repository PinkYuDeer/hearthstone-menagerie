import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { legacyIdFor } from '#server/engine/rules/ruleset.mjs';

const at = '2026-11-08T20:00:00.000Z';
function game({ plannedRounds = 1 } = {}) {
  const draws = ['mouse', 'deer', 'weasel', 'cat', 'rabbit', 'fox', 'peacock', 'viper', 'owl', 'goshawk', 'spider', 'flamingo', 'monkey'];
  let counter = 0, calls = 0;
  const options = { now: () => at, id: () => `settlement-test-${++counter}`, randomInt: max => max - 1, joinCodeRandomInt: max => max - 1,
    allowedAnimalRoleIds: draws.map(key => legacyIdFor(key)),
    derive(set, input) { calls++; return deriveScores(set, input); } };
  const engine = new RoomEngine({}, options), judge = engine.createSession({ name: 'SettlementJudge#1', role: 'judge' });
  const roomId = engine.createRoom(judge.token, { title: 'Synthetic public settlement flow', plannedRounds,
    settings: { pregameConfirmationVersion: 1, postgameConfirmationVersion: 1 } }).id;
  const players = [];
  const raw = () => engine.getPrivateRoom(roomId);
  const act = (type, payload = {}, session = judge) => engine.action(roomId, session.token, { type, revision: raw().revision, ...payload });
  for (let seat = 1; seat <= 8; seat++) {
    const session = engine.createSession({ name: `SettlementPlayer${seat}#1`, role: 'player' }); players.push(session); act('join', { seat }, session);
  }
  act('draw'); act('advance'); act('choose_god_role', { roleId: legacyIdFor('monkey') });
  const ids = raw().players.map(player => player.id);
  const waivedPre = raw().current.preparation.waitingIds;
  act('start_game', { skipPregamePlayerIds: waivedPre });
  act('bind_god', { gameRound: 8, rankings: ids });
  for (const [index, playerId] of ids.entries()) act('rank', { rank: index + 1, playerId });
  for (const playerId of ids.slice(1)) act('set_elimination_round', { playerId, gameRound: 20 });
  act('record_rule_fact', { kind: 'game.terminal', key: { kind: 'rules' }, value: { gameRound: 20 }, operationId: 'settlement-terminal-operation-01' });
  const settle = () => {
    act('finish_game');
    if (raw().phase === 'postgame') act('prepare_settlement', { skipPostgamePlayerIds: raw().current.postgamePreparation.waitingIds });
    assert.equal(raw().phase, 'settlement');
  };
  return { engine, options, judge, players, ids, roomId, raw, act, settle, calls: () => calls };
}

test('real public finish and preparation → confirmation freezes eight results and the God result with at most two derivations', () => {
  const f = game(); f.settle(); const previous = f.raw(), results = previous.current.skillResults, god = previous.current.godResult, count = f.calls();
  f.act('confirm_settlement', { operationId: 'settlement-confirm-operation-0001' });
  const current = f.raw(); assert.equal(current.phase, 'finished'); assert.equal(current.rounds.length, 1);
  assert.deepEqual(current.rounds[0].results, results); assert.deepEqual(current.rounds[0].godResult, god);
  assert.deepEqual(current.rounds[0].physicalRankings, previous.current.physicalRankings);
  assert.equal(current.rounds[0].confirmedAt, at); assert.ok(f.calls() - count <= 2);
  assert.equal(current.rounds[0].results.length, 8);
  assert.equal(current.totals[f.ids[0]], results.find(row => row.playerId === f.ids[0]).finalScore);
  assert.equal(current.totals[god.playerId], god.finalScore); assert.ok(current.winnerIds.length > 0);
  const archive = JSON.stringify(current.rounds), snapshot = f.engine.serialize();
  f.engine.getRoom(f.roomId, f.judge.token); f.engine.getRoom(f.roomId); assert.deepEqual(f.engine.serialize(), snapshot);
  f.engine.restore(snapshot); assert.equal(JSON.stringify(f.raw().rounds), archive);
  assert.deepEqual(f.raw().rounds[0].results, results); assert.deepEqual(f.raw().rounds[0].godResult, god);
});

test('confirmation before the planned last round resets only live inputs and enters the real next draft; prior archive stays byte-identical', () => {
  const f = game({ plannedRounds: 2 }); f.settle(); f.act('confirm_settlement');
  assert.equal(f.raw().phase, 'ban'); assert.equal(f.raw().roundNumber, 2); assert.equal(f.raw().rounds.length, 1);
  const archive = JSON.stringify(f.raw().rounds);
  assert.deepEqual(f.raw().current.skills, []); assert.deepEqual(f.raw().current.ruleFacts ?? [], []);
  assert.deepEqual(f.raw().current.picks, {}); assert.equal(f.raw().current.god.manualBinding, null);
  assert.equal(Object.keys(f.raw().current.obligationRecords ?? {}).length, 0);
  const playerId = f.raw().current.draftTurnId;
  assert.ok(playerId && f.ids.includes(playerId));
  assert.throws(() => f.act('pick', { playerId, roleId: legacyIdFor('mouse') }), { status: 409 });
  assert.equal(JSON.stringify(f.raw().rounds), archive);
  const state = f.engine.serialize(); f.engine.restore(state); assert.equal(JSON.stringify(f.raw().rounds), archive);
});

test('non-judge, client-forged result fields and changed facts cannot bypass the settlement commit gate or mutate archives', () => {
  const f = game(); f.settle(); const state = f.engine.serialize(), count = f.calls();
  assert.throws(() => f.act('confirm_settlement', {}, f.players[0]), { status: 403 });
  assert.throws(() => f.act('confirm_settlement', { results: [], force: true }), { status: 400 });
  assert.deepEqual(f.engine.serialize(), state); assert.equal(f.calls(), count);
  f.act('rank', { rank: 2, playerId: null });
  const missing = f.engine.serialize(); assert.throws(() => f.act('confirm_settlement'), { status: 409 });
  assert.deepEqual(f.engine.serialize(), missing); assert.deepEqual(f.raw().rounds, []);
});

test('the same authenticated confirmation operation replays without another archive or any derivation', () => {
  const f = game(); f.settle();
  f.act('confirm_settlement', { operationId: 'settlement-once-operation-00001' });
  const state = f.engine.serialize(), count = f.calls();
  f.act('confirm_settlement', { operationId: 'settlement-once-operation-00001' });
  assert.deepEqual(f.engine.serialize(), state); assert.equal(f.calls(), count); assert.equal(f.raw().rounds.length, 1);
  assert.throws(() => f.act('rank', { rank: 1, playerId: null }), { status: 409 });
  assert.deepEqual(f.engine.serialize(), state);
});
