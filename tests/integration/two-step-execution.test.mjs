import { GOD_ROLE_ID } from '../../lib/skills.mjs';
import { hawkArmorAction } from '../helpers/hawk-armor-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';
import { projectRoom, roomViewer } from '../../lib/visibility.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';
import { prepareHttpBattleTags } from '../helpers/http-battletag-fixture.mjs';
import { activatePassiveSkills, runtimeSkillEffect } from '../../lib/skills.mjs';
import { setTrustedTavernRound } from '../helpers/rabbit-round-fixture.mjs';

function fixture(roleId = 15, options = {}, engineOverride) {
  const engine = engineOverride ?? new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2, ...options });
  const judge = engine.createSession({ name: '执行裁判', role: 'judge' });
  const helper = engine.createSession({ name: '辅助裁判', role: 'judge' });
  const outsider = engine.createSession({ name: '房外裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `执行选手${index + 1}`, role: 'player' }));
  const roomId = engine.createRoom(judge.token, { title: '先知晓，再执行', settings: { pregameConfirmationVersion: 1 } }).id;
  const room = () => engine.getPrivateRoom(roomId);
  const action = (actor, type, payload = {}) => engine.action(roomId, actor.token, hawkArmorAction(room(), actor, { type, ...payload, revision: room().revision }));
  const reject = (actor, type, payload = {}, status = 409) => {
    const before = engine.serialize();
    assert.throws(() => action(actor, type, payload), error => error.status === status);
    assert.deepEqual(engine.serialize(), before, 'rejected actions never change phase, receipt, evidence or execution');
  };
  actors.forEach((actor, index) => action(actor, 'join', { seat: index + 1 }));
  action(helper, 'join_judge');
  room().phase = 'pregame';
  room().current.picks = Object.fromEntries(room().players.map((player, index) => [player.id, [roleId, 11, 20, 21, 1, 2, 6, 8][index]]));
  room().current.god.borrowedRoleId = 6;
  const ids = room().players.map(player => player.id);
  setTrustedTavernRound(engine, roomId, 3);
  const request = (payload = { targetId: ids[5] }) => {
    action(actors[0], 'request_skill', { payload });
    return room().current.skills.at(-1).id;
  };
  const skill = id => room().current.skills.find(item => item.id === id);
  const view = actor => projectRoom(room(), roomViewer(engine, room(), actor));
  const ranks = () => ids.forEach((playerId, index) => action(judge, 'rank', { playerId, rank: index + 1 }));
  return { engine, roomId, judge, helper, outsider, actors, ids, action, reject, request, skill, view, ranks, get room() { return room(); } };
}

for (const role of [5, 15, 16]) test(`pregame role ${role}: passives skip execution, field-wide knowledge auto-completes, and directed restrictions keep judge completion`, () => {
  const g = fixture(role);
  if (role === 5) {
    g.reject(g.actors[0], 'request_skill', { payload: {} });
    assert.equal(pregamePreparation(g.room).requiredCount, 0);
    g.action(g.judge, 'start_game');
    const request = g.room.current.skills.find(skill => skill.playerId === g.ids[0] && skill.roleId === 5);
    assert.equal(request.status, 'approved'); assert.equal(request.automatic, true);
    assert.equal(request.payload.targetId, undefined); assert.deepEqual(request.targetIds, []);
    assert.equal(request.collaboration, undefined); assert.equal(request.executionConfirmed, undefined);
    g.action(g.judge, 'bind_god', { gameRound: 8, playerId: g.ids[5] });
    g.ranks(); g.action(g.judge, 'finish_game');
    assert.equal(g.room.phase, 'postgame', 'passive turtle needs no execution completion gate');
    return;
  }
  if (role === 15) activatePassiveSkills(g.room, { createId: () => 'automatic-pangolin' });
  const id = role === 15 ? g.room.current.skills.find(skill => skill.playerId === g.ids[0]).id : g.request();
  const recipients = role === 15 ? g.ids.filter(playerId => ![g.ids[0], g.ids[1]].includes(playerId)) : [g.ids[5]];
  g.reject(g.actors[0], 'acknowledge_skill', { requestId: id }, 403);
  g.reject(g.outsider, 'acknowledge_skill', { requestId: id }, 403);
  g.action(g.helper, 'acknowledge_skill', { requestId: id });
  const request = g.skill(id);
  assert.equal(request.status, 'approved'); assert.ok(request.acknowledgedAt);
  assert.equal(request.collaboration.mode, 'two_step');
  assert.deepEqual(request.collaboration.playerIds, recipients);
  assert.equal(request.collaboration.completedAt, null); assert.equal(request.executionConfirmed, undefined);
  assert.equal(request.executionStatus, 'awaiting_execution');
  let preparation = pregamePreparation(g.room);
  assert.equal(preparation.submittedCount, 1); assert.equal(preparation.confirmedCount, 0);
  assert.equal(preparation.reviewPendingCount, 0); assert.equal(preparation.awaitingAcknowledgementCount, 1);
  assert.equal(preparation.ready, false);
  assert.equal(g.view(g.actors[0]).current.skillStates[g.ids[0]].label, '等待目标确认收到');
  assert.equal(g.view(g.actors[5]).current.skills.find(item => item.id === id).collaboration.mode, 'two_step');
  assert.equal(g.view(g.actors[1]).current.skills.find(item => item.id === id).collaboration, undefined, 'bear is not notified of an immune restriction');
  g.reject(g.judge, 'start_game', { skipPregamePlayerIds: [] });
  g.reject(g.judge, 'complete_skill_collaboration', { requestId: id });
  g.reject(g.actors[5], 'complete_skill_collaboration', { requestId: id }, 403);
  g.reject(g.helper, 'acknowledge_skill_collaboration', { requestId: id }, 403);
  g.reject(g.actors[1], 'acknowledge_skill_collaboration', { requestId: id }, 403);
  g.action(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id });
  const known = structuredClone(g.skill(id));
  g.action(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id });
  assert.deepEqual(g.skill(id), known, 'acknowledgement retry is idempotent');
  assert.equal(g.skill(id).collaboration.completedAt, null);
  for (const playerId of recipients.filter(playerId => playerId !== g.ids[5])) g.action(g.actors[g.ids.indexOf(playerId)], 'acknowledge_skill_collaboration', { requestId: id });
  preparation = pregamePreparation(g.room);
  assert.equal(preparation.awaitingAcknowledgementCount, 0); assert.equal(preparation.confirmedCount, 1); assert.equal(preparation.ready, true);
  if (role === 15) {
    assert.ok(g.skill(id).collaboration.completedAt, 'all opening-rule receipts complete the notification before play');
    assert.equal(g.skill(id).executionConfirmed, true);
    assert.equal(g.skill(id).collaboration.autoCompleteOnAcknowledgement, true);
  }
  g.action(g.judge, 'start_game');
  g.action(g.judge, 'bind_god', { gameRound: 8, playerId: g.ids[5] });
  g.ranks();
  if (role === 16) g.reject(g.judge, 'finish_game');
  g.reject(g.actors[5], 'complete_skill_collaboration', { requestId: id }, 403);
  g.action(g.helper, 'complete_skill_collaboration', { requestId: id });
  const completed = structuredClone(g.skill(id));
  assert.equal(completed.executionConfirmed, true); assert.equal(completed.executionStatus, 'confirmed');
  assert.ok(completed.collaboration.completedAt);
  g.action(g.judge, 'complete_skill_collaboration', { requestId: id });
  assert.deepEqual(g.skill(id), completed, 'completion retry does not rewrite its audit');
  g.action(g.judge, 'finish_game');
});

test('direct approval and notify actions cannot bypass modern pregame acknowledgement', () => {
  for (const notifyFirst of [false, true]) {
    const g = fixture(15), id = g.request();
    if (notifyFirst) g.action(g.judge, 'notify_skill', { requestId: id });
    g.action(g.judge, 'resolve_skill', { requestId: id, approved: true });
    assert.equal(g.skill(id).collaboration.mode, 'two_step');
    g.reject(g.judge, 'start_game', { skipPregamePlayerIds: [] });
    g.action(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id });
    g.action(g.judge, 'start_game');
    assert.equal(g.skill(id).collaboration.completedAt, null);
  }
});

test('a two-step declaration with future screenshots is received before evidence exists, but execution still requires legal evidence', () => {
  const g = fixture(16), id = g.request();
  g.action(g.judge, 'require_skill_evidence', { requestId: id, required: true });
  g.action(g.judge, 'resolve_skill', { requestId: id, approved: true });
  assert.equal(g.skill(id).collaboration.requireEvidence, true);
  g.action(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id });
  g.action(g.judge, 'start_game');
  g.reject(g.helper, 'complete_skill_collaboration', { requestId: id });
  assert.equal(g.skill(id).collaboration.completedAt, null);
});

test('target knowledge and execution remain separate after restart, with no target data in safe preparation counts', () => {
  const g = fixture(16), id = g.request();
  g.action(g.judge, 'acknowledge_skill', { requestId: id });
  let restored = new TournamentEngine(g.engine.serialize());
  let room = restored.getPrivateRoom(g.roomId);
  const progress = projectRoom(room, { playerId: g.ids[6] }).current.preparation;
  assert.equal(progress.awaitingAcknowledgementCount, 1);
  for (const secret of ['targetId', 'targetIds', 'roleId', 'payload', 'collaboration']) assert.equal(JSON.stringify(progress).includes(secret), false);
  room = restored.action(room.id, g.actors[5].token, { type: 'acknowledge_skill_collaboration', requestId: id, revision: room.revision });
  restored = new TournamentEngine(restored.serialize());
  room = restored.getPrivateRoom(room.id);
  assert.equal(pregamePreparation(room).ready, true);
  assert.equal(room.current.skills.find(item => item.id === id).collaboration.completedAt, null);
  room = restored.action(room.id, g.judge.token, { type: 'start_game', revision: room.revision });
  room = restored.action(room.id, g.judge.token, { type: 'complete_skill_collaboration', requestId: id, revision: room.revision });
  assert.ok(room.current.skills.find(item => item.id === id).collaboration.completedAt);
});

for (const role of [1, 8, 9]) test(`in-game execution ${role} auto-completes field-wide receipts but keeps directed judge completion`, () => {
  const g = fixture(role);
  g.action(g.judge, 'start_game');
  const id = g.request(role === 1 ? { targetId: g.ids[5], gameRound: 10 } : { effectiveRound: 3 });
  g.action(g.judge, 'acknowledge_skill', { requestId: id });
  assert.equal(g.skill(id).collaboration.mode, 'two_step');
  if (role !== 9) g.reject(g.judge, 'complete_skill_collaboration', { requestId: id });
  const recipients = role === 1 ? [g.ids[5]] : g.ids.filter(playerId => playerId !== g.ids[1]);
  assert.deepEqual(g.skill(id).collaboration.playerIds, recipients);
  for (const playerId of recipients) g.action(g.actors[g.ids.indexOf(playerId)], 'acknowledge_skill_collaboration', { requestId: id });
  if (role === 1) {
    assert.equal(g.skill(id).collaboration.completedAt, null);
    g.action(g.judge, 'complete_skill_collaboration', { requestId: id });
  } else {
    assert.equal(g.skill(id).collaboration.autoCompleteOnAcknowledgement, true);
    assert.equal(g.skill(id).executionConfirmed, true);
    assert.equal(g.skill(id).executionStatus, 'confirmed');
  }
  assert.ok(g.skill(id).collaboration.completedAt);
});

for (const copied of [false, true]) test(`${copied ? 'parrot-copied' : 'native'} global rabbit applicant already knows its declaration and all other receipts auto-complete the notification`, () => {
  const g = fixture(copied ? 7 : 9);
  if (copied) {
    g.room.current.picks[g.ids[4]] = 9;
    const copyId = g.request({ mode: 'copy', targetId: g.ids[4] });
    g.action(g.judge, 'resolve_skill', { requestId: copyId, approved: true });
    assert.equal(g.skill(copyId).status, 'approved');
  }
  g.action(g.judge, 'start_game');
  const id = g.request({ ...(copied ? { mode: 'use' } : {}), effectiveRound: 3 });
  g.action(g.judge, 'acknowledge_skill', { requestId: id });
  const own = g.view(g.actors[0]).current.skills.find(item => item.id === id);
  assert.ok(runtimeSkillEffect(g.room, g.skill(id)).targetIds.includes(g.ids[0]), 'global effect continues to include the applicant');
  assert.ok(own.collaboration.playerIds.includes(g.ids[0]), 'the applicant remains an affected player');
  assert.ok(own.collaboration.evidencePlayerIds.includes(g.ids[0]), 'the applicant can still provide an inability screenshot');
  assert.deepEqual(own.collaboration.acknowledgedPlayerIds, [g.ids[0]]);
  assert.equal(own.collaboration.acknowledgements[0].reason, 'own_declaration');
  const outstanding = own.collaboration.playerIds.filter(playerId => !own.collaboration.acknowledgedPlayerIds.includes(playerId));
  assert.equal(outstanding.includes(g.ids[0]), false, 'the applicant has no pending receipt or sound reminder');
  assert.equal(outstanding.includes(g.ids[5]), true, 'other affected players still receive the notice');
  const recipient = g.view(g.actors[5]).current.skills.find(item => item.id === id);
  assert.equal(recipient.collaboration.autoCompleteOnAcknowledgement, true);
  assert.equal(recipient.notificationRoleId, 9, 'the received notice identifies rabbit even when it is copied');
  assert.equal(Object.hasOwn(recipient, 'payload'), false, 'ability naming keeps the private declaration hidden');
  assert.equal(Object.hasOwn(g.view(g.actors[1]).current.skills.find(item => item.id === id), 'notificationRoleId'), false, 'the immune bear receives no ability disclosure');
  for (const playerId of outstanding) g.action(g.actors[g.ids.indexOf(playerId)], 'acknowledge_skill_collaboration', { requestId: id });
  assert.ok(g.skill(id).collaboration.completedAt, 'the last receipt finishes the field-wide notification without another judge action');
  assert.deepEqual([...g.skill(id).collaboration.completedPlayerIds].sort(), [...g.skill(id).collaboration.playerIds].sort());
  const completed = structuredClone(g.skill(id));
  g.action(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id });
  assert.deepEqual(g.skill(id), completed, 'a retried final receipt never changes completion audit');
  g.reject(g.judge, 'complete_skill_collaboration', { requestId: id, playerId: g.ids[0], cannotUpgrade: true });
  g.action(g.judge, 'complete_skill_collaboration', { requestId: id, playerId: g.ids[0] });
  assert.equal(g.skill(id).executionConfirmed, true);
});

for (const pending of [false, true]) test(`restoring ${pending ? 'pending notified' : 'approved'} rabbit requests silently repairs the applicant receipt without reopening other receipts or execution`, () => {
  const g = fixture(9, { autoConfirmScoreSkills: false });
  g.action(g.judge, 'start_game');
  const id = g.request({ effectiveRound: 3 });
  if (pending) g.action(g.judge, 'notify_skill', { requestId: id });
  else g.action(g.judge, 'acknowledge_skill', { requestId: id });
  g.action(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id });
  const state = g.engine.serialize();
  const before = state.rooms[g.roomId].current.skills.find(item => item.id === id);
  before.collaboration.acknowledgedPlayerIds = [g.ids[5]];
  before.collaboration.acknowledgements = before.collaboration.acknowledgements.filter(item => item.playerId === g.ids[5]);
  const restored = new TournamentEngine(state, { autoConfirmScoreSkills: false });
  let room = restored.getPrivateRoom(g.roomId);
  const repaired = room.current.skills.find(item => item.id === id);
  assert.deepEqual(repaired.collaboration.acknowledgedPlayerIds, [g.ids[5], g.ids[0]]);
  assert.deepEqual(repaired.collaboration.acknowledgements[0], before.collaboration.acknowledgements[0]);
  for (const field of ['status', 'evidenceRevision', 'executionConfirmed', 'executionStatus']) assert.deepEqual(repaired[field], before[field]);
  for (const field of ['notifiedAt', 'completedAt', 'completedPlayerIds', 'completions']) assert.deepEqual(repaired.collaboration[field], before.collaboration[field]);
  // An unrelated action/refresh keeps the same repair rather than repeatedly
  // creating receipts or clearing participants' previous acknowledgements.
  const afterRepair = structuredClone(repaired);
  room = restored.action(g.roomId, g.actors[5].token, { type: 'acknowledge_skill_collaboration', requestId: id, revision: room.revision });
  assert.deepEqual(room.current.skills.find(item => item.id === id), afterRepair);
});

test('God borrowing rabbit still notifies the symbiotic player because the judge submitted that declaration', () => {
  const g = fixture(1);
  g.action(g.judge, 'choose_god_role', { roleId: 9 });
  g.action(g.judge, 'start_game');
  g.action(g.judge, 'bind_god', { gameRound: 8, playerId: g.ids[5] });
  g.action(g.judge, 'request_god_skill', { payload: { effectiveRound: 9 } });
  setTrustedTavernRound(g.engine, g.roomId, 8);
  const id = g.room.current.skills.find(item => item.actorType === 'god' && item.roleId === 9).id;
  g.action(g.judge, 'acknowledge_skill', { requestId: id });
  const received = g.view(g.actors[5]).current.skills.find(item => item.id === id);
  assert.equal(received.roleId, GOD_ROLE_ID, 'God retains its public identity');
  assert.equal(received.notificationRoleId, 9, 'its recipient can identify the actual borrowed ability');
  assert.equal(Object.hasOwn(received, 'payload'), false);
  assert.deepEqual(received.collaboration.playerIds, [g.ids[5]]);
  assert.deepEqual(received.collaboration.acknowledgedPlayerIds, []);
  g.action(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id });
  assert.deepEqual(g.skill(id).collaboration.acknowledgedPlayerIds, [g.ids[5]]);
});

for (const role of [5, 15]) test(`first-game God ${role} respects its passive or opening-only window without an impossible early notice`, () => {
  const g = fixture(1);
  g.action(g.judge, 'choose_god_role', { roleId: role });
  if (role === 5) {
    g.reject(g.judge, 'request_god_skill', { payload: {} });
    g.action(g.judge, 'start_game');
    const request = g.room.current.skills.find(skill => skill.actorType === 'god' && skill.roleId === 5);
    assert.equal(request.status, 'approved'); assert.equal(request.awaitingBinding, true);
    assert.equal(request.collaboration, undefined); assert.equal(request.payload.targetId, undefined);
    g.action(g.judge, 'bind_god', { gameRound: 8, playerId: g.ids[5] });
    assert.equal(g.room.current.skills.find(skill => skill.id === request.id).effectStatus, 'active');
    assert.equal(g.room.current.skills.find(skill => skill.id === request.id).effectStartRound, 9);
    return;
  }
  g.action(g.judge, 'request_god_skill', { payload: {} });
  const id = g.room.current.skills.at(-1).id;
  g.action(g.judge, 'acknowledge_skill', { requestId: id });
  assert.equal(g.skill(id).status, 'approved'); assert.equal(g.skill(id).effectStatus, 'ineffective');
  assert.equal(g.skill(id).collaboration, undefined);
  assert.equal(pregamePreparation(g.room).awaitingAcknowledgementCount, 0);
  g.action(g.judge, 'start_game');
});

test('first-game God hawk defers its actual notice until binding and preserves the ninth-round start', () => {
  const g = fixture(1);
  g.action(g.judge, 'choose_god_role', { roleId: 16 });
  g.action(g.judge, 'request_god_skill', { payload: { targetId: g.ids[6] } });
  const id = g.room.current.skills.at(-1).id;
  g.action(g.judge, 'acknowledge_skill', { requestId: id });
  assert.equal(g.skill(id).collaboration, undefined); assert.equal(g.skill(id).awaitingBinding, true);
  g.action(g.judge, 'start_game');
  g.action(g.judge, 'bind_god', { gameRound: 8, playerId: g.ids[5] });
  assert.equal(g.skill(id).collaboration.mode, 'two_step');
  assert.match(g.skill(id).collaboration.prompt, /第 9 回合/);
  g.action(g.actors[6], 'acknowledge_skill_collaboration', { requestId: id });
  g.action(g.judge, 'complete_skill_collaboration', { requestId: id });
  assert.equal(g.skill(id).effectStartRound, 9); assert.equal(g.skill(id).playerId, g.ids[5]);
});

test('native giant immunity removes an execution requirement instead of blocking start on an immune target', () => {
  const g = fixture(15);
  g.room.current.picks[g.ids[1]] = 1;
  const id = g.request({ targetId: g.ids[1] });
  g.room.current.picks[g.ids[1]] = 11;
  g.action(g.judge, 'acknowledge_skill', { requestId: id });
  assert.equal(pregamePreparation(g.room).ready, true);
  assert.equal(g.skill(id).collaboration, undefined);
  g.action(g.judge, 'start_game');
  assert.equal(g.room.phase, 'playing');
  const request = g.skill(id);
  assert.equal(request.executionStatus, 'immune');
  assert.equal(request.collaboration, undefined); assert.equal(request.executionConfirmed, undefined);
});

test('legacy execution requests preserve completed audit, while an uncompleted receipt explicitly upgrades to the new workflow', () => {
  const g = fixture(15, { executionWorkflowVersion: 1 }), id = g.request();
  g.action(g.judge, 'notify_skill', { requestId: id });
  assert.equal(g.skill(id).collaboration.mode, undefined);
  g.action(g.judge, 'acknowledge_skill', { requestId: id });
  assert.equal(g.skill(id).collaboration.mode, 'two_step');
  assert.equal(g.skill(id).executionWorkflowVersion, 2);
  g.reject(g.judge, 'start_game');
});

test('first receipt can ask for screenshots without postponing target knowledge or letting players finish execution themselves', () => {
  const g = fixture(16), id = g.request();
  g.reject(g.judge, 'acknowledge_skill', { requestId: id, requireEvidence: 'true' }, 400);
  g.action(g.judge, 'acknowledge_skill', { requestId: id, requireEvidence: true });
  assert.equal(g.skill(id).evidenceRequired, true);
  assert.deepEqual(g.skill(id).requiredEvidenceFromIds, [g.ids[5]]);
  assert.equal(g.skill(id).collaboration.requireEvidence, true);
  g.action(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id });
  assert.equal(pregamePreparation(g.room).ready, true);
  g.action(g.judge, 'start_game');
  g.reject(g.judge, 'complete_skill_collaboration', { requestId: id });
});

for (const protection of ['copied', 'god', 'god_copied']) test(`pregame ${protection} giant immunity agrees with automatic activation and does not wait for an irrelevant target notice`, () => {
  const g = fixture(15);
  const id = g.request();
  if (protection === 'copied') {
    g.room.current.picks[g.ids[5]] = 7;
    g.action(g.actors[5], 'request_skill', { payload: { mode: 'copy', targetId: g.ids[1] } });
  } else {
    g.room.roundNumber = 2;
    Object.assign(g.room.current.god, { boundPlayerId: g.ids[5], boundAtGameRound: 1, effectStartRound: 1 });
    if (protection === 'god') {
      g.room.current.picks[g.ids[1]] = 1;
      g.action(g.judge, 'choose_god_role', { roleId: 11 });
    } else {
      g.action(g.judge, 'choose_god_role', { roleId: 7 });
      g.action(g.judge, 'request_god_skill', { payload: { mode: 'copy', targetId: g.ids[1] } });
    }
  }
  g.action(g.judge, 'acknowledge_skill', { requestId: id });
  assert.equal(g.skill(id).collaboration, undefined);
  assert.equal(pregamePreparation(g.room).ready, true);
  g.action(g.judge, 'start_game');
  assert.equal(g.skill(id).executionStatus, 'immune');
  const protectionRequest = g.room.current.skills.find(request => request.kind === 'use' && request.status === 'approved' && (protection === 'copied' ? request.playerId === g.ids[5] && request.actorType !== 'god' : request.actorType === 'god'));
  assert.equal(protectionRequest.automatic, true);
});

for (const role of [5, 15, 16]) test(`parrot's copied role ${role} has independent passive or execution state`, () => {
  const g = fixture(7);
  g.room.current.picks[g.ids[4]] = role;
  const copy = g.request({ mode: 'copy', targetId: g.ids[4] });
  g.action(g.judge, 'resolve_skill', { requestId: copy, approved: true });
  if (role === 5) {
    const passive = g.room.current.skills.find(skill => skill.playerId === g.ids[0] && skill.kind === 'use');
    assert.equal(passive.status, 'approved'); assert.equal(passive.automatic, true);
    assert.equal(passive.payload.copiedRoleId, 5); assert.equal(passive.collaboration, undefined);
    g.reject(g.actors[0], 'request_skill', { payload: { mode: 'use' } });
    g.action(g.judge, 'start_game');
    assert.equal(g.room.current.skills.filter(skill => skill.playerId === g.ids[0] && skill.kind === 'use').length, 1);
    return;
  }
  const id = role === 15 ? g.room.current.skills.find(skill => skill.playerId === g.ids[0] && skill.kind === 'use').id : g.request({ mode: 'use', targetId: g.ids[5] });
  g.action(g.judge, 'acknowledge_skill', { requestId: id });
  assert.equal(g.skill(id).collaboration.mode, 'two_step');
  const recipients = role === 15 ? g.ids.filter(playerId => ![g.ids[0], g.ids[1]].includes(playerId)) : [g.ids[5]];
  assert.deepEqual(g.skill(id).collaboration.playerIds, recipients);
  g.reject(g.judge, 'start_game');
  for (const playerId of recipients) g.action(g.actors[g.ids.indexOf(playerId)], 'acknowledge_skill_collaboration', { requestId: id });
  if (role === 15) {
    const native = g.room.current.skills.find(skill => skill.playerId === g.ids[4] && skill.roleId === 15);
    g.action(g.judge, 'acknowledge_skill', { requestId: native.id });
    for (const playerId of g.skill(native.id).collaboration.playerIds) g.action(g.actors[g.ids.indexOf(playerId)], 'acknowledge_skill_collaboration', { requestId: native.id });
  }
  g.action(g.judge, 'start_game', { skipPregamePlayerIds: role === 15 ? [] : [g.ids[4]] });
  g.action(g.judge, 'complete_skill_collaboration', { requestId: id });
  assert.equal(g.skill(id).payload.copiedRoleId, role);
  assert.equal(g.skill(id).executionConfirmed, true);
});

for (const role of [8, 9, 15]) test(`global role ${role} with an explicit screenshot requirement still waits for judge evidence verification`, () => {
  const g = fixture(role, { autoConfirmScoreSkills: false });
  let id;
  if (role === 15) {
    activatePassiveSkills(g.room, { createId: () => 'evidence-pangolin' });
    id = g.room.current.skills.find(request => request.playerId === g.ids[0]).id;
  } else {
    g.action(g.judge, 'start_game');
    id = g.request({ effectiveRound: 3 });
  }
  g.action(g.judge, 'acknowledge_skill', { requestId: id, requireEvidence: true });
  const notified = structuredClone(g.skill(id).collaboration);
  for (const playerId of notified.playerIds) g.action(g.actors[g.ids.indexOf(playerId)], 'acknowledge_skill_collaboration', { requestId: id });
  assert.equal(g.skill(id).collaboration.autoCompleteOnAcknowledgement, false);
  assert.equal(g.skill(id).collaboration.completedAt, null);
  assert.equal(g.skill(id).executionConfirmed, undefined);
  if (role === 15) g.action(g.judge, 'start_game');
  g.reject(g.judge, 'complete_skill_collaboration', { requestId: id });
  assert.match(g.skill(id).collaboration.prompt, /实际生效后由裁判确认完成/);
});

for (const role of [8, 9, 15]) test(`later God borrowing global role ${role} automatically completes only its own actual recipients`, () => {
  const g = fixture(1);
  g.room.current.picks[g.ids[7]] = 2;
  g.room.roundNumber = 2;
  Object.assign(g.room.current.god, { boundPlayerId: g.ids[5], boundAtGameRound: 1, effectStartRound: 1 });
  g.action(g.judge, 'choose_god_role', { roleId: role });
  let id;
  if (role === 15) id = g.room.current.skills.find(request => request.actorType === 'god' && request.roleId === role).id;
  else {
    g.action(g.judge, 'start_game');
    g.action(g.judge, 'request_god_skill', { payload: { effectiveRound: 3 } });
    id = g.room.current.skills.find(request => request.actorType === 'god' && request.roleId === role).id;
  }
  g.action(g.judge, 'acknowledge_skill', { requestId: id });
  const recipients = g.skill(id).collaboration.playerIds;
  assert.equal(recipients.includes(g.ids[1]), false, 'bear immunity is respected');
  assert.equal(recipients.includes(g.ids[5]), role !== 15, 'only pangolin excludes its subject');
  assert.deepEqual(g.skill(id).collaboration.acknowledgedPlayerIds, [], 'God declarations do not assume the host already knows');
  for (const playerId of recipients) g.action(g.actors[g.ids.indexOf(playerId)], 'acknowledge_skill_collaboration', { requestId: id });
  assert.ok(g.skill(id).collaboration.completedAt);
  assert.equal(g.skill(id).executionConfirmed, true);
  assert.equal(g.skill(id).collaboration.autoCompleteOnAcknowledgement, true);
});

for (const phase of ['playing', 'postgame', 'settlement']) for (const allReceived of [false, true]) test(`saved ${phase} field-wide notices with ${allReceived ? 'all' : 'partial'} receipts upgrade without losing receipts or reopening completed audit`, () => {
  const g = fixture(8);
  g.action(g.judge, 'start_game');
  const id = g.request({ effectiveRound: 3 });
  g.action(g.judge, 'acknowledge_skill', { requestId: id });
  const recipients = g.skill(id).collaboration.playerIds;
  for (const playerId of allReceived ? recipients : [recipients[0]]) g.action(g.actors[g.ids.indexOf(playerId)], 'acknowledge_skill_collaboration', { requestId: id });
  const saved = g.engine.serialize(), old = saved.rooms[g.roomId].current.skills.find(item => item.id === id);
  saved.rooms[g.roomId].phase = phase;
  delete old.collaboration.autoCompleteOnAcknowledgement;
  old.collaboration.prompt = '请先确认收到；实际生效后由裁判确认完成。';
  delete old.executionConfirmed;
  old.executionStatus = 'awaiting_execution';
  old.collaboration.completedPlayerIds = []; old.collaboration.completedAt = null; old.collaboration.completions = [];
  const receipts = structuredClone(old.collaboration.acknowledgements), notifiedAt = old.collaboration.notifiedAt;
  const restored = new TournamentEngine(saved);
  let room = restored.getPrivateRoom(g.roomId), upgraded = room.current.skills.find(item => item.id === id);
  assert.equal(upgraded.collaboration.autoCompleteOnAcknowledgement, true);
  assert.match(upgraded.collaboration.prompt, /相关选手全部确认后，通知自动完成/);
  assert.equal(upgraded.collaboration.prompt.includes('实际生效后由裁判确认完成'), false);
  assert.deepEqual(upgraded.collaboration.acknowledgements, receipts);
  assert.equal(upgraded.collaboration.notifiedAt, notifiedAt);
  assert.equal(Boolean(upgraded.collaboration.completedAt), allReceived);
  if (!allReceived) for (const playerId of recipients.slice(1)) room = restored.action(room.id, g.actors[g.ids.indexOf(playerId)].token, { type: 'acknowledge_skill_collaboration', requestId: id, revision: room.revision });
  upgraded = room.current.skills.find(item => item.id === id);
  assert.ok(upgraded.collaboration.completedAt);
  assert.equal(upgraded.executionConfirmed, true);
  assert.ok(upgraded.collaboration.completions.every(item => item.automatic && item.completedBy.playerId === item.playerId));
  const again = new TournamentEngine(restored.serialize());
  assert.deepEqual(again.getPrivateRoom(g.roomId).current.skills.find(item => item.id === id), upgraded, 'repeated restores preserve completion timestamps and audit');
});

test('a completed global rabbit notice still allows later inability evidence and independent judge verification', () => {
  const g = fixture(9, { attachmentResolver: (room, actor, request, ids) => ids.map(id => ({ id, mimeType: 'image/png' })) });
  g.action(g.judge, 'start_game');
  const id = g.request({ effectiveRound: 3 });
  g.action(g.judge, 'acknowledge_skill', { requestId: id });
  for (const playerId of g.skill(id).collaboration.playerIds) g.action(g.actors[g.ids.indexOf(playerId)], 'acknowledge_skill_collaboration', { requestId: id });
  const completedAt = g.skill(id).collaboration.completedAt;
  g.reject(g.judge, 'complete_skill_collaboration', { requestId: id, playerId: g.ids[5], cannotUpgrade: true });
  g.action(g.actors[5], 'reply_skill', { requestId: id, attachments: ['inability-proof'], note: '本回合无法升本。' });
  g.reject(g.actors[5], 'complete_skill_collaboration', { requestId: id, cannotUpgrade: true }, 403);
  g.action(g.helper, 'complete_skill_collaboration', { requestId: id, playerId: g.ids[5], cannotUpgrade: true });
  assert.deepEqual(g.skill(id).collaboration.verifiedCannotUpgradePlayerIds, [g.ids[5]]);
  assert.equal(g.skill(id).collaboration.completedAt, completedAt, 'reviewing the exception does not reopen or repeat the notification');
});

test('revising a completed global declaration clears old receipts and requires every affected player to acknowledge the new round', () => {
  const g = fixture(8);
  g.action(g.judge, 'start_game');
  const id = g.request({ effectiveRound: 3 });
  g.action(g.judge, 'acknowledge_skill', { requestId: id });
  for (const playerId of g.skill(id).collaboration.playerIds) g.action(g.actors[g.ids.indexOf(playerId)], 'acknowledge_skill_collaboration', { requestId: id });
  assert.equal(g.skill(id).executionConfirmed, true);
  g.action(g.judge, 'revise_skill', { requestId: id, payload: { gameRound: 3, effectiveRound: 4 } });
  assert.equal(g.skill(id).collaboration.completedAt, null);
  assert.deepEqual(g.skill(id).collaboration.acknowledgedPlayerIds, []);
  assert.equal(g.skill(id).executionConfirmed, undefined);
  assert.equal(g.skill(id).collaboration.autoCompleteOnAcknowledgement, true);
  assert.match(g.skill(id).collaboration.prompt, /第 4 回合/);
  for (const playerId of g.skill(id).collaboration.playerIds) g.action(g.actors[g.ids.indexOf(playerId)], 'acknowledge_skill_collaboration', { requestId: id });
  assert.equal(g.skill(id).executionConfirmed, true);
});

test('HTTP receipt broadcasts a private target notice, target knowledge unlocks play, and restart preserves the pending judge execution', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-two-step-'));
  const controller = new AbortController();
  let server, base, revision;
  const start = async () => {
    server = await createServer({ authEnabled: false, dataFile: join(directory, 'rooms.json'), persistenceMode: 'legacy', presenceGraceMs: 3600000, engineOptions: { godWorkflowVersion: 1, draftWorkflowVersion: 2 } });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}`;
  };
  const stop = async () => { server.closeEventStreams(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); };
  t.after(async () => { controller.abort(); await stop(); await rm(directory, { recursive: true, force: true }); });
  await start();
  const g = fixture(16, {}, server.tournamentEngine);
  prepareHttpBattleTags(server.tournamentEngine, [g.judge, g.helper, g.outsider, ...g.actors]);
  const id = g.request();
  revision = g.room.revision;
  const action = async (actor, type, payload = {}, status = 200) => {
    const response = await fetch(`${base}/api/rooms/${g.roomId}/actions`, { method: 'POST', headers: { Authorization: `Bearer ${actor.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ type, revision, ...payload }) });
    const body = await response.json(); assert.equal(response.status, status, body.error);
    if (body.room) revision = body.room.revision;
    return body.room;
  };
  const read = async actor => (await (await fetch(`${base}/api/rooms/${g.roomId}`, { headers: { Authorization: `Bearer ${actor.token}` } })).json()).room;
  const streams = await Promise.all([g.actors[5], g.actors[6]].map(async actor => {
    const response = await fetch(`${base}/api/rooms/${g.roomId}/events?token=${actor.token}`, { signal: controller.signal });
    const reader = response.body.getReader(), decoder = new TextDecoder(); let buffer = '';
    return async expected => {
      const timer = setTimeout(() => controller.abort(), 4000);
      try {
        while (true) {
          const split = buffer.indexOf('\n\n');
          if (split < 0) { const chunk = await reader.read(); assert.equal(chunk.done, false); buffer += decoder.decode(chunk.value, { stream: true }); continue; }
          const event = buffer.slice(0, split); buffer = buffer.slice(split + 2);
          const data = event.split('\n').find(line => line.startsWith('data: '));
          if (data) { const room = JSON.parse(data.slice(6)).room; if (room?.revision >= expected) return room; }
        }
      } finally { clearTimeout(timer); }
    };
  }));
  const received = await action(g.judge, 'acknowledge_skill', { requestId: id });
  assert.equal(received.current.preparation.awaitingAcknowledgementCount, 1);
  const [target, uninvolved] = await Promise.all(streams.map(stream => stream(revision)));
  assert.equal(target.current.skills.find(request => request.id === id).collaboration.mode, 'two_step');
  const hidden = uninvolved.current.skills.find(request => request.id === id);
  for (const field of ['collaboration', 'targetIds', 'payload', 'executionWorkflowVersion', 'acknowledgedAt']) assert.equal(hidden[field], undefined, field);
  await action(g.judge, 'start_game', {}, 409);
  await action(g.helper, 'acknowledge_skill_collaboration', { requestId: id }, 403);
  await action(g.actors[5], 'complete_skill_collaboration', { requestId: id }, 403);
  const known = await action(g.actors[5], 'acknowledge_skill_collaboration', { requestId: id });
  assert.equal(known.current.preparation.ready, true);
  assert.equal(known.current.skills.find(request => request.id === id).collaboration.completedAt, null);
  controller.abort(); await stop(); await start();
  const restored = await read(g.judge), restoredRequest = restored.current.skills.find(request => request.id === id);
  assert.deepEqual(restoredRequest.collaboration.acknowledgedPlayerIds, [g.ids[5]]);
  assert.equal(restoredRequest.collaboration.completedAt, null);
  const playing = await action(g.judge, 'start_game');
  assert.equal(playing.phase, 'playing');
  const completed = await action(g.helper, 'complete_skill_collaboration', { requestId: id });
  assert.equal(completed.current.skills.find(request => request.id === id).executionConfirmed, true);
  assert.equal((await read(g.actors[6])).current.skills.find(request => request.id === id).collaboration, undefined);
});
