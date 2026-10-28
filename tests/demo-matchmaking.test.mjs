import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { DemoRooms } from '../lib/demo-rooms.mjs';
const runtime = {};
runInNewContext(readFileSync(new URL('../dist/js/formal-companion.js', import.meta.url), 'utf8'), runtime);
const progress = runtime.ZooFormalCompanion.matchmakingProgress;

test('all four actual demo perspectives use the production matchmaking control, then yield to hero candidates', () => {
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    let clock = 100000;
    const demos = new DemoRooms({ formalCompanionDemo: true, now: () => clock, random: max => Math.max(0, max - 1) });
    try {
      const created = demos.create({ accountId: 'demo-account' }), entry = demos.rooms.get(created.room.id);
      demos.action(entry.roomId, entry.session.token, { type: 'demo_mode', mode }, 'demo-account');
      for (let count = 0; count < 8; count++) entry.controller.fillSeat(entry.roomId, entry.session.token);
      const room = entry.engine.getPrivateRoom(entry.roomId);
      room.phase = 'pregame'; room.current.picks = Object.fromEntries(room.players.map(player => [player.id, 5]));
      room.god.automatic = true;
      entry.engine.action(room.id, entry.session.token, { type: 'start_game', revision: room.revision });
      for (const [offset, label] of [[0, '匹配中'], [1200, '正在连接对局'], [2400, '等待英雄选择']]) {
        clock = 100000 + offset;
        const snapshot = demos.snapshot(entry);
        assert.equal(progress(snapshot)?.label, label, `${mode}/${label}`);
        assert.deepEqual(snapshot.formalCompanion.selectionPreviews.players, []);
        assert.deepEqual(snapshot.formalCompanion.rosterStatus.players, []);
      }
      clock = 103600;
      const heroes = demos.snapshot(entry);
      assert.equal(progress(heroes), null);
      assert.ok(heroes.formalCompanion.selectionPreviews.players.length > 0);
      assert.deepEqual([...new Set(heroes.formalCompanion.selectionPreviews.players.map(player => player.category))], ['hero_selection', 'hero_power']);
      clock = 114600; assert.equal(progress(demos.snapshot(entry)), null);
      assert.ok(demos.snapshot(entry).formalCompanion.selectionPreviews.players.some(player => player.category === 'trinket'));
      assert.equal(heroes.formalCompanion.simulated, true);
    } finally { demos.close(); }
  }
});

test('production matchmaking rejects other room/round, completed rankings and real hero/round observations', () => {
  const room = { id: 'r', roundNumber: 1, phase: 'playing', current: { rankings: [] }, formalCompanion: {
    matchmaking: { stage: 'matching', roomId: 'r', roundNumber: 1 } } };
  assert.equal(progress(room).label, '匹配中');
  for (const change of [r => r.formalCompanion.matchmaking.roomId = 'other', r => r.formalCompanion.matchmaking.roundNumber++,
    r => r.current.rankings.push('player'), r => r.phase = 'postgame',
    r => r.formalCompanion.rosterStatus = { gameRound: 1 },
    r => r.formalCompanion.selectionPreviews = { players: [{ category: 'hero_selection' }] }]) {
    const next = structuredClone(room); change(next); assert.equal(progress(next), null);
  }
});
