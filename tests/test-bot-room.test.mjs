import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../lib/tournament.mjs';
import { bindTestBotsFromObservedTags, observedTagsFromIngestStatus, startJudgeTestBots, vacantTestBots } from '../lib/test-bot-room.mjs';

function fixture({ enabled = true } = {}) {
  const engine = new TournamentEngine({}, { betaTestRoomsEnabled: enabled, godWorkflowVersion: 1 });
  const judge = engine.createSession({ role: 'judge', name: '裁判#9000' });
  const human = engine.createSession({ role: 'player', name: '真人#1001' });
  const id = engine.createRoom(judge.token, { title: '人机补位' }).id;
  engine.action(id, human.token, { type: 'join', seat: 1, revision: engine.getPrivateRoom(id).revision });
  return { engine, judge, human, id, get room() { return engine.getPrivateRoom(id); } };
}

test('a room judge fills every empty lobby seat with bots in one step', () => {
  const f = fixture();
  const result = startJudgeTestBots(f.engine, f.id, f.judge);
  assert.equal(result.playerIds.length, 7);
  assert.deepEqual(f.room.betaTest, { enabled: true, started: true, fullCompanionTest: true, requiredCompanions: 8 });
  assert.deepEqual(f.room.players.filter(p => p.testBot).map(p => p.name), Array.from({ length: 7 }, (_, i) => `人机${i + 1}`));
  assert.equal(f.room.players.find(p => p.seat === 1).name, '真人#1001');
  assert.equal(startJudgeTestBots(f.engine, f.id, f.judge).changed, false);
});

test('only a room judge on an enabled site can fill bots, and only in the lobby', () => {
  const f = fixture(), outsider = f.engine.createSession({ role: 'judge', name: '别的裁判#9001' });
  assert.throws(() => startJudgeTestBots(f.engine, f.id, f.human), e => e.status === 403);
  assert.throws(() => startJudgeTestBots(f.engine, f.id, outsider), e => e.status === 403);
  f.room.phase = 'draw';
  assert.throws(() => startJudgeTestBots(f.engine, f.id, f.judge), e => e.status === 409);
  const disabled = fixture({ enabled: false });
  assert.throws(() => startJudgeTestBots(disabled.engine, disabled.id, disabled.judge), e => e.status === 403);
  assert.equal(disabled.room.players.length, 1);
});

test('bots take the lobby BattleTags a seated human companion observed, only for that game', () => {
  const f = fixture(); startJudgeTestBots(f.engine, f.id, f.judge);
  const others = ['乙#2002', '甲#2001', '丙#2003', '丁#2004', '戊#2005', '己#2006', '庚#2007'];
  bindTestBotsFromObservedTags(f.room, others); // a roster without the seated human is another game
  assert.ok(f.room.players.filter(p => p.testBot).every(p => p.name.startsWith('人机')));
  assert.equal(vacantTestBots(f.room).length, 7);
  assert.equal(bindTestBotsFromObservedTags(f.room, ['真人#1001', '乙#2002', '甲#2001']), true);
  assert.deepEqual(f.room.players.filter(p => p.testBot).sort((a, b) => a.seat - b.seat).map(p => p.name).slice(0, 2), ['乙#2002', '甲#2001'].sort());
  assert.equal(vacantTestBots(f.room).length, 5);
  assert.equal(bindTestBotsFromObservedTags(f.room, ['真人#1001', ...others]), true);
  assert.equal(vacantTestBots(f.room).length, 0);
  assert.equal(new Set(f.room.players.map(p => p.name)).size, 8);
  assert.equal(bindTestBotsFromObservedTags(f.room, ['真人#1001', ...others]), false);
});

test('only in-room primary sources of seated humans supply observed BattleTags', () => {
  const f = fixture(); startJudgeTestBots(f.engine, f.id, f.judge);
  const humanId = f.room.players.find(p => p.seat === 1).id, botId = f.room.players.find(p => p.testBot).id;
  const tags = observedTagsFromIngestStatus(f.room, { sources: [
    { classification: 'player_primary', perspectiveOwner: humanId, observedTags: ['真人#1001', '甲#2001'] },
    { classification: 'spectator_corroboration', perspectiveOwner: humanId, observedTags: ['伪#3001'] },
    { classification: 'player_primary', perspectiveOwner: botId, observedTags: ['伪#3002'] },
  ] });
  assert.deepEqual(tags, ['真人#1001', '甲#2001']);
});
