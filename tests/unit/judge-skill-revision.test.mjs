import { hawkArmorAction } from '../helpers/hawk-armor-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { calcSettlement, runtimeSkillEffect } from '../../lib/skills.mjs';

function fixture(picks = [16, 6, 4, 8, 9, 10, 2, 1]) {
  const engine = new TournamentEngine({});
  const judge = engine.createSession({ name: '修订裁判', role: 'judge' });
  const players = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `修订选手${index + 1}`, role: 'player' }));
  const roomId = engine.createRoom(judge.token, { title: '裁判技能修订' }).id;
  const room = () => engine.getPrivateRoom(roomId);
  const act = (actor, type, payload = {}) => engine.action(roomId, actor.token, hawkArmorAction(room(), actor, { type, revision: room().revision, ...payload }));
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
  assert.deepEqual(runtimeSkillEffect(g.room(), revised).targetIds, [g.ids[2]]);
  assert.deepEqual(revised.collaboration.playerIds, [g.ids[2]]);
  assert.deepEqual(revised.collaboration.acknowledgedPlayerIds, []);
  assert.equal(revised.evidenceRevision, 1);
  assert.ok(revised.judgeUpdates.some(update => update.kind === 'request_revision'));
});

for (const phase of ['playing', 'postgame']) test(`${phase} 已通知但尚待批准的技能也可更正目标，并使原协作确认失效`, () => {
  const g = fixture();
  const request = g.request(g.players[0], { targetId: g.ids[1] });
  g.act(g.judge, 'notify_skill', { requestId: request.id });
  g.act(g.players[1], 'acknowledge_skill_collaboration', { requestId: request.id });
  g.room().phase = phase;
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
  g.room().phase = 'playing';
  g.act(g.judge, 'revise_skill', { requestId: copy.id, payload: { targetId: g.ids[2] } });
  assert.equal(g.skill(copy.id).payload.copiedRoleId, 4);
  assert.equal(g.skill(use.id).status, 'rejected');
  assert.equal(g.skill(use.id).withdrawalReason, 'copy_revised');
});

test('playing 更改已执行单目标会撤销完成记录，旧目标失去确认权限，新目标须重新确认', () => {
  const g = fixture();
  const request = g.request(g.players[0], { targetId: g.ids[1] });
  g.act(g.judge, 'resolve_skill', { requestId: request.id, approved: true });
  g.act(g.players[1], 'acknowledge_skill_collaboration', { requestId: request.id });
  g.room().phase = 'playing';
  g.act(g.judge, 'complete_skill_collaboration', { requestId: request.id });
  assert.equal(g.skill(request.id).executionConfirmed, true);

  g.act(g.judge, 'revise_skill', { requestId: request.id, payload: { targetId: g.ids[2] } });
  const revised = g.skill(request.id);
  assert.equal(revised.status, 'approved');
  assert.equal(revised.executionConfirmed, undefined);
  assert.equal(revised.executionStatus, 'awaiting_execution');
  assert.deepEqual(revised.collaboration.acknowledgedPlayerIds, []);
  assert.deepEqual(revised.collaboration.completedPlayerIds, []);
  assert.deepEqual(runtimeSkillEffect(g.room(), revised).targetIds, [g.ids[2]]);
  assert.deepEqual(g.room().current.notices.find(notice => notice.requestId === request.id).targetIds, [g.ids[2]]);
  const before = structuredClone(g.engine.serialize());
  assert.throws(() => g.act(g.players[1], 'acknowledge_skill_collaboration', { requestId: request.id }), error => error.status === 403);
  assert.deepEqual(g.engine.serialize(), before);
  assert.throws(() => g.act(g.judge, 'complete_skill_collaboration', { requestId: request.id }), error => error.status === 409);
  g.act(g.players[2], 'acknowledge_skill_collaboration', { requestId: request.id });
  g.act(g.judge, 'complete_skill_collaboration', { requestId: request.id });
  assert.equal(g.skill(request.id).executionConfirmed, true);
});

test('playing 可更换白狼三个目标，已登记击杀按新目标重新派生，非法目标拒绝且原子', () => {
  const g = fixture([17, 6, 4, 8, 9, 10, 11, 1]);
  const request = g.request(g.players[0], { targetIds: g.ids.slice(1, 4) });
  g.act(g.judge, 'resolve_skill', { requestId: request.id, approved: true });
  g.room().phase = 'playing';
  // The wolf is eliminated in the round-12 final; its round-10 and round-11
  // victims finish below it, and the actual final killer is the champion.
  g.room().current.rankings = [g.ids[5], g.ids[0], g.ids[4], g.ids[1], g.ids[2], g.ids[3], g.ids[6], g.ids[7]];
  g.room().current.combatEvents = [
    { id: 'old-target', killerId: g.ids[0], victimId: g.ids[1], gameRound: 10, lethal: true },
    { id: 'new-target', killerId: g.ids[0], victimId: g.ids[4], gameRound: 11, lethal: true },
    { id: 'new-killer', killerId: g.ids[5], victimId: g.ids[0], gameRound: 12, lethal: true },
  ];
  const score = () => calcSettlement(g.room()).results.find(result => result.playerId === g.ids[0]);
  assert.equal(score().skillScore, 2);
  g.act(g.judge, 'revise_skill', { requestId: request.id, payload: { targetIds: [g.ids[4], g.ids[5], g.ids[7]] } });
  assert.deepEqual(g.skill(request.id).targetIds, [g.ids[4], g.ids[5], g.ids[7]]);
  assert.equal(score().skillScore, 0);
  assert.deepEqual(score().trace.filter(entry => entry.roleId === 17).map(entry => entry.delta), [2, -2]);
  for (const targetIds of [[g.ids[1], g.ids[1], g.ids[2]], [g.ids[0], g.ids[1], g.ids[2]], [g.ids[6], g.ids[1], g.ids[2]], [g.ids[1], g.ids[2], 'foreign-player']]) {
    const before = structuredClone(g.engine.serialize());
    assert.throws(() => g.act(g.judge, 'revise_skill', { requestId: request.id, payload: { targetIds } }));
    assert.deepEqual(g.engine.serialize(), before);
  }
});

test('playing 修改竞猜两个目标后使用新申报结算', () => {
  const g = fixture([14, 6, 4, 8, 9, 10, 2, 1]);
  const request = g.request(g.players[0], { winnerId: g.ids[1], lastId: g.ids[6] });
  g.act(g.judge, 'resolve_skill', { requestId: request.id, approved: true });
  g.room().phase = 'playing';
  g.room().current.rankings = [...g.ids];
  const score = () => calcSettlement(g.room()).results.find(result => result.playerId === g.ids[0]).skillScore;
  assert.equal(score(), 0);
  g.act(g.judge, 'revise_skill', { requestId: request.id, payload: { winnerId: g.ids[0], lastId: g.ids[7] } });
  assert.deepEqual(g.skill(request.id).targetIds, [g.ids[0], g.ids[7]]);
  assert.equal(score(), 3);
});

for (const identity of ['parrot', 'god', 'god-parrot']) test(`playing 修改 ${identity} 技能作用目标保留发动身份与复制角色`, () => {
  const g = fixture(identity === 'parrot' ? [7, 16, 4, 8, 9, 10, 2, 1] : identity === 'god' ? [4, 6, 14, 8, 9, 10, 2, 1] : [16, 6, 4, 8, 9, 10, 2, 1]);
  const god = identity.startsWith('god');
  const copied = identity.endsWith('parrot');
  const actor = god ? g.judge : g.players[0];
  const type = god ? 'request_god_skill' : 'request_skill';
  if (god) g.room().current.god.borrowedRoleId = copied ? 7 : 16;
  if (copied) {
    const copy = g.request(actor, { mode: 'copy', targetId: g.ids[god ? 0 : 1] }, type);
    g.act(g.judge, 'resolve_skill', { requestId: copy.id, approved: true });
  }
  const request = g.request(actor, { ...(copied ? { mode: 'use' } : {}), targetId: g.ids[3] }, type);
  g.act(g.judge, 'resolve_skill', { requestId: request.id, approved: true });
  g.act(g.players[3], 'acknowledge_skill_collaboration', { requestId: request.id });
  const previous = structuredClone(g.skill(request.id));
  g.room().phase = 'playing';
  g.act(g.judge, 'revise_skill', { requestId: request.id, payload: { targetId: g.ids[2] } });
  const revised = g.skill(request.id);
  for (const field of ['id', 'playerId', 'roleId', 'actorType', 'ownerId', 'kind', 'status', 'createdAt', 'resolvedAt']) assert.equal(revised[field], previous[field], field);
  if (copied) assert.equal(revised.payload.copiedRoleId, 16);
  assert.deepEqual(runtimeSkillEffect(g.room(), revised).targetIds, [g.ids[2]]);
  assert.deepEqual(revised.collaboration.playerIds, [g.ids[2]]);
  assert.deepEqual(revised.collaboration.acknowledgedPlayerIds, []);
});

test('playing 修订采用新目标派生积分，settlement 修订立即重算预览且不修改往局', () => {
  const g = fixture([4, 6, 14, 8, 9, 10, 2, 1]);
  const request = g.request(g.players[0], { targetId: g.ids[1] });
  g.act(g.judge, 'resolve_skill', { requestId: request.id, approved: true });
  g.room().phase = 'playing';
  g.room().current.rankings = [...g.ids];
  g.room().rounds = [{ number: 1, confirmedAt: 'old-round', skills: [{ id: 'old-request', status: 'approved', roleId: 4, playerId: g.ids[0], payload: { targetId: g.ids[1] } }] }];
  const history = structuredClone(g.room().rounds);
  const score = () => calcSettlement(g.room()).results.find(result => result.playerId === g.ids[0]).finalScore;
  assert.equal(score(), 7);
  g.act(g.judge, 'revise_skill', { requestId: request.id, payload: { targetId: g.ids[2] } });
  assert.equal(score(), 6);
  g.room().phase = 'settlement';
  g.engine.calculateSkills(g.room());
  g.act(g.judge, 'revise_skill', { requestId: request.id, payload: { targetId: g.ids[3] } });
  assert.equal(g.room().current.skillResults.find(result => result.playerId === g.ids[0]).finalScore, 5);
  assert.equal(g.engine.results(g.room()).find(result => result.playerId === g.ids[0]).finalScore, 5);
  assert.deepEqual(g.room().rounds, history);
});

test('裁判修订苍鹰护甲时过滤熊免疫，不生成不可能完成的协作要求', () => {
  const g = fixture([16, 11, 4, 8, 9, 10, 2, 1]);
  const request = g.request(g.players[0], { targetId: g.ids[2] });
  g.act(g.judge, 'resolve_skill', { requestId: request.id, approved: true });
  g.act(g.judge, 'revise_skill', { requestId: request.id, payload: { targetId: g.ids[1] } });
  const runtime = runtimeSkillEffect(g.room(), g.skill(request.id));
  assert.equal(runtime.immune, true);
  assert.deepEqual(runtime.targetIds, []);
  assert.equal(g.skill(request.id).collaboration.waivedReason, 'immune');
  assert.ok(g.skill(request.id).collaboration.completedAt);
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
