import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';

function fixture() {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '小数裁判#1001', role: 'judge' });
  const players = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `小数选手${i + 1}#2001`, role: 'player' }));
  const { id } = engine.createRoom(judge.token, { title: '小数修正', plannedRounds: 1 });
  const act = (actor, type, payload = {}) => engine.action(id, actor.token, { type, revision: engine.getPrivateRoom(id).revision, ...payload });
  players.forEach((actor, i) => act(actor, 'join', { seat: i + 1 }));
  const room = engine.getPrivateRoom(id), ids = room.players.map(p => p.id);
  room.phase = 'settlement';
  room.current.rankings = [...ids];
  room.current.picks = Object.fromEntries(ids.map(playerId => [playerId, 1]));
  Object.assign(room.current.god, { borrowedRoleId: 3, boundPlayerId: ids[0], boundAtGameRound: 8, bindingSource: 'manual' });
  return { engine, judge, players, ids, act, get room() { return engine.getPrivateRoom(id); } };
}

test('positive and negative fractional corrections survive settlement, totals and saved room reload', () => {
  const g = fixture();
  g.act(g.judge, 'adjust', { playerId: g.ids[0], value: 1.5, note: '半分修正' });
  g.act(g.judge, 'adjust', { playerId: g.ids[1], value: -0.125, note: '小数扣分' });
  g.act(g.judge, 'adjust', { playerId: g.ids[2], value: 0.25, note: '四分之一分' });
  const preview = g.engine.results(g.room);
  assert.equal(preview[0].adjustment, 1.5);
  assert.equal(preview[0].finalScore, 10.5);
  assert.equal(preview[1].adjustment, -0.125);
  assert.equal(preview[1].finalScore, 6.875);
  assert.equal(preview[2].finalScore, 6.25);
  assert.equal(g.room.current.godResult.finalScore, 10.5, 'God inherits the bound player’s decimal correction');
  g.act(g.judge, 'confirm_settlement');
  assert.equal(g.room.phase, 'finished');
  assert.equal(g.room.rounds[0].results[0].adjustment, 1.5);
  assert.equal(g.room.rounds[0].results[1].adjustment, -0.125);
  assert.equal(g.room.totals[g.ids[0]], 10.5);
  assert.equal(g.room.totals[g.ids[1]], 6.875);
  assert.equal(g.room.totals[g.room.god.id], 10.5);
  const restored = new TournamentEngine(JSON.parse(JSON.stringify(g.engine.serialize())));
  assert.deepEqual(restored.getPrivateRoom(g.room.id).rounds[0].results, g.room.rounds[0].results);
  assert.deepEqual(restored.getPrivateRoom(g.room.id).totals, g.room.totals);
});

test('decimal corrections retain numeric and permission validation without mutating rejected requests', () => {
  const g = fixture();
  const outsider = g.engine.createSession({ name: '房外裁判#1001', role: 'judge' });
  for (const value of [NaN, Infinity, -Infinity, '1.5', '', null, true, {}, [], Number.MAX_SAFE_INTEGER + 1, -(Number.MAX_SAFE_INTEGER + 1)]) {
    const before = g.engine.serialize();
    assert.throws(() => g.act(g.judge, 'adjust', { playerId: g.ids[0], value }), /有效数字|安全数值/);
    assert.deepEqual(g.engine.serialize(), before);
  }
  for (const actor of [g.players[0], outsider]) {
    const before = g.engine.serialize();
    assert.throws(() => g.act(actor, 'adjust', { playerId: g.ids[0], value: 1.5 }), error => error.status === 403);
    assert.deepEqual(g.engine.serialize(), before);
  }
  g.act(g.judge, 'adjust', { playerId: g.ids[0], value: 0 });
  assert.equal(g.room.current.adjustments[g.ids[0]], 0);
});
