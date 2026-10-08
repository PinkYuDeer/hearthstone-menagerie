import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { calcSettlement, roleForSkill } from '../../lib/skills.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';

function game({ roles = [2, 7, 3, 4, 8, 9, 10, 11], borrowedRole, copy = false } = {}) {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '自动庇护裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `庇护选手${index + 1}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '自动庇护', plannedRounds: 1 }).id;
  const raw = () => engine.getPrivateRoom(id);
  const action = (actor, type, payload = {}) => engine.action(id, actor.token, { type, ...payload, revision: raw().revision });
  actors.forEach((actor, index) => action(actor, 'join', { seat: index + 1 }));
  const ids = raw().players.map(player => player.id);
  raw().phase = 'pregame';
  raw().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, roles[index]]));
  if (borrowedRole) action(judge, 'choose_god_role', { roleId: borrowedRole });
  if (copy) action(actors[1], 'request_skill', { payload: { mode: 'copy', targetId: ids[0] } });
  const start = () => action(judge, 'start_game', { skipPregamePlayerIds: pregamePreparation(raw()).waitingIds });
  const rankings = () => [...ids.slice(1), ids[0]].forEach((playerId, index) => action(judge, 'rank', { rank: index + 1, playerId }));
  const elephant = (index = 0, god = false) => raw().current.skills.find(skill => skill.status === 'approved' && skill.kind !== 'copy' && roleForSkill(raw(), skill) === 2 && (god ? skill.actorType === 'god' : skill.actorType !== 'god' && skill.playerId === ids[index]));
  return { engine, judge, actors, ids, action, start, rankings, elephant, get room() { return raw(); } };
}

test('player and judge elimination registrations, undo, reordering and restart all derive the same single passive', () => {
  const g = game(); g.start();
  const passiveId = g.elephant().id;
  g.action(g.actors[0], 'record_elimination', { playerId: g.ids[0] });
  assert.equal(g.elephant().payload.rank, 8);
  g.action(g.judge, 'set_elimination_round', { playerId: g.ids[0], gameRound: 10 });
  g.action(g.actors[0], 'undo_elimination', { playerId: g.ids[0] });
  assert.equal(g.elephant().payload.rank, undefined); assert.equal(g.elephant().payload.gameRound, undefined);
  g.action(g.judge, 'record_elimination', { playerId: g.ids[0] });
  for (const playerId of g.ids.slice(1, 7)) g.action(g.judge, 'record_elimination', { playerId });
  g.action(g.judge, 'move_elimination', { playerId: g.ids[0], rank: 3 });
  assert.equal(g.elephant().payload.rank, undefined);
  assert.equal(calcSettlement(g.room).results.find(result => result.playerId === g.ids[0]).skillScore, 0);
  g.action(g.judge, 'move_elimination', { playerId: g.ids[0], rank: 8 });
  assert.equal(g.elephant().id, passiveId); assert.equal(g.elephant().payload.rank, 8);
  g.action(g.judge, 'finish_game');
  assert.equal(g.room.phase, 'settlement'); assert.equal(g.room.current.postgameSkipped, true);
  assert.equal(g.room.current.skillResults.find(result => result.playerId === g.ids[0]).finalScore, 3);
  const restored = new TournamentEngine(g.engine.serialize());
  assert.equal(restored.getPrivateRoom(g.room.id).current.skills.filter(skill => skill.playerId === g.ids[0]).length, 1);
  assert.equal(restored.getRoom(g.room.id).current.skillResults.find(result => result.playerId === g.ids[0]).finalScore, 3);
});

test('parrot copying elephant skips a second application and the empty postgame stage', () => {
  const g = game({ copy: true });
  assert.equal(g.elephant(1).status, 'approved');
  g.start(); g.rankings();
  g.action(g.judge, 'finish_game');
  assert.equal(g.room.phase, 'settlement');
  assert.equal(g.room.current.skills.filter(skill => skill.playerId === g.ids[1] && skill.kind === 'use').length, 1);
  assert.equal(g.room.current.skillResults.find(result => result.playerId === g.ids[0]).skillScore, 2);
});

test('God elephant needs only factual elimination timing, never a skill confirmation, and cleared timing blocks settlement', () => {
  const g = game({ roles: [1, 7, 3, 4, 8, 9, 10, 11], borrowedRole: 2 });
  g.start(); g.action(g.judge, 'bind_god', { gameRound: 8, playerId: g.ids[0] });
  const id = g.elephant(0, true).id;
  g.rankings();
  g.action(g.judge, 'set_elimination_round', { playerId: g.ids[2], gameRound: 12 });
  assert.throws(() => g.action(g.judge, 'finish_game'), /实际淘汰回合/);
  g.action(g.judge, 'set_elimination_round', { playerId: g.ids[0], gameRound: 8 });
  assert.equal(g.elephant(0, true).effectStatus, 'ineffective');
  g.action(g.judge, 'set_elimination_round', { playerId: g.ids[0], gameRound: null });
  assert.equal(g.elephant(0, true).payload.gameRound, undefined);
  assert.throws(() => g.action(g.judge, 'finish_game'), /实际淘汰回合/);
  g.action(g.judge, 'set_elimination_round', { playerId: g.ids[0], gameRound: 9 });
  assert.equal(g.elephant(0, true).id, id);
  g.action(g.judge, 'finish_game');
  assert.equal(g.room.phase, 'settlement');
  assert.equal(g.room.current.skillResults.find(result => result.playerId === g.ids[0]).skillScore, 2);
  assert.equal(g.room.current.godResult.finalScore, 3);
});
