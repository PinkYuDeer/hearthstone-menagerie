import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { calcSettlement, roleForSkill } from '../../lib/skills.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';
import { projectRoom, roomViewer } from '../../lib/visibility.mjs';

function game(roles = [25, 16, 7, 12, 11, 1, 1, 1], options = {}) {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, autoConfirmScoreSkills: true, executionWorkflowVersion: 2, ...options });
  const judge = engine.createSession({ name: '飞鸟裁判#1234', role: 'judge' });
  const helper = engine.createSession({ name: '飞鸟副裁判#1234', role: 'judge' });
  const outsider = engine.createSession({ name: '场外裁判#1234', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `飞鸟选手${index + 1}#1234`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '新飞鸟赛事', plannedRounds: 1 }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (actor, type, payload = {}) => engine.action(id, actor.token, { type, ...payload, revision: room().revision });
  const reject = (actor, type, payload, status) => {
    const before = engine.serialize();
    assert.throws(() => act(actor, type, payload), error => error.status === status);
    assert.deepEqual(engine.serialize(), before, 'invalid requests leave the complete room unchanged');
  };
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  act(helper, 'join_judge');
  const ids = room().players.map(player => player.id);
  room().phase = 'pregame';
  room().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, roles[index]]));
  const request = (index, payload) => { act(actors[index], 'request_skill', { payload }); return room().current.skills.at(-1).id; };
  const skill = requestId => room().current.skills.find(request => request.id === requestId);
  const view = actor => projectRoom(room(), roomViewer(engine, room(), actor));
  const score = index => calcSettlement({ ...room(), current: { ...room().current, rankings: ids } }).results.find(result => result.playerId === ids[index]).skillScore;
  const fields = (killer = 1, victim = 5, gameRound = 7) => ({ killerId: ids[killer], victimId: ids[victim], gameRound, lethal: true });
  return { engine, judge, helper, outsider, actors, ids, act, reject, request, skill, view, score, fields, get room() { return room(); } };
}

test('flamingo declaration auto-confirms and keeps its target private until settlement without notifying it', () => {
  const g = game(), id = g.request(0, { targetId: g.ids[1] });
  const request = g.skill(id);
  assert.equal(request.status, 'approved');
  assert.equal(request.collaboration, undefined);
  assert.equal(pregamePreparation(g.room).participants.find(participant => participant.id === g.ids[0]).status, 'approved');
  for (const phase of ['pregame', 'playing', 'postgame']) {
    g.room.phase = phase;
    for (const actor of [g.actors[1], g.actors[6], g.outsider]) {
      const projected = g.view(actor).current.skills.find(item => item.id === id);
      assert.equal(projected.visibility, 'status');
      for (const field of ['payload', 'targetIds', 'summary', 'runtimeEffect', 'collaboration']) assert.equal(projected[field], undefined, `${phase} hides ${field}`);
    }
    assert.equal(g.view(g.actors[0]).current.skills.find(item => item.id === id).payload.targetId, g.ids[1]);
    assert.equal(g.view(g.helper).current.skills.find(item => item.id === id).payload.targetId, g.ids[1]);
  }
  g.reject(g.helper, 'notify_skill', { requestId: id }, 409);
  g.room.phase = 'settlement';
  assert.equal(g.view(g.actors[1]).current.skills.find(item => item.id === id).payload.targetId, g.ids[1]);
});

test('flamingo rejects self and immune bear targets, and allows its pregame choice to be withdrawn or revised', () => {
  const g = game();
  g.reject(g.actors[0], 'request_skill', { payload: { targetId: g.ids[0] } }, 400);
  g.reject(g.actors[0], 'request_skill', { payload: { targetId: g.ids[4] } }, 409);
  const id = g.request(0, { targetId: g.ids[1] });
  g.act(g.helper, 'revise_skill', { requestId: id, payload: { targetId: g.ids[5] } });
  assert.equal(g.skill(id).payload.targetId, g.ids[5]);
  g.act(g.actors[0], 'withdraw_skill', { requestId: id });
  assert.equal(g.skill(id).status, 'rejected');
  const next = g.request(0, { targetId: g.ids[6] });
  assert.equal(g.skill(next).status, 'approved');
  assert.equal(g.skill(next).payload.targetId, g.ids[6]);
});

test('flamingo owner reports target kills for judge confirmation; shared direct registrations score only once', () => {
  const g = game(), id = g.request(0, { targetId: g.ids[1] });
  g.room.phase = 'playing';
  g.reject(g.actors[1], 'record_combat', { skillRequestId: id, ...g.fields() }, 403);
  g.reject(g.actors[0], 'record_combat', { skillRequestId: id, ...g.fields(0) }, 400);
  g.reject(g.actors[0], 'record_combat', { skillRequestId: id, ...g.fields(), lethal: false }, 400);
  g.act(g.actors[0], 'record_combat', { skillRequestId: id, ...g.fields() });
  const report = g.room.current.combatReports.at(-1);
  assert.equal(report.status, 'pending');
  assert.equal(g.room.current.combatEvents.length, 0);
  assert.equal(g.score(0), -1.5, 'pending claims do not replace the no-kill penalty');
  g.reject(g.actors[0], 'resolve_combat_report', { reportId: report.id, approved: true }, 403);
  g.reject(g.outsider, 'resolve_combat_report', { reportId: report.id, approved: true }, 403);
  g.act(g.helper, 'record_combat', { skillRequestId: id, ...g.fields() });
  g.act(g.judge, 'resolve_combat_report', { reportId: report.id, approved: true });
  assert.equal(g.room.current.combatEvents.length, 1);
  assert.equal(g.score(0), 1.5);
  g.act(g.judge, 'remove_combat_report', { reportId: report.id });
  assert.equal(g.room.current.combatEvents.length, 1, 'a separately judge-recorded kill survives report removal');
  g.act(g.helper, 'record_combat', { skillRequestId: id, ...g.fields(1, 0, 9) });
  assert.equal(g.score(0), 1.5, 'the target killing its owner divides the complete +3 bonus');
  assert.equal(g.score(1), 1.5);
});

test('parrot copies flamingo and declares its own secret target without leaking through collaboration', () => {
  const g = game();
  const copy = g.request(2, { mode: 'copy', targetId: g.ids[0] });
  assert.equal(g.skill(copy).status, 'approved');
  const use = g.request(2, { mode: 'use', targetId: g.ids[1] });
  assert.equal(roleForSkill(g.room, g.skill(use)), 25);
  assert.equal(g.skill(use).status, 'approved');
  assert.equal(g.skill(use).collaboration, undefined);
  assert.equal(g.view(g.actors[1]).current.skills.find(item => item.id === use).payload, undefined);
  g.room.phase = 'playing';
  g.act(g.actors[2], 'record_combat', { skillRequestId: use, ...g.fields() });
  const report = g.room.current.combatReports.at(-1);
  g.act(g.helper, 'resolve_combat_report', { reportId: report.id, approved: true });
  assert.equal(g.score(2), 1.5);
});

test('new hawk armor map notifies every actual eligible player; each must acknowledge before the judge confirms execution', () => {
  const g = game();
  const values = [12, 5, 0, 8, 16, 4, 11, 10];
  const initialArmorByPlayer = Object.fromEntries(g.ids.map((id, index) => [id, values[index]]));
  const id = g.request(1, { armorBased: true, initialArmorByPlayer });
  assert.equal(g.skill(id).status, 'pending');
  g.act(g.helper, 'resolve_skill', { requestId: id, approved: true });
  const eligible = [0, 3, 6, 7].map(index => g.ids[index]);
  assert.deepEqual(g.skill(id).collaboration.playerIds.sort(), [...eligible].sort());
  assert.equal(g.skill(id).collaboration.mode, 'two_step');
  assert.equal(g.skill(id).collaboration.autoCompleteOnAcknowledgement, false);
  assert.equal(pregamePreparation(g.room).participants.find(participant => participant.id === g.ids[1]).status, 'pending');
  g.reject(g.actors[2], 'acknowledge_skill_collaboration', { requestId: id }, 403);
  for (const playerId of eligible.slice(0, -1)) g.act(g.actors[g.ids.indexOf(playerId)], 'acknowledge_skill_collaboration', { requestId: id });
  assert.equal(pregamePreparation(g.room).awaitingAcknowledgementCount, 1);
  g.act(g.actors[7], 'acknowledge_skill_collaboration', { requestId: id });
  assert.equal(pregamePreparation(g.room).awaitingAcknowledgementCount, 0);
  assert.equal(g.skill(id).collaboration.completedAt, null);
  g.room.phase = 'playing';
  g.reject(g.actors[1], 'complete_skill_collaboration', { requestId: id }, 403);
  g.act(g.helper, 'complete_skill_collaboration', { requestId: id });
  assert.ok(g.skill(id).collaboration.completedAt);
  assert.equal(g.skill(id).executionConfirmed, true);
});

test('hawk armor corrections update recipients and clear obsolete confirmations before settlement', () => {
  const g = game();
  const armor = Object.fromEntries(g.ids.map((id, index) => [id, index === 2 ? 20 : 15]));
  const id = g.request(1, { armorBased: true, initialArmorByPlayer: armor });
  g.act(g.judge, 'resolve_skill', { requestId: id, approved: true });
  g.act(g.actors[2], 'acknowledge_skill_collaboration', { requestId: id });
  assert.deepEqual(g.skill(id).collaboration.acknowledgedPlayerIds, [g.ids[2]]);
  const revised = { ...armor, [g.ids[2]]: 15, [g.ids[5]]: 20 };
  g.act(g.helper, 'revise_skill', { requestId: id, payload: { armorBased: true, initialArmorByPlayer: revised } });
  assert.deepEqual(g.skill(id).collaboration.playerIds, [g.ids[5]]);
  assert.deepEqual(g.skill(id).collaboration.acknowledgedPlayerIds, []);
  assert.equal(g.view(g.actors[2]).current.skills.find(item => item.id === id).collaboration, undefined);
  g.act(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id });
  const saved = g.engine.serialize();
  const restored = new TournamentEngine(saved);
  const recovered = restored.getPrivateRoom(g.room.id).current.skills.find(item => item.id === id);
  assert.deepEqual(recovered.payload.initialArmorByPlayer, revised);
  assert.deepEqual(recovered.collaboration.playerIds, [g.ids[5]]);
  assert.deepEqual(recovered.collaboration.acknowledgedPlayerIds, [g.ids[5]]);
});

for (const equalArmor of [false, true]) test(`hawk ${equalArmor ? 'equal' : 'highest'} armor needs no recipient or self-acknowledgement and completes pregame preparation`, () => {
  const g = game([16, 1, 1, 1, 11, 1, 1, 1]);
  g.act(g.judge, 'choose_god_role', { roleId: 2 });
  const initialArmorByPlayer = Object.fromEntries(g.ids.map((id, index) => [id, equalArmor || index === 0 ? 10 : 0]));
  const id = g.request(0, { armorBased: true, initialArmorByPlayer });
  g.act(g.judge, 'resolve_skill', { requestId: id, approved: true });
  assert.equal(g.skill(id).status, 'approved');
  assert.equal(g.skill(id).collaboration, undefined);
  const preparation = pregamePreparation(g.room);
  assert.equal(preparation.participants.find(participant => participant.id === g.ids[0]).status, 'approved');
  assert.equal(preparation.awaitingAcknowledgementCount, 0);
  assert.equal(preparation.ready, true);
  assert.equal(g.view(g.actors[0]).current.skills.find(item => item.id === id).collaboration, undefined);
});

test('hawk correction from recipients to none clears notification and restoring recipients requires fresh acknowledgement', () => {
  const g = game([16, 1, 1, 1, 11, 1, 1, 1]);
  g.act(g.judge, 'choose_god_role', { roleId: 2 });
  const initialArmorByPlayer = Object.fromEntries(g.ids.map((id, index) => [id, index === 1 ? 10 : 0]));
  const id = g.request(0, { armorBased: true, initialArmorByPlayer });
  g.act(g.judge, 'resolve_skill', { requestId: id, approved: true });
  g.act(g.actors[1], 'acknowledge_skill_collaboration', { requestId: id });
  assert.deepEqual(g.skill(id).collaboration.acknowledgedPlayerIds, [g.ids[1]]);
  const noRecipients = Object.fromEntries(g.ids.map(playerId => [playerId, 10]));
  g.act(g.helper, 'revise_skill', { requestId: id, payload: { armorBased: true, initialArmorByPlayer: noRecipients } });
  assert.equal(g.skill(id).collaboration, undefined);
  assert.equal(g.view(g.actors[1]).current.skills.find(item => item.id === id).collaboration, undefined);
  assert.equal(pregamePreparation(g.room).ready, true);
  g.act(g.helper, 'revise_skill', { requestId: id, payload: { armorBased: true, initialArmorByPlayer } });
  assert.deepEqual(g.skill(id).collaboration.playerIds, [g.ids[1]]);
  assert.deepEqual(g.skill(id).collaboration.acknowledgedPlayerIds, []);
  assert.equal(pregamePreparation(g.room).ready, false);
  g.act(g.actors[1], 'acknowledge_skill_collaboration', { requestId: id });
  assert.equal(pregamePreparation(g.room).ready, true);
});

test('new native, copied and borrowed hawk declarations cannot bypass the complete armor map with a directed target', () => {
  const native = game();
  native.reject(native.actors[1], 'request_skill', { payload: { targetId: native.ids[5] } }, 400);
  const copy = native.request(2, { mode: 'copy', targetId: native.ids[1] });
  native.act(native.judge, 'resolve_skill', { requestId: copy, approved: true });
  native.reject(native.actors[2], 'request_skill', { payload: { mode: 'use', targetId: native.ids[5] } }, 400);
  const borrowed = game([25, 1, 7, 12, 11, 1, 1, 1]);
  borrowed.act(borrowed.judge, 'choose_god_role', { roleId: 16 });
  borrowed.reject(borrowed.judge, 'request_god_skill', { payload: { targetId: borrowed.ids[5] } }, 400);
});

test('hawk prepares before play, declares hero armor after entering play, then receives judge review and per-recipient acknowledgement', () => {
  const g = game([16, 1, 1, 1, 11, 1, 1, 1]);
  g.act(g.judge, 'choose_god_role', { roleId: 2 });
  const id = g.request(0, { armorBased: true, awaitingArmor: true });
  g.act(g.helper, 'resolve_skill', { requestId: id, approved: true });
  assert.equal(g.skill(id).payload.awaitingArmor, true);
  assert.equal(g.skill(id).collaboration, undefined);
  assert.equal(pregamePreparation(g.room).ready, true);
  const initialArmorByPlayer = Object.fromEntries(g.ids.map((playerId, index) => [playerId, [5, 12, 0, 0, 20, 0, 0, 10][index]]));
  const declaration = { requestId: id, payload: { armorBased: true, initialArmorByPlayer } };
  g.reject(g.actors[0], 'declare_hawk_armor', declaration, 409);
  g.act(g.judge, 'start_game');
  g.reject(g.actors[1], 'declare_hawk_armor', declaration, 403);
  g.reject(g.outsider, 'declare_hawk_armor', declaration, 403);
  g.reject(g.actors[0], 'declare_hawk_armor', { requestId: id, payload: { armorBased: true, initialArmorByPlayer: { [g.ids[0]]: 5 } } }, 400);
  g.act(g.actors[0], 'declare_hawk_armor', declaration);
  assert.equal(g.skill(id).status, 'pending');
  assert.equal(g.skill(id).payload.awaitingArmor, undefined);
  assert.deepEqual(g.skill(id).payload.initialArmorByPlayer, initialArmorByPlayer);
  assert.equal(g.skill(id).collaboration, undefined, 'unreviewed armor never starts target notifications');
  const pendingTargetView = g.view(g.actors[1]).current.skills.find(item => item.id === id);
  assert.equal(pendingTargetView.payload, undefined);
  assert.equal(pendingTargetView.collaboration, undefined);
  assert.deepEqual(g.view(g.actors[0]).current.skills.find(item => item.id === id).payload.initialArmorByPlayer, initialArmorByPlayer);
  assert.deepEqual(g.view(g.helper).current.skills.find(item => item.id === id).payload.initialArmorByPlayer, initialArmorByPlayer);
  g.reject(g.actors[0], 'declare_hawk_armor', declaration, 409);
  g.act(g.helper, 'resolve_skill', { requestId: id, approved: true });
  assert.deepEqual(g.skill(id).collaboration.playerIds.sort(), [g.ids[1], g.ids[7]].sort());
  g.reject(g.helper, 'complete_skill_collaboration', { requestId: id }, 409);
  g.act(g.actors[1], 'acknowledge_skill_collaboration', { requestId: id });
  g.reject(g.helper, 'complete_skill_collaboration', { requestId: id }, 409);
  g.act(g.actors[7], 'acknowledge_skill_collaboration', { requestId: id });
  g.reject(g.actors[0], 'complete_skill_collaboration', { requestId: id }, 403);
  g.act(g.helper, 'complete_skill_collaboration', { requestId: id });
  assert.equal(g.skill(id).executionConfirmed, true);
  g.reject(g.actors[0], 'declare_hawk_armor', declaration, 409);
  const corrected = { ...initialArmorByPlayer, [g.ids[1]]: 0 };
  g.reject(g.actors[0], 'revise_skill', { requestId: id, payload: { armorBased: true, initialArmorByPlayer: corrected } }, 403);
  g.act(g.helper, 'revise_skill', { requestId: id, payload: { armorBased: true, initialArmorByPlayer: corrected } });
  assert.deepEqual(g.skill(id).collaboration.playerIds, [g.ids[7]]);
  assert.deepEqual(g.skill(id).collaboration.acknowledgedPlayerIds, []);
});

test('a joined judge can declare initial hawk armor for its owner and no higher-armor player creates no notification', () => {
  const g = game([16, 1, 1, 1, 11, 1, 1, 1]);
  g.act(g.judge, 'choose_god_role', { roleId: 2 });
  const id = g.request(0, { armorBased: true, awaitingArmor: true });
  g.act(g.judge, 'resolve_skill', { requestId: id, approved: true });
  g.act(g.judge, 'start_game');
  const initialArmorByPlayer = Object.fromEntries(g.ids.map(playerId => [playerId, 10]));
  g.act(g.helper, 'declare_hawk_armor', { requestId: id, payload: { armorBased: true, initialArmorByPlayer } });
  assert.equal(g.skill(id).status, 'pending');
  g.act(g.judge, 'resolve_skill', { requestId: id, approved: true });
  assert.equal(g.skill(id).status, 'approved');
  assert.equal(g.skill(id).collaboration, undefined);
  assert.equal(g.room.current.notices.some(notice => notice.requestId === id), false);
  g.reject(g.helper, 'declare_hawk_armor', { requestId: id, payload: { armorBased: true, initialArmorByPlayer } }, 409);
});

test('hawk owner can refill armor returned by a judge, but a confirmed armor table remains judge-editable only', () => {
  const g = game([16, 1, 1, 1, 11, 1, 1, 1]);
  g.act(g.judge, 'choose_god_role', { roleId: 2 });
  const id = g.request(0, { armorBased: true, awaitingArmor: true });
  g.act(g.judge, 'resolve_skill', { requestId: id, approved: true });
  g.act(g.judge, 'start_game');
  const original = Object.fromEntries(g.ids.map((playerId, index) => [playerId, index === 1 ? 10 : 0]));
  g.act(g.actors[0], 'declare_hawk_armor', { requestId: id, payload: { initialArmorByPlayer: original } });
  g.act(g.helper, 'resolve_skill', { requestId: id, approved: false, note: '请核对实际英雄初始护甲后重新填写' });
  assert.equal(g.skill(id).status, 'rejected');
  assert.ok(g.skill(id).hawkArmorSubmittedAt);
  assert.equal(g.skill(id).collaboration, undefined);
  g.reject(g.actors[1], 'declare_hawk_armor', { requestId: id, payload: { initialArmorByPlayer: original } }, 403);
  g.reject(g.actors[0], 'declare_hawk_armor', { requestId: id, payload: { initialArmorByPlayer: { [g.ids[0]]: 0 } } }, 400);
  assert.equal(g.skill(id).status, 'rejected', 'invalid retries do not reactivate the returned declaration');
  const corrected = Object.fromEntries(g.ids.map((playerId, index) => [playerId, index === 2 ? 20 : 0]));
  g.act(g.actors[0], 'declare_hawk_armor', { requestId: id, payload: { initialArmorByPlayer: corrected } });
  assert.equal(g.skill(id).status, 'pending');
  assert.deepEqual(g.skill(id).payload.initialArmorByPlayer, corrected);
  assert.equal(g.skill(id).collaboration, undefined);
  const declarations = g.skill(id).judgeUpdates.filter(update => update.kind === 'hawk_armor_declaration');
  assert.equal(declarations.length, 2);
  assert.deepEqual(declarations[1].previousPayload.initialArmorByPlayer, original);
  g.act(g.judge, 'resolve_skill', { requestId: id, approved: true });
  assert.deepEqual(g.skill(id).collaboration.playerIds, [g.ids[2]]);
  g.reject(g.actors[0], 'declare_hawk_armor', { requestId: id, payload: { initialArmorByPlayer: original } }, 409);
  g.reject(g.actors[0], 'revise_skill', { requestId: id, payload: { armorBased: true, initialArmorByPlayer: original } }, 403);
  assert.equal(g.room.current.skills.filter(request => request.id === id).length, 1, 'a refill preserves the original declaration rather than spending another activation');
});
