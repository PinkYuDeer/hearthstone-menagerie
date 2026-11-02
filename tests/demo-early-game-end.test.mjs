import test from 'node:test';
import assert from 'node:assert/strict';
import { DemoRooms } from '../lib/demo-rooms.mjs';
import { animalRole } from './helpers/settlement-http-fixture.mjs';

function fixture(mode) {
  const rooms = new DemoRooms({ formalCompanionDemo: true, now: () => 100000, random: max => max - 1 });
  const created = rooms.create(), id = created.room.id, token = created.session.token;
  rooms.action(id, token, { type: 'demo_mode', mode });
  const entry = rooms.rooms.get(id);
  for (let index = 0; index < 8; index++) entry.controller.fillSeat(id, token);
  const room = entry.engine.getPrivateRoom(id), ids = room.players.map(player => player.id);
  room.phase = 'playing'; room.current.rulesVersion = '1013'; room.current.skills = [];
  room.current.god = { borrowedRoleId: animalRole('deer'), boundPlayerId: null, effectStartRound: 9 };
  room.current.rankings = ids;
  room.current.eliminationRounds = Object.fromEntries(ids.slice(1).map(playerId => [playerId, 5]));
  entry.paused = true; entry.snapshotKey = null;
  if (mode === 'test') entry.observer.view = 'judge';
  const snapshot = () => rooms.snapshot(entry);
  const act = fields => rooms.action(id, token, { revision: room.revision, ...fields });
  const payload = () => ({ type: 'review_early_game_end', ...snapshot().formalCompanion.earlyGameEndConfirmation,
    decision: 'confirm', confirmedComplete: true, note: '模拟逐人核对八人名次与第5回合终局' });
  return { rooms, room, ids, entry, snapshot, act, payload };
}

test('judge tutorial and test judge confirm/withdraw the production early-end validator in independent teaching state', t => {
  for (const mode of ['judge', 'test']) {
    const g = fixture(mode); t.after(() => g.rooms.close());
    const before = structuredClone(g.entry.engine.serialize()), initial = g.payload();
    delete initial.simulated; delete initial.confirmed;
    assert.equal(g.snapshot().formalCompanion.earlyGameEndConfirmation.confirmed, false);
    g.act(initial);
    assert.equal(g.snapshot().formalCompanion.earlyGameEndConfirmation.confirmed, true);
    assert.deepEqual(g.entry.engine.serialize(), before, 'practice cannot change canonical outcomes, scores, identities or assets');
    g.act({ ...initial, decision: 'withdraw' });
    assert.equal(g.snapshot().formalCompanion.earlyGameEndConfirmation.confirmed, false);
    assert.throws(() => g.act(initial), error => error.status === 409);
  }
});

test('early-end demo enforces current judge, complete finite end and current evidence without changing its engine on rejection', t => {
  for (const mode of ['player', 'auto', 'test']) {
    const g = fixture(mode); t.after(() => g.rooms.close());
    const row = g.snapshot().formalCompanion.earlyGameEndConfirmation;
    if (mode === 'player') assert.equal(row, null);
    if (mode === 'test') { g.entry.observer.view = g.ids[0]; g.entry.snapshotKey = null; }
    const before = structuredClone(g.entry.engine.serialize());
    assert.throws(() => g.act({ type: 'review_early_game_end', gameRound: 5, evidenceDigest: row?.evidenceDigest,
      decision: 'confirm', confirmedComplete: true, note: '无权限模拟确认' }), error => error.status === 403);
    assert.deepEqual(g.entry.engine.serialize(), before);
  }
  const g = fixture('judge'); t.after(() => g.rooms.close());
  const payload = g.payload(); delete payload.simulated; delete payload.confirmed;
  assert.throws(() => g.act({ ...payload, confirmedComplete: false }), error => error.status === 400);
  assert.throws(() => g.act({ ...payload, evidenceDigest: 'old' }), error => error.status === 409);
  g.room.current.eliminationRounds[g.ids[2]] = 6; g.entry.snapshotKey = null;
  assert.equal(g.snapshot().formalCompanion.earlyGameEndConfirmation, null, 'a death later than the runner-up contradicts the claimed end');
  assert.throws(() => g.act(payload), error => error.status === 409);
});
