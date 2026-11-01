import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';

function fixture(picks, phase = 'pregame') {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ name: '裁判', role: 'judge' });
  const players = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `选手${index + 1}`, role: 'player' }));
  const roomId = engine.createRoom(judge.token, { title: '技能流程', settings: { pregameConfirmationVersion: 0 } }).id;
  const action = (actor, type, payload = {}) => {
    const room = engine.getPrivateRoom(roomId);
    return engine.action(roomId, actor.token, { type, ...payload, revision: room.revision });
  };
  players.forEach((player, index) => action(player, 'join', { seat: index + 1 }));
  const room = engine.getPrivateRoom(roomId);
  room.phase = phase;
  room.current.picks = Object.fromEntries(room.players.map((player, index) => [player.id, picks[index]]));
  room.current.god.borrowedRoleId = null;
  return { engine, roomId, judge, players, action, get room() { return engine.getPrivateRoom(roomId); } };
}

test('pangolin is auto-declared on entry and notifies every player without judge approval', () => {
  const game = fixture([15, 11, 20, 21, 1, 2, 6, 8]);
  // Any successful pregame judge action runs the entry auto-registration hook.
  game.action(game.judge, 'rename_room', { title: '技能流程已确认' });
  const request = game.room.current.skills.find(skill => skill.roleId === 15);
  assert.equal(request.automaticReason, 'entry_execution');
  assert.equal(request.status, 'approved');
  assert.equal(request.autoAccepted, true);
  assert.equal(request.collaboration.mode, 'two_step');
  assert.equal(request.collaboration.playerIds.length, 6, '熊免疫，不接收穿山甲限制通知');
});

test('lion execution freezes the current last-place target while awaiting judge completion', () => {
  const game = fixture([1, 11, 20, 21, 2, 8, 6, 7], 'playing');
  const targetId = game.room.players[5].id;
  game.action(game.players[0], 'request_skill', { payload: { gameRound: 10 } });
  const requestId = game.room.current.skills.at(-1).id;
  game.action(game.judge, 'acknowledge_skill', { requestId });
  const ordered = game.room.players.filter(player => player.id !== targetId).concat(game.room.players.find(player => player.id === targetId));
  game.action(game.judge, 'record_lion_survivor_board', { requestId, gameRound: 11,
    players: ordered.map((player, index) => ({ playerId: player.id, place: index + 1, health: 20 })),
    confirmed: true, note: '已核对第11轮招募开始完整八人真实榜' });
  game.action(game.players[5], 'acknowledge_skill_collaboration', { requestId });
  assert.throws(
    () => game.action(game.players[5], 'request_skill', { payload: { effectiveRound: 2 } }),
    error => error.status === 409 && /狮子已发动裁决/.test(error.message),
  );
});
