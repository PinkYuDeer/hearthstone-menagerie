import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../lib/tournament.mjs';
import { runtimeSkillEffect, calcSettlement } from '../lib/skills.mjs';
import { setTrustedTavernRound } from './helpers/rabbit-round-fixture.mjs';

function fixture(roleId, { requireEvidence = false } = {}) {
  const options = { formalSettlementGuard: () => {}, autoConfirmScoreSkills: false,
    attachmentResolver: (_room, _actor, _request, ids) => ids.map(id => ({ id, mime: 'image/png', name: `${id}.png` })) };
  const engine = new TournamentEngine({}, options);
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `补录选手${index + 1}`, role: 'player' }));
  const id = engine.createRoom(actors[0].token, { title: '八人补录', plannedRounds: 1 }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (index, type, payload = {}, authority) => engine.action(id, actors[index].token, { type, ...payload, revision: room().revision }, authority);
  actors.forEach((_, index) => act(index, 'join', { seat: index + 1 }));
  room().phase = 'playing';
  room().current.picks = Object.fromEntries(room().players.map((player, index) => [player.id, index ? 3 : roleId]));
  const ids = room().players.map(player => player.id);
  setTrustedTavernRound(engine, id, 3);
  if (roleId === 1) {
    // This suite exercises only the saved historical manual-death audit action.
    room().current.skills.push({ id: 'legacy-manual-lion', playerId: ids[0], roleId: 1, kind: 'use', executionWorkflowVersion: 2,
      payload: { gameRound: 10, effectiveRound: 11 }, targetIds: [], status: 'pending', summary: '历史末出局裁决',
      replies: [], evidenceRequired: false, requiredEvidenceFromIds: [] });
  } else act(0, 'request_skill', { payload: { gameRound: 2, effectiveRound: 3 } });
  const requestId = room().current.skills.find(item => item.playerId === ids[0]).id;
  room().current.skills.find(item => item.id === requestId).evidenceRequired = requireEvidence;
  assert.deepEqual(engine.acceptFormalDeclarations(id).waiting, []);
  if (roleId === 1) room().current.eliminationRounds[ids[6]] = 11;
  return { engine, options, actors, id, ids, requestId, act,
    get room() { return room(); }, get request() { return room().current.skills.find(item => item.id === requestId); },
    internal: (type, payload = {}) => engine.applyCompanionAction(id, { type, requestId, ...payload }),
    acknowledgeAll() { for (let index = 0; index < actors.length; index++) act(index, 'acknowledge_skill_collaboration', { requestId }); },
    screenshot(index = 1) { act(index, 'reply_skill', { requestId, attachments: [`screenshot-${index}`] }); },
  };
}

function unchangedFailure(g, action, expected) {
  const before = g.engine.serialize();
  assert.throws(action, expected);
  assert.deepEqual(g.engine.serialize(), before);
}

const foxPayload = g => ({ targetId: g.ids[1], gameRound: 3 });
const rabbitPayload = g => ({ playerId: g.ids[1], gameRound: 3, cannotUpgrade: true, availableCoins: 1, upgradeCost: 6 });
const lionPayload = g => ({ targetId: g.ids[6], gameRound: 11, noElimination: false });

test('only the private capability can bind fox or record rabbit exceptions, with no ninth judge; ordinary rooms take the companion fox binding', () => {
  for (const [roleId, type, data] of [[10, 'bind_formal_fox_opponent', foxPayload], [9, 'confirm_formal_rabbit_exception', rabbitPayload], [1, 'record_formal_lion_target', lionPayload]]) {
    const g = fixture(roleId), payload = data(g), sessions = structuredClone(g.engine.sessions);
    assert.equal(g.room.players.length, 8);
    assert.deepEqual(g.room.judges, []);
    for (const authority of [undefined, 'companion authority', Symbol('companion authority'), { internal: true }]) {
      unchangedFailure(g, () => g.act(0, type, { ...payload, internal: true, automaticReferee: true, role: 'system' }, authority), error => error.status === 403);
    }
    unchangedFailure(g, () => g.engine.action(g.id, null, { type, requestId: g.requestId, ...payload, revision: g.room.revision }), error => error.status === 403);
    g.engine.formalSettlementGuard = null;
    unchangedFailure(g, () => g.internal(type, payload), error => error.status === 403);
    g.engine.formalSettlementGuard = () => {};
    delete g.room.settings.automaticReferee;
    // An ordinary room's fox is bound by the ingest companion from its pairing.
    if (roleId === 10) {
      g.internal(type, payload);
      assert.equal(g.request.payload.targetId, g.ids[1]);
    } else unchangedFailure(g, () => g.internal(type, payload), error => error.status === 403);
    assert.deepEqual(g.engine.sessions, sessions);
  }
});

test('fox binds its first real opponent without changing timing, then only the actual target acknowledges', () => {
  const g = fixture(10), original = structuredClone(g.request.payload), sessions = structuredClone(g.engine.sessions);
  assert.equal(g.request.collaboration, undefined);
  g.internal('bind_formal_fox_opponent', foxPayload(g));
  assert.deepEqual(g.request.payload, { ...original, targetId: g.ids[1] });
  assert.deepEqual(g.request.targetIds, [g.ids[1]]);
  assert.deepEqual(g.request.collaboration.playerIds, [g.ids[1]]);
  assert.equal(g.request.collaboration.mode, 'acknowledgement');
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, []);
  assert.equal(g.request.collaboration.completedAt, null);
  assert.notEqual(g.request.executionConfirmed, true);
  assert.ok(g.room.current.notices.some(item => item.requestId === g.requestId && !item.awaitingTarget));
  const audit = g.request.judgeUpdates.find(item => item.kind === 'formal_fox_opponent_binding');
  assert.equal(audit.source, 'manual');
  assert.equal(audit.targetId, g.ids[1]);
  assert.equal(audit.gameRound, 3);
  const before = g.engine.serialize();
  g.internal('bind_formal_fox_opponent', foxPayload(g));
  assert.deepEqual(g.engine.serialize(), before);
  unchangedFailure(g, () => g.act(0, 'acknowledge_skill_collaboration', { requestId: g.requestId }), error => error.status === 403);
  g.act(1, 'acknowledge_skill_collaboration', { requestId: g.requestId });
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, [g.ids[1]]);
  assert.ok(g.request.collaboration.completedAt);
  unchangedFailure(g, () => g.internal('bind_formal_fox_opponent', { targetId: g.ids[2], gameRound: 3 }), /不能.*更换/);
  assert.deepEqual(g.engine.sessions, sessions);
});

test('fox can bind during postgame and still waits for the actual target acknowledgement', () => {
  const g = fixture(10); g.room.phase = 'postgame';
  g.internal('bind_formal_fox_opponent', foxPayload(g));
  assert.equal(g.request.collaboration.completedAt, null);
  assert.deepEqual(g.request.collaboration.playerIds, [g.ids[1]]);
  g.act(1, 'acknowledge_skill_collaboration', { requestId: g.requestId });
  assert.ok(g.request.collaboration.completedAt);
});

test('fox rejects changed timing, arbitrary fields, unavailable participants and non-first bindings atomically', () => {
  for (const payload of [{ gameRound: 2 }, { gameRound: 4 }, { gameRound: '3' }, { payload: { gameRound: 4 } }, { approved: true }, { targetId: 'foreign' }]) {
    const g = fixture(10);
    unchangedFailure(g, () => g.internal('bind_formal_fox_opponent', { ...foxPayload(g), ...payload }));
  }
  for (const mutate of [g => { g.room.phase = 'pregame'; }, g => { g.room.phase = 'settlement'; },
    g => { g.request.status = 'pending'; }, g => { g.request.roleId = 9; }, g => { g.request.kind = 'copy'; },
    g => { g.room.players[1].managed = true; }, g => { g.room.players[1].membership = 'left'; },
    g => { g.room.players[0].managed = true; }, g => { g.room.current.eliminationRounds[g.ids[0]] = 2; },
    g => { g.room.current.eliminationRounds[g.ids[1]] = 2; },
    g => { g.request.payload.targetId = g.ids[1]; },
    g => { g.request.collaboration = { playerIds: [g.ids[2]] }; }]) {
    const g = fixture(10); mutate(g);
    unchangedFailure(g, () => g.internal('bind_formal_fox_opponent', foxPayload(g)));
  }
  const g = fixture(10);
  unchangedFailure(g, () => g.internal('bind_formal_fox_opponent', { targetId: g.ids[0], gameRound: 3 }));
});

test('rabbit exception requires its own current screenshot independently of other recipients receipts', () => {
  const g = fixture(9, { requireEvidence: true });
  g.act(1, 'acknowledge_skill_collaboration', { requestId: g.requestId });
  g.screenshot();
  g.act(0, 'confirm_skill_notification', { requestId: g.requestId, allPlayersInformed: true });
  g.request.evidenceRevision = 1;
  unchangedFailure(g, () => g.internal('confirm_formal_rabbit_exception', rabbitPayload(g)), /该选手上传/);
  g.act(1, 'reply_skill', { requestId: g.requestId, note: '金币不足' });
  unchangedFailure(g, () => g.internal('confirm_formal_rabbit_exception', rabbitPayload(g)), /该选手上传/);
  g.request.replies.push({ id: 'judge-upload', role: 'judge', playerId: null, evidenceRevision: 1,
    evidenceForIds: [g.ids[1]], attachments: [{ id: 'observer-screenshot' }] });
  unchangedFailure(g, () => g.internal('confirm_formal_rabbit_exception', rabbitPayload(g)), /该选手上传/);
  g.screenshot();
  g.internal('confirm_formal_rabbit_exception', rabbitPayload(g));
  const audit = g.request.judgeUpdates.find(item => item.kind === 'rabbit_unable_to_upgrade');
  assert.equal(audit.evidenceRevision, 1);
  assert.deepEqual(audit.evidenceReplyIds, [g.request.replies.at(-1).id]);
});

test('rabbit records a participant statement and screenshot audit and confirms only that participant', () => {
  const g = fixture(9, { requireEvidence: true }); g.acknowledgeAll(); g.screenshot();
  const sessions = structuredClone(g.engine.sessions);
  const output = g.internal('confirm_formal_rabbit_exception', rabbitPayload(g));
  assert.deepEqual(g.request.collaboration.verifiedCannotUpgradePlayerIds, [g.ids[1]]);
  assert.deepEqual(g.request.collaboration.completedPlayerIds, [g.ids[1]]);
  assert.equal(g.request.collaboration.completedAt, null);
  assert.notEqual(g.request.executionConfirmed, true);
  const audit = output.current.skills.find(item => item.id === g.requestId).judgeUpdates.find(item => item.kind === 'rabbit_unable_to_upgrade');
  assert.deepEqual({ source: audit.source, playerId: audit.playerId, gameRound: audit.gameRound,
    availableCoins: audit.availableCoins, upgradeCost: audit.upgradeCost, cannotUpgrade: audit.cannotUpgrade,
    evidenceRevision: audit.evidenceRevision, verification: audit.verification },
  { source: 'manual', ...rabbitPayload(g), evidenceRevision: 0, verification: 'participant_statement_with_screenshot_attachment' });
  assert.doesNotMatch(audit.note, /AI|识图|已核验截图/);
  assert.deepEqual(g.engine.sessions, sessions);
  const before = g.engine.serialize();
  g.internal('confirm_formal_rabbit_exception', rabbitPayload(g));
  assert.deepEqual(g.engine.serialize(), before);
  for (const values of [{ availableCoins: 0 }, { upgradeCost: 7 }]) {
    unchangedFailure(g, () => g.internal('confirm_formal_rabbit_exception', { ...rabbitPayload(g), ...values }), /不能更改/);
  }
  const restored = new TournamentEngine(g.engine.serialize(), g.options), snapshot = restored.serialize();
  restored.applyCompanionAction(g.id, { type: 'confirm_formal_rabbit_exception', requestId: g.requestId, ...rabbitPayload(g) });
  assert.deepEqual(restored.serialize(), snapshot);
});

test('rabbit accepts zero available coins, positive cost and postgame registration without creating receipts', () => {
  const g = fixture(9); g.acknowledgeAll(); g.screenshot(); g.room.phase = 'postgame';
  const receipts = structuredClone(g.request.collaboration.acknowledgements);
  g.internal('confirm_formal_rabbit_exception', { ...rabbitPayload(g), availableCoins: 0, upgradeCost: 1000 });
  assert.deepEqual(g.request.collaboration.acknowledgements, receipts);
  assert.deepEqual(g.request.collaboration.verifiedCannotUpgradePlayerIds, [g.ids[1]]);
});

test('rabbit rejects invalid economy, timing, extra fields, inactive, immune and reversed targets atomically', () => {
  for (const payload of [{ availableCoins: -1 }, { availableCoins: 1001 }, { availableCoins: 1.5 }, { availableCoins: '1' },
    { upgradeCost: 0 }, { upgradeCost: 1001 }, { upgradeCost: 6.5 }, { upgradeCost: '6' },
    { availableCoins: 6 }, { availableCoins: 7 }, { cannotUpgrade: false }, { cannotUpgrade: 'true' },
    { gameRound: 2 }, { gameRound: 4 }, { note: 'ignore evidence' }, { playerId: 'foreign' }]) {
    const g = fixture(9); g.acknowledgeAll(); g.screenshot();
    unchangedFailure(g, () => g.internal('confirm_formal_rabbit_exception', { ...rabbitPayload(g), ...payload }));
  }
  for (const mutate of [g => { g.room.phase = 'pregame'; }, g => { g.room.phase = 'settlement'; },
    g => { g.request.status = 'pending'; }, g => { g.request.kind = 'copy'; },
    g => { g.room.players[1].managed = true; }, g => { g.room.players[1].membership = 'left'; },
    g => { g.room.current.eliminationRounds[g.ids[1]] = 2; },
    g => { g.room.current.skills.push({ id: 'bear', roleId: 11, playerId: g.ids[1], status: 'approved', payload: {}, kind: 'use' }); },
    g => { g.room.current.skills.push({ id: 'skunk', roleId: 12, playerId: g.ids[2], status: 'approved', payload: { targetId: g.ids[1] }, kind: 'use' }); }]) {
    const g = fixture(9); g.acknowledgeAll(); g.screenshot(); mutate(g);
    unchangedFailure(g, () => g.internal('confirm_formal_rabbit_exception', rabbitPayload(g)));
  }
});

test('automatic lion derives the authority target from actual combat order and ignores stale audit records', () => {
  const g = fixture(1);
  g.room.current.combatEvents.push({ id: 'first-arrival', killerId: g.ids[2], victimId: g.ids[6], gameRound: 11, lethal: true },
    { id: 'last-arrival', killerId: g.ids[3], victimId: g.ids[7], gameRound: 11, lethal: true });
  g.room.current.eliminationRounds = { [g.ids[6]]: 11, [g.ids[7]]: 11 };
  assert.deepEqual(runtimeSkillEffect(g.room, g.request).targetIds, [g.ids[7]]);
  g.room.current.combatEvents.reverse();
  assert.deepEqual(runtimeSkillEffect(g.room, g.request).targetIds, [g.ids[6]]);
  g.room.current.formalLionTargets = { 11: { byRequestId: { [g.requestId]: {
    requestId: 'different-declaration', source: 'manual', gameRound: 11, targetId: g.ids[6], noElimination: false,
  } } } };
  assert.deepEqual(runtimeSkillEffect(g.room, g.request).targetIds, [g.ids[6]], 'a stale audit cannot replace actual combat order');
  delete g.room.current.formalLionTargets;
  const rankings = structuredClone(g.room.current.rankings), events = structuredClone(g.room.current.combatEvents);
  g.internal('record_formal_lion_target', lionPayload(g));
  const effect = runtimeSkillEffect(g.room, g.request);
  assert.deepEqual(effect.targetIds, [g.ids[6]]);
  assert.equal(effect.effectRound, 11);
  assert.notEqual(effect.awaitingTarget, true);
  assert.deepEqual(g.request.collaboration.playerIds, [g.ids[6]]);
  assert.equal(g.request.collaboration.mode, 'two_step');
  assert.equal(g.request.collaboration.completedAt, null);
  assert.notEqual(g.request.executionConfirmed, true);
  assert.deepEqual(g.room.current.rankings, rankings);
  assert.deepEqual(g.room.current.combatEvents, events);
  const record = g.room.current.formalLionTargets[11].byRequestId[g.requestId];
  assert.equal(record.source, 'manual');
  assert.equal(record.targetId, g.ids[6]);
  assert.equal(g.request.judgeUpdates.find(item => item.kind === 'formal_lion_target').gameRound, 11);
  const before = g.engine.serialize();
  g.internal('record_formal_lion_target', lionPayload(g));
  assert.deepEqual(g.engine.serialize(), before);
  unchangedFailure(g, () => g.internal('record_formal_lion_target', { ...lionPayload(g), targetId: g.ids[7] }), /最后一个真实出局者/);
});

test('lion rejects earlier deaths, changed timing, extra fields and ineligible declarations', () => {
  for (const payload of [{ gameRound: 10 }, { gameRound: '11' }, { gameRound: 12 }, { noElimination: 'false' },
    { noElimination: true }, { targetId: null }, { targetId: 'foreign' }, { approved: true }]) {
    const g = fixture(1); g.room.current.eliminationRounds[g.ids[6]] = 11;
    unchangedFailure(g, () => g.internal('record_formal_lion_target', { ...lionPayload(g), ...payload }));
  }
  for (const mutate of [g => { g.room.phase = 'pregame'; }, g => { g.room.phase = 'settlement'; },
    g => { g.request.status = 'pending'; }, g => { g.request.roleId = 10; }, g => { g.request.kind = 'copy'; },
    g => { g.request.payload.targetId = g.ids[6]; }, g => { g.room.players[6].managed = true; },
    g => { g.room.players[6].membership = 'left'; }, g => { g.room.players[0].managed = true; },
    g => { g.room.current.eliminationRounds[g.ids[6]] = 10; }]) {
    const g = fixture(1); g.room.current.eliminationRounds[g.ids[6]] = 11; mutate(g);
    unchangedFailure(g, () => g.internal('record_formal_lion_target', lionPayload(g)));
  }
  const g = fixture(1);
  g.internal('record_formal_lion_target', lionPayload(g));
  assert.deepEqual(runtimeSkillEffect(g.room, g.request).targetIds, [g.ids[6]]);
  assert.equal(g.room.current.eliminationRounds[g.ids[6]], 11);
});

test('lion cannot substitute a no-elimination declaration for the living last-place target', () => {
  const g = fixture(1), payload = { targetId: null, gameRound: 11, noElimination: true };
  unchangedFailure(g, () => g.internal('record_formal_lion_target', payload), /不能以无人淘汰/);
  g.room.phase = 'postgame';
  unchangedFailure(g, () => g.internal('record_formal_lion_target', payload), /不能以无人淘汰/);
  g.room.current.rankings = [...g.ids];
  unchangedFailure(g, () => g.internal('record_formal_lion_target', payload), /不能以无人淘汰/);
  g.room.current.eliminationRounds = Object.fromEntries(g.ids.slice(1).map((id, index) => [id, index + 2]));
  unchangedFailure(g, () => g.internal('record_formal_lion_target', payload), /不能以无人淘汰/);
  g.room.current.formalLionTargets = { 11: { byRequestId: { [g.requestId]: { requestId: g.requestId,
    source: 'manual', gameRound: 11, targetId: null, noElimination: true } } } };
  assert.equal(runtimeSkillEffect(g.room, g.request).awaitingTarget, true, 'a legacy no-elimination audit cannot establish an actual death in the effect round');
});

test('native and copied lions record their own agreement on the same actual target and reject contradictions', () => {
  const g = fixture(1);
  g.room.current.picks[g.ids[1]] = 7; g.room.phase = 'pregame';
  g.act(1, 'request_skill', { payload: { mode: 'copy', targetId: g.ids[0] } });
  assert.deepEqual(g.engine.acceptFormalDeclarations(g.id).waiting, []);
  g.room.phase = 'playing';
  g.room.current.skills.push({ id: 'legacy-copied-lion', playerId: g.ids[1], roleId: 7, kind: 'use', executionWorkflowVersion: 2,
    payload: { mode: 'use', copiedRoleId: 1, gameRound: 10, effectiveRound: 11 }, targetIds: [], status: 'pending',
    summary: '已存历史鹦鹉裁决', replies: [], evidenceRequired: false, requiredEvidenceFromIds: [] });
  assert.deepEqual(g.engine.acceptFormalDeclarations(g.id).waiting, []);
  const copied = g.room.current.skills.find(item => item.playerId === g.ids[1] && item.kind !== 'copy');
  g.room.current.eliminationRounds = { [g.ids[6]]: 11, [g.ids[7]]: 11 };
  g.internal('record_formal_lion_target', { ...lionPayload(g), targetId: g.ids[7] });
  assert.deepEqual(runtimeSkillEffect(g.room, copied).targetIds, [g.ids[7]]);
  unchangedFailure(g, () => g.internal('record_formal_lion_target', { ...lionPayload(g), requestId: copied.id, targetId: g.ids[6] }), /最后一个真实出局者/);
  g.internal('record_formal_lion_target', { ...lionPayload(g), requestId: copied.id, targetId: g.ids[7] });
  assert.deepEqual(Object.keys(g.room.current.formalLionTargets[11].byRequestId).sort(), [g.requestId, copied.id].sort());
  assert.deepEqual(runtimeSkillEffect(g.room, copied).targetIds, [g.ids[7]]);
});

test('changed real elimination facts invalidate old lion records and permit correction without stale-record deadlock', () => {
  const g = fixture(1); g.room.current.eliminationRounds[g.ids[6]] = 11;
  g.internal('record_formal_lion_target', lionPayload(g));
  g.room.current.eliminationRounds[g.ids[6]] = 10;
  assert.equal(runtimeSkillEffect(g.room, g.request).awaitingTarget, true);
  g.room.current.eliminationRounds[g.ids[7]] = 11;
  g.internal('record_formal_lion_target', { ...lionPayload(g), targetId: g.ids[7] });
  assert.deepEqual(runtimeSkillEffect(g.room, g.request).targetIds, [g.ids[7]]);
  assert.equal(g.request.judgeUpdates.filter(item => item.kind === 'formal_lion_target').at(-1).previousRecord.targetId, g.ids[6]);

  assert.deepEqual(g.request.collaboration.playerIds, [g.ids[7]]);
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, []);
});

test('an actual formal lion target opens reflected execution without awarding its reward early', () => {
  const g = fixture(1); g.room.phase = 'pregame'; g.room.current.picks[g.ids[2]] = 12;
  g.act(2, 'request_skill', { payload: { targetId: g.ids[6] } });
  assert.deepEqual(g.engine.acceptFormalDeclarations(g.id).waiting, []);
  g.room.phase = 'playing'; g.room.current.rankings = [...g.ids];
  g.room.current.eliminationRounds[g.ids[6]] = 11;
  assert.equal(calcSettlement(g.room).results.find(item => item.playerId === g.ids[2]).skillScore, 0);
  g.internal('record_formal_lion_target', lionPayload(g));
  const effect = runtimeSkillEffect(g.room, g.request);
  assert.deepEqual(effect.targetIds, [g.ids[0]]);
  assert.equal(calcSettlement(g.room).results.find(item => item.playerId === g.ids[2]).skillScore, 0);
  assert.notEqual(g.request.executionConfirmed, true);
  assert.deepEqual(g.request.collaboration.playerIds, [g.ids[0]]);
  assert.equal(g.request.collaboration.completedAt, null);
  assert.equal(g.room.current.eliminationRounds[g.ids[0]], undefined);
  assert.deepEqual(g.room.current.rankings, g.ids);
  g.room.current.eliminationRounds[g.ids[6]] = 10;
  assert.equal(calcSettlement(g.room).results.find(item => item.playerId === g.ids[2]).skillScore, 0);
});
