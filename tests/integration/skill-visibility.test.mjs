import { hawkArmorAction } from '../helpers/hawk-armor-fixture.mjs';
import { GOD_ROLE_ID } from '../../lib/skills.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';
import { projectRoom, canSubmitSkillEvidence } from '../../lib/visibility.mjs';
import { prepareEntryNoticesAsync, completeEntryNoticesAsync } from '../helpers/integration-entry-notices.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const PRIVATE_FIELDS = ['payload', 'targetIds', 'summary', 'judgeNote', 'replies', 'judgeUpdates', 'requiredEvidenceFromIds', 'ineffectiveReason', 'effectStatus', 'executionStatus', 'executionConfirmed', 'awaitingBinding', 'declarationPhase', 'declaredBeforeBinding', 'effectStartRound', 'consumed', 'evidenceRevision', 'runtimeEffect', 'runtimeEffectSignature', 'notificationRoleId'];

async function harness(t, { autoConfirmScoreSkills = true } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-skill-privacy-'));
  const server = await createServer({ authEnabled: false, dataFile: join(directory, 'rooms.json'), persistenceMode: 'legacy', presenceGraceMs: 1000000, engineOptions: { randomInt: () => 0, godWorkflowVersion: 1, draftWorkflowVersion: 2, autoConfirmScoreSkills } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const controllers = [];
  t.after(async () => {
    for (const controller of controllers) controller.abort();
    server.closeEventStreams();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  async function api(path, { actor, method = 'GET', body, status = 200 } = {}) {
    const response = await fetch(`${base}${path}`, { method, headers: { ...(actor ? { Authorization: `Bearer ${actor.token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const value = await response.json();
    assert.equal(response.status, status, `${path}: ${JSON.stringify(value)}`);
    return value;
  }
  const session = (name, role = 'player') => api('/api/session', { method: 'POST', body: { name: name.includes('#') ? name : `${name}#1000`, role }, status: 201 });
  async function events(id, actor) {
    const controller = new AbortController();
    controllers.push(controller);
    const response = await fetch(`${base}/api/rooms/${id}/events${actor ? `?token=${encodeURIComponent(actor.token)}` : ''}`, { signal: controller.signal });
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    return {
      async roomAt(revision = 0) {
        const timer = setTimeout(() => controller.abort(), 4000);
        try {
          while (true) {
            const split = pending.indexOf('\n\n');
            if (split >= 0) {
              const part = pending.slice(0, split);
              pending = pending.slice(split + 2);
              const data = part.split('\n').find(line => line.startsWith('data: '));
              if (data) {
                const room = JSON.parse(data.slice(6)).room;
                if (room?.revision >= revision) return room;
              }
            } else {
              const next = await reader.read();
              assert.equal(next.done, false, 'SSE stream ended before the expected update');
              pending += decoder.decode(next.value, { stream: true });
            }
          }
        } finally { clearTimeout(timer); }
      },
    };
  }
  async function upload(id, actor, requestId, name = '证据.png', status = 201) {
    const response = await fetch(`${base}/api/rooms/${id}/attachments`, { method: 'POST', headers: { ...(actor ? { Authorization: `Bearer ${actor.token}` } : {}), 'Content-Type': 'image/png', 'X-Skill-Request': requestId, 'X-File-Name': encodeURIComponent(name) }, body: PNG });
    const value = await response.json();
    assert.equal(response.status, status, JSON.stringify(value));
    return value.attachment;
  }
  return { api, session, events, upload, base, server };
}

async function fixture(h, { bans = [1, 2, 3, 4, 5, 6, 7, 8], roles } = {}) {
  const judge = await h.session('主裁判', 'judge');
  const helper = await h.session('辅助裁判', 'judge');
  const outsider = await h.session('未入房裁判', 'judge');
  const visitor = await h.session('未入房选手');
  const actors = [];
  let { room } = await h.api('/api/rooms', { method: 'POST', actor: judge, body: { title: '技能隐私', plannedRounds: 1 }, status: 201 });
  const read = async actor => (await h.api(`/api/rooms/${room.id}`, { actor })).room;
  async function rawAction(actor, type, payload = {}, status = 200) {
    const value = await h.api(`/api/rooms/${room.id}/actions`, { method: 'POST', actor, body: hawkArmorAction(room, actor, { type, revision: room.revision, ...payload }), status });
    if (value.room) room = await read(judge);
    return value.room;
  }
  for (let seat = 1; seat <= 8; seat++) {
    const actor = await h.session(`选手${seat}`);
    actors.push(actor);
    await action(actor, 'join', { seat });
  }
  await action(judge, 'begin_ban');
  for (const [index, playerId] of room.current.banOrder.entries()) await action(judge, 'ban', { playerId, roles: [bans[index]] });
  await action(judge, 'advance');
  await action(judge, 'draw');
  // This privacy fixture retains the old armor participant, now hedgehog 21.
  const privateRoom = h.server.tournamentEngine.getPrivateRoom(room.id);
  for (const [id, roleId] of Object.entries(privateRoom.current.picks)) if (roleId === 12) privateRoom.current.picks[id] = 21;
  if (roles) privateRoom.current.picks = Object.fromEntries(privateRoom.players.map((player, index) => [player.id, roles[index]]));
  await action(judge, 'advance');
  const role = roleId => room.players.find(player => room.current.picks[player.id] === roleId);
  const actorFor = player => actors.find(actor => actor.name === player.name);
  const entryGame = { judge, actors, action: rawAction, get room() { return room; } };
  async function action(actor, type, payload = {}, status = 200) {
    if (type === 'start_game' && status === 200) await prepareEntryNoticesAsync(entryGame);
    const value = await rawAction(actor, type, payload, status);
    if (type === 'start_game' && status === 200) await completeEntryNoticesAsync(entryGame);
    return value;
  }
  return { judge, helper, outsider, visitor, actors, role, actorFor, action, read, get room() { return room; } };
}

function request(room, id) { return room.current.skills.find(item => item.id === id); }
function statusOnly(value) {
  assert.equal(value.visibility, 'status');
  for (const field of PRIVATE_FIELDS) assert.equal(Object.hasOwn(value, field), false, `status leaks ${field}`);
}

test('playing judge target revision broadcasts fresh collaboration only to the new recipient', async t => {
  const h = await harness(t);
  const g = await fixture(h);
  const owner = g.actorFor(g.role(16));
  const previousTarget = g.actorFor(g.role(21));
  const nextTarget = g.actorFor(g.role(13));
  await g.action(owner, 'request_skill', { payload: { targetId: g.role(21).id } });
  const id = g.room.current.skills.at(-1).id;
  await g.action(g.judge, 'resolve_skill', { requestId: id, approved: true });
  await g.action(previousTarget, 'acknowledge_skill_collaboration', { requestId: id });
  await g.action(g.judge, 'start_game');
  await g.action(g.judge, 'complete_skill_collaboration', { requestId: id });
  assert.equal(request(g.room, id).executionConfirmed, true);

  const ownerStream = await h.events(g.room.id, owner);
  const previousStream = await h.events(g.room.id, previousTarget);
  const nextStream = await h.events(g.room.id, nextTarget);
  assert.equal(request(await previousStream.roomAt(g.room.revision), id).collaboration.completed, true);
  statusOnly(request(await nextStream.roomAt(g.room.revision), id));
  await ownerStream.roomAt(g.room.revision);
  const beforeRevision = g.room.revision;
  const revised = await g.action(g.judge, 'revise_skill', { requestId: id, payload: { targetId: g.role(13).id } });
  assert.equal(revised.revision, beforeRevision + 1);
  assert.equal(request(revised, id).executionStatus, 'awaiting_execution');

  const [ownerView, previousView, nextView] = await Promise.all([
    ownerStream.roomAt(g.room.revision), previousStream.roomAt(g.room.revision), nextStream.roomAt(g.room.revision),
  ]);
  assert.deepEqual(request(ownerView, id).runtimeEffect.targetIds, [g.role(13).id]);
  assert.deepEqual(ownerView.current.notices.find(notice => notice.requestId === id).targetIds, [g.role(13).id]);
  statusOnly(request(previousView, id));
  const nextSkill = request(nextView, id);
  assert.equal(nextSkill.visibility, 'collaboration');
  assert.deepEqual(nextSkill.collaboration.playerIds, [g.role(13).id]);
  assert.equal(nextSkill.collaboration.acknowledged, false);
  assert.equal(nextSkill.collaboration.completed, false);
  await g.action(previousTarget, 'acknowledge_skill_collaboration', { requestId: id }, 403);
  await g.action(previousTarget, 'reply_skill', { requestId: id, note: '旧目标无法继续参与' }, 403);
  await g.action(nextTarget, 'acknowledge_skill_collaboration', { requestId: id });
  await g.action(g.judge, 'complete_skill_collaboration', { requestId: id });
  assert.equal(request(g.room, id).executionConfirmed, true);
});

test('GET, action responses and every initial/broadcast SSE view use the room identity', async t => {
  const h = await harness(t);
  const g = await fixture(h);
  const owner = g.actorFor(g.role(16));
  const target = g.actorFor(g.role(21));
  const ownResponse = await g.action(owner, 'request_skill', { payload: { targetId: g.role(21).id } });
  const id = g.room.current.skills.at(-1).id;
  const unclaimedSameName = await h.session(owner.name);
  assert.equal(request(ownResponse, id).visibility, 'full');
  assert.equal(request(ownResponse, id).payload.initialArmorByPlayer[g.role(21).id], 10);
  for (const actor of [null, target, g.visitor, g.outsider, unclaimedSameName]) {
    const room = await g.read(actor);
    statusOnly(request(room, id));
    assert.deepEqual(room.current.notices, []);
    assert.equal(room.current.skillStates[g.role(16).id].label, '待裁判确认');
  }
  const actionResponse = await g.action(target, 'rename', { name: target.name });
  statusOnly(request(actionResponse, id));
  const streams = [];
  for (const actor of [null, owner, target, g.visitor, g.outsider, unclaimedSameName]) {
    const stream = await h.events(g.room.id, actor);
    streams.push({ stream, actor });
    const initial = await stream.roomAt(g.room.revision);
    if (actor === owner) assert.equal(request(initial, id).visibility, 'full');
    else statusOnly(request(initial, id));
  }
  await g.action(g.helper, 'join_judge');
  assert.equal(request(await g.read(g.helper), id).visibility, 'full');
  const helperStream = await h.events(g.room.id, g.helper);
  assert.equal(request(await helperStream.roomAt(g.room.revision), id).visibility, 'full');
  await g.action(owner, 'reply_skill', { requestId: id, note: '申请人秘密说明' });
  await g.action(g.helper, 'resolve_skill', { requestId: id, approved: true, note: '裁判秘密备注' });
  for (const { stream, actor } of streams) {
    const next = await stream.roomAt(g.room.revision);
    if (actor === owner) {
      assert.equal(request(next, id).judgeNote, '裁判秘密备注');
      assert.equal(next.current.notices[0].requestId, id);
    } else if (actor === target) {
      const notified = request(next, id);
      assert.equal(notified.visibility, 'collaboration');
      assert.equal(notified.payload, undefined);
      assert.equal(notified.summary, undefined);
      assert.equal(JSON.stringify(next).includes('申请人秘密说明'), false);
      assert.equal(JSON.stringify(next).includes('裁判秘密备注'), false);
    } else {
      statusOnly(request(next, id));
      assert.equal(JSON.stringify(next).includes('申请人秘密说明'), false);
      assert.equal(JSON.stringify(next).includes('裁判秘密备注'), false);
      assert.deepEqual(next.current.notices, []);
    }
  }
  assert.equal(request(await helperStream.roomAt(g.room.revision), id).judgeNote, '裁判秘密备注');
  // The engine's full audit contract remains unchanged.
  assert.equal(h.server.tournamentEngine.getRoom(g.room.id).current.skills.at(-1).replies[0].note, '申请人秘密说明');
});

test('explicit evidence collaboration exposes only the viewer reply and protects images, including cached URLs', async t => {
  const h = await harness(t);
  const g = await fixture(h);
  const owner = g.actorFor(g.role(16));
  const target = g.actorFor(g.role(21));
  await g.action(owner, 'request_skill', { payload: { targetId: g.role(21).id } });
  const id = g.room.current.skills.at(-1).id;
  await h.upload(g.room.id, target, id, '默认目标不得上传.png', 403);
  await g.action(target, 'reply_skill', { requestId: id, note: '猜到编号也不授权' }, 403);
  await g.action(g.judge, 'require_skill_evidence', { requestId: id, required: true });
  const stream = await h.events(g.room.id, target);
  const collaboration = request(await stream.roomAt(g.room.revision), id);
  assert.equal(collaboration.visibility, 'collaboration');
  assert.deepEqual(collaboration.requiredEvidenceFromIds, [g.role(21).id]);
  assert.equal(Object.hasOwn(collaboration, 'notificationRoleId'), false, 'an evidence request alone does not disclose the private ability');
  assert.equal(Object.hasOwn(collaboration, 'payload'), false);
  assert.equal(Object.hasOwn(collaboration, 'targetIds'), false);
  assert.equal(Object.hasOwn(collaboration, 'summary'), false);
  const mine = await h.upload(g.room.id, target, id, '本人截图.png');
  const ownerImage = await h.upload(g.room.id, owner, id, '申请人私密截图.png');
  const judgeImage = await h.upload(g.room.id, g.judge, id, '裁判观战私密截图.png');
  await g.action(owner, 'reply_skill', { requestId: id, note: '不向目标透露申请细节', attachments: [ownerImage.id] });
  await g.action(target, 'reply_skill', { requestId: id, note: '本人提交', attachments: [mine.id] });
  await g.action(g.judge, 'reply_skill', { requestId: id, note: '裁判涉及其他对象的说明', attachments: [judgeImage.id], evidenceForIds: [g.role(21).id] });
  const next = request(await stream.roomAt(g.room.revision), id);
  assert.equal(next.replies.length, 1);
  assert.equal(next.replies[0].note, '本人提交');
  assert.equal(next.replies[0].attachments[0].url, mine.url);
  assert.equal(next.evidenceSubmitted, true);
  assert.equal(JSON.stringify(next).includes(ownerImage.id), false);
  assert.equal(JSON.stringify(next).includes(judgeImage.id), false);
  const rawUrl = image => new URL(image.url, h.base).pathname;
  assert.equal((await fetch(`${h.base}${mine.url}`)).status, 200);
  assert.equal((await fetch(`${h.base}${rawUrl(mine)}`)).status, 403);
  for (const image of [ownerImage, judgeImage]) {
    const path = rawUrl(image);
    assert.equal((await fetch(`${h.base}${path}?token=${target.token}`)).status, 403);
    assert.equal((await fetch(`${h.base}${path}`, { headers: { Authorization: `Bearer ${g.outsider.token}` } })).status, 403);
    assert.equal((await fetch(`${h.base}${path}`, { headers: { Authorization: `Bearer ${owner.token}` } })).status, 200);
    assert.equal((await fetch(`${h.base}${path}`, { method: 'HEAD', headers: { Authorization: `Bearer ${g.judge.token}` } })).status, 200);
    assert.equal((await fetch(`${h.base}${path}?token=${owner.token}`, { headers: { Authorization: `Bearer ${target.token}` } })).status, 403, 'the Authorization header takes precedence over a query token');
  }
  await g.action(g.judge, 'require_skill_evidence', { requestId: id, required: false });
  statusOnly(request(await stream.roomAt(g.room.revision), id));
  assert.equal((await fetch(`${h.base}${mine.url}`)).status, 403, 'revocation also protects a previously returned image URL');
  await g.action(target, 'reply_skill', { requestId: id, note: '要求撤回后拒绝' }, 403);
  await h.upload(g.room.id, target, id, '要求撤回后拒绝.png', 403);
});

test('HTTP collaborators retain evidence revisions after reflection returns to the original target, without treating old screenshots as fresh proof', async t => {
  const h = await harness(t);
  const g = await fixture(h);
  const ownerPlayer = g.role(16), targetPlayer = g.role(21);
  const owner = g.actorFor(ownerPlayer), target = g.actorFor(targetPlayer);
  const reflectorPlayer = g.room.players.find(player => ![ownerPlayer.id, targetPlayer.id, g.role(11).id].includes(player.id));
  const reflector = g.actorFor(reflectorPlayer);
  h.server.tournamentEngine.getPrivateRoom(g.room.id).current.picks[reflectorPlayer.id] = 12;
  await g.action(owner, 'request_skill', { payload: { targetId: targetPlayer.id } });
  const id = g.room.current.skills.at(-1).id;
  await g.action(g.judge, 'require_skill_evidence', { requestId: id, required: true });
  const oldImage = await h.upload(g.room.id, target, id, '旧目标截图.png');
  await g.action(target, 'reply_skill', { requestId: id, attachments: [oldImage.id] });
  assert.equal(request(await g.read(target), id).evidenceSubmitted, true);
  await g.action(reflector, 'request_skill', { payload: { targetId: targetPlayer.id } });
  const reflectionId = g.room.current.skills.at(-1).id;
  statusOnly(request(await g.read(target), id));
  await g.action(reflector, 'withdraw_skill', { requestId: reflectionId });
  const restored = request(await g.read(target), id);
  assert.equal(restored.visibility, 'collaboration');
  assert.equal(restored.evidenceRevision, 2);
  assert.equal(restored.evidenceSubmitted, false);
  assert.equal(restored.replies[0].evidenceRevision, 0);
  const uiHasCurrentProof = value => value.replies.some(reply => (reply.evidenceRevision ?? 0) === (value.evidenceRevision ?? 0) && reply.attachments?.length);
  assert.equal(uiHasCurrentProof(restored), false);
  const currentImage = await h.upload(g.room.id, target, id, '新目标截图.png');
  await g.action(target, 'reply_skill', { requestId: id, attachments: [currentImage.id] });
  const current = request(await g.read(target), id);
  assert.equal(current.evidenceSubmitted, true);
  assert.equal(current.replies.at(-1).evidenceRevision, 2);
  assert.equal(uiHasCurrentProof(current), true);
  statusOnly(request(await g.read(g.visitor), id));
  const privateRoom = h.server.tournamentEngine.getPrivateRoom(g.room.id);
  privateRoom.phase = 'settlement';
  const revealed = request(await g.read(target), id);
  assert.equal(revealed.evidenceRevision, 2);
  assert.deepEqual(revealed.replies.map(reply => reply.evidenceRevision), [0, 2]);
});

test('reflected hawk notifies its actual constrained source and keeps original-target screenshot access revoked', async t => {
  const h = await harness(t);
  const g = await fixture(h);
  const source = g.role(16), originalTarget = g.role(21);
  const owner = g.actorFor(source), unaffected = g.actorFor(originalTarget);
  const reflectorPlayer = g.room.players.find(player => ![source.id, originalTarget.id, g.role(11).id].includes(player.id));
  const reflector = g.actorFor(reflectorPlayer);
  h.server.tournamentEngine.getPrivateRoom(g.room.id).current.picks[reflectorPlayer.id] = 12;
  await g.action(reflector, 'request_skill', { payload: { targetId: originalTarget.id } });
  await g.action(owner, 'request_skill', { payload: { targetId: originalTarget.id } });
  const id = g.room.current.skills.at(-1).id;
  await g.action(g.judge, 'acknowledge_skill', { requestId: id, requireEvidence: true });
  const judge = request(await g.read(g.judge), id);
  assert.deepEqual(judge.collaboration.playerIds, [source.id]);
  assert.deepEqual(judge.collaboration.evidencePlayerIds, [source.id]);
  assert.deepEqual(judge.requiredEvidenceFromIds, [source.id]);
  assert.equal(canSubmitSkillEvidence(judge, { playerId: originalTarget.id }), false);
  statusOnly(request(await g.read(unaffected), id));
  await h.upload(g.room.id, unaffected, id, '未受影响者不能提交.png', 403);
  await g.action(unaffected, 'reply_skill', { requestId: id, note: '原目标没有协作权限' }, 403);
  await g.action(unaffected, 'acknowledge_skill_collaboration', { requestId: id }, 403);
  await g.action(owner, 'acknowledge_skill_collaboration', { requestId: id });
  assert.deepEqual(request(await g.read(owner), id).collaboration.acknowledgedPlayerIds, [source.id]);
  const sourceImage = await h.upload(g.room.id, owner, id, '实际受限者.png');
  await g.action(owner, 'reply_skill', { requestId: id, attachments: [sourceImage.id] });
  const imagePath = new URL(sourceImage.url, h.base).pathname;
  assert.equal((await fetch(`${h.base}${imagePath}`, { headers: { Authorization: `Bearer ${unaffected.token}` } })).status, 403);
  statusOnly(request(await g.read(g.visitor), id));
});

test('settlement reveals scoring and God over HTTP/SSE, keeps evidence private, and hides again on return', async t => {
  const h = await harness(t, { autoConfirmScoreSkills: false });
  const g = await fixture(h);
  const owner = g.actorFor(g.role(17));
  const target = g.actorFor(g.role(21));
  const wolfTargets = [g.role(21).id, ...g.room.players.filter(player => ![g.role(17).id, g.role(21).id].includes(player.id) && g.room.current.picks[player.id] !== 11).slice(0, 2).map(player => player.id)];
  await g.action(owner, 'request_skill', { payload: { targetIds: wolfTargets } });
  const id = g.room.current.skills.at(-1).id;
  const evidence = await h.upload(g.room.id, owner, id, '结算证据.png');
  await g.action(owner, 'reply_skill', { requestId: id, note: '结算后揭晓的回复', attachments: [evidence.id] });
  await g.action(g.judge, 'resolve_skill', { requestId: id, approved: true, note: '结算后揭晓的裁定' });
  await g.action(g.judge, 'choose_god_role', { roleId: 20 });
  await g.action(g.judge, 'request_god_skill', { payload: {} });
  const godId = g.room.current.skills.at(-1).id;
  const godEvidence = await h.upload(g.room.id, g.judge, godId, '上帝私密截图.png');
  await g.action(g.judge, 'reply_skill', { requestId: godId, note: '上帝私密证据说明', attachments: [godEvidence.id] });
  await g.action(g.judge, 'resolve_skill', { requestId: godId, approved: true, note: '上帝团宠裁定' });
  await g.action(g.judge, 'start_game');
  await g.action(g.judge, 'bind_god', { gameRound: 8, playerId: g.role(21).id });
  for (const [index, player] of g.room.players.entries()) {
    await g.action(g.judge, 'rank', { rank: index + 1, playerId: player.id });
    if (index > 0) await g.action(g.judge, 'set_elimination_round', { playerId: player.id, gameRound: 20 - index });
  }
  const streams = [];
  for (const actor of [null, target]) {
    const stream = await h.events(g.room.id, actor);
    const initial = await stream.roomAt(g.room.revision);
    statusOnly(request(initial, id));
    statusOnly(request(initial, godId));
    assert.equal(Object.hasOwn(initial.current.god, 'borrowedRoleId'), false);
    streams.push(stream);
  }
  await g.action(g.judge, 'finish_game');
  assert.equal(g.room.phase, 'settlement', 'optional panda review does not postpone the public settlement');
  await g.action(g.judge, 'prepare_settlement');
  await g.action(g.judge, 'adjust', { playerId: g.role(21).id, value: 1, note: '未确认调整说明' });
  assert.ok(g.room.current.skillTrace.length > 0);
  function revealedPreview(room) {
    assert.equal(room.phase, 'settlement');
    assert.equal(request(room, id).visibility, 'full');
    assert.deepEqual(request(room, id).payload.targetIds, wolfTargets);
    assert.equal(request(room, id).judgeNote, '结算后揭晓的裁定');
    assert.equal(request(room, godId).visibility, 'full');
    assert.equal(request(room, godId).roleId, 20);
    assert.equal(request(room, godId).playerId, g.role(21).id);
    assert.equal(request(room, godId).judgeNote, '上帝团宠裁定');
    assert.deepEqual(request(room, id).replies, []);
    assert.deepEqual(request(room, godId).replies, []);
    assert.ok(room.current.skillResults.length > 0);
    assert.ok(room.current.skillTrace.length > 0);
    assert.equal(room.current.god.borrowedRoleId, 20);
    assert.equal(room.current.god.boundPlayerId, g.role(21).id);
    assert.equal(room.current.godResult.boundPlayerId, g.role(21).id);
    assert.equal(room.current.adjustments[g.role(21).id], 1);
    assert.equal(room.current.notes[g.role(21).id], '未确认调整说明');
    assert.equal(JSON.stringify(room).includes(evidence.id), false);
    assert.equal(JSON.stringify(room).includes(godEvidence.id), false);
    assert.equal(JSON.stringify(room).includes('上帝私密证据说明'), false);
    assert.deepEqual(room.rounds, []);
  }
  for (const actor of [null, target, g.outsider]) {
    revealedPreview(await g.read(actor));
  }
  for (const stream of streams) revealedPreview(await stream.roomAt(g.room.revision));
  const lateStream = await h.events(g.room.id, target);
  revealedPreview(await lateStream.roomAt(g.room.revision));
  streams.push(lateStream);
  revealedPreview(await g.action(target, 'rename', { name: target.name }));
  assert.equal(request(await g.read(owner), id).replies[0].note, '结算后揭晓的回复');
  for (const image of [evidence, godEvidence]) {
    const path = new URL(image.url, h.base).pathname;
    for (const actor of [null, target, g.outsider]) {
      assert.equal((await fetch(`${h.base}${path}${actor ? `?token=${actor.token}` : ''}`)).status, 403);
      assert.equal((await fetch(`${h.base}${path}`, { method: 'HEAD', ...(actor ? { headers: { Authorization: `Bearer ${actor.token}` } } : {}) })).status, 403);
    }
  }
  assert.equal((await fetch(`${h.base}${evidence.url}`)).status, 200, 'the applicant keeps evidence access');
  assert.equal((await fetch(`${h.base}${godEvidence.url}`)).status, 200, 'the judge keeps God evidence access');
  await h.upload(g.room.id, target, id, '揭晓不授权上传.png', 403);
  await g.action(target, 'reply_skill', { requestId: id, note: '揭晓不授权回复' }, 403);
  await h.upload(g.room.id, target, godId, '共生者不得上传上帝证据.png', 403);
  await g.action(target, 'reply_skill', { requestId: godId, note: '共生者不得回复上帝技能' }, 403);
  await g.action(g.judge, 'back_to_results');
  for (const stream of streams) {
    const hidden = await stream.roomAt(g.room.revision);
    assert.equal(hidden.phase, 'postgame');
    statusOnly(request(hidden, id));
    statusOnly(request(hidden, godId));
    assert.deepEqual(hidden.current.skillResults, []);
    assert.deepEqual(hidden.current.skillTrace, []);
    assert.deepEqual(hidden.current.notes, {});
    assert.deepEqual(hidden.current.adjustments, {});
    assert.equal(hidden.current.godResult, null);
    assert.equal(Object.hasOwn(hidden.current.god, 'borrowedRoleId'), false);
    assert.equal(Object.hasOwn(hidden.current.god, 'boundPlayerId'), false);
  }
  statusOnly(request(await g.read(target), godId));
  await g.action(g.judge, 'prepare_settlement');
  await g.action(g.judge, 'confirm_settlement');
  const revealed = await streams[0].roomAt(g.room.revision);
  assert.equal(revealed.phase, 'finished');
  assert.equal(request(revealed, id).visibility, 'full');
  assert.deepEqual(revealed.rounds[0].skills.find(skill => skill.id === id).payload.targetIds, wolfTargets);
  assert.equal(revealed.rounds[0].skills.find(skill => skill.id === id).judgeNote, '结算后揭晓的裁定');
  assert.ok(revealed.rounds[0].skillTrace.length > 0);
  const publicImage = new URL(evidence.url, h.base).pathname;
  assert.equal((await fetch(`${h.base}${publicImage}`)).status, 200);
  assert.equal((await fetch(`${h.base}${new URL(godEvidence.url, h.base).pathname}`)).status, 200);
});

test('multiple required evidence providers cannot see each other or each other\'s replies', async t => {
  const h = await harness(t, { autoConfirmScoreSkills: false });
  // This privacy test needs a monkey declaration, so provide its role fixture
  // explicitly instead of relying on the first-game draw (which excludes it).
  const g = await fixture(h, { roles: [16, 21, 14, 7, 8, 9, 10, 11] });
  const first = g.role(16);
  const second = g.role(21);
  const owner = g.actorFor(g.role(14));
  await g.action(owner, 'request_skill', { payload: { winnerId: first.id, lastId: second.id } });
  const id = g.room.current.skills.at(-1).id;
  await g.action(g.judge, 'require_skill_evidence', { requestId: id, required: true });
  const secondImage = await h.upload(g.room.id, g.actorFor(second), id, '另一位协作者私密图.png');
  await g.action(g.actorFor(second), 'reply_skill', { requestId: id, note: '另一位协作者私密说明', attachments: [secondImage.id] });
  const firstView = request(await g.read(g.actorFor(first)), id);
  assert.equal(firstView.visibility, 'collaboration');
  assert.equal(firstView.collaborationPrompt, '请为裁判提交本次技能确认所需的截图。');
  assert.equal(firstView.collaborationPrompt.includes(second.name), false);
  assert.equal(firstView.collaborationPrompt.includes(owner.name), false);
  assert.deepEqual(firstView.requiredEvidenceFromIds, [first.id]);
  assert.deepEqual(firstView.replies, []);
  assert.equal(firstView.evidenceSubmitted, false);
  assert.equal(JSON.stringify(firstView).includes(second.id), false);
  assert.equal(JSON.stringify(firstView).includes(secondImage.id), false);
  assert.equal(JSON.stringify(firstView).includes('另一位协作者私密说明'), false);
  const path = new URL(secondImage.url, h.base).pathname;
  assert.equal((await fetch(`${h.base}${path}?token=${g.actorFor(first).token}`)).status, 403);
  const secondView = request(await g.read(g.actorFor(second)), id);
  assert.deepEqual(secondView.requiredEvidenceFromIds, [second.id]);
  assert.equal(secondView.replies[0].note, '另一位协作者私密说明');
  assert.equal(secondView.evidenceSubmitted, true);
});

test('approved native parrot copies disclose the animal while God and actual skill details stay private', async t => {
  const h = await harness(t);
  const g = await fixture(h, { bans: [1, 2, 3, 4, 5, 18, 19, 20] });
  const parrot = g.role(7);
  const owner = g.actorFor(parrot);
  const cat = g.role(8);
  await g.action(owner, 'request_skill', { payload: { mode: 'copy', targetId: cat.id } });
  const copyId = g.room.current.skills.at(-1).id;
  await g.action(g.judge, 'resolve_skill', { requestId: copyId, approved: true });
  const before = await g.read(g.actorFor(cat));
  statusOnly(request(before, copyId));
  assert.equal(request(before, copyId).copiedRoleId, 8);
  assert.equal(before.current.skillStates[parrot.id].label, '无需发动');
  // God can borrow the unpicked, unbanned monkey before play.
  await g.action(g.judge, 'choose_god_role', { roleId: 17 });
  await g.action(g.judge, 'request_god_skill', { payload: { targetIds: [cat.id, ...g.room.players.filter(player => player.id !== cat.id).slice(0, 2).map(player => player.id)] } });
  const godId = g.room.current.skills.at(-1).id;
  const hidden = request(await g.read(g.actorFor(cat)), godId);
  statusOnly(hidden);
  assert.equal(hidden.roleId, GOD_ROLE_ID);
  assert.equal(Object.hasOwn(hidden, 'playerId'), false);
  assert.equal(Object.hasOwn((await g.read()).current.god, 'borrowedRoleId'), false);
  assert.equal(Object.hasOwn((await g.read()).current.god, 'boundPlayerId'), false);
  await g.action(g.judge, 'resolve_skill', { requestId: godId, approved: true });
  await g.action(g.judge, 'start_game');
  await g.action(g.judge, 'bind_god', { gameRound: 8, alivePlayerIds: g.room.players.map(player => player.id) });
  const host = g.room.players.find(player => player.id === g.room.current.god.boundPlayerId);
  statusOnly(request(await g.read(g.actorFor(host)), godId));
  assert.equal(Object.hasOwn((await g.read()).current.god, 'boundPlayerId'), false);
  assert.equal((await g.read()).current.god.bindingStatus, 'bound');
  assert.equal((await g.read()).current.skillStates[parrot.id].label, '未发动');
  await g.action(owner, 'request_skill', { payload: { mode: 'use', targetId: cat.id, effectiveRound: 2 } });
  assert.equal((await g.read()).current.skillStates[parrot.id].label, '待裁判确认');
  const useId = g.room.current.skills.at(-1).id;
  await g.action(g.judge, 'resolve_skill', { requestId: useId, approved: true });
  assert.equal((await g.read()).current.skillStates[parrot.id].label, '已经发动');
  statusOnly(request(await g.read(), useId));
  assert.equal(Object.hasOwn(request(await g.read(), useId), 'copiedRoleId'), false);
  const stream = await h.events(g.room.id, owner);
  assert.equal(request(await stream.roomAt(g.room.revision), useId).visibility, 'full');
  await g.action(g.judge, 'kick', { playerId: parrot.id });
  const revoked = await stream.roomAt(g.room.revision);
  statusOnly(request(revoked, useId));
  statusOnly(request(await g.read(owner), copyId));
  assert.equal(request(await g.read(owner), copyId).copiedRoleId, 8, 'losing ownership does not hide the publicly approved animal');
});

test('HTTP and SSE publish only an approved copied animal and hide a copied flamingo declaration until settlement', async t => {
  const h = await harness(t, { autoConfirmScoreSkills: false });
  const g = await fixture(h, { roles: [7, 25, 4, 8, 9, 10, 11, 16] });
  const parrot = g.role(7), flamingo = g.role(25), target = g.role(4);
  const owner = g.actorFor(parrot), targetActor = g.actorFor(target);
  const anonymousStream = await h.events(g.room.id);
  const targetStream = await h.events(g.room.id, targetActor);
  await anonymousStream.roomAt(g.room.revision);
  await targetStream.roomAt(g.room.revision);
  const hiddenCopy = value => {
    statusOnly(value);
    assert.equal(Object.hasOwn(value, 'copiedRoleId'), false);
  };

  const pendingResponse = await g.action(owner, 'request_skill', { payload: { mode: 'copy', targetId: flamingo.id } });
  const rejectedId = g.room.current.skills.at(-1).id;
  assert.equal(request(pendingResponse, rejectedId).payload.copiedRoleId, 25);
  hiddenCopy(request(await g.read(), rejectedId));
  hiddenCopy(request(await anonymousStream.roomAt(g.room.revision), rejectedId));
  await g.action(g.judge, 'resolve_skill', { requestId: rejectedId, approved: false, note: '私密退回说明' });
  hiddenCopy(request(await g.read(targetActor), rejectedId));
  hiddenCopy(request(await targetStream.roomAt(g.room.revision), rejectedId));

  await g.action(owner, 'request_skill', { payload: { mode: 'copy', targetId: flamingo.id } });
  const copyId = g.room.current.skills.at(-1).id;
  await g.action(g.judge, 'resolve_skill', { requestId: copyId, approved: true, note: '复制裁定私密备注' });
  for (const actor of [null, targetActor, g.actorFor(flamingo), g.visitor, g.outsider]) {
    const value = request(await g.read(actor), copyId);
    statusOnly(value);
    assert.equal(value.copiedRoleId, 25);
    assert.equal(value.targetIds, undefined);
    assert.equal(value.payload, undefined);
    assert.equal(value.judgeNote, undefined);
  }
  for (const stream of [anonymousStream, targetStream]) assert.equal(request(await stream.roomAt(g.room.revision), copyId).copiedRoleId, 25);
  const actionResponse = await g.action(targetActor, 'rename', { name: targetActor.name });
  assert.equal(request(actionResponse, copyId).copiedRoleId, 25, 'another player action response includes the same public animal');
  const initialStream = await h.events(g.room.id, g.visitor);
  assert.equal(request(await initialStream.roomAt(g.room.revision), copyId).copiedRoleId, 25);
  for (const actor of [owner, g.judge]) {
    const full = request(await g.read(actor), copyId);
    assert.equal(full.visibility, 'full');
    assert.equal(full.copiedRoleId, 25);
    assert.equal(full.payload.targetId, flamingo.id);
    assert.equal(full.judgeNote, '复制裁定私密备注');
  }

  await g.action(owner, 'request_skill', { payload: { mode: 'use', targetId: target.id } });
  const useId = g.room.current.skills.at(-1).id;
  const image = await h.upload(g.room.id, owner, useId, '复制火烈鸟私人证据.png');
  await g.action(owner, 'reply_skill', { requestId: useId, note: '复制火烈鸟私人留言', attachments: [image.id] });
  await g.action(g.judge, 'resolve_skill', { requestId: useId, approved: true, note: '复制火烈鸟私人裁定' });
  const assertSecretUse = value => {
    statusOnly(value);
    assert.equal(value.collaboration, undefined, 'copying flamingo does not notify its secret target');
    for (const secret of [target.id, image.id, '复制火烈鸟私人留言', '复制火烈鸟私人裁定']) assert.equal(JSON.stringify(value).includes(secret), false);
  };
  for (const actor of [null, targetActor, g.actorFor(flamingo), g.visitor, g.outsider]) assertSecretUse(request(await g.read(actor), useId));
  for (const stream of [anonymousStream, targetStream]) {
    const view = await stream.roomAt(g.room.revision);
    assert.equal(request(view, copyId).copiedRoleId, 25);
    assertSecretUse(request(view, useId));
  }
  for (const actor of [owner, g.judge]) {
    const full = request(await g.read(actor), useId);
    assert.equal(full.visibility, 'full');
    assert.equal(full.payload.copiedRoleId, 25);
    assert.equal(full.payload.targetId, target.id);
    assert.equal(full.replies[0].note, '复制火烈鸟私人留言');
  }
  const rawImagePath = new URL(image.url, h.base).pathname;
  assert.equal((await fetch(`${h.base}${rawImagePath}?token=${targetActor.token}`)).status, 403);
  await g.action(owner, 'withdraw_skill', { requestId: copyId });
  for (const view of [await g.read(), await anonymousStream.roomAt(g.room.revision), await targetStream.roomAt(g.room.revision)]) {
    assert.equal(request(view, copyId).status, 'rejected');
    hiddenCopy(request(view, copyId));
    assert.equal(request(view, useId).status, 'rejected');
    assertSecretUse(request(view, useId));
  }
});

test('a public copied hawk uses the native hawk recipient and private-evidence permissions over HTTP and SSE', async t => {
  const h = await harness(t, { autoConfirmScoreSkills: false });
  const g = await fixture(h, { roles: [7, 25, 4, 8, 9, 10, 11, 16] });
  const parrot = g.role(7), hawk = g.role(16), target = g.role(4), otherTarget = g.role(8);
  const owner = g.actorFor(parrot), targetActor = g.actorFor(target), otherActor = g.actorFor(otherTarget);
  await g.action(owner, 'request_skill', { payload: { mode: 'copy', targetId: hawk.id } });
  const copyId = g.room.current.skills.at(-1).id;
  await g.action(g.judge, 'resolve_skill', { requestId: copyId, approved: true });
  const armor = Object.fromEntries(g.room.players.map(player => [player.id, [target.id, otherTarget.id].includes(player.id) ? 20 : 10]));
  await g.action(g.actorFor(hawk), 'request_skill', { payload: { armorBased: true, initialArmorByPlayer: armor } });
  const nativeId = g.room.current.skills.at(-1).id;
  await g.action(owner, 'request_skill', { payload: { mode: 'use', armorBased: true, initialArmorByPlayer: armor } });
  const useId = g.room.current.skills.at(-1).id;
  const targetStream = await h.events(g.room.id, targetActor);
  statusOnly(request(await targetStream.roomAt(g.room.revision), useId));
  for (const id of [nativeId, useId]) await g.action(g.judge, 'require_skill_evidence', { requestId: id, required: true });
  for (const id of [nativeId, useId]) await g.action(g.judge, 'resolve_skill', { requestId: id, approved: true });
  const native = request(await g.read(targetActor), nativeId);
  const copied = request(await targetStream.roomAt(g.room.revision), useId);
  for (const value of [native, copied]) {
    assert.equal(value.visibility, 'collaboration');
    assert.equal(value.notificationRoleId, 16);
    assert.deepEqual(value.collaboration.playerIds, [target.id]);
    assert.deepEqual(value.collaboration.acknowledgedPlayerIds, []);
    assert.equal(value.payload, undefined);
    assert.equal(value.targetIds, undefined);
    assert.equal(JSON.stringify(value).includes(otherTarget.id), false, 'recipients do not see the other notified player');
  }
  const targetImage = await h.upload(g.room.id, targetActor, useId, '本人协作截图.png');
  const otherImage = await h.upload(g.room.id, otherActor, useId, '另一协作者截图.png');
  await g.action(targetActor, 'reply_skill', { requestId: useId, note: '本人回复', attachments: [targetImage.id] });
  await g.action(otherActor, 'reply_skill', { requestId: useId, note: '另一协作者私密回复', attachments: [otherImage.id] });
  const next = request(await targetStream.roomAt(g.room.revision), useId);
  assert.deepEqual(next.requiredEvidenceFromIds, [target.id]);
  assert.deepEqual(next.replies.map(reply => reply.note), ['本人回复']);
  assert.equal(next.evidenceSubmitted, true);
  assert.equal(JSON.stringify(next).includes(otherImage.id), false);
  assert.equal(request(await g.read(targetActor), copyId).copiedRoleId, 16);
  const unrelated = request(await g.read(g.actorFor(g.role(9))), useId);
  statusOnly(unrelated);
  assert.equal(unrelated.collaboration, undefined);
  for (const actor of [owner, g.judge]) assert.equal(request(await g.read(actor), useId).replies.length, 2);
});

test('an approved public bear copy exposes its immunity and withdrawing it removes the target restriction', async t => {
  const h = await harness(t, { autoConfirmScoreSkills: false });
  const g = await fixture(h, { roles: [7, 25, 4, 8, 9, 10, 11, 16] });
  const parrot = g.role(7), owner = g.actorFor(parrot), bear = g.role(11);
  const stream = await h.events(g.room.id);
  await stream.roomAt(g.room.revision);
  await g.action(owner, 'request_skill', { payload: { mode: 'copy', targetId: bear.id } });
  const copyId = g.room.current.skills.at(-1).id;
  assert.equal((await g.read()).current.skillTargetImmunity.some(window => window.playerId === parrot.id), false);
  await g.action(g.judge, 'resolve_skill', { requestId: copyId, approved: true });
  for (const view of [await g.read(), await stream.roomAt(g.room.revision)]) {
    assert.equal(request(view, copyId).copiedRoleId, 11);
    assert.deepEqual(view.current.skillTargetImmunity.find(window => window.playerId === parrot.id), { playerId: parrot.id, fromRound: 1 });
  }
  await g.action(owner, 'withdraw_skill', { requestId: copyId });
  for (const view of [await g.read(), await stream.roomAt(g.room.revision)]) {
    assert.equal(request(view, copyId).copiedRoleId, undefined);
    assert.equal(view.current.skillTargetImmunity.some(window => window.playerId === parrot.id), false);
  }
});

function elephantState({ mode, phase, rank, gameRound, roundNumber = 1, viewer }) {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `player-${index + 1}` }));
  const god = { id: 'god-seat' };
  const subjectId = mode === 'god' ? players[4].id : players[0].id;
  const ownerId = mode === 'god' ? god.id : subjectId;
  const roleId = mode === 'parrot' ? 7 : 2;
  const current = { picks: { [subjectId]: mode === 'god' ? 1 : roleId }, god: { borrowedRoleId: mode === 'god' ? 2 : null, boundPlayerId: mode === 'god' ? subjectId : null }, skills: [], rankings: Array(8).fill(null), eliminationRounds: gameRound == null ? {} : { [subjectId]: gameRound } };
  if (rank != null) current.rankings[rank - 1] = subjectId;
  if (mode === 'parrot') current.skills.push({ id: 'copied-elephant', playerId: subjectId, roleId: 7, kind: 'copy', status: 'approved', payload: { copiedRoleId: 2, targetId: players[1].id } });
  current.skills.push({ id: 'automatic-elephant', playerId: subjectId, roleId, kind: 'use', status: 'approved', automatic: true, automaticReason: 'elimination_passive', payload: mode === 'parrot' ? { mode: 'use', copiedRoleId: 2 } : {}, ...(mode === 'god' ? { actorType: 'god', ownerId } : {}) });
  const room = projectRoom({ players, god, current, phase, rounds: [], roundNumber }, viewer ?? (mode === 'god' ? { isJudge: true } : { playerId: ownerId }));
  return room.current.skillStates[ownerId];
}

for (const mode of ['ordinary', 'parrot', 'god']) {
  test(`${mode} elephant status follows its actual subject rank and automatic timing`, () => {
    for (const phase of ['playing', 'postgame']) {
      for (const rank of [1, 2, 3]) assert.deepEqual(elephantState({ mode, phase, rank }), { status: 'unnecessary', label: '前 3 名不生效' });
      assert.deepEqual(elephantState({ mode, phase, rank: null }), { status: 'unnecessary', label: '淘汰时自动生效' });
      for (const rank of [4, 8]) {
        assert.deepEqual(elephantState({ mode, phase, rank, gameRound: 9 }), { status: 'approved', label: '已生效' });
        assert.deepEqual(elephantState({ mode, phase, rank }), { status: 'approved', label: mode === 'god' ? '待登记淘汰回合' : '已生效' });
        assert.deepEqual(elephantState({ mode, phase, rank, gameRound: 8 }), { status: 'approved', label: mode === 'god' ? '本局未生效' : '已生效' });
        assert.deepEqual(elephantState({ mode, phase, rank, gameRound: 8, roundNumber: 2 }), { status: 'approved', label: '已生效' });
      }
    }
  });
  if (mode === 'parrot') test('approved copied elephant public status matches its publicly known animal and actual rank', () => {
    assert.deepEqual(elephantState({ mode, phase: 'playing', rank: null, gameRound: 8, viewer: {} }), { status: 'unnecessary', label: '淘汰时自动生效' });
    assert.deepEqual(elephantState({ mode, phase: 'playing', rank: 1, gameRound: 8, viewer: {} }), { status: 'unnecessary', label: '前 3 名不生效' });
    assert.deepEqual(elephantState({ mode, phase: 'playing', rank: 4, gameRound: 8, viewer: {} }), { status: 'approved', label: '已生效' });
  });
  if (mode === 'god') test(`${mode} automatic elephant public status keeps its borrowed ability private`, () => {
    for (const rank of [1, 4, null]) {
      assert.deepEqual(elephantState({ mode, phase: 'playing', rank, gameRound: 8, viewer: {} }), { status: 'approved', label: '已经发动' });
    }
  });
}

test('public status excludes target-confirmation progress while its applicant retains it', async t => {
  const h = await harness(t);
  const g = await fixture(h);
  const viper = g.role(13);
  const owner = g.actorFor(viper);
  await g.action(owner, 'request_skill', { payload: { gameRound: 10, targetRank: 3 } });
  const id = g.room.current.skills.at(-1).id;
  await g.action(g.judge, 'resolve_skill', { requestId: id, approved: true });
  assert.equal(request(await g.read(owner), id).executionStatus, 'awaiting_target');
  statusOnly(request(await g.read(), id));
  assert.deepEqual((await g.read()).current.skillStates[viper.id], { status: 'approved', label: '已经发动' });
});

test('God public status hides borrowed copy type and every execution-detail field', () => {
  const god = { id: 'god-seat' };
  const skill = { id: 'god-copy', playerId: 'host', actorType: 'god', ownerId: god.id, roleId: 7, kind: 'copy', status: 'approved', payload: { copiedRoleId: 13, targetId: 'private-target' }, executionStatus: 'awaiting_target', effectStatus: 'ineffective', awaitingBinding: false, declaredBeforeBinding: true, declarationPhase: 'pre', effectStartRound: 9, consumed: true };
  const room = { players: [{ id: 'host' }], god, phase: 'pregame', roundNumber: 1, rounds: [], current: { god: { borrowedRoleId: 7, boundPlayerId: 'host' }, picks: {}, skills: [skill] } };
  const publicRequest = request(projectRoom(room), skill.id);
  statusOnly(publicRequest);
  assert.equal(publicRequest.kind, 'use');
  assert.equal(publicRequest.roleId, GOD_ROLE_ID);
  assert.equal(Object.hasOwn(publicRequest, 'playerId'), false);
  assert.equal(Object.hasOwn(publicRequest, 'copiedRoleId'), false);
  const judgeRequest = request(projectRoom(room, { isJudge: true }), skill.id);
  assert.equal(judgeRequest.kind, 'copy');
  assert.equal(judgeRequest.executionStatus, 'awaiting_target');
  assert.equal(judgeRequest.payload.copiedRoleId, 13);
});

function privateReport(value) {
  assert.equal(value.visibility, 'status');
  for (const field of ['entries', 'noTrigger', 'judgeNote', 'submittedBy', 'eventIds', 'skillRequestId']) assert.equal(Object.hasOwn(value, field), false, `report leaks ${field}`);
}

test('ordinary skunk reports keep targets private while their owner, joined judges and pending count retain access', async t => {
  const h = await harness(t);
  const g = await fixture(h);
  const skunk = g.role(21);
  const owner = g.actorFor(skunk);
  const target = g.role(16);
  await g.action(owner, 'request_skill', { payload: {} });
  const skillRequestId = g.room.current.skills.at(-1).id;
  await g.action(g.judge, 'resolve_skill', { requestId: skillRequestId, approved: true });
  await g.action(g.helper, 'join_judge');
  await g.action(g.judge, 'start_game');
  const anonymousStream = await h.events(g.room.id);
  await anonymousStream.roomAt(g.room.revision);
  const ownerResponse = await g.action(owner, 'report_skunk_damage', { skillRequestId, entries: [{ gameRound: 3, killerId: target.id, damage: 10 }] });
  const id = g.room.current.damageReports[0].id;
  assert.equal(ownerResponse.current.damageReports[0].visibility, 'full');
  assert.equal(ownerResponse.current.damageReports[0].skillRequestId, skillRequestId);
  assert.equal(ownerResponse.current.damageReports[0].actorType, 'player');
  assert.equal(ownerResponse.current.damageReports[0].ownerId, skunk.id);
  assert.equal(ownerResponse.current.damageReports[0].entries[0].killerId, target.id);
  for (const actor of [null, g.actorFor(target), g.visitor, g.outsider]) {
    const room = await g.read(actor);
    privateReport(room.current.damageReports[0]);
    assert.equal([...room.current.skills, ...room.current.damageReports].filter(item => item.status === 'pending').length, 1);
    assert.equal(JSON.stringify(room.current.damageReports).includes(target.id), false);
  }
  privateReport((await anonymousStream.roomAt(g.room.revision)).current.damageReports[0]);
  assert.equal((await g.read(g.helper)).current.damageReports[0].entries[0].killerId, target.id);
  await g.action(g.helper, 'resolve_skunk_damage', { reportId: id, approved: true, note: '仅申请人与裁判可见的反甲裁定' });
  assert.equal((await g.read(owner)).current.damageReports[0].judgeNote, '仅申请人与裁判可见的反甲裁定');
  privateReport((await anonymousStream.roomAt(g.room.revision)).current.damageReports[0]);
  const noTriggerResponse = await g.action(owner, 'report_skunk_damage', { skillRequestId, noTrigger: true });
  assert.equal(noTriggerResponse.current.damageReports.at(-1).noTrigger, true);
  privateReport((await anonymousStream.roomAt(g.room.revision)).current.damageReports.at(-1));
  assert.equal([...(await g.read()).current.skills, ...(await g.read()).current.damageReports].filter(item => item.status === 'pending').length, 1);
});

test('ordinary armor registrations fan out immediately to the owner and every joined judge', async t => {
  const h = await harness(t);
  const g = await fixture(h);
  const skunk = g.role(21);
  const owner = g.actorFor(skunk);
  const target = g.role(16);
  await g.action(owner, 'request_skill', { payload: {} });
  const skillRequestId = g.room.current.skills.at(-1).id;
  await g.action(g.judge, 'resolve_skill', { requestId: skillRequestId, approved: true });
  await g.action(g.helper, 'join_judge');
  await g.action(g.judge, 'start_game');

  // Both authorized views subscribe before either side submits a registration.
  const ownerStream = await h.events(g.room.id, owner);
  const helperStream = await h.events(g.room.id, g.helper);
  await ownerStream.roomAt(g.room.revision);
  await helperStream.roomAt(g.room.revision);

  await g.action(owner, 'report_skunk_damage', {
    skillRequestId,
    entries: [{ gameRound: 3, killerId: target.id, damage: 10 }],
  });
  let revision = g.room.revision;
  for (const stream of [ownerStream, helperStream]) {
    const view = await stream.roomAt(revision);
    const report = view.current.damageReports.find(item => item.skillRequestId === skillRequestId);
    assert.equal(report.visibility, 'full');
    assert.equal(report.entries[0].killerId, target.id);
  }

  // A judge registration is a separate live update, and must reach the same
  // owner/judge views without requiring a refresh or settlement transition.
  const firstReportId = g.room.current.damageReports[0].id;
  await g.action(g.judge, 'resolve_skunk_damage', { reportId: firstReportId, approved: true });
  await g.action(g.judge, 'report_skunk_damage', {
    skillRequestId,
    entries: [{ gameRound: 4, killerId: target.id, damage: 11 }],
  });
  revision = g.room.revision;
  for (const stream of [ownerStream, helperStream]) {
    const view = await stream.roomAt(revision);
    const reports = view.current.damageReports.filter(item => item.skillRequestId === skillRequestId);
    assert.equal(reports.length, 2);
    assert.equal(reports.every(report => report.visibility === 'full'), true);
    assert.equal(reports.some(report => report.entries.some(entry => entry.gameRound === 4 && entry.damage === 11)), true);
  }
});

test('God skunk report details and subject stay private from its symbiotic host over HTTP and SSE', async t => {
  const h = await harness(t);
  const g = await fixture(h, { bans: [13, 14, 15, 16, 17, 18, 19, 20] });
  const host = g.role(4);
  const target = g.role(9);
  await g.action(g.judge, 'choose_god_role', { roleId: 21 });
  await g.action(g.judge, 'request_god_skill', { payload: {} });
  const skillRequestId = g.room.current.skills.at(-1).id;
  await g.action(g.judge, 'resolve_skill', { requestId: skillRequestId, approved: true });
  await g.action(g.helper, 'join_judge');
  await g.action(g.judge, 'start_game');
  await g.action(g.judge, 'bind_god', { gameRound: 8, playerId: host.id });
  const hostStream = await h.events(g.room.id, g.actorFor(host));
  await hostStream.roomAt(g.room.revision);
  await g.action(g.judge, 'report_skunk_damage', { playerId: host.id, skillRequestId, entries: [{ killerId: target.id }] });
  assert.equal(g.room.current.damageReports[0].skillRequestId, skillRequestId);
  assert.equal(g.room.current.damageReports[0].actorType, 'god');
  assert.equal(g.room.current.damageReports[0].ownerId, g.room.god.id);
  assert.equal(g.room.current.damageReports[0].entries[0].killerId, target.id);
  assert.equal(g.room.current.damageReports[0].entries[0].gameRound, null);
  assert.equal(g.room.current.damageReports[0].entries[0].damage, null);
  for (const actor of [null, g.actorFor(host), g.actorFor(target), g.outsider]) {
    const room = await g.read(actor);
    const report = room.current.damageReports[0];
    privateReport(report);
    assert.equal(report.actorType, 'god');
    assert.equal(report.ownerId, g.room.god.id);
    assert.equal(Object.hasOwn(report, 'playerId'), false);
    assert.equal(JSON.stringify(report).includes(host.id), false);
    assert.equal(JSON.stringify(report).includes(target.id), false);
    assert.deepEqual(room.current.combatEvents, []);
  }
  privateReport((await hostStream.roomAt(g.room.revision)).current.damageReports[0]);
  assert.equal((await g.read(g.helper)).current.damageReports[0].entries[0].killerId, target.id);
  const initialHostStream = await h.events(g.room.id, g.actorFor(host));
  privateReport((await initialHostStream.roomAt(g.room.revision)).current.damageReports[0]);
  await g.action(g.actorFor(host), 'report_skunk_damage', { skillRequestId, noTrigger: true }, 403);
  await g.action(g.judge, 'report_skunk_damage', { skillRequestId, noTrigger: true });
  assert.equal(g.room.current.damageReports.at(-1).noTrigger, true);
  privateReport((await hostStream.roomAt(g.room.revision)).current.damageReports.at(-1));
});

test('settlement publishes God antiarmor targets and approved scoring registration in GET and SSE', async t => {
  const h = await harness(t);
  const g = await fixture(h, { bans: [13, 14, 15, 16, 17, 18, 19, 20] });
  const host = g.role(4);
  const target = g.role(9);
  await g.action(g.judge, 'choose_god_role', { roleId: 21 });
  await g.action(g.judge, 'request_god_skill', { payload: {} });
  const skillRequestId = g.room.current.skills.at(-1).id;
  await g.action(g.judge, 'resolve_skill', { requestId: skillRequestId, approved: true });
  await g.action(g.judge, 'start_game');
  await g.action(g.judge, 'bind_god', { gameRound: 8, playerId: host.id });
  await g.action(g.judge, 'report_skunk_damage', { skillRequestId, entries: [{ killerId: target.id, gameRound: 10, damage: 12 }] });
  assert.equal(g.room.current.damageReports[0].status, 'approved', 'judge registration is approved immediately');
  for (const [index, player] of g.room.players.entries()) {
    await g.action(g.judge, 'rank', { rank: index + 1, playerId: player.id });
    if (index > 0) await g.action(g.judge, 'set_elimination_round', { playerId: player.id, gameRound: 20 - index });
  }
  await g.action(g.judge, 'finish_game');
  const stream = await h.events(g.room.id, g.actorFor(target));
  privateReport((await stream.roomAt(g.room.revision)).current.damageReports[0]);
  await g.action(g.judge, 'prepare_settlement');
  for (const room of [await g.read(), await g.read(g.actorFor(target)), await stream.roomAt(g.room.revision)]) {
    const report = room.current.damageReports[0];
    assert.equal(report.visibility, 'full');
    assert.equal(report.playerId, host.id);
    assert.equal(report.skillRequestId, skillRequestId);
    assert.equal(report.status, 'approved');
    assert.equal(report.entries[0].killerId, target.id);
    assert.equal(report.entries[0].damage, 12);
    assert.equal(request(room, skillRequestId).roleId, 21);
    assert.ok(room.current.skillTrace.some(entry => entry.playerId === target.id && entry.delta === -1));
  }
  await g.action(g.judge, 'back_to_results');
  privateReport((await stream.roomAt(g.room.revision)).current.damageReports[0]);
});

test('settlement collaborators retain only their own evidence without revealing private reply history', () => {
  const attachment = (id, playerId) => ({ id, url: `/api/rooms/room/attachments/${id}`, requestId: 'request', mimeType: 'image/png', uploadedBy: { role: playerId ? 'player' : 'judge', playerId } });
  const skill = {
    id: 'request', playerId: 'owner', roleId: 14, status: 'approved', payload: { winnerId: 'first', lastId: 'second' }, targetIds: ['first', 'second'], summary: '竞猜目标公开', judgeNote: '结算裁定公开', requiredEvidenceFromIds: ['first', 'second'],
    replies: [
      { id: 'first-reply', playerId: 'first', role: 'player', note: '自己的私密回复', attachments: [attachment('first-image', 'first')] },
      { id: 'second-reply', playerId: 'second', role: 'player', note: '其他人的私密回复', attachments: [attachment('second-image', 'second')] },
      { id: 'judge-reply', playerId: null, role: 'judge', note: '裁判私密回复', evidenceForIds: ['first'], attachments: [attachment('judge-image', null)] },
    ],
    judgeUpdates: [{ kind: 'request_revision', note: '私密修订记录' }],
  };
  const room = { phase: 'settlement', roundNumber: 1, rounds: [], players: [{ id: 'owner' }, { id: 'first' }, { id: 'second' }], current: { picks: { owner: 14 }, god: {}, skills: [skill] } };
  const first = request(projectRoom(room, { playerId: 'first', token: 'first-viewer-token' }), skill.id);
  assert.equal(first.visibility, 'full');
  assert.deepEqual(first.payload, skill.payload);
  assert.equal(first.replies.length, 1);
  assert.equal(first.replies[0].id, 'first-reply');
  assert.equal(first.replies[0].attachments[0].url, '/api/rooms/room/attachments/first-image?token=first-viewer-token');
  assert.equal(first.evidenceSubmitted, true);
  assert.deepEqual(first.judgeUpdates, []);
  assert.equal(JSON.stringify(first).includes('second-image'), false);
  assert.equal(JSON.stringify(first).includes('judge-image'), false);
  assert.equal(JSON.stringify(first).includes('其他人的私密回复'), false);
  assert.equal(JSON.stringify(first).includes('裁判私密回复'), false);
  const publicView = request(projectRoom(room), skill.id);
  assert.deepEqual(publicView.replies, []);
  assert.equal(JSON.stringify(publicView).includes('/attachments/'), false);
  assert.equal(request(projectRoom(room, { playerId: 'owner' }), skill.id).replies.length, 3);
  assert.equal(request(projectRoom(room, { isJudge: true }), skill.id).judgeUpdates.length, 1);
});

test('report ownership metadata separates ordinary and God copied skunk, and legacy ambiguity fails closed', () => {
  const players = [{ id: 'host' }, { id: 'private-target' }];
  const god = { id: 'god-seat' };
  const ordinary = { id: 'own-skunk', playerId: 'host', roleId: 21, kind: 'use', status: 'approved' };
  const godCopy = { id: 'god-copy', playerId: 'host', actorType: 'god', ownerId: god.id, roleId: 7, kind: 'copy', status: 'approved', payload: { copiedRoleId: 21, targetId: 'host' } };
  const godUse = { id: 'god-skunk', playerId: 'host', actorType: 'god', ownerId: god.id, roleId: 7, kind: 'use', status: 'approved' };
  const report = { id: 'report', playerId: 'host', status: 'pending', entries: [{ killerId: 'private-target', gameRound: 9, damage: 10 }], noTrigger: false, judgeNote: 'private-note', eventIds: ['derived-event'] };
  const room = { players, god, roundNumber: 1, rounds: [], phase: 'playing', current: { picks: { host: 21 }, god: { borrowedRoleId: 7, boundPlayerId: 'host' }, skills: [ordinary, godCopy, godUse], damageReports: [{ ...report, id: 'own-report', skillRequestId: ordinary.id, actorType: 'player', ownerId: 'host' }, { ...report, id: 'god-report', skillRequestId: godUse.id, actorType: 'god', ownerId: god.id }, { ...report, id: 'legacy-report' }], combatEvents: [{ id: 'direct-event', killerId: 'private-target', victimId: 'host', gameRound: 9, damage: 2 }, { id: 'own-derived', reportId: 'own-report', killerId: 'private-target', victimId: 'host', gameRound: 9, damage: 10 }, { id: 'god-derived', reportId: 'god-report', killerId: 'private-target', victimId: 'host', gameRound: 10, damage: 10 }] } };
  const ownView = projectRoom(room, { playerId: 'host' });
  assert.equal(ownView.current.damageReports[0].visibility, 'full');
  privateReport(ownView.current.damageReports[1]);
  privateReport(ownView.current.damageReports[2]);
  assert.equal(Object.hasOwn(ownView.current.damageReports[1], 'playerId'), false);
  assert.equal(Object.hasOwn(ownView.current.damageReports[2], 'playerId'), false);
  assert.deepEqual(ownView.current.combatEvents.map(event => event.id), ['direct-event', 'own-derived']);
  const publicView = projectRoom(room);
  for (const item of publicView.current.damageReports) privateReport(item);
  assert.deepEqual(publicView.current.combatEvents.map(event => event.id), ['direct-event']);
  assert.equal([...publicView.current.skills, ...publicView.current.damageReports].filter(item => item.status === 'pending').length, 3);
  const legacyOrdinary = structuredClone(room);
  legacyOrdinary.current.skills = [ordinary];
  legacyOrdinary.current.damageReports = [report];
  assert.equal(projectRoom(legacyOrdinary, { playerId: 'host' }).current.damageReports[0].visibility, 'full');
  assert.equal(projectRoom(room, { isJudge: true }).current.damageReports[1].entries[0].killerId, 'private-target');
  const confirmed = structuredClone(room);
  confirmed.phase = 'finished';
  confirmed.rounds = [{ number: 1, confirmedAt: '2026-10-03T00:00:00.000Z' }];
  const revealed = projectRoom(confirmed);
  assert.equal(revealed.current.damageReports[1].visibility, 'full');
  assert.equal(revealed.current.damageReports[1].entries[0].killerId, 'private-target');
  assert.equal(revealed.current.damageReports[1].playerId, 'host');
});

test('approved duck bindings reach only the two participants and room judges in HTTP and SSE, then become public at settlement', async t => {
  const h = await harness(t, { autoConfirmScoreSkills: false });
  const engine = h.server.tournamentEngine;
  const shuffle = engine.shuffle.bind(engine);
  engine.shuffle = values => values.length > 8 ? [19, 7, ...values.filter(value => value !== 19 && value !== 7)] : shuffle(values);
  const g = await fixture(h, { bans: [1, 2, 3, 4, 5, 6, 17, 18] });
  const duck = g.role(19), partner = g.role(8), parrot = g.role(7), parrotPartner = g.role(9), unrelated = g.role(10);
  const pair = { playerIds: [duck.id, partner.id] };
  await g.action(g.actorFor(duck), 'request_skill', { payload: { targetId: partner.id } });
  const duckId = g.room.current.skills.at(-1).id;
  for (const actor of [g.judge, g.actorFor(duck), g.actorFor(partner), g.actorFor(unrelated)]) assert.deepEqual((await g.read(actor)).current.duckBindings, []);
  const partnerStream = await h.events(g.room.id, g.actorFor(partner));
  const unrelatedStream = await h.events(g.room.id, g.actorFor(unrelated));
  await partnerStream.roomAt(g.room.revision);
  await unrelatedStream.roomAt(g.room.revision);
  const response = await g.action(g.judge, 'resolve_skill', { requestId: duckId, approved: true });
  assert.deepEqual(response.current.duckBindings, [pair]);
  assert.deepEqual((await partnerStream.roomAt(g.room.revision)).current.duckBindings, [pair]);
  assert.deepEqual((await unrelatedStream.roomAt(g.room.revision)).current.duckBindings, []);
  for (const actor of [g.judge, g.actorFor(duck), g.actorFor(partner)]) assert.deepEqual((await g.read(actor)).current.duckBindings, [pair]);
  const unclaimedPartnerName = await h.session(partner.name);
  for (const actor of [null, g.visitor, g.outsider, g.actorFor(unrelated), unclaimedPartnerName]) assert.deepEqual((await g.read(actor)).current.duckBindings, []);
  statusOnly(request(await g.read(g.actorFor(partner)), duckId));
  await g.action(g.helper, 'join_judge');
  assert.deepEqual((await g.read(g.helper)).current.duckBindings, [pair]);
  await g.action(g.actorFor(parrot), 'request_skill', { payload: { mode: 'copy', targetId: duck.id } });
  const copyId = g.room.current.skills.at(-1).id;
  await g.action(g.judge, 'resolve_skill', { requestId: copyId, approved: true });
  assert.deepEqual((await g.read(g.actorFor(parrot))).current.duckBindings, [], 'copying an animal does not itself bind a player');
  await g.action(g.actorFor(parrot), 'request_skill', { payload: { mode: 'use', targetId: parrotPartner.id } });
  const useId = g.room.current.skills.at(-1).id;
  assert.deepEqual((await g.read(g.actorFor(parrotPartner))).current.duckBindings, []);
  await g.action(g.judge, 'resolve_skill', { requestId: useId, approved: true });
  const copiedPair = { playerIds: [parrot.id, parrotPartner.id] };
  assert.deepEqual((await g.read(g.actorFor(parrot))).current.duckBindings, [copiedPair]);
  assert.deepEqual((await g.read(g.actorFor(parrotPartner))).current.duckBindings, [copiedPair]);
  assert.deepEqual((await g.read(g.actorFor(duck))).current.duckBindings, [pair]);
  assert.deepEqual((await g.read(g.helper)).current.duckBindings, [pair, copiedPair]);
  statusOnly(request(await g.read(g.actorFor(parrotPartner)), useId));
  assert.equal(Object.hasOwn(engine.getRoom(g.room.id).current, 'duckBindings'), false, 'the relationship is derived for viewers rather than stored in the tournament');
  await g.action(g.judge, 'start_game');
  for (const [index, player] of g.room.players.entries()) await g.action(g.judge, 'rank', { rank: index + 1, playerId: player.id });
  await g.action(g.judge, 'finish_game');
  await g.action(g.judge, 'prepare_settlement');
  for (const view of [await g.read(), await g.read(g.actorFor(unrelated)), await unrelatedStream.roomAt(g.room.revision)]) assert.deepEqual(view.current.duckBindings, [pair, copiedPair]);
  await g.action(g.judge, 'back_to_results');
  assert.deepEqual((await g.read()).current.duckBindings, []);
  assert.deepEqual((await unrelatedStream.roomAt(g.room.revision)).current.duckBindings, []);
  assert.deepEqual((await g.read(g.actorFor(partner))).current.duckBindings, [pair]);
});

function duckBindingRoom(skills, { godRole = 1, boundPlayerId = 'host', roundNumber = 2 } = {}) {
  const ids = ['duck', 'partner', 'parrot', 'copy-partner', 'host', 'god-partner', 'immune', 'unrelated'];
  return {
    players: ids.map(id => ({ id, name: id })), god: { id: 'god-seat', name: '上帝裁判' }, roundNumber, rounds: [], phase: 'playing',
    current: {
      picks: { duck: 19, partner: 8, parrot: 7, 'copy-partner': 9, host: 10, 'god-partner': 4, immune: 11, unrelated: 20 },
      god: { borrowedRoleId: godRole, boundPlayerId, effectStartRound: roundNumber === 1 ? 9 : 1 }, skills, rankings: [],
      duckBindings: [{ playerIds: ['unrelated', 'private-forged-target'], payload: 'must never be forwarded' }],
    },
  };
}

test('duck pair hints deduplicate approved pairs, retain an immune partner declaration, and disclose no additional skill or evidence fields', () => {
  const duck = { id: 'duck-use', playerId: 'duck', roleId: 19, status: 'approved', payload: { targetId: 'immune' }, summary: 'private wording', replies: [{ note: 'private reply' }] };
  const copy = { id: 'parrot-copy', playerId: 'parrot', roleId: 7, kind: 'copy', status: 'approved', payload: { copiedRoleId: 19, targetId: 'duck' } };
  const use = { id: 'parrot-use', playerId: 'parrot', roleId: 7, kind: 'use', status: 'approved', payload: { copiedRoleId: 19, targetId: 'copy-partner' } };
  const room = duckBindingRoom([duck, { ...duck, id: 'duplicate-duck' }, copy, use, { id: 'immune-use', playerId: 'immune', roleId: 11, status: 'approved' }]);
  const nativePair = { playerIds: ['duck', 'immune'] }, copiedPair = { playerIds: ['parrot', 'copy-partner'] };
  assert.deepEqual(projectRoom(room, { isJudge: true }).current.duckBindings, [nativePair, copiedPair]);
  for (const playerId of ['duck', 'immune']) {
    const view = projectRoom(room, { playerId });
    assert.deepEqual(view.current.duckBindings, [nativePair]);
    assert.deepEqual(Object.keys(view.current.duckBindings[0]), ['playerIds']);
    assert.equal(JSON.stringify(view.current.duckBindings).includes('private'), false);
  }
  for (const playerId of ['parrot', 'copy-partner']) assert.deepEqual(projectRoom(room, { playerId }).current.duckBindings, [copiedPair]);
  for (const viewer of [{}, { playerId: 'partner' }, { playerId: 'unrelated' }, { playerId: 'god-seat' }]) assert.deepEqual(projectRoom(room, viewer).current.duckBindings, []);
  const reversed = structuredClone(room);
  reversed.current.skills.push({ id: 'reverse-pair', playerId: 'immune', roleId: 19, status: 'approved', payload: { targetId: 'duck' } });
  assert.deepEqual(projectRoom(reversed, { isJudge: true }).current.duckBindings, [nativePair, copiedPair]);
  const settled = structuredClone(room); settled.phase = 'settlement';
  assert.deepEqual(projectRoom(settled).current.duckBindings, [nativePair, copiedPair]);
});

test('God duck pair hints use the actual host, include copied duck use, and omit unapproved, unbound or ineffective declarations', () => {
  const godDuck = { id: 'god-duck', actorType: 'god', ownerId: 'god-seat', playerId: 'host', roleId: 19, kind: 'use', status: 'approved', payload: { targetId: 'god-partner' } };
  const pair = { playerIds: ['host', 'god-partner'] };
  const room = duckBindingRoom([godDuck], { godRole: 19 });
  room.current.picks.duck = 1;
  for (const playerId of ['host', 'god-partner']) {
    const view = projectRoom(room, { playerId });
    assert.deepEqual(view.current.duckBindings, [pair]);
    statusOnly(request(view, godDuck.id));
    assert.equal(Object.hasOwn(view.current.god, 'boundPlayerId'), false);
  }
  assert.deepEqual(projectRoom(room, { isJudge: true }).current.duckBindings, [pair]);
  assert.deepEqual(projectRoom(room, { playerId: 'unrelated' }).current.duckBindings, []);
  const godCopy = { ...godDuck, id: 'god-copy', roleId: 7, kind: 'copy', payload: { copiedRoleId: 19, targetId: 'duck' } };
  const godUse = { ...godDuck, id: 'god-copy-use', roleId: 7, payload: { copiedRoleId: 19, targetId: 'god-partner' } };
  const copied = duckBindingRoom([godCopy, godUse], { godRole: 7 });
  assert.deepEqual(projectRoom(copied, { playerId: 'host' }).current.duckBindings, [pair]);
  assert.deepEqual(projectRoom(copied, { playerId: 'duck' }).current.duckBindings, [], 'the copied animal is not one of the bound endpoints');
  const variants = [
    { ...godDuck, status: 'pending' }, { ...godDuck, status: 'rejected' }, { ...godDuck, effectStatus: 'ineffective' },
    { ...godDuck, executionStatus: 'missed_window' }, { ...godDuck, playerId: null },
    { ...godDuck, playerId: 'unrelated' }, { ...godDuck, payload: {} },
    { ...godDuck, payload: { targetId: 'host' } }, { ...godDuck, payload: { targetId: 'unknown-target' } },
  ];
  for (const variant of variants) assert.deepEqual(projectRoom(duckBindingRoom([variant], { godRole: 19 }), { isJudge: true }).current.duckBindings, []);
  const unbound = duckBindingRoom([godDuck], { godRole: 19, boundPlayerId: null, roundNumber: 1 });
  assert.deepEqual(projectRoom(unbound, { isJudge: true }).current.duckBindings, []);
  const tooEarly = duckBindingRoom([godDuck], { godRole: 19, roundNumber: 1 });
  tooEarly.current.rankings = ['duck', 'partner'];
  tooEarly.current.eliminationRounds = { partner: 8 };
  assert.deepEqual(projectRoom(tooEarly, { isJudge: true }).current.duckBindings, [], 'a first game ending before the effect starts has no effective God binding hint');
  const invalidCopy = duckBindingRoom([{ ...godUse }], { godRole: 7 });
  assert.deepEqual(projectRoom(invalidCopy, { isJudge: true }).current.duckBindings, [], 'an unapproved or missing copied ability fails closed');
});
