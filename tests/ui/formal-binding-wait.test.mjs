import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const runtime = {};
runInNewContext(readFileSync(new URL('../../dist/js/formal-companion.js', import.meta.url), 'utf8'), runtime);
const { playerConnectionMarkup, matchmakingProgress } = runtime.ZooFormalCompanion;
const fixture = () => ({ id: 'room', phase: 'playing', roundNumber: 1, current: { rankings: [] },
  players: [{ id: 'p1', seat: 1 }], formalCompanion: { enabled: true,
    connections: [{ playerId: 'p1', verified: true, connected: true, bindingReason: 'another_game_in_round' }],
    matchmaking: { stage: 'waiting_hero_selection', roomId: 'room', roundNumber: 1 } } });

test('formal room and four demo perspectives use the same bounded binding wait presentation', () => {
  const original = fixture();
  for (const mode of [null, 'player', 'judge', 'auto', 'test']) {
    const room = structuredClone(original);
    if (mode) room.demo = { mode };
    assert.match(playerConnectionMarkup(room, room.players[0]), /采集等待衔接/);
    assert.doesNotMatch(playerConnectionMarkup(room, room.players[0]), /伴侣已接入/);
    assert.equal(matchmakingProgress(room).label, '当前对局采集受阻');
  }
  assert.equal(original.demo, undefined);
});

test('a resolved or expired wait yields to actual matchmaking, and unknown reason text is never rendered', () => {
  const room = fixture(), connection = room.formalCompanion.connections[0];
  connection.bindingReason = '<script>unknown</script>';
  assert.doesNotMatch(playerConnectionMarkup(room, room.players[0]), /script|unknown/);
  assert.equal(matchmakingProgress(room).label, '等待英雄选择');
  connection.bindingReason = 'different_game_in_round';
  connection.connected = false;
  assert.equal(matchmakingProgress(room).label, '等待英雄选择');
  connection.connected = true;
  delete connection.bindingReason;
  assert.match(playerConnectionMarkup(room, room.players[0]), /伴侣已接入/);
  room.phase = 'finished';
  connection.bindingReason = 'another_game_in_round';
  assert.equal(matchmakingProgress(room), null);
});

test('only a judge in a real full-companion test can prepare the next test; tutorial and demo modes share status controls without resetting real games', () => {
  const room = fixture(); room.betaTest = { enabled: true, fullCompanionTest: true };
  const markup = viewer => runtime.ZooFormalCompanion.betaTestRoomMarkup(room, viewer);
  assert.match(markup({ isJudge: true }), /data-action="restart-beta-game"/);
  assert.doesNotMatch(markup({ playerId: 'p1' }), /restart-beta-game/);
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    room.demo = { mode };
    assert.doesNotMatch(markup({ isJudge: true }), /restart-beta-game/);
    assert.equal(matchmakingProgress(room).label, '当前对局采集受阻');
  }
  delete room.demo; room.phase = 'finished';
  assert.doesNotMatch(markup({ isJudge: true }), /restart-beta-game/);
});
