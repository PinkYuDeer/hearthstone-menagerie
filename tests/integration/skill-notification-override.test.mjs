import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { activatePassiveSkills } from '../../lib/skills.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';
import { projectRoom, roomViewer } from '../../lib/visibility.mjs';
import { hawkArmorAction } from '../helpers/hawk-armor-fixture.mjs';
import { setTrustedTavernRound } from '../helpers/rabbit-round-fixture.mjs';

function fixture(roleId = 16, options = {}) {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2, ...options });
  const judge = engine.createSession({ name: '通知裁判', role: 'judge' });
  const helper = engine.createSession({ name: '通知辅助裁判', role: 'judge' });
  const outsider = engine.createSession({ name: '房外裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `通知选手${index + 1}`, role: 'player' }));
  const roomId = engine.createRoom(judge.token, { title: '裁判独立确认通知', settings: { pregameConfirmationVersion: 1 } }).id;
  const room = () => engine.getPrivateRoom(roomId);
  const action = (actor, type, payload = {}) => engine.action(roomId, actor.token, hawkArmorAction(room(), actor, { type, ...payload, revision: room().revision }));
  const reject = (actor, type, payload = {}, status = 409) => {
    const before = engine.serialize();
    assert.throws(() => action(actor, type, payload), error => error.status === status);
    assert.deepEqual(engine.serialize(), before, 'invalid confirmation cannot change receipts, evidence or the audit');
  };
  actors.forEach((actor, index) => action(actor, 'join', { seat: index + 1 }));
  action(helper, 'join_judge');
  room().phase = 'pregame';
  room().current.picks = Object.fromEntries(room().players.map((player, index) => [player.id, [roleId, 11, 20, 21, 1, 2, 6, 8][index]]));
  room().current.god.borrowedRoleId = 6;
  const ids = room().players.map(player => player.id);
  setTrustedTavernRound(engine, roomId, 3);
  const request = payload => { action(actors[0], 'request_skill', { payload }); return room().current.skills.at(-1).id; };
  const skill = id => room().current.skills.find(item => item.id === id);
  const view = actor => projectRoom(room(), roomViewer(engine, room(), actor));
  const confirm = (id, actor = helper) => action(actor, 'confirm_skill_notification', { requestId: id, allPlayersInformed: true });
  return { engine, roomId, judge, helper, outsider, actors, ids, action, reject, request, skill, view, confirm, get room() { return room(); } };
}

test('room judges may explicitly confirm field knowledge; player clicks are never fabricated', () => {
  const g = fixture();
  const id = g.request({ armorBased: true, initialArmorByPlayer: Object.fromEntries(g.ids.map((playerId, index) => [playerId, index === 0 ? 0 : 10])) });
  g.action(g.judge, 'acknowledge_skill', { requestId: id });
  const recipient = g.skill(id).collaboration.playerIds[0];
  g.action(g.actors[g.ids.indexOf(recipient)], 'acknowledge_skill_collaboration', { requestId: id });
  const receipts = structuredClone(g.skill(id).collaboration.acknowledgements);
  const missing = g.skill(id).collaboration.playerIds.filter(playerId => playerId !== recipient);
  for (const actor of [g.actors[5], g.outsider]) g.reject(actor, 'confirm_skill_notification', { requestId: id, allPlayersInformed: true }, 403);
  for (const value of [undefined, false, 'true', 1]) g.reject(g.judge, 'confirm_skill_notification', { requestId: id, ...(value === undefined ? {} : { allPlayersInformed: value }) }, 400);
  assert.equal(pregamePreparation(g.room).awaitingAcknowledgementCount, 1);
  g.reject(g.judge, 'start_game');
  g.confirm(id);
  const confirmation = g.skill(id).collaboration.judgeNotificationConfirmation;
  assert.deepEqual(confirmation.confirmedBy, { name: g.helper.name, role: 'judge' });
  assert.ok(confirmation.confirmedAt);
  assert.deepEqual(confirmation.missingPlayerIds, missing);
  assert.deepEqual(g.skill(id).collaboration.acknowledgements, receipts);
  assert.deepEqual(g.skill(id).collaboration.acknowledgedPlayerIds, [recipient]);
  const missingActor=g.actors[g.ids.indexOf(missing[0])];
  const recipientView=g.view(missingActor).current.skills.find(item=>item.id===id);
  assert.deepEqual(recipientView.collaboration.judgeNotificationConfirmation.missingPlayerIds,[missing[0]],'recipient never sees other missing players');
  assert.deepEqual(recipientView.collaboration.judgeNotificationConfirmation.confirmedBy,{name:g.helper.name,role:'judge'});
  assert.deepEqual(recipientView.collaboration.acknowledgedPlayerIds,[],'projection retains the actual receipt');
  const uninvolved=g.view(g.actors[0]).current.skills.find(item=>item.id===id);
  assert.equal(uninvolved.collaboration.judgeNotificationConfirmation.confirmedBy.name,g.helper.name,'skill owner keeps the full audit');
  assert.equal(g.view(g.actors[1]).current.skills.find(item=>item.id===id).collaboration,undefined,'bear not targeted never receives the private confirmation audit');
  assert.equal(g.skill(id).collaboration.completedAt, null, 'hawk still needs actual execution confirmation');
  assert.equal(pregamePreparation(g.room).awaitingAcknowledgementCount, 0);
  assert.equal(pregamePreparation(g.room).ready, true);
  assert.equal(g.skill(id).judgeUpdates.at(-1).kind, 'notification_confirmation');
  const prior = structuredClone(g.skill(id));
  g.confirm(id, g.judge);
  assert.deepEqual(g.skill(id), prior, 'retry preserves the original judge and missing-recipient audit');
  g.reject(g.judge, 'complete_skill_collaboration', { requestId: id });
  g.action(g.judge, 'start_game');
  g.action(g.judge, 'complete_skill_collaboration', { requestId: id });
  assert.equal(g.skill(id).executionConfirmed, true);
  assert.equal(g.skill(id).collaboration.completions.every(item => item.completedBy.role === 'judge'), true);
  assert.deepEqual(g.skill(id).collaboration.acknowledgements, receipts);
  g.confirm(id);
  assert.deepEqual(g.skill(id).collaboration.judgeNotificationConfirmation, confirmation);
});

for (const roleId of [8, 9, 15, 16]) test(`role ${roleId}: only the token-bound skill owner can confirm its own field knowledge`, () => {
  const g = fixture(roleId);
  let id;
  if (roleId === 15) {
    activatePassiveSkills(g.room, { createId: () => 'owner-notification-pangolin' });
    id = g.room.current.skills.find(item => item.roleId === 15).id;
  } else {
    if ([8, 9].includes(roleId)) g.room.phase = 'playing';
    id = g.request(roleId === 16 ? { targetId: g.ids[5] } : { effectiveRound: 3 });
  }
  g.action(g.judge, 'acknowledge_skill', { requestId: id });
  const owner = g.actors[0];
  const sameNameOnly = g.engine.createSession({ name: owner.name, role: 'player' });
  g.reject(sameNameOnly, 'confirm_skill_notification', { requestId: id, allPlayersInformed: true }, 403);
  g.reject(g.actors[5], 'confirm_skill_notification', { requestId: id, allPlayersInformed: true }, 403);
  g.reject(owner, 'confirm_skill_notification', { requestId: id, allPlayersInformed: false }, 400);
  const receipts = structuredClone(g.skill(id).collaboration.acknowledgements);
  g.confirm(id, owner);
  assert.deepEqual(g.skill(id).collaboration.judgeNotificationConfirmation.confirmedBy, { name: owner.name, role: 'player', playerId: g.ids[0] });
  assert.deepEqual(g.skill(id).collaboration.acknowledgements, receipts);
  assert.equal(g.skill(id).judgeUpdates.at(-1).kind, 'notification_confirmation');
  if (roleId === 16) {
    assert.equal(g.skill(id).executionConfirmed, undefined);
    g.action(g.judge, 'start_game');
    g.reject(owner, 'complete_skill_collaboration', { requestId: id }, 403);
    g.action(g.judge, 'complete_skill_collaboration', { requestId: id });
  } else {
    assert.ok(g.skill(id).collaboration.completedAt);
    assert.equal(g.skill(id).executionConfirmed, true);
    for (const completion of g.skill(id).collaboration.completions.filter(item => item.reason === 'owner_notification_confirmation')) {
      assert.deepEqual(completion.completedBy, { name: owner.name, role: 'player', playerId: g.ids[0] }, 'owner knowledge declaration is never attributed to a notified recipient');
    }
    if (roleId === 15) {
      assert.equal(pregamePreparation(g.room).ready, true);
      g.action(g.judge, 'start_game');
      assert.equal(g.room.phase, 'playing');
    }
  }
});

test('parrot use notifications allow the copied skill owner; copying itself and another owner remain unauthorized', () => {
  const g = fixture(7);
  g.room.current.picks[g.ids[7]] = 16;
  const copy = g.request({ mode: 'copy', targetId: g.ids[7] });
  g.action(g.judge, 'resolve_skill', { requestId: copy, approved: true });
  const id = g.request({ mode: 'use', targetId: g.ids[5] });
  g.action(g.judge, 'acknowledge_skill', { requestId: id });
  const sameNameOnly = g.engine.createSession({ name: g.actors[0].name, role: 'player' });
  g.reject(sameNameOnly, 'confirm_skill_notification', { requestId: id, allPlayersInformed: true }, 403);
  g.reject(g.actors[7], 'confirm_skill_notification', { requestId: id, allPlayersInformed: true }, 403);
  g.reject(g.actors[0], 'confirm_skill_notification', { requestId: copy, allPlayersInformed: true }, 403);
  g.confirm(id, g.actors[0]);
  assert.equal(g.skill(id).collaboration.judgeNotificationConfirmation.confirmedBy.role, 'player');
  assert.deepEqual(g.skill(id).collaboration.acknowledgedPlayerIds, []);
  g.room.phase = 'playing';
  g.reject(g.actors[0], 'complete_skill_collaboration', { requestId: id }, 403);
  g.action(g.judge, 'complete_skill_collaboration', { requestId: id });
  assert.equal(g.skill(id).executionConfirmed, true);
});

for (const roleId of [8, 9, 15]) test(`role ${roleId}: judge confirmation completes a global rule without requiring all player clicks`, () => {
  const g = fixture(roleId);
  let id;
  if (roleId === 15) {
    activatePassiveSkills(g.room, { createId: () => 'automatic-notification-pangolin' });
    id = g.room.current.skills.find(item => item.roleId === 15).id;
  } else {
    g.room.phase = 'playing';
    id = g.request({ effectiveRound: 3 });
  }
  g.action(g.judge, 'acknowledge_skill', { requestId: id });
  const priorReceipts = structuredClone(g.skill(id).collaboration.acknowledgements);
  assert.equal(g.skill(id).collaboration.playerIds.includes(g.ids[1]), false, 'bear immunity keeps it out of the notification');
  g.confirm(id);
  assert.ok(g.skill(id).collaboration.completedAt);
  assert.equal(g.skill(id).executionConfirmed, true);
  assert.deepEqual(g.skill(id).collaboration.acknowledgements, priorReceipts);
  const missing = g.skill(id).collaboration.judgeNotificationConfirmation.missingPlayerIds;
  for (const playerId of missing) {
    const completion = g.skill(id).collaboration.completions.find(item => item.playerId === playerId);
    assert.equal(completion.reason, 'judge_notification_confirmation');
    assert.deepEqual(completion.completedBy, { name: g.helper.name, role: 'judge', playerId: null });
  }
  if (roleId === 15) { g.action(g.judge, 'start_game'); assert.equal(g.room.phase, 'playing'); }
  const before = structuredClone(g.skill(id));
  g.confirm(id);
  assert.deepEqual(g.skill(id), before);
});

test('judge knowledge confirmation does not waive screenshot requirements or rabbit inability verification', () => {
  const g = fixture(9, { autoConfirmScoreSkills: false });
  g.room.phase = 'playing';
  const id = g.request({ effectiveRound: 3 });
  g.action(g.judge, 'acknowledge_skill', { requestId: id, requireEvidence: true });
  const required = structuredClone(g.skill(id).requiredEvidenceFromIds);
  g.confirm(id);
  assert.equal(g.skill(id).collaboration.completedAt, null);
  assert.equal(g.skill(id).executionConfirmed, undefined);
  assert.deepEqual(g.skill(id).requiredEvidenceFromIds, required);
  g.reject(g.judge, 'complete_skill_collaboration', { requestId: id });
  g.reject(g.judge, 'complete_skill_collaboration', { requestId: id, playerId: g.ids[5], cannotUpgrade: true });
  assert.equal(g.skill(id).collaboration.verifiedCannotUpgradePlayerIds, undefined);
});

test('a skill owner declaration cannot waive screenshots or grant the owner judge execution authority', () => {
  const g = fixture(8, { autoConfirmScoreSkills: false });
  g.room.phase = 'playing';
  const id = g.request({ effectiveRound: 3 });
  g.action(g.judge, 'acknowledge_skill', { requestId: id, requireEvidence: true });
  const receipts = structuredClone(g.skill(id).collaboration.acknowledgements);
  const required = structuredClone(g.skill(id).requiredEvidenceFromIds);
  g.confirm(id, g.actors[0]);
  assert.equal(g.skill(id).collaboration.completedAt, null);
  assert.equal(g.skill(id).executionConfirmed, undefined);
  assert.deepEqual(g.skill(id).collaboration.acknowledgements, receipts);
  assert.deepEqual(g.skill(id).requiredEvidenceFromIds, required);
  g.reject(g.actors[0], 'complete_skill_collaboration', { requestId: id }, 403);
  g.reject(g.judge, 'complete_skill_collaboration', { requestId: id });
});

test('retargeting the declared effect removes the independent confirmation and restores the notification requirement', () => {
  const g = fixture();
  const id = g.request({ targetId: g.ids[5] });
  g.action(g.judge, 'acknowledge_skill', { requestId: id });
  g.confirm(id);
  const previous = structuredClone(g.skill(id).collaboration.judgeNotificationConfirmation);
  g.action(g.judge, 'revise_skill', { requestId: id, payload: { targetId: g.ids[6] } });
  assert.equal(g.skill(id).collaboration.judgeNotificationConfirmation, undefined);
  assert.deepEqual(g.skill(id).collaboration.acknowledgedPlayerIds, []);
  assert.deepEqual(g.skill(id).collaboration.playerIds, [g.ids[6]]);
  assert.equal(pregamePreparation(g.room).awaitingAcknowledgementCount, 1);
  assert.ok(g.skill(id).judgeUpdates.some(item => item.previousState?.collaboration?.judgeNotificationConfirmation?.confirmedAt === previous.confirmedAt));
  g.reject(g.judge, 'start_game');
});

test('the confirmation survives persistence while postgame still requires a separate actual execution check', () => {
  const g = fixture();
  const id = g.request({ targetId: g.ids[5] });
  g.action(g.judge, 'acknowledge_skill', { requestId: id });
  g.confirm(id);
  g.room.phase = 'postgame';
  const restored = new TournamentEngine(g.engine.serialize(), { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  let room = restored.getPrivateRoom(g.roomId);
  const request = room.current.skills.find(item => item.id === id);
  assert.equal(request.collaboration.completedAt, null);
  assert.deepEqual(request.collaboration.acknowledgedPlayerIds, []);
  assert.ok(request.collaboration.judgeNotificationConfirmation);
  room = restored.action(g.roomId, g.helper.token, { type: 'complete_skill_collaboration', requestId: id, revision: room.revision });
  const completed = room.current.skills.find(item => item.id === id);
  assert.equal(completed.executionConfirmed, true);
  assert.ok(completed.collaboration.completedAt);
  assert.deepEqual(completed.collaboration.acknowledgedPlayerIds, []);
});

test('copied rabbit and borrowed fox retain separate, judge-confirmed notification chains', () => {
  const copied = fixture(7);
  copied.room.current.picks[copied.ids[7]] = 9;
  copied.action(copied.actors[0], 'request_skill', { payload: { mode: 'copy', targetId: copied.ids[7] } });
  copied.action(copied.judge, 'resolve_skill', { requestId: copied.room.current.skills.at(-1).id, approved: true });
  copied.room.phase = 'playing';
  const id = copied.request({ mode: 'use', effectiveRound: 3 });
  copied.action(copied.judge, 'acknowledge_skill', { requestId: id });
  const receipts = structuredClone(copied.skill(id).collaboration.acknowledgements);
  copied.confirm(id);
  assert.ok(copied.skill(id).collaboration.completedAt);
  assert.deepEqual(copied.skill(id).collaboration.acknowledgements, receipts);

  const borrowed = fixture(6);
  borrowed.room.current.god.borrowedRoleId = 10;
  borrowed.action(borrowed.judge, 'start_game');
  borrowed.action(borrowed.judge, 'bind_god', { gameRound: 8, playerId: borrowed.ids[6] });
  borrowed.action(borrowed.judge, 'request_god_skill', { payload: { targetId: borrowed.ids[5], effectiveRound: 9, gameRound: 8 } });
  const godId = borrowed.room.current.skills.at(-1).id;
  borrowed.action(borrowed.judge, 'resolve_skill', { requestId: godId, approved: true });
  assert.equal(borrowed.skill(godId).collaboration.mode, 'acknowledgement');
  borrowed.reject(borrowed.actors[6], 'confirm_skill_notification', { requestId: godId, allPlayersInformed: true }, 403);
  borrowed.confirm(godId);
  assert.ok(borrowed.skill(godId).collaboration.completedAt);
  assert.deepEqual(borrowed.skill(godId).collaboration.acknowledgedPlayerIds, []);
  assert.equal(borrowed.skill(godId).collaboration.completions[0].completedBy.role, 'judge');
});

test('rejected notifications and concluded rounds cannot receive new judge knowledge confirmations', () => {
  const g = fixture();
  const id = g.request({ targetId: g.ids[5] });
  g.reject(g.judge, 'confirm_skill_notification', { requestId: id, allPlayersInformed: true });
  g.action(g.judge, 'acknowledge_skill', { requestId: id });
  g.action(g.actors[0], 'withdraw_skill', { requestId: id });
  g.reject(g.judge, 'confirm_skill_notification', { requestId: id, allPlayersInformed: true });
  g.room.phase = 'complete';
  g.reject(g.judge, 'confirm_skill_notification', { requestId: id, allPlayersInformed: true });
});

for (const mode of ['native', 'parrot', 'god', 'god-parrot']) for (const automatic of [false, true]) test(`${mode} monkey predictions (${automatic ? 'automatic' : 'manual'} approval) allow judge corrections until settlement confirmation`, () => {
  const god = mode.startsWith('god'), copied = mode.endsWith('parrot');
  const g = fixture(mode === 'native' ? 14 : mode === 'parrot' ? 7 : 6, { autoConfirmScoreSkills: automatic });
  if (god) {
    g.room.current.god.borrowedRoleId = copied ? 7 : 14;
    g.room.current.god.boundPlayerId = g.ids[0];
    g.room.current.god.effectStartRound = 1;
  }
  if (copied) {
    g.room.current.picks[g.ids[7]] = 14;
    let copy;
    if (god) {
      g.action(g.judge, 'request_god_skill', { payload: { mode: 'copy', targetId: g.ids[7] } });
      copy = g.room.current.skills.at(-1).id;
    } else copy = g.request({ mode: 'copy', targetId: g.ids[7] });
    g.action(g.judge, 'resolve_skill', { requestId: copy, approved: true });
  }
  const predictions = g.ids.map((playerId, index) => ({ playerId, rank: index + 1 }));
  const declaration = { ...(copied ? { mode: 'use' } : {}), predictions };
  let id;
  if (god) {
    g.action(g.judge, 'request_god_skill', { payload: declaration });
    id = g.room.current.skills.at(-1).id;
  } else id = g.request(declaration);
  const revised = g.ids.map((playerId, index) => ({ playerId, rank: 8 - index }));
  g.action(g.judge, 'revise_skill', { requestId: id, payload: { predictions: revised } });
  assert.deepEqual(g.skill(id).payload.predictions, revised);
  assert.equal(g.skill(id).status, automatic ? 'approved' : 'pending');
  g.room.phase = 'playing';
  if (!automatic) {
    g.action(g.helper, 'revise_skill', { requestId: id, payload: { predictions } });
    g.action(g.judge, 'resolve_skill', { requestId: id, approved: true, payload: { predictions: revised } });
    assert.deepEqual(g.skill(id).payload.predictions, revised);
  }
  const identity = { playerId: g.skill(id).playerId, roleId: g.skill(id).roleId, actorType: g.skill(id).actorType, ownerId: g.skill(id).ownerId, kind: g.skill(id).kind };
  g.room.current.rankings = [...g.ids];
  g.room.current.eliminationRounds = Object.fromEntries(g.ids.slice(1).map(playerId => [playerId, 12]));
  for (const [index, phase] of ['playing', 'postgame', 'settlement'].entries()) {
    g.room.phase = phase;
    for (const actor of [g.actors[0], g.outsider]) g.reject(actor, 'revise_skill', { requestId: id, payload: { predictions } }, 403);
    g.reject(g.actors[0], 'withdraw_skill', { requestId: id });
    for (const invalid of [predictions.slice(0, 7), predictions.map((item, i) => i === 7 ? { ...item, rank: 1 } : item)]) {
      g.reject(g.helper, 'revise_skill', { requestId: id, payload: { predictions: invalid } }, 400);
    }
    const previous = structuredClone(g.skill(id).payload);
    const next = index % 2 ? revised : predictions;
    g.action(g.helper, 'revise_skill', { requestId: id, payload: { predictions: next }, note: '修正猴子竞猜' });
    const skill = g.skill(id), audit = skill.judgeUpdates.at(-1);
    assert.deepEqual(skill.payload.predictions, next);
    assert.equal(skill.status, 'approved');
    assert.deepEqual(Object.fromEntries(Object.keys(identity).map(key => [key, skill[key]])), identity);
    assert.equal(audit.kind, 'request_revision');
    assert.deepEqual(audit.previousPayload, previous);
    assert.deepEqual(audit.payload, skill.payload);
    assert.equal(audit.note, '修正猴子竞猜');
  }
  const points = () => g.room.current.skillTrace.filter(entry => entry.requestId === id).reduce((sum, entry) => sum + entry.delta, 0);
  assert.equal(points(), 8, 'settlement preview is recalculated using the corrected predictions');
  g.action(g.judge, 'revise_skill', { requestId: id, payload: { predictions: revised } });
  assert.equal(points(), 0, 'old rewards are removed when the corrected predictions miss');
  for (const phase of ['complete', 'finished', 'picking']) {
    g.room.phase = phase;
    g.reject(g.judge, 'revise_skill', { requestId: id, payload: { predictions } });
  }
  g.room.phase = 'playing';
  g.skill(id).status = 'rejected';
  g.reject(g.judge, 'revise_skill', { requestId: id, payload: { predictions } });
});
