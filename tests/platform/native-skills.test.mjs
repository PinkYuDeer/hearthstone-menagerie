import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { createPlatformBridge } from '../../lib/platform-bridge.mjs';
import { ROLE_NAMES } from '../../lib/skills.mjs';
import { setTrustedTavernRound } from '../helpers/rabbit-round-fixture.mjs';

function fixture(t, { roles = [9, 3, 4, 6, 12, 13, 14, 19], phase = 'playing' } = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2, randomInt: max => max - 1 });
  const judge = engine.createSession({ name: 'NativeSkillJudge#1000', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `NativeSkillPlayer${index + 1}#100${index + 1}`, role: 'player' }));
  let created = engine.createRoom(judge.token, { title: 'Native skill bridge' });
  for (const [index, actor] of actors.entries()) created = engine.action(created.id, actor.token, { type: 'join', seat: index + 1, revision: created.revision });
  const roomId = created.id;
  const room = () => engine.getPrivateRoom(roomId);
  const ids = room().players.map(player => player.id);
  Object.assign(room(), { phase, workflowVersion: 2, roundNumber: 2 });
  room().current.picks = Object.fromEntries(ids.map((id, index) => [id, roles[index]]));
  room().current.skills = [];
  setTrustedTavernRound(engine, roomId, 3);
  const accounts = actors.map((actor, index) => ({ id: `native-skill-account-${index}`, name: actor.name }));
  const proof = (index = 0) => ({ accountId: accounts[index].id, accountProof: `native-skill-proof-${index}`, roomId, playerId: ids[index] });
  const secret = 'native-skill-bridge-secret-at-least-32-bytes';
  let published = 0, nextCommand = 0;
  const transaction = async (id, operation, committed, options = {}) => {
    const before = structuredClone(engine.rooms[id]);
    db.exec('BEGIN');
    try {
      const result = operation();
      options.persistExtra?.(result);
      db.exec('COMMIT');
      committed(result);
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      engine.rooms[id] = before;
      throw error;
    }
  };
  const animalCatalog = { get: id => ROLE_NAMES[id] ? { version: 'native-skill-catalog', animal: {
    skill: `技能-${id}`, when: `时机-${id}`, rules: `规则-${id}`, note: `说明-${id}`,
  } } : null };
  const bridge = createPlatformBridge({ engine, db, transaction, secret, animalCatalog,
    accounts: { authenticate: token => accounts.find((_, index) => token === `native-skill-proof-${index}`) ?? null },
    broadcast: () => published++, bodyJson: async request => request.body,
    json: (response, status, payload) => { response.status = status; response.payload = payload; } });
  const call = async (path, body) => {
    const response = {};
    assert.equal(await bridge({ method: 'POST', headers: { 'x-platform-internal-token': secret }, body }, response,
      new URL(`http://localhost/internal/platform/v1/${path}`)), true);
    assert.equal(response.status, 200);
    return response.payload;
  };
  const validate = (index = 0, overrides = {}) => call('validate', { ...proof(index), ...overrides });
  const activation = async (index = 0) => (await validate(index)).tasks.find(task => task.actionKey === 'legacy.request-skill');
  const command = (task, payload, index = 0, commandId = `native-skill-command-${++nextCommand}`, overrides = {}) =>
    call('command', { ...proof(index), commandId, taskId: task.taskId, payload, ...overrides });
  const act = (type, payload = {}, actor = judge) => engine.action(roomId, actor.token, { type, ...payload, revision: room().revision });
  const own = (index = 0) => room().current.skills.filter(skill => skill.actorType !== 'god' && skill.playerId === ids[index]);
  return { db, engine, judge, actors, ids, roomId, room, proof, validate, activation, command, act, own, get published() { return published; } };
}

const inputFields = task => task.fields.filter(field => field.widget !== 'info');
const field = (task, key) => task.fields.find(item => item.key === key);
const choices = (task, key) => field(task, key)?.options?.map(option => option.value) ?? [];
const invalid = error => [400, 409].includes(error.status ?? error.statusCode);

test('native rabbit activation commits a real request and a real recipient acknowledgement', async t => {
  const f = fixture(t);
  const before = await f.validate();
  assert.equal(before.companionContext.skillMode, 'active');
  assert.equal(before.companionContext.skillState, 'available');
  assert.equal(before.companionContext.skillName, '技能-9');
  assert.match(before.companionContext.skillDescription, /规则-9/);
  const task = await f.activation();
  assert.ok(task);
  assert.equal(task.actionRevision, 1);
  assert.equal(field(task, 'effectiveRound').widget, 'integer');
  assert.equal(field(task, 'confirmed').widget, 'confirmation');
  assert.equal(field(task, 'targetId'), undefined, 'global rabbit declarations never invent a target picker');
  const receipt = await f.command(task, { effectiveRound: 4, confirmed: true });
  assert.equal(receipt.effective, true);
  assert.equal(receipt.actionKey, 'legacy.request-skill');
  const request = f.own()[0];
  assert.equal(request.roleId, 9);
  assert.equal(request.status, 'pending');
  assert.deepEqual(request.payload, { effectiveRound: 4, gameRound: 3 });
  assert.equal((await f.validate()).companionContext.skillState, 'pending');
  assert.equal(await f.activation(), undefined, 'pending requests reserve the next allowance');
  f.act('acknowledge_skill', { requestId: request.id });
  const acknowledged = f.own()[0];
  assert.equal(acknowledged.status, 'approved');
  assert.ok(acknowledged.collaboration.playerIds.includes(f.ids[1]));
  const ack = (await f.validate(1)).tasks.find(item => item.actionKey === 'legacy.acknowledge-skill');
  assert.ok(ack, 'the domain notification is exposed to its real recipient');
  assert.ok(ack.fields.every(item => item.widget === 'info'));
  assert.deepEqual(ack.submitPayload, { confirmed: true });
  await f.command(ack, ack.submitPayload, 1);
  assert.ok(f.own()[0].collaboration.acknowledgedPlayerIds.includes(f.ids[1]));
  const received = await f.validate(1);
  assert.equal(received.tasks.some(item => item.taskId === ack.taskId), false);
  const history = received.companionContext.receivedNotifications.find(item => item.taskId === ack.taskId);
  assert.equal(history.roomId, f.roomId);
  assert.equal(history.status, 'effective');
  assert.equal(history.taskSchemaVersion, 1);
  assert.ok(history.fields.every(item => item.widget === 'info'));
  assert.equal(history.submitPayload, undefined);
  assert.equal(history.bridge, undefined);
  await assert.rejects(f.command(history, { confirmed: true }, 1), { status: 409 }, 'read-only history is not an actionable task');
  f.room().roundNumber++;
  f.room().current.skills = [];
  assert.deepEqual((await f.validate(1)).companionContext.receivedNotifications, [], 'notification history follows only the current round');
});

test('received notifications are bounded current-recipient server facts rather than disappeared tasks', async t => {
  const f = fixture(t);
  f.room().current.skills = Array.from({ length: 40 }, (_, i) => ({ id: `history-${i}`, roleId: 4, playerId: f.ids[2], status: 'approved',
    collaboration: { prompt: `历史通知 ${i}`, playerIds: [f.ids[1]], acknowledgedPlayerIds: [f.ids[1]], completedPlayerIds: [] } }));
  f.room().current.skills.push({ id: 'not-received', roleId: 4, playerId: f.ids[2], status: 'approved',
    collaboration: { prompt: '已被其他原因撤去的任务', playerIds: [f.ids[1]], acknowledgedPlayerIds: [], completedPlayerIds: [] } });
  const context = (await f.validate(1)).companionContext;
  assert.equal(context.receivedNotifications.length, 32);
  assert.ok(context.receivedNotifications.every(item => item.status === 'effective' && item.roomId === f.roomId));
  assert.ok(context.receivedNotifications.every(item => !item.taskId.includes('not-received')));
  assert.deepEqual((await f.validate(0)).companionContext.receivedNotifications, [], 'another recipient cannot borrow history');
  f.room().phase = 'finished';
  assert.deepEqual((await f.validate(1)).companionContext.receivedNotifications, []);
});

test('notification versions expose only the current viewer and revoke a removed recipient', async t => {
  const f = fixture(t);
  f.room().current.skills = [{ id: 'recipient-private-notice', roleId: 4, playerId: f.ids[2], status: 'approved',
    collaboration: { prompt: '只属于当前选手的提醒', notifiedAt: '2026-10-19T00:00:00.000Z', playerIds: [f.ids[0], f.ids[1]], acknowledgedPlayerIds: [], completedPlayerIds: [] } }];
  const notice = (await f.validate()).tasks.find(item => item.actionKey === 'legacy.acknowledge-skill');
  f.room().current.skills[0].collaboration.playerIds = [f.ids[0], f.ids[3], f.ids[4]];
  const updated = (await f.validate()).tasks.find(item => item.actionKey === 'legacy.acknowledge-skill');
  assert.equal(updated.taskId, notice.taskId, 'other recipients cannot be enumerated from task versions');
  assert.deepEqual(updated.fields, notice.fields);
  f.room().current.skills[0].collaboration.playerIds = [f.ids[3], f.ids[4]];
  assert.equal((await f.validate()).tasks.some(item => item.taskId === notice.taskId), false);
  await assert.rejects(f.command(notice, { confirmed: true }), { status: 409 }, 'a stable visible notice version does not preserve revoked membership');
});

test('recovery-only bridge calls can replay existing effects but cannot activate a fresh command', async t => {
  const f = fixture(t, { roles: [23, 3, 4, 6, 12, 13, 14, 19], phase: 'pregame' });
  const task = await f.activation();
  await assert.rejects(f.command(task, { gameRound: 8, confirmed: true }, 0, 'never-committed', { recoverOnly: true }), { status: 409 });
  assert.equal(f.own().length, 0);
  const receipt = await f.command(task, { gameRound: 8, confirmed: true }, 0, 'engine-committed');
  f.room().phase = 'playing';
  assert.deepEqual(await f.command(task, { gameRound: 8, confirmed: true }, 0, 'engine-committed', { recoverOnly: true }), receipt);
  assert.equal(f.own().length, 1);
});

test('native owl is active and auto-approved by the existing score-only domain path', async t => {
  const f = fixture(t, { roles: [23, 3, 4, 6, 12, 13, 14, 19], phase: 'pregame' });
  const context = (await f.validate()).companionContext;
  assert.equal(context.animalId, 23);
  assert.equal(context.effectiveAnimalId, 23);
  assert.equal(context.effectiveAnimalName, '猫头鹰');
  assert.equal(context.skillMode, 'active');
  assert.equal(context.skillState, 'available');
  assert.deepEqual(context.skillStages, ['pre']);
  assert.equal(context.skillTimingText, '赛前技能');
  assert.equal(context.skillStateText, '赛前技能 · 可发动');
  const task = await f.activation();
  assert.equal(field(task, 'gameRound').widget, 'integer');
  await f.command(task, { gameRound: 8, confirmed: true });
  assert.equal(f.own()[0].status, 'approved');
  assert.equal(f.own()[0].automaticReason, 'score_only');
  assert.equal(f.own()[0].payload.gameRound, 8);
  const used = (await f.validate()).companionContext;
  assert.equal(used.skillState, 'used');
  assert.equal(used.skillStateText, '赛前技能 · 已发动');
  assert.equal(await f.activation(), undefined);
  for (const phase of ['playing', 'postgame', 'settlement']) {
    f.room().phase = phase;
    const afterStart = (await f.validate()).companionContext;
    assert.equal(afterStart.skillState, phase === 'playing' ? 'used' : 'unassigned', phase);
    assert.equal(afterStart.skillStateText, phase === 'playing' ? '赛前技能 · 已发动' : '本局已结束', phase);
    if (phase !== 'playing') assert.equal(afterStart.skillDescription, null, 'postgame clears the current animal presentation');
    assert.equal(await f.activation(), undefined, phase);
  }
});

test('pregame presentation distinguishes pending, rejected and missed declarations without reopening tasks', async t => {
  for (const roleId of [23, 3]) await t.test(`animal ${roleId}`, async child => {
    const f = fixture(child, { roles: [roleId, 4, 6, 12, 13, 14, 19, 25], phase: 'pregame' });
    const record = { id: 'pregame-presentation', playerId: f.ids[0], roleId, kind: 'use', status: 'pending',
      payload: roleId === 23 ? { gameRound: 8 } : { targetId: f.ids[1] } };
    f.room().current.skills.push(record);
    for (const phase of ['pregame', 'playing']) {
      f.room().phase = phase;
      const pending = (await f.validate()).companionContext;
      assert.equal(pending.skillState, 'pending');
      assert.deepEqual(pending.skillStages, ['pre']);
      assert.equal(pending.skillStateText, '赛前技能 · 已申报，待裁判确认');
      assert.equal(await f.activation(), undefined, 'pending takes precedence over the reserved one-use allowance');
    }
    record.status = 'approved';
    record.collaboration = { playerIds: [f.ids[1]], completedPlayerIds: [f.ids[1]], completedAt: '2026-10-20T00:00:00.000Z' };
    assert.equal((await f.validate()).companionContext.skillStateText, '赛前技能 · 已发动', 'completed execution remains an existing declaration');
    record.status = 'rejected';
    f.room().phase = 'pregame';
    assert.equal((await f.validate()).companionContext.skillStateText, '赛前技能 · 可发动');
    assert.ok(await f.activation(), 'a rejected declaration can be submitted again in its legal stage');
    f.room().current.skills = [];
    for (const phase of ['playing', 'postgame', 'settlement']) {
      f.room().phase = phase;
      const missed = (await f.validate()).companionContext;
      assert.equal(missed.skillState, phase === 'playing' ? 'unavailable' : 'unassigned');
      assert.equal(missed.skillStateText, phase === 'playing' ? '赛前技能 · 未发动（已过申报阶段）' : '本局已结束');
      assert.equal(await f.activation(), undefined);
    }
    f.room().phase = 'pick';
    assert.equal((await f.validate()).companionContext.skillStateText, '赛前技能 · 未发动，请在赛前阶段申报');
  });
});

test('passive and entry-automatic animals never create manual activation tasks', async t => {
  const f = fixture(t, { phase: 'pregame' });
  for (const roleId of [2, 5, 11, 20, 21, 24, 26, 27, 15]) {
    f.room().current.picks[f.ids[0]] = roleId;
    const result = await f.validate();
    assert.equal(result.companionContext.skillMode, roleId === 15 ? 'automatic' : 'passive', `role ${roleId}`);
    assert.equal(result.companionContext.skillState, roleId === 15 ? 'automatic' : 'passive', `role ${roleId}`);
    assert.equal(result.tasks.some(item => item.actionKey === 'legacy.request-skill'), false, `role ${roleId}`);
  }
  delete f.room().current.picks[f.ids[0]];
  assert.equal((await f.validate()).companionContext.skillState, 'unassigned');
  assert.equal((await f.validate()).companionContext.skillMode, null);
  f.room().current.picks[f.ids[0]] = 23;
  f.room().phase = 'finished';
  const finished = await f.validate();
  assert.equal(finished.companionContext.animalId, null);
  assert.equal(finished.companionContext.skillState, 'unassigned');
  assert.deepEqual(finished.tasks, []);
});

test('phase changes revoke old activation tasks and never infer availability from assignment alone', async t => {
  const f = fixture(t, { roles: [23, 3, 4, 6, 12, 13, 14, 19], phase: 'pregame' });
  const task = await f.activation();
  f.room().phase = 'playing';
  assert.equal(await f.activation(), undefined);
  assert.equal((await f.validate()).companionContext.skillState, 'unavailable');
  await assert.rejects(f.command(task, { gameRound: 8, confirmed: true }), invalid);
  assert.equal(f.own().length, 0);
  for (const phase of ['lobby', 'pick', 'postgame', 'settlement']) {
    f.room().phase = phase;
    assert.equal(await f.activation(), undefined, phase);
  }
});

test('native activation authority rejects cross-account, cross-player and cross-room commands', async t => {
  const f = fixture(t);
  const task = await f.activation();
  for (const overrides of [
    { accountId: 'forged-account' }, { accountProof: 'expired-proof' }, { playerId: f.ids[1] },
    { accountId: f.proof(1).accountId, accountProof: f.proof(1).accountProof },
  ]) await assert.rejects(f.command(task, { effectiveRound: 4, confirmed: true }, 0, undefined, overrides), { status: 403 });
  const foreignRoom = f.engine.createRoom(f.judge.token, { title: 'No matching membership' });
  await assert.rejects(f.command(task, { effectiveRound: 4, confirmed: true }, 0, undefined, { roomId: foreignRoom.id }), { status: 403 });
  assert.equal(f.own().length, 0);
  assert.equal(f.db.prepare('SELECT count(*) AS count FROM platform_bridge_commands').get().count, 0);
});

test('native allowance counts pending and approved own uses but permits rejected retries', async t => {
  const f = fixture(t);
  const record = (id, status, effectiveRound) => ({ id, playerId: f.ids[0], roleId: 9, kind: 'use', status,
    payload: { effectiveRound, gameRound: effectiveRound - 1 } });
  const initial = await f.activation();
  f.room().current.skills.push(record('first-rabbit', 'approved', 3));
  const remaining = await f.activation();
  assert.ok(remaining);
  assert.notEqual(remaining.taskId, initial.taskId);
  f.room().current.skills.push(record('second-rabbit', 'pending', 5));
  assert.equal(await f.activation(), undefined);
  assert.equal((await f.validate()).companionContext.skillState, 'pending');
  f.room().current.skills[1].status = 'approved';
  assert.equal(await f.activation(), undefined);
  const exhausted = (await f.validate()).companionContext;
  assert.equal(exhausted.skillState, 'used');
  assert.deepEqual(exhausted.skillStages, ['during']);
  assert.equal(exhausted.skillTimingText, '局中技能');
  assert.equal(exhausted.skillStateText, '本局技能次数已用完');
  f.room().current.skills[1].status = 'rejected';
  assert.ok(await f.activation(), 'a rejected use does not consume the second allowance');
  f.room().current.picks[f.ids[0]] = 10;
  f.room().current.skills = Array.from({ length: 2 }, (_, index) => ({ id: `fox-${index}`, playerId: f.ids[0], roleId: 10,
    kind: 'use', status: 'approved', payload: { effectiveRound: index + 3 } }));
  assert.ok(await f.activation(), 'fox has a third use');
  f.room().current.skills.push({ ...f.room().current.skills[0], id: 'fox-3' });
  assert.equal(await f.activation(), undefined);
});

test('SQLite command receipts make native activation idempotent and reject conflicting reuse', async t => {
  const f = fixture(t);
  const task = await f.activation();
  const payload = { effectiveRound: 4, confirmed: true };
  const first = await f.command(task, payload, 0, 'one-native-command');
  const revision = f.room().revision;
  const count = f.own().length;
  assert.deepEqual(await f.command(task, payload, 0, 'one-native-command'), first);
  assert.deepEqual(await f.command(task, { confirmed: true, effectiveRound: 4 }, 0, 'one-native-command', { recoverOnly: true }), first,
    'cross-database recovery must accept semantically identical JSON with a different object key order');
  assert.equal(f.room().revision, revision);
  assert.equal(f.own().length, count);
  assert.equal(f.db.prepare('SELECT count(*) AS count FROM platform_bridge_commands').get().count, 1);
  await assert.rejects(f.command(task, { effectiveRound: 5, confirmed: true }, 0, 'one-native-command'), { status: 409, code: 'legacy_command_key_conflict' });
  await assert.rejects(f.command(task, { confirmed: true, effectiveRound: 5 }, 0, 'one-native-command', { recoverOnly: true }), { status: 409, code: 'legacy_command_key_conflict' });
  await assert.rejects(f.command(task, payload, 0, 'different-native-command'), invalid);
  assert.ok(f.published >= 1);
});

test('candidate changes invalidate old target tasks and current choices exclude invalid targets', async t => {
  const f = fixture(t, { roles: [3, 4, 6, 12, 13, 14, 19, 25], phase: 'pregame' });
  const old = await f.activation();
  assert.equal(choices(old, 'targetId').includes(f.ids[0]), false);
  assert.ok(choices(old, 'targetId').includes(f.ids[1]));
  f.room().current.picks[f.ids[1]] = 11;
  const fresh = await f.activation();
  assert.notEqual(fresh.taskId, old.taskId);
  assert.equal(choices(fresh, 'targetId').includes(f.ids[1]), false, 'bear immunity removes a current candidate');
  await assert.rejects(f.command(old, { targetId: f.ids[2], confirmed: true }), invalid);
  assert.equal(f.own().length, 0);
  await f.command(fresh, { targetId: f.ids[2], confirmed: true });
  assert.equal(f.own()[0].payload.targetId, f.ids[2]);
});

test('secret God bear immunity never changes public target choices or activation task identity', async t => {
  for (const roleId of [3, 17]) await t.test(`animal ${roleId}`, async child => {
    const f = fixture(child, { roles: [roleId, 4, 6, 12, 13, 14, 19, 25], phase: 'pregame' });
    f.room().god = { id: 'private-god-owner', name: f.judge.name };
    f.room().current.god = { borrowedRoleId: 23, boundPlayerId: f.ids[1], effectStartRound: 1 };
    const ordinary = await f.activation();
    const key = roleId === 17 ? 'targetId1' : 'targetId';
    assert.ok(choices(ordinary, key).includes(f.ids[1]));
    f.room().current.god.borrowedRoleId = 11;
    const hiddenBear = await f.activation();
    assert.ok(hiddenBear);
    assert.deepEqual(hiddenBear.fields, ordinary.fields, 'the hidden borrowed role cannot remove its secret bound player from visible choices');
    assert.equal(hiddenBear.taskId, ordinary.taskId, 'a private God change cannot invalidate a public draft');
    const payload = roleId === 17
      ? { targetId1: f.ids[1], targetId2: f.ids[2], targetId3: f.ids[3], confirmed: true }
      : { targetId: f.ids[1], confirmed: true };
    await assert.rejects(f.command(hiddenBear, payload), invalid, 'the authoritative engine still rejects an actually immune target');
    assert.equal(f.own().length, 0);
    f.room().current.god.borrowedRoleId = 23;
    assert.equal((await f.activation()).taskId, ordinary.taskId, 'restoring another secret role also leaves the public task stable');
  });
});

test('current target choices enforce consecutive-round restrictions from the shared validator', async t => {
  for (const [roleId, phase] of [[3, 'pregame'], [6, 'postgame']]) await t.test(`animal ${roleId}`, async child => {
    const f = fixture(child, { roles: [roleId, 4, 8, 12, 13, 14, 19, 25], phase });
    f.room().rounds = [{ roundNumber: 1, picks: { [f.ids[0]]: roleId }, skills: [{ id: 'previous-target',
      playerId: f.ids[0], roleId, kind: 'use', status: 'approved', payload: { targetId: f.ids[1] } }] }];
    const task = await f.activation();
    assert.equal(choices(task, 'targetId').includes(f.ids[1]), false, 'the last approved target cannot be selected again');
    assert.ok(choices(task, 'targetId').includes(f.ids[2]));
    await assert.rejects(f.command(task, { targetId: f.ids[1], confirmed: true }), invalid);
    assert.equal(f.own().length, 0);
  });
});

test('native rabbit tasks share the two-round window and reject expired task submissions', async t => {
  const f = fixture(t);
  const task = await f.activation();
  await f.command(task, { effectiveRound: 5, confirmed: true });
  const request = f.own()[0]; f.act('acknowledge_skill', { requestId: request.id });
  const notices = async index => (await f.validate(index)).tasks.filter(item => item.actionKey === 'legacy.acknowledge-skill');
  assert.deepEqual(await notices(1), [], 'a real round earlier than the preceding round creates no task');
  setTrustedTavernRound(f.engine, f.roomId, 4);
  const preceding = (await notices(1))[0];
  assert.equal(preceding.receiptWindow.state, 'active');
  await f.command(preceding, preceding.submitPayload, 1);
  setTrustedTavernRound(f.engine, f.roomId, 5);
  assert.deepEqual(await notices(1), [], 'one receipt covers both permitted rounds');
  const target = (await notices(2))[0]; assert.ok(target);
  setTrustedTavernRound(f.engine, f.roomId, 6);
  assert.deepEqual(await notices(2), []);
  await assert.rejects(f.command(target, target.submitPayload, 2), { status: 409, code: 'legacy_task_no_longer_available' });
  assert.equal(f.own()[0].collaboration.acknowledgedPlayerIds.includes(f.ids[2]), false);
});

test('notification acknowledgements preserve an otherwise unchanged activation draft', async t => {
  const f = fixture(t);
  f.room().current.skills = [{ id: 'first-rabbit', playerId: f.ids[0], roleId: 9, kind: 'use', status: 'approved',
    payload: { effectiveRound: 3, gameRound: 2 }, collaboration: { mode: 'two_step', playerIds: [f.ids[0], f.ids[1]],
      acknowledgedPlayerIds: [], completedPlayerIds: [], prompt: 'Rabbit notice' }, judgeUpdates: [], replies: [] }];
  const task = await f.activation();
  const ownAck = (await f.validate()).tasks.find(item => item.actionKey === 'legacy.acknowledge-skill');
  await f.command(ownAck, ownAck.submitPayload);
  assert.equal((await f.activation()).taskId, task.taskId, 'receiving a notice does not spend or replace the next declaration');
  const otherAck = (await f.validate(1)).tasks.find(item => item.actionKey === 'legacy.acknowledge-skill');
  await f.command(otherAck, otherAck.submitPayload, 1);
  assert.equal((await f.activation()).taskId, task.taskId, 'another recipient acknowledgement does not clear the draft');
});

test('native activation rejects unknown fields, missing confirmation and invalid integers atomically', async t => {
  const f = fixture(t);
  const task = await f.activation();
  for (const payload of [
    { effectiveRound: 4, confirmed: true, playerId: f.ids[1] },
    { effectiveRound: 4, confirmed: true, targetId: f.ids[1] },
    { effectiveRound: 4, confirmed: true, copiedRoleId: 23 },
    { effectiveRound: 4, confirmed: true, mode: 'copy' },
    { effectiveRound: 4 }, { effectiveRound: 4, confirmed: false },
    { effectiveRound: 4.5, confirmed: true }, { effectiveRound: '4', confirmed: true },
    { effectiveRound: 11, confirmed: true },
  ]) {
    await assert.rejects(f.command(task, payload), invalid);
    assert.equal(f.own().length, 0);
  }
  assert.equal(f.db.prepare('SELECT count(*) AS count FROM platform_bridge_commands').get().count, 0);
});

test('compound wolf, monkey and peacock declarations reject duplicates and map real payloads', async t => {
  for (const roleId of [17, 14, 22]) await t.test(`animal ${roleId}`, async child => {
    const f = fixture(child, { roles: [roleId, 3, 4, 6, 12, 13, 19, 25], phase: 'pregame' });
    const task = await f.activation();
    let invalidPayload, validPayload;
    if (roleId === 17) {
      invalidPayload = { targetId1: f.ids[1], targetId2: f.ids[1], targetId3: f.ids[2], confirmed: true };
      validPayload = { ...invalidPayload, targetId2: f.ids[3] };
    } else if (roleId === 14) {
      validPayload = { ...Object.fromEntries(f.ids.map((_, index) => [`rank${index + 1}`, index + 1])), confirmed: true };
      invalidPayload = { ...validPayload, rank2: 1 };
    } else {
      validPayload = { gameRound1: 6, gameRound2: 8, gameRound3: 10, tribe1: '野兽', tribe2: '机械', confirmed: true };
      invalidPayload = { ...validPayload, gameRound2: 6 };
      await assert.rejects(f.command(task, { ...validPayload, tribe2: '野兽' }), invalid);
    }
    await assert.rejects(f.command(task, invalidPayload), invalid);
    assert.equal(f.own().length, 0);
    await f.command(task, validPayload);
    const payload = f.own()[0].payload;
    if (roleId === 17) assert.deepEqual(payload.targetIds, [f.ids[1], f.ids[3], f.ids[2]]);
    else if (roleId === 14) assert.deepEqual(payload.predictions, f.ids.map((playerId, index) => ({ playerId, rank: index + 1 })));
    else {
      assert.deepEqual(payload.gameRounds, [6, 8, 10]);
      assert.deepEqual(payload.tribes, ['野兽', '机械']);
    }
  });
});

test('native parrot fixes copy mode server-side and isolates God ownership from the bound player', async t => {
  const f = fixture(t, { roles: [7, 9, 4, 6, 12, 13, 14, 19], phase: 'pregame' });
  let task = await f.activation();
  assert.ok(task);
  assert.equal(field(task, 'mode'), undefined);
  assert.equal(field(task, 'copiedRoleId'), undefined);
  assert.equal(choices(task, 'targetId').includes(f.ids[0]), false);
  await f.command(task, { targetId: f.ids[1], confirmed: true });
  assert.equal(f.own()[0].kind, 'copy');
  assert.equal(f.own()[0].payload.copiedRoleId, 9);
  f.act('resolve_skill', { requestId: f.own()[0].id, approved: true });
  assert.equal(await f.activation(), undefined, 'copied rabbit cannot be used before play');
  f.room().phase = 'playing';
  task = await f.activation();
  assert.equal(field(task, 'effectiveRound').widget, 'integer');
  assert.equal(field(task, 'targetId'), undefined);
  const context = (await f.validate()).companionContext;
  assert.equal(context.animalId, 7);
  assert.equal(context.effectiveAnimalId, 9);
  assert.equal(context.skillName, '技能-9');
  f.room().god = { id: 'native-test-god', name: f.judge.name };
  f.room().current.god = { borrowedRoleId: 23, boundPlayerId: f.ids[0], effectStartRound: 1 };
  f.room().current.skills.unshift({ id: 'private-god-skill', actorType: 'god', ownerId: 'native-test-god', playerId: f.ids[0],
    roleId: 23, kind: 'use', status: 'pending', payload: { gameRound: 8 } });
  const isolated = await f.validate();
  assert.equal(isolated.companionContext.effectiveAnimalId, 9);
  assert.equal(isolated.companionContext.skillState, 'available');
  assert.equal(isolated.tasks.find(item => item.actionKey === 'legacy.request-skill').taskId, task.taskId);
  assert.equal(JSON.stringify(isolated).includes('private-god-skill'), false);
  await f.command(task, { effectiveRound: 4, confirmed: true });
  assert.equal(f.own()[1].kind, 'use');
  assert.equal(f.own()[1].roleId, 7);
  assert.equal(f.own()[1].payload.mode, 'use');
  assert.equal(f.own()[1].payload.copiedRoleId, 9);
  assert.equal(f.room().current.skills.find(item => item.id === 'private-god-skill').status, 'pending');
});

test('copied passives and copied entry-automatic skills create no manual use task', async t => {
  const f = fixture(t, { roles: [7, 5, 4, 6, 12, 13, 14, 19], phase: 'pregame' });
  for (const [roleId, mode] of [[5, 'passive'], [15, 'automatic']]) {
    f.room().current.picks[f.ids[1]] = roleId;
    f.room().current.skills = [{ id: `copy-${roleId}`, playerId: f.ids[0], roleId: 7, kind: 'copy', status: 'approved',
      payload: { mode: 'copy', targetId: f.ids[1], copiedRoleId: roleId } }];
    const result = await f.validate();
    assert.equal(result.companionContext.effectiveAnimalId, roleId);
    assert.equal(result.companionContext.skillMode, mode);
    assert.equal(await f.activation(), undefined);
  }
});

test('native numeric fields map lion, cat, fox and viper to their formal declaration payloads', async t => {
  for (const [roleId, phase, input] of [
    [1, 'playing', { gameRound: 10 }], [8, 'playing', { effectiveRound: 5 }],
    [10, 'playing', { effectiveRound: 12 }], [13, 'pregame', { gameRound: 10, targetRank: 2 }],
  ]) await t.test(`animal ${roleId}`, async child => {
    const f = fixture(child, { roles: [roleId, 3, 4, 6, 12, 14, 19, 25], phase });
    const task = await f.activation();
    assert.ok(task);
    assert.equal(field(task, 'targetId'), undefined, 'the new declaration does not invent a required free target');
    for (const key of Object.keys(input)) assert.equal(field(task, key).widget, 'integer');
    await f.command(task, { ...input, confirmed: true });
    const payload = f.own()[0].payload;
    for (const [key, value] of Object.entries(input)) assert.equal(payload[key], value);
    assert.equal(payload.targetId, undefined);
    if ([8, 10].includes(roleId)) assert.equal(payload.gameRound, input.effectiveRound - 1);
    if (roleId === 1) assert.equal(payload.effectiveRound, input.gameRound + 1);
    if (roleId === 13) assert.deepEqual(payload.hits, [{ gameRound: 10, targetRank: 2 }]);
  });
});

test('native peacock accepts an omitted optional second tribe', async t => {
  const f = fixture(t, { roles: [22, 3, 4, 6, 12, 13, 14, 19], phase: 'pregame' });
  const task = await f.activation();
  assert.equal(field(task, 'tribe2').required, false);
  await f.command(task, { gameRound1: 10, gameRound2: 6, gameRound3: 8, tribe1: '野兽', confirmed: true });
  assert.deepEqual(f.own()[0].payload.gameRounds, [6, 8, 10]);
  assert.deepEqual(f.own()[0].payload.tribes, ['野兽']);
});

test('parameter-free hawk and koi tasks invoke the domain without client execution facts', async t => {
  for (const [roleId, phase] of [[16, 'pregame'], [28, 'postgame']]) await t.test(`animal ${roleId}`, async child => {
    const f = fixture(child, { roles: [roleId, 3, 4, 6, 12, 13, 14, 19], phase });
    const task = await f.activation();
    assert.deepEqual(inputFields(task).map(item => item.key), ['confirmed']);
    await f.command(task, { confirmed: true });
    const request = f.own()[0];
    if (roleId === 16) {
      assert.equal(request.payload.awaitingArmor, true);
      assert.equal(request.payload.initialArmorByPlayer, undefined);
    } else {
      assert.equal(request.status, 'approved');
      assert.equal(request.koiRoll.source, 'server');
      assert.deepEqual(request.koiRoll.dice, [6, 6]);
    }
  });
});
