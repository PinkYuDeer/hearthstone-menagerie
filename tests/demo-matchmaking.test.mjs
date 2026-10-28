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
      for (const [offset, label] of [[0, '匹配中'], [1200, '连接中'], [2400, '连接中']]) {
        clock = 100000 + offset;
        const snapshot = demos.snapshot(entry);
        assert.equal(progress(snapshot)?.label, label, `${mode}/${label}`);
        assert.deepEqual(snapshot.formalCompanion.selectionPreviews.players, []);
        assert.deepEqual(snapshot.formalCompanion.rosterStatus.players, []);
      }
      clock = 103600;
      const heroes = demos.snapshot(entry);
      assert.equal(progress(heroes)?.label, '选择英雄', `${mode}/选择英雄`);
      assert.ok(heroes.formalCompanion.selectionPreviews.players.length > 0);
      assert.deepEqual([...new Set(heroes.formalCompanion.selectionPreviews.players.map(player => player.category))], ['hero_selection', 'hero_power']);
      clock = 114600; assert.equal(progress(demos.snapshot(entry))?.label, '等待对局完成', `${mode}/等待对局完成`);
      assert.ok(demos.snapshot(entry).formalCompanion.selectionPreviews.players.some(player => player.category === 'trinket'));
      assert.equal(heroes.formalCompanion.simulated, true);
    } finally { demos.close(); }
  }
});

test('live stage drives waiting → matching → connecting → hero selection → in game, then yields to registration', () => {
  const room = stage => ({ id: 'r', roundNumber: 1, phase: 'playing', current: { rankings: [] }, formalCompanion: { liveStage: stage } });
  for (const [stage, label] of [['waiting_start', '等待房间开始'], ['matching', '匹配中'], ['connecting', '连接中'], ['hero_selection', '选择英雄']])
    assert.equal(progress(room({ stage, since: '2026-10-28T00:00:00Z' })).label, label);
  const inGame = room({ stage: 'in_game', gameRound: 7, since: '2026-10-28T00:00:00Z' });
  inGame.current.rankings = [null, null, null, null, null, null, 'p3', 'p6'];
  const running = progress(inGame);
  assert.equal(running.label, '等待对局完成'); assert.equal(running.count, 2); assert.equal(running.total, 8); assert.match(running.help, /第 7 回合/);
  assert.equal(progress(room({ stage: 'game_over', since: '2026-10-28T00:00:00Z' })), null, 'a finished game returns to placement registration');
  inGame.current.rankings = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'];
  assert.equal(progress(inGame), null, 'complete placements return to the judge confirmation');
  const pregame = room({ stage: 'matching' }); pregame.phase = 'pregame';
  assert.equal(progress(pregame), null, 'pregame keeps its own progress; legacy matchmaking needs its own signal');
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
