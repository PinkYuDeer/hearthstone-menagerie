import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { confirmEntryNotices } from '../helpers/unit-flow-entry-notices.mjs';

function setup() {
  const engine = new TournamentEngine({}, { randomInt: () => 0, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ name: '主裁判', role: 'judge' });
  const players = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `选手${index + 1}`, role: 'player' }));
  let room = engine.createRoom(judge.token, { title: '快捷结算测试', plannedRounds: 2 });
  const act = (actor, type, payload = {}) => {
    room = engine.action(room.id, actor.token, { type, revision: room.revision, ...payload });
    return room;
  };
  for (const [index, player] of players.entries()) act(player, 'join', { seat: index + 1 });
  act(judge, 'begin_ban');
  for (const [index, playerId] of room.current.banOrder.entries()) act(judge, 'ban', { playerId, roles: [index + 1] });
  act(judge, 'advance');
  act(judge, 'draw');
  act(judge, 'advance');
  act(judge, 'choose_god_role', { roleId: 19 });
  room = confirmEntryNotices(engine, room.id, judge);
  act(judge, 'start_game');
  act(judge, 'bind_god', { gameRound: 8, alivePlayerIds: room.players.map((player) => player.id) });
  for (const [index, player] of room.players.entries()) act(judge, 'rank', { rank: index + 1, playerId: player.id });
  return { engine, judge, players, act, get room() { return room; } };
}

test('judge can end the active round from the room header and restart overtime from settlement', () => {
  const game = setup();
  assert.throws(() => game.act(game.players[0], 'settle_match'), (error) => error.status === 403);

  game.act(game.judge, 'settle_match');
  assert.equal(game.room.phase, 'settlement');
  assert.equal(game.room.rounds.length, 0, 'shortcut enters settlement without silently committing a round');

  game.act(game.judge, 'add_overtime');
  assert.equal(game.room.phase, 'ban');
  assert.equal(game.room.rounds.length, 1, 'restarting overtime commits the settlement currently on screen');
  assert.equal(game.room.roundNumber, 2);
  assert.equal(game.room.plannedRounds, 3);
});

test('shortcut refuses to settle before all final placements are recorded', () => {
  const game = setup();
  // Remove the last placement registered by setup, preserving the other seven.
  game.act(game.judge, 'rank', { rank: 8, playerId: game.room.players[7].id });
  const before = structuredClone(game.room);
  // rank() above is an idempotent registration; clear it through a fresh
  // serialized engine so this test exercises the backend guard directly.
  const state = game.engine.serialize();
  state.rooms[game.room.id].current.rankings[7] = null;
  const restored = new TournamentEngine(state, { randomInt: () => 0, draftWorkflowVersion: 2 });
  const judge = restored.createSession({ name: game.judge.name, role: 'judge' });
  const room = restored.getRoom(game.room.id);
  assert.throws(() => restored.action(room.id, judge.token, { type: 'settle_match', revision: room.revision }), (error) => error.status === 409);
  assert.deepEqual(restored.getRoom(room.id).current.rankings, state.rooms[room.id].current.rankings);
  assert.equal(before.rounds.length, 0);
});
