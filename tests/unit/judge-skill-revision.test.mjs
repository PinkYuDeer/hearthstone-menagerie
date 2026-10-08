import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';

function fixture(picks = [16, 6, 4, 8, 9, 10, 2, 1]) {
  const engine = new TournamentEngine({});
  const judge = engine.createSession({ name: '修订裁判', role: 'judge' });
  const players = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `修订选手${index + 1}`, role: 'player' }));
  const roomId = engine.createRoom(judge.token, { title: '裁判技能修订' }).id;
  const room = () => engine.getPrivateRoom(roomId);
  const act = (actor, type, payload = {}) => engine.action(roomId, actor.token, { type, revision: room().revision, ...payload });
  players.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  const ids = room().players.map(player => player.id);
  room().phase = 'pregame';
  room().roundNumber = 2;
  room().current.picks = Object.fromEntries(ids.map((id, index) => [id, picks[index]]));
  room().current.god.boundPlayerId = ids[7];
  room().current.god.borrowedRoleId = 6;
  const request = (actor, payload, type = 'request_skill') => {
    const before = new Set(room().current.skills.map(skill => skill.id));
    act(actor, type, { payload });
    return room().current.skills.find(skill => !before.has(skill.id) && (!skill.automatic || skill.automaticReason === 'score_only'));
  };
  const skill = id => room().current.skills.find(item => item.id === id);
  return { engine, roomId, judge, players, ids, room, act, request, skill };
}

test('裁判可在结算预览前修改已确认目标，并重置旧协作确认', () => {
  const g = fixture();
  const request = g.request(g.players[0], { targetId: g.ids[1] });
  g.act(g.judge, 'resolve_skill', { requestId: request.id, approved: true });
  const approved = g.skill(request.id);
  assert.equal(approved.status, 'approved');
  // Make the old acknowledgement chain observable before the correction.
  g.act(g.players[1], 'acknowledge_skill_collaboration', { requestId: request.id });
  assert.deepEqual(g.skill(request.id).collaboration.playerIds, [g.ids[1]]);
  g.act(g.judge, 'revise_skill', { requestId: request.id, payload: { targetId: g.ids[2] }, note: '改正实际作用人' });
  const revised = g.skill(request.id);
  assert.equal(revised.status, 'approved');
  assert.deepEqual(revised.targetIds, [g.ids[2]]);
  assert.deepEqual(revised.collaboration.playerIds, [g.ids[2]]);
  assert.deepEqual(revised.collaboration.acknowledgedPlayerIds, []);
  assert.equal(revised.evidenceRevision, 1);
  assert.ok(revised.judgeUpdates.some(update => update.kind === 'request_revision'));
});

test('已通知但尚待批准的技能也可更正目标，并使原协作确认失效', () => {
  const g = fixture();
  const request = g.request(g.players[0], { targetId: g.ids[1] });
  g.act(g.judge, 'notify_skill', { requestId: request.id });
  g.act(g.players[1], 'acknowledge_skill_collaboration', { requestId: request.id });
  g.act(g.judge, 'revise_skill', { requestId: request.id, payload: { targetId: g.ids[2] } });
  const revised = g.skill(request.id);
  assert.equal(revised.status, 'pending');
  assert.deepEqual(revised.collaboration.playerIds, [g.ids[2]]);
  assert.deepEqual(revised.collaboration.acknowledgedPlayerIds, []);
});

test('裁判可在 settlement 预览修改申报回合，已确认结算后的房间不可修改', () => {
  const g = fixture([22, 6, 4, 8, 9, 10, 15, 16]);
  const request = g.request(g.players[0], { gameRounds: [6, 9, 10], tribe: '龙' });
  g.act(g.judge, 'resolve_skill', { requestId: request.id, approved: true });
  g.room().phase = 'settlement';
  g.room().current.rankings = [...g.ids];
  g.act(g.judge, 'revise_skill', { requestId: request.id, payload: { gameRounds: [7, 8, 11], tribes: ['机械', '畸变怪'] } });
  assert.deepEqual(g.skill(request.id).payload.gameRounds, [7, 8, 11]);
  assert.deepEqual(g.skill(request.id).payload.tribes, ['机械', '畸变怪']);
  g.act(g.judge, 'revise_skill', { requestId: request.id, payload: { tribe: '龙' } });
  assert.deepEqual(g.skill(request.id).payload.tribes, ['龙'], 'a legacy single-tribe correction replaces the previous two-tribe selection');
  g.room().phase = 'finished';
  const before = structuredClone(g.engine.serialize());
  assert.throws(() => g.act(g.judge, 'revise_skill', { requestId: request.id, payload: { gameRounds: [6, 7, 8] } }), error => error.status === 409);
  assert.deepEqual(g.engine.serialize(), before);
});

test('修改鹦鹉复制的动物会撤回依赖的已确认技能，避免保留非法 copiedRole', () => {
  const g = fixture([7, 12, 4, 8, 9, 10, 15, 16]);
  const copy = g.request(g.players[0], { mode: 'copy', targetId: g.ids[1] });
  g.act(g.judge, 'resolve_skill', { requestId: copy.id, approved: true });
  const use = g.request(g.players[0], { mode: 'use', targetId: g.ids[3] });
  g.act(g.judge, 'resolve_skill', { requestId: use.id, approved: true });
  assert.equal(g.skill(use.id).status, 'approved');
  g.act(g.judge, 'revise_skill', { requestId: copy.id, payload: { targetId: g.ids[2] } });
  assert.equal(g.skill(copy.id).payload.copiedRoleId, 4);
  assert.equal(g.skill(use.id).status, 'rejected');
  assert.equal(g.skill(use.id).withdrawalReason, 'copy_revised');
});

test('裁判修订仍执行熊免疫校验', () => {
  const g = fixture([16, 11, 4, 8, 9, 10, 2, 1]);
  const request = g.request(g.players[0], { targetId: g.ids[2] });
  g.act(g.judge, 'resolve_skill', { requestId: request.id, approved: true });
  const before = structuredClone(g.engine.serialize());
  assert.throws(() => g.act(g.judge, 'revise_skill', { requestId: request.id, payload: { targetId: g.ids[1] } }), error => error.status === 409);
  assert.deepEqual(g.engine.serialize(), before);
});

test('蝮蛇更正单组 hits 同步旧别名，非法结构返回校验错误且不修改房间', () => {
  const g = fixture([13, 6, 4, 8, 9, 10, 2, 1]);
  const request = g.request(g.players[0], { gameRound: 7, targetRank: 2 });
  g.act(g.judge, 'resolve_skill', { requestId: request.id, approved: true });
  g.room().phase = 'playing';
  g.act(g.judge, 'confirm_viper_target', { requestId: request.id, payload: { targetId: g.ids[1] } });
  g.act(g.judge, 'revise_skill', { requestId: request.id, payload: { hits: [{ gameRound: 8, targetRank: 3, targetId: g.ids[2] }] } });
  assert.deepEqual(g.skill(request.id).payload.hits, [{ gameRound: 8, targetRank: 3, targetId: g.ids[2] }]);
  assert.equal(g.skill(request.id).payload.targetId, g.ids[2]);
  assert.equal(g.skill(request.id).payload.gameRound, 8);
  assert.equal(g.skill(request.id).payload.targetRank, 3);
  for (const hits of [[null], [undefined], [], {}]) {
    const before = structuredClone(g.engine.serialize());
    assert.throws(() => g.act(g.judge, 'revise_skill', { requestId: request.id, payload: { hits } }), error => error.status === 400);
    assert.deepEqual(g.engine.serialize(), before);
  }
});
