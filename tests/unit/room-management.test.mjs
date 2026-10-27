import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { confirmEntryNotices } from '../helpers/unit-flow-entry-notices.mjs';

function event(autoConfirmScoreSkills = true) {
  const engine = new TournamentEngine({}, { randomInt: () => 0, draftWorkflowVersion: 2, autoConfirmScoreSkills });
  const creator = engine.createSession({ name: '主裁判', role: 'judge' });
  const helper = engine.createSession({ name: '辅助裁判', role: 'judge' });
  const outsider = engine.createSession({ name: '未入场裁判', role: 'judge' });
  const players = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `选手${index + 1}`, role: 'player' }));
  let room = engine.createRoom(creator.token, { title: '共生裁判房', plannedRounds: 2 });
  const act = (actor, type, payload = {}) => {
    const result = engine.action(room.id, actor.token, { type, revision: room.revision, ...payload });
    if (!result.deleted) room = result;
    return result;
  };
  const reject = (actor, type, payload, status) => {
    const before = engine.serialize();
    assert.throws(() => act(actor, type, payload), (error) => error.status === status);
    assert.deepEqual(engine.serialize(), before);
  };
  return { engine, creator, helper, outsider, players, act, reject, get room() { return room; } };
}

function start(g, declare = () => {}) {
  for (const [index, player] of g.players.entries()) g.act(player, 'join', { seat: index + 1 });
  g.act(g.creator, 'begin_ban');
  for (const [index, playerId] of g.room.current.banOrder.entries()) g.act(g.creator, 'ban', { playerId, roles: [index + 1] });
  g.act(g.creator, 'advance');
  g.act(g.creator, 'draw');
  g.act(g.creator, 'advance');
  g.act(g.creator, 'choose_god_role', { roleId: 19 });
  declare();
  confirmEntryNotices(g.engine, g.room.id, g.creator, (type, payload) => g.act(g.creator, type, payload));
  g.act(g.creator, 'start_game');
  g.act(g.creator, 'bind_god', { gameRound: 8, alivePlayerIds: g.room.players.map((player) => player.id) });
}

test('additional judges must explicitly enter a room before acting, and membership restores without secret tokens', () => {
  const g = event();
  assert.equal(g.room.judges.length, 1);
  assert.equal(g.room.judges[0].name, g.creator.name);
  assert.ok(g.room.judges[0].id && g.room.judges[0].joinedAt);
  g.reject(g.helper, 'set_seat', { seat: 1, name: '无权限入座' }, 403);
  g.reject(g.players[0], 'join_judge', {}, 403);
  g.act(g.helper, 'join_judge');
  assert.equal(g.room.judges.length, 2);
  g.act(g.helper, 'join_judge');
  assert.equal(g.room.judges.length, 2, 're-entry does not duplicate judge membership or score identities');
  g.act(g.helper, 'set_seat', { seat: 1, name: g.players[0].name });
  const playerId = g.room.players[0].id;
  g.act(g.helper, 'rename', { playerId, name: '改名后选手' });
  g.act(g.helper, 'kick', { playerId });
  assert.equal(g.room.players.length, 0);
  assert.equal(Object.keys(g.room.totals).length, 1, 'auxiliary judges do not receive additional God score rows');
  assert.equal(JSON.stringify(g.room.judges).includes(g.helper.token), false);
  const restored = new TournamentEngine(g.engine.serialize());
  const recovered = restored.createSession({ name: g.helper.name, role: 'judge' });
  const room = restored.getRoom(g.room.id);
  const result = restored.action(room.id, recovered.token, { type: 'rename_room', revision: room.revision, title: '恢复裁判权限' });
  assert.equal(result.title, '恢复裁判权限');
  assert.equal(result.judges.length, 2);
  g.reject(g.outsider, 'rename_room', { title: '未经入场' }, 403);
});

test('a legacy room automatically enrolls its creator and strips any judge session tokens from public output', () => {
  const g = event();
  const state = g.engine.serialize();
  delete state.rooms[g.room.id].judges;
  const restored = new TournamentEngine(state);
  assert.equal(restored.getRoom(g.room.id).judges[0].name, g.creator.name);
  const privateRoom = restored.getPrivateRoom(g.room.id);
  privateRoom.judges[0].sessionToken = g.creator.token;
  const publicRoom = restored.getRoom(g.room.id);
  assert.equal(Object.hasOwn(publicRoom.judges[0], 'sessionToken'), false);
  assert.equal(JSON.stringify(publicRoom).includes(g.creator.token), false);
});

test('only auxiliary membership expires, and an expired creator gains no implicit permissions after restoration', () => {
  const g = event();
  g.act(g.helper, 'join_judge');
  const creatorSeat = g.room.judges.find((judge) => judge.name === g.creator.name);
  assert.equal(g.engine.expireAuxiliaryJudge(g.room.id, creatorSeat.id), null, 'the God seat is permanent');
  g.act(g.creator, 'transfer_god', { judgeName: g.helper.name });
  const before = g.engine.getRoom(g.room.id);
  const departed = g.engine.expireAuxiliaryJudge(g.room.id, creatorSeat.id);
  assert.equal(departed.judges.length, 1);
  assert.equal(departed.judges[0].name, g.helper.name);
  assert.equal(departed.revision, before.revision + 1);
  assert.deepEqual(departed.god, before.god);
  assert.deepEqual(departed.totals, before.totals);
  assert.deepEqual(departed.current, before.current);
  assert.deepEqual(departed.rounds, before.rounds);
  const restored = new TournamentEngine(g.engine.serialize());
  assert.equal(restored.isJudge(restored.getPrivateRoom(g.room.id), g.creator), false);
  assert.equal(restored.isJudge(restored.getPrivateRoom(g.room.id), g.helper), true);
  assert.equal(restored.getRoom(g.room.id).judges.length, 1, 'normalization never re-enrolls the departed creator');
  assert.throws(() => restored.action(g.room.id, g.creator.token, { type: 'rename_room', title: '越权操作', revision: departed.revision }), (error) => error.status === 403);
  const rejoined = restored.action(g.room.id, g.creator.token, { type: 'join_judge', revision: departed.revision });
  assert.notEqual(rejoined.judges.find((judge) => judge.name === g.creator.name).id, creatorSeat.id, 're-entry receives a fresh membership identity');
});

test('God transfers between entered judges without replacing its score identity, symbiosis or prior historical attribution', () => {
  const g = event();
  g.act(g.helper, 'join_judge');
  start(g);
  const godId = g.room.god.id;
  const binding = structuredClone(g.room.current.god);
  g.reject(g.outsider, 'transfer_god', { judgeName: g.helper.name }, 403);
  g.reject(g.creator, 'transfer_god', { judgeName: g.outsider.name }, 409);
  g.reject(g.players[0], 'transfer_god', { judgeName: g.helper.name }, 403);
  g.act(g.creator, 'transfer_god', { judgeName: g.helper.name });
  assert.equal(g.room.god.name, g.helper.name);
  assert.equal(g.room.god.id, godId);
  assert.deepEqual(g.room.current.god, binding);
  assert.equal(Object.keys(g.room.totals).length, 9);
  const bound = binding.boundPlayerId;
  const rankings = [bound, ...g.room.players.map((player) => player.id).filter((id) => id !== bound)];
  for (const [index, playerId] of rankings.entries()) g.act(g.helper, 'rank', { rank: index + 1, playerId });
  g.act(g.helper, 'finish_game');
  g.act(g.helper, 'prepare_settlement');
  g.act(g.helper, 'adjust', { playerId: bound, value: -1, note: '辅助裁判确认扣分' });
  g.reject(g.outsider, 'adjust', { playerId: bound, value: 100 }, 403);
  g.act(g.helper, 'transfer_god', { judgeName: g.creator.name });
  assert.equal(g.room.current.godResult.judgeName, g.creator.name, 'the live settlement preview follows the current scoring judge');
  g.act(g.creator, 'transfer_god', { judgeName: g.helper.name });
  g.act(g.helper, 'confirm_settlement');
  assert.equal(g.room.totals[godId], 8);
  assert.equal(g.room.rounds[0].godResult.judgeName, g.helper.name);
  const history = structuredClone(g.room.rounds);
  g.act(g.helper, 'transfer_god', { judgeName: g.creator.name });
  assert.equal(g.room.god.id, godId);
  assert.equal(g.room.god.name, g.creator.name);
  assert.equal(g.room.totals[godId], 8);
  assert.deepEqual(g.room.rounds, history);
  const restored = new TournamentEngine(g.engine.serialize()).getRoom(g.room.id);
  assert.equal(restored.god.name, g.creator.name);
  assert.equal(restored.god.id, godId);
  assert.deepEqual(restored.rounds, history);
});

test('entered auxiliary judges can initiate and confirm a God request for the same scoring identity', () => {
  const g = event(false);
  g.act(g.helper, 'join_judge');
  start(g, () => {
    g.act(g.helper, 'request_god_skill', { payload: { targetId: g.room.players[0].id } });
    const request = g.room.current.skills.at(-1);
    assert.equal(request.ownerId, g.room.god.id);
    assert.equal(request.playerId, null);
    assert.equal(g.room.god.name, g.creator.name, 'using a shared judge control does not transfer the scoring identity');
    assert.equal(request.status, 'pending');
    g.act(g.helper, 'resolve_skill', { requestId: request.id, approved: true });
  });
  assert.equal(g.room.current.skills.at(-1).status, 'approved');
});

test('room renaming validates meaningful names and preserves room ID, participants and history', () => {
  const g = event();
  g.act(g.helper, 'join_judge');
  const before = structuredClone(g.room);
  for (const title of ['', '   ', '过'.repeat(81), '非法\u0000控制符', '隐藏\u200b字符']) g.reject(g.helper, 'rename_room', { title }, 400);
  g.reject(g.players[0], 'rename_room', { title: '玩家不能改房间' }, 403);
  g.act(g.helper, 'rename_room', { title: '  更新赛事名称  ' });
  assert.equal(g.room.title, '更新赛事名称');
  assert.equal(g.room.id, before.id);
  assert.deepEqual(g.room.god, before.god);
  assert.deepEqual(g.room.players, before.players);
  assert.deepEqual(g.room.rounds, before.rounds);
  assert.equal(g.engine.listRooms()[0].title, '更新赛事名称');
});

test('dissolving a room is membership-authorized, revision-safe, permanent and never reinserted by commit', () => {
  const g = event();
  g.act(g.helper, 'join_judge');
  const roomId = g.room.id;
  g.reject(g.players[0], 'dissolve_room', {}, 403);
  g.reject(g.outsider, 'dissolve_room', {}, 403);
  g.reject(g.helper, 'dissolve_room', { revision: g.room.revision - 1 }, 409);
  g.reject(g.helper, 'dissolve_room', {}, 400);
  assert.deepEqual(g.act(g.helper, 'dissolve_room', { voidMatchConfirmed: true }), { deleted: true, id: roomId });
  assert.deepEqual(g.engine.listRooms(), []);
  assert.throws(() => g.engine.getRoom(roomId), (error) => error.status === 404);
  assert.equal(Object.hasOwn(g.engine.serialize().rooms, roomId), false);
  assert.equal(Object.hasOwn(new TournamentEngine(g.engine.serialize()).rooms, roomId), false);
  assert.throws(() => g.engine.action(roomId, g.creator.token, { type: 'rename_room', title: '不能复活', revision: g.room.revision }), (error) => error.status === 404);
});
