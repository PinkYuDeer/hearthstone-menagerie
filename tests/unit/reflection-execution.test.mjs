import { hawkArmorAction } from '../helpers/hawk-armor-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';
import { runtimeSkillEffect } from '../../lib/skills.mjs';
import { projectRoom, roomViewer } from '../../lib/visibility.mjs';
import { setTrustedTavernRound } from '../helpers/rabbit-round-fixture.mjs';

function fixture(roleId = 16, { first = false } = {}) {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, attachmentResolver: (_room, _actor, _request, ids) => ids.map(id => ({ id, url: `/test/${id}`, mimeType: 'image/png' })) });
  const judge = engine.createSession({ name: '反弹执行裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `反弹执行选手${index + 1}`, role: 'player' }));
  const roomId = engine.createRoom(judge.token, { title: '反弹实际执行', settings: { pregameConfirmationVersion: 1 } }).id;
  const room = () => engine.getPrivateRoom(roomId);
  const act = (actor, type, payload = {}) => engine.action(roomId, actor.token, hawkArmorAction(room(), actor, { type, revision: room().revision, ...payload }));
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  const ids = room().players.map(player => player.id);
  setTrustedTavernRound(engine, roomId, 8);
  room().phase = 'pregame'; room().roundNumber = first ? 1 : 2;
  room().current.picks = Object.fromEntries(ids.map((id, index) => [id, [roleId, 12, 7, 11, 20, 21, 4, 6][index]]));
  room().current.god.borrowedRoleId = 6;
  if (!first) Object.assign(room().current.god, { boundPlayerId: ids[7], effectStartRound: 1, boundAtGameRound: 1 });
  const reject = (actor, type, payload = {}, status = 409) => {
    const before = engine.serialize();
    assert.throws(() => act(actor, type, payload), error => error.status === status);
    assert.deepEqual(engine.serialize(), before);
  };
  const request = (actor, payload, type = 'request_skill') => {
    const previous = new Set(room().current.skills.map(skill => skill.id));
    act(actor, type, { payload });
    return room().current.skills.find(skill => !previous.has(skill.id) && skill.kind === (payload.mode ?? 'use')).id;
  };
  const skill = id => room().current.skills.find(skill => skill.id === id);
  const reflect = (targetId = ids[5]) => request(actors[1], { targetId });
  const parrotReflect = (targetId = ids[5]) => {
    request(actors[2], { mode: 'copy', targetId: ids[1] });
    return request(actors[2], { mode: 'use', targetId });
  };
  const start = () => act(judge, 'start_game', { skipPregamePlayerIds: pregamePreparation(room()).waitingIds });
  const view = actor => projectRoom(engine.getRoom(roomId), roomViewer(engine, room(), actor));
  return { engine, roomId, judge, actors, ids, act, reject, request, skill, reflect, parrotReflect, start, view, get room() { return room(); } };
}

for (const roleId of [16]) test(`reflected pregame ability ${roleId} notifies its actual source and waits for that source's acknowledgement`, () => {
  const g = fixture(roleId); g.reflect();
  const id = g.request(g.actors[0], { targetId: g.ids[5] });
  g.act(g.judge, 'acknowledge_skill', { requestId: id });
  const request = g.skill(id);
  assert.deepEqual(roleId === 16 ? runtimeSkillEffect(g.room, request).originalTargetIds : request.targetIds, [g.ids[5]], 'the declaration still preserves the original eligible player');
  assert.deepEqual(request.collaboration.playerIds, [g.ids[0]]);
  g.reject(g.actors[6], 'acknowledge_skill_collaboration', { requestId: id }, 403);
  g.reject(g.judge, 'start_game', { skipPregamePlayerIds: pregamePreparation(g.room).waitingIds });
  g.act(g.actors[0], 'acknowledge_skill_collaboration', { requestId: id });
  g.reject(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id }, 403);
  g.start();
  assert.equal(request.executionConfirmed, undefined);
  g.act(g.judge, 'complete_skill_collaboration', { requestId: id });
  assert.equal(g.skill(id).executionConfirmed, true);
});

test('pangolin automatically declares its opening rule and notifies every affected player after judge receipt', () => {
  const g = fixture(15); g.reflect();
  const request = g.room.current.skills.find(item => item.roleId === 15 && item.playerId === g.ids[0]);
  assert.equal(request.automaticReason, 'entry_execution');
  assert.equal(request.status, 'pending');
  g.reject(g.actors[0], 'request_skill', { payload: {} });
  g.act(g.judge, 'acknowledge_skill', { requestId: request.id });
  const recipients = g.ids.filter(id => ![g.ids[0], g.ids[3]].includes(id));
  assert.deepEqual(g.skill(request.id).collaboration.playerIds, recipients);
  g.reject(g.actors[0], 'acknowledge_skill_collaboration', { requestId: request.id }, 403);
  g.reject(g.judge, 'start_game', { skipPregamePlayerIds: pregamePreparation(g.room).waitingIds });
  for (const playerId of recipients) g.act(g.actors[g.ids.indexOf(playerId)], 'acknowledge_skill_collaboration', { requestId: request.id });
  g.start();
  g.act(g.judge, 'complete_skill_collaboration', { requestId: request.id });
  assert.equal(g.skill(request.id).executionConfirmed, true);
});

test('a newly confirmed reflection archives old acknowledgement and evidence and changes the notified player', () => {
  const g = fixture(16);
  const id = g.request(g.actors[0], { targetId: g.ids[5] });
  g.act(g.judge, 'acknowledge_skill', { requestId: id, requireEvidence: true });
  g.act(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id });
  g.act(g.actors[5], 'reply_skill', { requestId: id, attachments: ['old-target-proof'] });
  const previous = structuredClone(g.skill(id).collaboration);
  g.reflect();
  const request = g.skill(id);
  assert.deepEqual(request.collaboration.playerIds, [g.ids[0]]);
  assert.deepEqual(request.collaboration.acknowledgedPlayerIds, []);
  assert.deepEqual(request.requiredEvidenceFromIds, [g.ids[0]]);
  assert.equal(request.evidenceRevision, 1);
  assert.deepEqual(request.judgeUpdates.find(update => update.kind === 'reflection_retarget').previousState.collaboration, previous);
  assert.equal(request.replies[0].evidenceRevision, 0);
  g.reject(g.actors[5], 'reply_skill', { requestId: id, attachments: ['former-target-proof'] }, 403);
  g.act(g.actors[0], 'acknowledge_skill_collaboration', { requestId: id });
  g.start();
  g.reject(g.judge, 'complete_skill_collaboration', { requestId: id });
  g.act(g.actors[0], 'reply_skill', { requestId: id, attachments: ['actual-source-proof'] });
  g.act(g.judge, 'complete_skill_collaboration', { requestId: id });
  assert.equal(g.skill(id).executionConfirmed, true);
});

test('two reflections restore the original target but never reuse its evidence or earlier acknowledgement', () => {
  const g = fixture(16);
  const id = g.request(g.actors[0], { targetId: g.ids[5] });
  g.act(g.judge, 'acknowledge_skill', { requestId: id, requireEvidence: true });
  g.act(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id });
  g.act(g.actors[5], 'reply_skill', { requestId: id, attachments: ['original-proof'] });
  g.reflect(); g.parrotReflect();
  assert.deepEqual(g.skill(id).collaboration.playerIds, [g.ids[5]]);
  assert.deepEqual(g.skill(id).collaboration.acknowledgedPlayerIds, []);
  assert.equal(g.skill(id).evidenceRevision, 2);
  g.act(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id });
  g.start();
  g.reject(g.judge, 'complete_skill_collaboration', { requestId: id });
  g.act(g.actors[5], 'reply_skill', { requestId: id, attachments: ['fresh-original-proof'] });
  assert.equal(g.skill(id).replies.at(-1).evidenceRevision, 2);
  g.act(g.judge, 'complete_skill_collaboration', { requestId: id });
});

test('withdrawing a reflection before start restores the original target and requires fresh acknowledgement', () => {
  const g = fixture(16), reflectionId = g.reflect();
  const id = g.request(g.actors[0], { targetId: g.ids[5] });
  g.act(g.judge, 'acknowledge_skill', { requestId: id });
  g.act(g.actors[0], 'acknowledge_skill_collaboration', { requestId: id });
  g.act(g.actors[1], 'withdraw_skill', { requestId: reflectionId });
  assert.deepEqual(g.skill(id).collaboration.playerIds, [g.ids[5]]);
  assert.deepEqual(g.skill(id).collaboration.acknowledgedPlayerIds, []);
  g.reject(g.actors[0], 'acknowledge_skill_collaboration', { requestId: id }, 403);
  g.act(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id });
  g.start();
});

test('fox reflection sends the in-game knowledge prompt to the caster and names the original opponent', () => {
  const g = fixture(10); g.reflect(); g.start();
  const id = g.request(g.actors[0], { targetId: g.ids[5], gameRound: 8, effectiveRound: 9 });
  g.act(g.judge, 'resolve_skill', { requestId: id, approved: true });
  assert.deepEqual(g.skill(id).collaboration.playerIds, [g.ids[0]]);
  assert.match(g.skill(id).collaboration.prompt, new RegExp(g.actors[5].name));
  g.reject(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id }, 403);
  g.act(g.actors[0], 'acknowledge_skill_collaboration', { requestId: id });
  assert.ok(g.skill(id).collaboration.completedAt);
});

for (const roleId of [8, 9]) test(`reflected in-game ability ${roleId} routes knowledge and execution to its actual caster`, () => {
  const g = fixture(roleId); g.reflect(); g.start();
  const id = g.request(g.actors[0], { targetId: g.ids[5], effectiveRound: 9 });
  g.act(g.judge, 'acknowledge_skill', { requestId: id, ...(roleId === 9 ? { payload: { canUpgrade: true } } : {}) });
  assert.deepEqual(g.skill(id).collaboration.playerIds, [g.ids[0]]);
  assert.match(g.skill(id).collaboration.prompt, /第 9 回合/);
  g.reject(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id }, 403);
  g.act(g.actors[0], 'acknowledge_skill_collaboration', { requestId: id });
  g.act(g.judge, 'complete_skill_collaboration', { requestId: id });
  assert.equal(g.skill(id).executionConfirmed, true);
  assert.ok(g.room.current.rankings.every(id => id == null));
});

test('first-game God reflection retargets a continuous fox restriction from round nine and resets knowledge', () => {
  const g = fixture(10, { first: true });
  g.room.current.picks[g.ids[1]] = 2;
  g.room.current.god.borrowedRoleId = 12;
  g.request(g.judge, { targetId: g.ids[5] }, 'request_god_skill');
  g.start();
  const id = g.request(g.actors[0], { targetId: g.ids[5], gameRound: 8, effectiveRound: 9 });
  g.act(g.judge, 'resolve_skill', { requestId: id, approved: true });
  assert.deepEqual(g.skill(id).collaboration.playerIds, [g.ids[5]]);
  g.act(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id });
  g.act(g.judge, 'bind_god', { gameRound: 8, playerId: g.ids[7] });
  assert.deepEqual(g.skill(id).collaboration.playerIds, [g.ids[0]]);
  assert.deepEqual(g.skill(id).collaboration.acknowledgedPlayerIds, []);
  assert.equal(g.skill(id).collaboration.completedAt, null);
  assert.match(g.skill(id).collaboration.prompt, /第 9 回合起/);
  assert.match(g.skill(id).collaboration.prompt, new RegExp(g.actors[5].name));
  g.act(g.actors[0], 'acknowledge_skill_collaboration', { requestId: id });
  assert.ok(g.skill(id).collaboration.completedAt);
});

for (const layers of [1, 2]) test(`hawk reflection ${layers} layer(s) notifies the final person with the two-Dark-Gifts restriction`, () => {
  const g = fixture(16); g.reflect();
  if (layers === 2) g.parrotReflect();
  const id = g.request(g.actors[0], { targetId: g.ids[5] });
  g.act(g.judge, 'acknowledge_skill', { requestId: id });
  const targetId = layers === 1 ? g.ids[0] : g.ids[5];
  assert.deepEqual(g.skill(id).collaboration.playerIds, [targetId]);
  assert.equal(runtimeSkillEffect(g.room, g.skill(id)).reflectionCount, layers);
  assert.match(g.skill(id).collaboration.prompt, /最多使用两次黑暗之赐/);
  g.act(g.actors[g.ids.indexOf(targetId)], 'acknowledge_skill_collaboration', { requestId: id });
  g.start();
  g.act(g.judge, 'complete_skill_collaboration', { requestId: id });
});

test('parrot-copied hawk reflection acts on the parrot rather than the original hawk', () => {
  const g = fixture(16);
  g.room.current.picks[g.ids[0]] = 7; g.room.current.picks[g.ids[2]] = 2; g.room.current.picks[g.ids[6]] = 16;
  g.reflect();
  const copiedId = g.request(g.actors[0], { mode: 'copy', targetId: g.ids[6] });
  g.act(g.judge, 'resolve_skill', { requestId: copiedId, approved: true });
  const id = g.request(g.actors[0], { mode: 'use', targetId: g.ids[5] });
  g.act(g.judge, 'acknowledge_skill', { requestId: id });
  assert.deepEqual(g.skill(id).collaboration.playerIds, [g.ids[0]]);
  assert.equal(runtimeSkillEffect(g.room, g.skill(id)).roleId, 16);
  assert.match(g.skill(id).collaboration.prompt, /两次黑暗之赐/);
  g.reject(g.actors[6], 'acknowledge_skill_collaboration', { requestId: id }, 403);
});

test('God-borrowed hawk reflection acts on the bound player', () => {
  const g = fixture(5); g.room.current.god.borrowedRoleId = 16; g.reflect();
  const id = g.request(g.judge, { targetId: g.ids[5] }, 'request_god_skill');
  g.act(g.judge, 'acknowledge_skill', { requestId: id });
  assert.deepEqual(g.skill(id).collaboration.playerIds, [g.ids[7]]);
  assert.match(g.skill(id).collaboration.prompt, /两次黑暗之赐/);
  g.act(g.actors[7], 'acknowledge_skill_collaboration', { requestId: id });
  g.start();
  g.act(g.judge, 'complete_skill_collaboration', { requestId: id });
});

test('first-game God reflection moves a continuous hawk requirement only from round nine', () => {
  const g = fixture(16, { first: true });
  g.room.current.picks[g.ids[1]] = 2; g.room.current.god.borrowedRoleId = 12;
  g.request(g.judge, { targetId: g.ids[5] }, 'request_god_skill');
  const id = g.request(g.actors[0], { targetId: g.ids[5] });
  g.act(g.judge, 'acknowledge_skill', { requestId: id });
  assert.deepEqual(g.skill(id).collaboration.playerIds, [g.ids[5]]);
  g.act(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id });
  g.start();
  g.act(g.judge, 'complete_skill_collaboration', { requestId: id });
  g.act(g.judge, 'bind_god', { gameRound: 8, playerId: g.ids[7] });
  assert.deepEqual(g.skill(id).collaboration.playerIds, [g.ids[0]]);
  assert.equal(g.skill(id).collaboration.completedAt, null);
  assert.equal(runtimeSkillEffect(g.room, g.skill(id)).effectiveFromRound, 9);
  assert.match(g.skill(id).collaboration.prompt, /第 9 回合/);
  assert.match(g.skill(id).collaboration.prompt, /仍按原声明执行/);
  g.act(g.actors[0], 'acknowledge_skill_collaboration', { requestId: id });
  g.act(g.judge, 'complete_skill_collaboration', { requestId: id });
  assert.equal(g.skill(id).executionConfirmed, true);
});

for (const originalCanUpgrade of [false, true]) test(`rabbit reflection reopens the original ${originalCanUpgrade} gold judgment for the new actual person`, () => {
  const g = fixture(9, { first: true });
  g.room.current.picks[g.ids[1]] = 2;
  g.room.current.god.borrowedRoleId = 12;
  g.request(g.judge, { targetId: g.ids[5] }, 'request_god_skill');
  g.start();
  const id = g.request(g.actors[0], { targetId: g.ids[5], effectiveRound: 9 });
  g.act(g.judge, 'acknowledge_skill', { requestId: id, payload: { canUpgrade: originalCanUpgrade } });
  assert.equal(g.skill(id).canUpgradeForPlayerId, g.ids[5]);
  if (originalCanUpgrade) g.act(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id });
  g.act(g.judge, 'bind_god', { gameRound: 8, playerId: g.ids[7] });
  const request = g.skill(id);
  assert.equal(request.status, 'pending');
  assert.equal(request.payload.canUpgrade, undefined);
  assert.equal(request.canUpgradeForPlayerId, undefined);
  assert.equal(request.conditionReviewRequired, true);
  assert.equal(request.executionStatus, 'awaiting_condition');
  assert.equal(request.collaboration, undefined);
  assert.deepEqual(runtimeSkillEffect(g.room, request).targetIds, [g.ids[0]]);
  assert.equal(request.judgeUpdates.find(update => update.kind === 'rabbit_condition_reopened').previousCanUpgrade, originalCanUpgrade);
  g.reject(g.judge, 'acknowledge_skill', { requestId: id }, 400);
  const actualCanUpgrade = !originalCanUpgrade;
  g.act(g.judge, 'acknowledge_skill', { requestId: id, payload: { canUpgrade: actualCanUpgrade } });
  assert.equal(g.skill(id).canUpgradeForPlayerId, g.ids[0]);
  assert.equal(g.skill(id).conditionReviewRequired, undefined);
  assert.equal(g.skill(id).payload.canUpgrade, actualCanUpgrade);
  if (actualCanUpgrade) {
    assert.deepEqual(g.skill(id).collaboration.playerIds, [g.ids[0]]);
    g.reject(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id }, 403);
    g.act(g.actors[0], 'acknowledge_skill_collaboration', { requestId: id });
    g.act(g.judge, 'complete_skill_collaboration', { requestId: id });
  } else {
    assert.equal(g.skill(id).executionStatus, 'ineffective');
    assert.equal(g.skill(id).collaboration, undefined);
    assert.equal(runtimeSkillEffect(g.room, g.skill(id)).ineffective, true);
  }
});

test('reflected lion judge completion registers the caster at the next elimination place and actual round once', () => {
  const g = fixture(1); g.reflect(); g.start();
  const id = g.request(g.actors[0], { targetId: g.ids[5], gameRound: 10 });
  g.act(g.judge, 'acknowledge_skill', { requestId: id });
  assert.deepEqual(g.skill(id).collaboration.playerIds, [g.ids[0]]);
  g.act(g.actors[0], 'acknowledge_skill_collaboration', { requestId: id });
  g.act(g.judge, 'complete_skill_collaboration', { requestId: id });
  assert.equal(g.room.current.rankings[7], g.ids[0]);
  assert.equal(g.room.current.eliminationRounds[g.ids[0]], 10);
  const completed = structuredClone(g.skill(id));
  g.act(g.judge, 'complete_skill_collaboration', { requestId: id });
  assert.deepEqual(g.skill(id), completed);
  assert.equal(g.room.current.rankings.filter(id => id === g.ids[0]).length, 1);
});

test('ordinary lion completion still leaves rank registration to the judge', () => {
  const g = fixture(1); g.start();
  const id = g.request(g.actors[0], { targetId: g.ids[5], gameRound: 10 });
  g.act(g.judge, 'acknowledge_skill', { requestId: id });
  g.act(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id });
  g.act(g.judge, 'complete_skill_collaboration', { requestId: id });
  assert.ok(g.room.current.rankings.every(id => id == null));
});

test('returning an execution to a giant-protected God subject creates no impossible execution task', () => {
  const g = fixture(16);
  g.room.current.picks[g.ids[0]] = 11;
  g.room.current.god.borrowedRoleId = 16;
  g.room.current.god.boundPlayerId = g.ids[0];
  g.reflect();
  const id = g.request(g.judge, { targetId: g.ids[5] }, 'request_god_skill');
  g.act(g.judge, 'acknowledge_skill', { requestId: id });
  assert.equal(runtimeSkillEffect(g.room, g.skill(id)).immune, true);
  assert.equal(g.skill(id).executionStatus, 'immune');
  assert.equal(g.skill(id).collaboration, undefined);
  g.start();
});

test('first-game God reflection cannot redirect an opening-turn pangolin instruction', () => {
  const g = fixture(15, { first: true });
  g.room.current.picks[g.ids[1]] = 2;
  g.room.current.god.borrowedRoleId = 12;
  g.request(g.judge, { targetId: g.ids[5] }, 'request_god_skill');
  const id = g.room.current.skills.find(item => item.roleId === 15 && item.playerId === g.ids[0]).id;
  g.act(g.judge, 'acknowledge_skill', { requestId: id });
  const recipients = g.ids.filter(playerId => ![g.ids[0], g.ids[3]].includes(playerId));
  assert.deepEqual(g.skill(id).collaboration.playerIds, recipients);
  assert.equal(runtimeSkillEffect(g.room, g.skill(id)).reflectionCount, 0);
  for (const playerId of recipients) g.act(g.actors[g.ids.indexOf(playerId)], 'acknowledge_skill_collaboration', { requestId: id });
  g.start();
  g.act(g.judge, 'bind_god', { gameRound: 8, playerId: g.ids[7] });
  assert.deepEqual(g.skill(id).collaboration.playerIds, recipients);
  assert.equal(runtimeSkillEffect(g.room, g.skill(id)).reflectionCount, 0);
});

test('runtime target is visible to its caster and judge, while reflection donors stay private until settlement', () => {
  const g = fixture(16); g.reflect();
  const id = g.request(g.actors[0], { targetId: g.ids[5] });
  g.act(g.judge, 'acknowledge_skill', { requestId: id });
  const own = g.view(g.actors[0]).current.skills.find(skill => skill.id === id);
  assert.deepEqual(own.runtimeEffect.targetIds, [g.ids[0]]);
  assert.equal(own.runtimeEffect.reflectionCount, 1);
  assert.equal(own.runtimeEffect.reflectionLayers, undefined);
  assert.equal(own.runtimeEffect.reflectionRequestIds, undefined);
  assert.equal(own.runtimeEffectSignature, undefined);
  const judge = g.view(g.judge).current.skills.find(skill => skill.id === id);
  assert.equal(judge.runtimeEffect.reflectionLayers.length, 1);
  const formerTarget = g.view(g.actors[5]).current.skills.find(skill => skill.id === id);
  assert.equal(formerTarget.visibility, 'status');
  assert.equal(formerTarget.runtimeEffect, undefined);
});

test('turtle is an automatic scoring passive and never creates selector, commander or screenshot tasks', () => {
  const g = fixture(5); g.reflect();
  g.start();
  const request = g.room.current.skills.find(item => item.playerId === g.ids[0] && item.roleId === 5);
  assert.equal(request.status, 'approved');
  assert.equal(request.automatic, true);
  assert.deepEqual(request.targetIds, []);
  assert.equal(request.collaboration, undefined);
  assert.equal(request.evidenceRequired, false);
  assert.equal(runtimeSkillEffect(g.room, request).reflectionCount, 0);
  g.reject(g.judge, 'notify_skill', { requestId: request.id });
  g.reject(g.actors[0], 'request_skill', { payload: {} });
  g.reject(g.actors[5], 'reply_skill', { requestId: request.id, attachments: ['unnecessary-proof'] }, 403);
});

/** Exercise the public action contract through a real first game and second
 * draft rather than injecting picks, binding or approved requests. */
function normalSecondGame(roleId = 5, { banSkunk = false } = {}) {
  const engine = new TournamentEngine({}, { randomInt: max => max - 1 });
  const judge = engine.createSession({ name: '三层反弹裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `三层反弹选手${index + 1}`, role: 'player' }));
  const roomId = engine.createRoom(judge.token, { title: '正常选角三层反弹', plannedRounds: 2, settings: { pregameConfirmationVersion: 1 } }).id;
  const room = () => engine.getPrivateRoom(roomId);
  const act = (actor, type, payload = {}) => engine.action(roomId, actor.token, hawkArmorAction(room(), actor, { type, revision: room().revision, ...payload }));
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  const ids = room().players.map(player => player.id);
  const reject = (actor, type, payload = {}, status = 409) => {
    const before = engine.serialize();
    assert.throws(() => act(actor, type, payload), error => error.status === status);
    assert.deepEqual(engine.serialize(), before);
  };
  const start = () => act(judge, 'start_game', { skipPregamePlayerIds: pregamePreparation(room()).waitingIds });
  const settle = () => {
    const rankings = [...room().current.rankings];
    for (const playerId of ids.filter(id => !rankings.includes(id))) rankings[rankings.indexOf(null)] = playerId;
    rankings.forEach((playerId, index) => act(judge, 'rank', { playerId, rank: index + 1 }));
    act(judge, 'finish_game');
    if (room().phase === 'postgame') act(judge, 'prepare_settlement');
  };
  act(judge, 'draw');
  assert.deepEqual(ids.map(id => room().current.picks[id]), [2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(room().current.bans, {});
  act(judge, 'choose_god_role', { roleId: 14 });
  act(judge, 'advance'); start();
  act(judge, 'bind_god', { gameRound: 8, playerId: ids[7] });
  settle(); act(judge, 'confirm_settlement');
  assert.deepEqual(room().current.banOrder, [ids[7], ids[6], ids[5]]);
  act(actors[7], 'stage_draft', { roleId: banSkunk ? 21 : 12, roles: [banSkunk ? 12 : roleId === 1 ? 5 : 1], confirmed: true });
  act(actors[6], 'stage_draft', { roleId: 7, roles: [2, 3], confirmed: true });
  act(actors[5], 'stage_draft', { roleId, roles: [4, 6, 8], confirmed: true });
  [10, 11, 13, 14, banSkunk ? 19 : 21].forEach((roleId, index) => act(actors[index], 'pick', { roleId }));
  for (let index = 0; index < 5; index++) act(actors[index], 'confirm_pick_animal', { draftRound: room().roundNumber, expectedRoleId: room().current.picks[ids[index]] });
  act(judge, 'advance');
  assert.equal(room().phase, 'pregame');
  assert.equal(room().current.god.boundPlayerId, ids[7]);
  const request = (actor, payload, type = 'request_skill') => {
    const previous = new Set(room().current.skills.map(skill => skill.id));
    act(actor, type, { payload });
    return room().current.skills.find(skill => !previous.has(skill.id) && skill.kind === (payload.mode ?? 'use')).id;
  };
  return { engine, roomId, judge, actors, ids, act, reject, start, settle, request, skill: id => room().current.skills.find(skill => skill.id === id), get room() { return room(); } };
}

test('judge can retarget an already approved skunk reflection declaration', () => {
  const g = normalSecondGame(5);
  const requestId = g.request(g.actors[7], { targetId: g.ids[0] });
  assert.equal(g.skill(requestId).status, 'approved');
  g.act(g.judge, 'revise_skill', { requestId, payload: { targetId: g.ids[2] }, note: '裁判修正反弹对象' });
  assert.equal(g.skill(requestId).payload.targetId, g.ids[2]);
  assert.equal(g.skill(requestId).summary.includes(g.actors[2].name), true);
  assert.equal(g.skill(requestId).judgeUpdates.at(-1).kind, 'request_revision');
});

for (const roleId of [1, 16]) test(`normal draft permits native skunk, parrot and God coatings to redirect ability ${roleId} and settle three layers`, () => {
  const g = normalSecondGame(roleId);
  g.reject(g.judge, 'choose_god_role', { roleId: 7 });
  g.reject(g.judge, 'choose_god_role', { roleId });
  g.act(g.judge, 'choose_god_role', { roleId: 12 });
  const nativeId = g.request(g.actors[7], { targetId: g.ids[0] });
  const copyId = g.request(g.actors[6], { mode: 'copy', targetId: g.ids[7] });
  assert.equal(g.skill(copyId).payload.copiedRoleId, 12);
  const parrotId = g.request(g.actors[6], { mode: 'use', targetId: g.ids[0] });
  const godId = g.request(g.judge, { targetId: g.ids[0] }, 'request_god_skill');
  for (const id of [nativeId, parrotId, godId]) assert.equal(g.skill(id).status, 'approved');
  if (roleId === 1) g.start();
  const id = g.request(g.actors[5], { targetId: g.ids[0], ...(roleId === 1 ? { gameRound: 10 } : {}) });
  g.act(g.judge, 'acknowledge_skill', { requestId: id });
  const runtime = runtimeSkillEffect(g.room, g.skill(id));
  assert.deepEqual(runtime.reflectionRequestIds, [nativeId, parrotId, godId]);
  assert.deepEqual(runtime.targetIds, [g.ids[5]]);
  assert.deepEqual(g.skill(id).collaboration.playerIds, [g.ids[5]]);
  assert.deepEqual(g.skill(id).collaboration.evidencePlayerIds, [g.ids[5]]);
  if (roleId === 1) {
    assert.match(g.skill(id).collaboration.prompt, /停止游戏操作/);
  } else {
    assert.match(g.skill(id).collaboration.prompt, /两次黑暗之赐/);
    g.reject(g.actors[0], 'acknowledge_skill_collaboration', { requestId: id }, 403);
  }
  g.act(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id });
  if (roleId === 16) g.start();
  g.act(g.judge, 'complete_skill_collaboration', { requestId: id });
  g.settle();
  assert.equal(g.room.phase, 'settlement');
  const trace = g.room.current.skillTrace.filter(entry => entry.nonScoreReflection && entry.reflectedRequestId === id);
  assert.deepEqual(trace.map(entry => entry.requestId), [nativeId, parrotId, godId]);
  assert.deepEqual(trace.map(entry => entry.delta), [0.5, -0.5, 0.5]);
  assert.deepEqual(trace.map(entry => entry.reflectionLayerIndex), [0, 1, 2]);
  assert.equal(trace[2].actorType, 'god');
  assert.equal(trace[2].ownerId, g.room.god.id);
  const restored = new TournamentEngine(g.engine.serialize());
  const restoredRoom = restored.getPrivateRoom(g.roomId);
  assert.equal(restoredRoom.current.god.borrowedRoleId, 12);
  assert.deepEqual(restoredRoom.current.skillTrace, g.room.current.skillTrace);
  restored.action(g.roomId, g.judge.token, { type: 'confirm_settlement', revision: restoredRoom.revision });
  assert.equal(restored.getPrivateRoom(g.roomId).phase, 'finished');
  const final = restored.getPrivateRoom(g.roomId).rounds[1];
  assert.equal(final.god.borrowedRoleId, 12);
  assert.deepEqual(final.skillTrace.filter(entry => entry.nonScoreReflection).map(entry => entry.delta), [0.5, -0.5, 0.5]);
});

test('God duplicate exception is exclusive to unbanned skunk and never bypasses a draft ban', () => {
  const g = normalSecondGame(5, { banSkunk: true });
  g.reject(g.judge, 'choose_god_role', { roleId: 12 });
  g.reject(g.judge, 'choose_god_role', { roleId: 7 });
  g.reject(g.judge, 'choose_god_role', { roleId: 21 });
  g.act(g.judge, 'choose_god_role', { roleId: 20 });
  assert.equal(g.room.current.god.borrowedRoleId, 20);
});
