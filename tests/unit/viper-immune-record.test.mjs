/**
 * 敌方视角验证：毒液（蝮蛇 · 13）补录“指定回合当时第 N 名”的真实选手。
 *
 * 产品规则：名次是历史事实，必须能补录任何真实选手——包括受到巨型免疫保护的
 * 选手；巨型免疫只把这一击的分数变化归零（immune / attemptedDelta），
 * 不能把补录本身拦下（否则裁判只能改记别人，名次事实与扣分对象都会出错）。
 *
 * 本文件专门尝试证伪 lib/skills.mjs 里“把 13 移出 EFFECT_TARGET_ROLES”的修法：
 *  - 熊（原生／复制／上帝借用）作为毒液目标时必须可补录，且结算按免疫归零；
 *  - 其余指向型技能必须仍然以 409 免疫保护 拒绝免疫目标，且状态原子；
 *  - 毒到自己 +2、上帝保护下的毒自己、revise_skill / resolve_skill 路径、
 *    以及确认后数字不可修改。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import {
  bearImmunityWindows,
  finishedGameRoundFor,
  calcSettlement,
  pendingViperTargets,
  skillNotices,
  skillTargetImmunePlayerIds,
} from '../../lib/skills.mjs';
import { projectRoom } from '../../lib/visibility.mjs';

const VIPER = 13;
const BEAR = 11;
const PARROT = 7;
// 默认阵容：0=蝮蛇 1=熊 2=鹦鹉 3=猴子 4=鸳鸯 5=苍鹰 6=小鹿 7=刺猬。
// 除 11/21 的自动被动外，其它技能不发动就不会产生结算条目，便于精确定位毒液条目。
const NEUTRAL = [13, 11, 7, 14, 19, 16, 4, 21];
// 上帝借用巨型时必须没有人选熊，否则借用会被服务端拒绝。
const NO_BEAR = [13, 7, 14, 19, 16, 4, 3, 22];
// 上帝借用巨型 + 可用 10 号（狐狸）验证免疫窗口仍然按回合生效。
const GOD_BEAR = [13, 1, 10, 7, 14, 19, 16, 4];

function lineupFor(roleId) {
  return [roleId, BEAR, ...NEUTRAL.filter(role => role !== roleId && role !== BEAR)].slice(0, 8);
}

function fixture({ picks = NEUTRAL, phase = 'pregame', roundNumber = 1, autoConfirmScoreSkills = true, godWorkflowVersion = 1, workflowVersion = 2 } = {}) {
  const engine = new TournamentEngine({}, { autoConfirmScoreSkills, godWorkflowVersion });
  const judge = engine.createSession({ name: '毒液裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `毒液选手${index + 1}`, role: 'player' }));
  const roomId = engine.createRoom(judge.token, { title: '毒液免疫补录验证', plannedRounds: 1 }).id;
  const privateRoom = () => engine.getPrivateRoom(roomId);
  const action = (actor, type, payload = {}) => engine.action(roomId, actor.token, { type, revision: privateRoom().revision, ...payload });
  for (const [index, actor] of actors.entries()) action(actor, 'join', { seat: index + 1 });
  const ids = privateRoom().players.map(player => player.id);
  Object.assign(privateRoom(), { phase, roundNumber });
  privateRoom().workflowVersion = workflowVersion;
  privateRoom().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, picks[index]]));

  const skill = id => privateRoom().current.skills.find(item => item.id === id);
  const request = (index, payload) => {
    const before = new Set(privateRoom().current.skills.map(item => item.id));
    action(actors[index], 'request_skill', { payload });
    return privateRoom().current.skills.find(item => !before.has(item.id)
      && item.actorType !== 'god'
      && item.playerId === ids[index]
      && (item.kind ?? 'use') === (payload.mode ?? 'use'));
  };
  // 409 拒绝 + 引擎状态字节一致（序列化结果按 JSON 文本比较，比结构比较更严格）。
  const reject = (actor, type, payload, pattern = /免疫保护/) => {
    const before = JSON.stringify(engine.serialize());
    assert.throws(() => action(actor, type, payload), error => error.status === 409 && pattern.test(error.message), `${type} 应以 409 ${pattern} 拒绝`);
    assert.equal(JSON.stringify(engine.serialize()), before, `${type} 被拒绝后引擎状态必须字节一致`);
  };
  const rankAll = () => ids.forEach((playerId, index) => action(judge, 'rank', { rank: index + 1, playerId }));
  // 人工审批流程需要在“赛前申报、局中补录”之间切换；与既有单测一致，直接推进阶段。
  const setPhase = value => { privateRoom().phase = value; };
  const viperTrace = playerId => calcSettlement(privateRoom()).results
    .find(result => result.playerId === playerId).trace.filter(entry => entry.roleId === VIPER);

  return { engine, judge, actors, ids, action, request, reject, rankAll, viperTrace, skill, setPhase, get room() { return privateRoom(); } };
}

test('原生熊：从第 1 回合起的巨型免疫不再拦住毒液补录，该击按免疫 0 分结算且可以完赛', () => {
  const g = fixture();
  const bear = g.ids[1];
  // 前提校验：免疫窗口真实存在，否则本用例会退化成“本来就不会被拦”。
  assert.deepEqual(bearImmunityWindows(g.room), [{ playerId: bear, fromRound: 1, actorType: 'player' }]);
  // 对 13 号不再返回任何候选限制；对仍然受限的 19 号照旧列出熊。
  assert.deepEqual(skillTargetImmunePlayerIds(g.room, VIPER, { gameRound: 3 }), []);
  assert.deepEqual(skillTargetImmunePlayerIds(g.room, 19, {}), [bear]);
  // 投影给前端的免疫名单没有被删掉：只是 13 号不再消费它。
  assert.deepEqual(projectRoom(g.room).current.skillTargetImmunity, [{ playerId: bear, fromRound: 1 }]);

  const request = g.request(0, { gameRound: 3, targetRank: 2 });
  assert.equal(request.status, 'approved');
  assert.equal(request.executionStatus, 'awaiting_target');
  assert.equal(pendingViperTargets(g.room).length, 1);

  g.action(g.judge, 'start_game');
  g.rankAll();
  g.reject(g.judge, 'finish_game', {}, /毒液/); // 未补录真实选手前不能完赛
  g.action(g.judge, 'confirm_viper_target', { requestId: request.id, payload: { targetId: bear } });

  const recorded = g.skill(request.id);
  assert.equal(recorded.payload.targetId, bear);
  assert.equal(recorded.payload.gameRound, 3);
  assert.equal(recorded.payload.targetRank, 2);
  assert.equal(recorded.executionStatus, 'confirmed');
  assert.deepEqual(pendingViperTargets(g.room), []);
  assert.doesNotThrow(() => skillNotices(g.room));

  assert.equal(g.room.phase, 'playing');
  g.action(g.judge, 'finish_game');
  assert.equal(g.room.phase, 'settlement');

  const entries = g.viperTrace(bear);
  assert.equal(entries.length, 1, '一次命中只应产生一条毒液条目');
  const [hit] = entries;
  assert.equal(hit.immune, true);
  assert.equal(hit.delta, 0);
  assert.equal(hit.attemptedDelta, -2);
  assert.equal(hit.effectRound, 3);
  assert.match(hit.label, /巨型免疫/);
  const result = calcSettlement(g.room).results.find(item => item.playerId === bear);
  assert.equal(result.skillScore, 0);
  assert.equal(result.finalScore, result.baseScore, '熊的最终积分与名次基础分完全一致');
});

test('God 借用巨型：第 8 回合命中不免疫（−2），第 9 回合命中免疫（0），两者都可补录', () => {
  for (const [hitRound, expected] of [[8, { immune: undefined, delta: -2, attemptedDelta: undefined }], [9, { immune: true, delta: 0, attemptedDelta: -2 }]]) {
    const g = fixture({ picks: GOD_BEAR, godWorkflowVersion: 2 });
    const host = g.ids[5];
    g.action(g.judge, 'choose_god_role', { roleId: BEAR });
    const beforeGod = new Set(g.room.current.skills.map(item => item.id));
    g.action(g.judge, 'request_god_skill', { payload: {} });
    const godRequest = g.room.current.skills.find(item => !beforeGod.has(item.id) && item.actorType === 'god');
    assert.equal(godRequest.payload.mode, undefined);
    g.action(g.judge, 'resolve_skill', { requestId: godRequest.id, approved: true });

    const request = g.request(0, { gameRound: hitRound, targetRank: 2 });
    assert.equal(request.executionStatus, 'awaiting_target');
    g.action(g.judge, 'start_game');
    g.action(g.judge, 'bind_god', { gameRound: 8, playerId: host });

    // 第 9 回合起的共生巨型窗口真实存在，并且仍然按回合拦截其它技能。
    assert.deepEqual(bearImmunityWindows(g.room), [{ playerId: host, fromRound: 9, actorType: 'god', ownerId: g.room.god.id }]);
    assert.equal(skillTargetImmunePlayerIds(g.room, 10, { effectiveRound: 8 }).includes(host), false, '第 8 回合尚未免疫');
    assert.equal(skillTargetImmunePlayerIds(g.room, 10, { effectiveRound: 9 }).includes(host), true, '第 9 回合起免疫');
    g.reject(g.actors[2], 'request_skill', { payload: { targetId: host, effectiveRound: 9 } }); // 10 号照旧被拦
    const fox = g.request(2, { targetId: host, effectiveRound: 8 });
    assert.equal(fox.payload.targetId, host, '第 8 回合的狐狸仍可指定共生者');
    g.action(g.judge, 'resolve_skill', { requestId: fox.id, approved: false });

    g.rankAll();
    g.action(g.judge, 'set_elimination_round', { playerId: g.ids[1], gameRound: 9 }); // 首局打到第 9 回合，共生巨型因此生效
    g.reject(g.judge, 'finish_game', {}, /毒液/);
    g.action(g.judge, 'confirm_viper_target', { requestId: request.id, payload: { targetId: host } });
    assert.equal(g.skill(request.id).payload.targetId, host);
    assert.deepEqual(pendingViperTargets(g.room), []);
    g.action(g.judge, 'finish_game');
    assert.equal(g.room.phase, 'settlement');

    const entries = g.viperTrace(host);
    assert.equal(entries.length, 1);
    const [hit] = entries;
    assert.equal(hit.immune, expected.immune, `第 ${hitRound} 回合的免疫标记`);
    assert.equal(hit.delta, expected.delta, `第 ${hitRound} 回合的分数变化`);
    assert.equal(hit.attemptedDelta, expected.attemptedDelta, `第 ${hitRound} 回合的原始变化`);
    assert.equal(hit.effectRound, hitRound);
  }
});

test('首局未活到第 9 回合时共生巨型的窗口本就不存在，毒液命中仍是 −2', () => {
  const g = fixture({ picks: GOD_BEAR, godWorkflowVersion: 2 });
  const host = g.ids[5];
  g.action(g.judge, 'choose_god_role', { roleId: BEAR });
  const beforeGod = new Set(g.room.current.skills.map(item => item.id));
  g.action(g.judge, 'request_god_skill', { payload: {} });
  const godRequest = g.room.current.skills.find(item => !beforeGod.has(item.id) && item.actorType === 'god');
  g.action(g.judge, 'resolve_skill', { requestId: godRequest.id, approved: true });
  const request = g.request(0, { gameRound: 8, targetRank: 2 });
  g.action(g.judge, 'start_game');
  g.action(g.judge, 'bind_god', { gameRound: 8, playerId: host });
  g.rankAll();
  g.action(g.judge, 'set_elimination_round', { playerId: g.ids[1], gameRound: 8 }); // 首局第 8 回合就结束
  // The API also exposes planned future windows. Only windows reached by the
  // actual end round can protect a hit in this finished game.
  assert.deepEqual(bearImmunityWindows(g.room).filter(window => window.fromRound <= finishedGameRoundFor(g.room)), [], '未到第 9 回合就没有生效的共生巨型保护');
  g.action(g.judge, 'confirm_viper_target', { requestId: request.id, payload: { targetId: host } });
  g.action(g.judge, 'finish_game');
  const [hit] = g.viperTrace(host);
  assert.equal(hit.immune, undefined);
  assert.equal(hit.delta, -2);
});

test('复制熊：鹦鹉复制熊后同样成为免疫选手，毒液可以补录并只把该击归零', () => {
  const g = fixture();
  const parrot = g.ids[2];
  const copy = g.request(2, { mode: 'copy', targetId: g.ids[1] });
  assert.equal(copy.kind, 'copy');
  assert.equal(copy.status, 'approved');
  assert.equal(copy.payload.copiedRoleId, BEAR);
  assert.deepEqual(bearImmunityWindows(g.room), [
    { playerId: g.ids[1], fromRound: 1, actorType: 'player' },
    { playerId: parrot, fromRound: 1, actorType: 'player' },
  ]);
  assert.equal(skillTargetImmunePlayerIds(g.room, 19, {}).includes(parrot), true, '复制熊同样受其它技能的免疫限制');

  const request = g.request(0, { gameRound: 5, targetRank: 1 });
  g.action(g.judge, 'start_game');
  g.rankAll();
  g.reject(g.judge, 'finish_game', {}, /毒液/);
  g.action(g.judge, 'confirm_viper_target', { requestId: request.id, payload: { targetId: parrot } });
  assert.equal(g.skill(request.id).payload.targetId, parrot);
  g.action(g.judge, 'finish_game');

  const entries = g.viperTrace(parrot);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].immune, true);
  assert.equal(entries[0].delta, 0);
  assert.equal(entries[0].attemptedDelta, -2);
});

test('复制毒液：鹦鹉复制的 13 号同样可以补录免疫的熊', () => {
  const g = fixture({ picks: [7, 13, 11, 14, 19, 16, 4, 21] });
  const bear = g.ids[2];
  const copy = g.request(0, { mode: 'copy', targetId: g.ids[1] });
  assert.equal(copy.payload.copiedRoleId, VIPER);
  assert.equal(copy.status, 'approved');

  const request = g.request(0, { mode: 'use', gameRound: 6, targetRank: 2 });
  assert.equal(request.status, 'approved');
  assert.equal(request.executionStatus, 'awaiting_target');
  assert.equal(request.payload.copiedRoleId, VIPER);

  g.action(g.judge, 'start_game');
  g.rankAll();
  g.reject(g.judge, 'finish_game', {}, /毒液/);
  g.action(g.judge, 'confirm_viper_target', { requestId: request.id, payload: { targetId: bear } });
  assert.equal(g.skill(request.id).payload.targetId, bear);
  assert.equal(g.skill(request.id).executionStatus, 'confirmed');
  assert.deepEqual(pendingViperTargets(g.room), []);
  g.action(g.judge, 'finish_game');

  const entries = g.viperTrace(bear);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].requestId, request.id, '条目必须来自复制毒液的那次申报');
  assert.equal(entries[0].immune, true);
  assert.equal(entries[0].delta, 0);
  assert.equal(entries[0].attemptedDelta, -2);
});

test('毒到自己：目标为技能主体本人时 +2 反转分照旧生效', () => {
  const g = fixture();
  const request = g.request(0, { gameRound: 4, targetRank: 4 });
  g.action(g.judge, 'start_game');
  g.rankAll();
  g.reject(g.judge, 'finish_game', {}, /毒液/);
  g.action(g.judge, 'confirm_viper_target', { requestId: request.id, payload: { targetId: g.ids[0] } });
  g.action(g.judge, 'finish_game');

  const entries = g.viperTrace(g.ids[0]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].immune, undefined);
  assert.equal(entries[0].delta, 2);
  assert.equal(entries[0].attemptedDelta, undefined);
  assert.match(entries[0].label, /反转为加分/);
});

test('毒到自己但技能主体受共生巨型保护：退化为免疫 0 事件而不是崩溃', () => {
  const g = fixture({ picks: NO_BEAR, godWorkflowVersion: 2 });
  const viper = g.ids[0];
  g.action(g.judge, 'choose_god_role', { roleId: BEAR });
  const beforeGod = new Set(g.room.current.skills.map(item => item.id));
  g.action(g.judge, 'request_god_skill', { payload: {} });
  const godRequest = g.room.current.skills.find(item => !beforeGod.has(item.id) && item.actorType === 'god');
  g.action(g.judge, 'resolve_skill', { requestId: godRequest.id, approved: true });
  // 毒液数字仍在赛前申报（13 号技能只在赛前阶段可申报）。
  const request = g.request(0, { gameRound: 9, targetRank: 4 });
  assert.equal(request.executionStatus, 'awaiting_target');
  // 第 8 回合的共生者正好是蝮蛇本人：第 9 回合起它自己也受巨型保护。
  g.action(g.judge, 'start_game');
  g.action(g.judge, 'bind_god', { gameRound: 8, playerId: viper });
  assert.deepEqual(bearImmunityWindows(g.room), [{ playerId: viper, fromRound: 9, actorType: 'god', ownerId: g.room.god.id }]);

  g.rankAll();
  g.action(g.judge, 'set_elimination_round', { playerId: g.ids[1], gameRound: 9 });
  g.reject(g.judge, 'finish_game', {}, /毒液/);
  g.action(g.judge, 'confirm_viper_target', { requestId: request.id, payload: { targetId: viper } });
  assert.equal(g.skill(request.id).payload.targetId, viper);
  assert.deepEqual(pendingViperTargets(g.room), []);
  assert.doesNotThrow(() => skillNotices(g.room));
  g.action(g.judge, 'finish_game');

  const entries = g.viperTrace(viper);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].immune, true, '受保护的技能主体毒自己的 +2 也归零');
  assert.equal(entries[0].delta, 0);
  assert.equal(entries[0].attemptedDelta, 2);
});

test('回归：仍然受限的指向型角色对免疫目标一律 409 免疫保护并保持状态字节一致', () => {
  const cases = [
    { roleId: 3, phase: 'pregame', payload: target => ({ targetId: target }), control: ids => ({ targetId: ids[2] }) },
    { roleId: 4, phase: 'pregame', payload: target => ({ targetId: target }), control: ids => ({ targetId: ids[2] }) },
    { roleId: 6, phase: 'postgame', payload: target => ({ targetId: target }), control: ids => ({ targetId: ids[2] }) },
    { roleId: 10, phase: 'playing', payload: target => ({ targetId: target, effectiveRound: 4 }), control: ids => ({ targetId: ids[2], effectiveRound: 4 }) },
    { roleId: 12, phase: 'pregame', payload: target => ({ targetId: target }), control: ids => ({ targetId: ids[2] }) },
    { roleId: 17, phase: 'pregame', payload: (target, ids) => ({ targetIds: [target, ids[3], ids[4]] }), control: ids => ({ targetIds: [ids[2], ids[3], ids[4]] }) },
    { roleId: 18, phase: 'pregame', payload: target => ({ targetId: target }), control: ids => ({ targetId: ids[2] }) },
    { roleId: 19, phase: 'pregame', payload: target => ({ targetId: target }), control: ids => ({ targetId: ids[2] }) },
  ];
  // Current lion requests record only the activation round. The actual next-
  // round victim is resolved from combat facts, not chosen by the applicant.
  const lion = fixture({ picks: lineupFor(1), phase: 'playing' });
  assert.equal(lion.request(0, { gameRound: 10 }).payload.targetId, undefined);
  for (const { roleId, phase, payload, control } of cases) {
    const g = fixture({ picks: lineupFor(roleId), phase });
    assert.equal(g.room.current.picks[g.ids[0]], roleId);
    g.reject(g.actors[0], 'request_skill', { payload: payload(g.ids[1], g.ids) });
    // 对照：同一份表单换成非免疫选手照旧可以提交，说明 409 确实来自免疫规则本身。
    const accepted = g.request(0, control(g.ids));
    assert.ok(accepted, `角色 ${roleId} 对非免疫目标的对照申报应被接受`);
    assert.notEqual(accepted.payload.targetId, g.ids[1]);
  }
});

test('回归：修订与批准路径都不能把既有技能改到免疫目标上', () => {
  // revise_skill：先合法指定非免疫选手，再改成熊。
  const g = fixture({ picks: lineupFor(10), phase: 'playing' });
  const fox = g.request(0, { targetId: g.ids[3], effectiveRound: 4 });
  g.reject(g.judge, 'revise_skill', { requestId: fox.id, payload: { targetId: g.ids[1] } });
  assert.equal(g.skill(fox.id).status, 'pending');
  assert.equal(g.skill(fox.id).payload.targetId, g.ids[3]);
  // resolve_skill：批准时追加免疫目标。
  g.reject(g.judge, 'resolve_skill', { requestId: fox.id, approved: true, payload: { targetId: g.ids[1] } });
  assert.equal(g.skill(fox.id).status, 'pending');
  // 苍鹰（局后）同样不得在批准时改成熊；6 号是自动确认技能，这里用人工审批流程。
  const post = fixture({ picks: lineupFor(6), phase: 'postgame', autoConfirmScoreSkills: false });
  const goshawk = post.request(0, { targetId: post.ids[3] });
  post.reject(post.judge, 'resolve_skill', { requestId: goshawk.id, approved: true, payload: { targetId: post.ids[1] } });
  assert.equal(post.skill(goshawk.id).status, 'pending');
});

test('毒液补录的另外两条路径：resolve_skill 批准时补录 / revise_skill 修订时补录', () => {
  // resolve_skill：人工审批（autoConfirmScoreSkills: false）时直接带上免疫目标。
  const manual = fixture({ autoConfirmScoreSkills: false, phase: 'pregame' });
  const pending = manual.request(0, { gameRound: 5, targetRank: 1 });
  assert.equal(pending.status, 'pending');
  manual.setPhase('playing');
  manual.action(manual.judge, 'resolve_skill', { requestId: pending.id, approved: true, payload: { targetId: manual.ids[1] } });
  assert.equal(manual.skill(pending.id).status, 'approved');
  assert.equal(manual.skill(pending.id).payload.targetId, manual.ids[1]);
  assert.equal(manual.skill(pending.id).executionStatus, 'confirmed');
  assert.deepEqual(pendingViperTargets(manual.room), []);
  manual.rankAll();
  manual.action(manual.judge, 'finish_game');
  assert.equal(manual.room.phase, 'settlement');
  const manualEntries = manual.viperTrace(manual.ids[1]);
  assert.equal(manualEntries.length, 1);
  assert.equal(manualEntries[0].immune, true);
  assert.equal(manualEntries[0].delta, 0);
  assert.equal(manualEntries[0].attemptedDelta, -2);

  // revise_skill：已自动确认的毒液数字声明，裁判修订时补录免疫目标。
  const revised = fixture();
  const auto = revised.request(0, { gameRound: 6, targetRank: 3 });
  assert.equal(auto.executionStatus, 'awaiting_target');
  revised.action(revised.judge, 'start_game');
  revised.action(revised.judge, 'revise_skill', { requestId: auto.id, payload: { targetId: revised.ids[1] } });
  assert.equal(revised.skill(auto.id).payload.targetId, revised.ids[1]);
  assert.equal(revised.skill(auto.id).executionStatus, 'confirmed');
  assert.deepEqual(pendingViperTargets(revised.room), []);
  revised.rankAll();
  revised.action(revised.judge, 'finish_game');
  assert.equal(revised.room.phase, 'settlement');
  const revisedEntries = revised.viperTrace(revised.ids[1]);
  assert.equal(revisedEntries.length, 1);
  assert.equal(revisedEntries[0].immune, true);
  assert.equal(revisedEntries[0].delta, 0);
  assert.equal(revisedEntries[0].attemptedDelta, -2);
});

test('已确认的毒液：回合与名次不能被 confirm_viper_target 改写（409 且原子）', () => {
  const g = fixture();
  const request = g.request(0, { gameRound: 7, targetRank: 2 });
  g.action(g.judge, 'start_game');
  g.rankAll();
  g.action(g.judge, 'confirm_viper_target', { requestId: request.id, payload: { targetId: g.ids[1] } });
  g.reject(g.judge, 'confirm_viper_target', { requestId: request.id, payload: { targetId: g.ids[1], gameRound: 99 } }, /不能修改/);
  g.reject(g.judge, 'confirm_viper_target', { requestId: request.id, payload: { targetId: g.ids[1], targetRank: 8 } }, /不能修改/);
  g.reject(g.judge, 'confirm_viper_target', { requestId: request.id, payload: { hits: [{ gameRound: 7, targetRank: 2, targetId: g.ids[1] }, { gameRound: 8, targetRank: 1 }] } }, /不能修改/);
  const recorded = g.skill(request.id);
  assert.equal(recorded.payload.gameRound, 7);
  assert.equal(recorded.payload.targetRank, 2);
  assert.equal(recorded.executionStatus, 'confirmed');
  // 数字不变的前提下允许裁判在结算前改记另一名选手，且只保留一条毒液条目。
  g.action(g.judge, 'confirm_viper_target', { requestId: request.id, payload: { targetId: g.ids[3] } });
  assert.equal(g.skill(request.id).payload.targetId, g.ids[3]);
  assert.deepEqual(pendingViperTargets(g.room), []);
  g.action(g.judge, 'finish_game');
  assert.equal(g.viperTrace(g.ids[1]).length, 0);
  assert.equal(g.viperTrace(g.ids[3]).length, 1);
});

test('已确认的毒液：confirm 路径锁死数字，revise_skill 仍是裁判修正路径（当前行为记录）', () => {
  const g = fixture();
  const request = g.request(0, { gameRound: 5, targetRank: 2 });
  g.action(g.judge, 'start_game');
  g.rankAll();
  g.action(g.judge, 'confirm_viper_target', { requestId: request.id, payload: { targetId: g.ids[1] } });
  g.reject(g.judge, 'confirm_viper_target', { requestId: request.id, payload: { targetId: g.ids[1], gameRound: 11 } }, /不能修改/);
  // revise_skill 与 confirm_viper_target 不同：它是一般的裁判修订入口，
  // 允许在结算前改写数字声明；结算必须跟随改写后的回合，不能留下旧目标或旧回合。
  g.action(g.judge, 'revise_skill', { requestId: request.id, payload: { gameRound: 11 } });
  const revised = g.skill(request.id);
  assert.equal(revised.payload.gameRound, 11);
  assert.equal(revised.payload.targetId, g.ids[1], '修订数字不应丢掉已补录的目标');
  assert.equal(revised.executionStatus, 'confirmed');
  g.action(g.judge, 'finish_game');
  const entries = g.viperTrace(g.ids[1]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].effectRound, 11);
  assert.equal(entries[0].immune, true, '第 11 回合仍在该熊的免疫窗口内');
  assert.equal(entries[0].delta, 0);
  assert.equal(entries[0].attemptedDelta, -2);
});

test('已批准的毒液不能被改回“待确认”：拒绝但原子，且永远不会用 undefined 目标进入结算', () => {
  const g = fixture();
  const request = g.request(0, { gameRound: 6, targetRank: 2 });
  g.action(g.judge, 'start_game');
  g.rankAll();
  g.action(g.judge, 'confirm_viper_target', { requestId: request.id, payload: { targetId: g.ids[1] } });
  assert.equal(g.skill(request.id).executionStatus, 'confirmed');
  // 判过的毒液必须始终带着目标：裁判想按 hits 形态清空目标会被参数校验挡下。
  const before = JSON.stringify(g.engine.serialize());
  assert.throws(
    () => g.action(g.judge, 'revise_skill', { requestId: request.id, payload: { hits: [{ gameRound: 6, targetRank: 2 }] } }),
    error => error.status === 400 && /批准毒液前须确认指定回合当时对应名次的目标选手/.test(error.message),
  );
  assert.equal(JSON.stringify(g.engine.serialize()), before, '被拒绝的修订必须保持引擎状态字节一致');
  const kept = g.skill(request.id);
  assert.equal(kept.payload.targetId, g.ids[1]);
  assert.equal(kept.executionStatus, 'confirmed');
  g.action(g.judge, 'finish_game');
  const entries = g.viperTrace(g.ids[1]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].immune, true);
  assert.equal(entries[0].delta, 0);
  assert.equal(entries[0].attemptedDelta, -2);
  assert.equal(entries.some(entry => entry.playerId === undefined), false, '不允许出现目标未定的毒液条目');
});

test('旧版 workflow 1 的双毒液申报：其中一命中免疫选手时不再被拦，结算各命中分别计分', () => {
  const g = fixture({ autoConfirmScoreSkills: false, phase: 'playing', workflowVersion: 1 });
  const request = g.request(0, {
    hits: [
      { gameRound: 3, targetRank: 1, targetId: g.ids[3] },
      { gameRound: 4, targetRank: 2, targetId: g.ids[1] },
    ],
  });
  assert.equal(request.payload.hits.length, 2);
  g.action(g.judge, 'resolve_skill', { requestId: request.id, approved: true });
  assert.equal(g.skill(request.id).status, 'approved');
  g.rankAll();
  const normal = g.viperTrace(g.ids[3]);
  const immune = g.viperTrace(g.ids[1]);
  assert.equal(normal.length, 1);
  assert.equal(normal[0].delta, -2);
  assert.equal(normal[0].immune, undefined);
  assert.equal(immune.length, 1);
  assert.equal(immune[0].immune, true);
  assert.equal(immune[0].delta, 0);
  assert.equal(immune[0].attemptedDelta, -2);
});
