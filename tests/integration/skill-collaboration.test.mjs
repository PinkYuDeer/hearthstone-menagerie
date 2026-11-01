import { hawkArmorAction } from '../helpers/hawk-armor-fixture.mjs';
import { setTrustedTavernRound } from '../helpers/rabbit-round-fixture.mjs';
import { ANIMAL_ROLE_COUNT, GOD_ROLE_ID } from '../../lib/skills.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { projectRoom, roomViewer } from '../../lib/visibility.mjs';
import { createServer } from '../../server.mjs';
import { prepareHttpBattleTags } from '../helpers/http-battletag-fixture.mjs';

// Legacy pending declarations remain manually reviewable after the new score-only auto-confirmation rule.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');

function fixture(engine = new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2, autoConfirmScoreSkills: false, executionWorkflowVersion: 1 }), roles = [15, 10, 17, 9, 8, 11, 16, 13], borrowedRole) {
  const judge = engine.createSession({ name: '协作裁判', role: 'judge' });
  const helper = engine.createSession({ name: '辅助裁判', role: 'judge' });
  const outsider = engine.createSession({ name: '未入房裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `协作选手${index + 1}`, role: 'player' }));
  let room = engine.createRoom(judge.token, { title: '技能执行协作', plannedRounds: 1 });
  const action = (actor, type, payload = {}) => (room = engine.action(room.id, actor.token, hawkArmorAction(room, actor, { type, ...payload, revision: room.revision })));
  const reject = (actor, type, payload, status) => {
    const before = engine.serialize();
    assert.throws(() => action(actor, type, payload), error => error.status === status);
    assert.deepEqual(engine.serialize(), before, 'failed actions do not mutate execution or audit');
  };
  for (const [index, actor] of actors.entries()) action(actor, 'join', { seat: index + 1 });
  action(helper, 'join_judge');
  action(judge, 'begin_ban');
  const all = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1);
  const banned = all.filter(role => !roles.includes(role) && role !== borrowedRole).slice(0, 8);
  for (const [index, player] of room.players.entries()) action(actors[index], 'ban', { roles: [banned[index]] });
  const available = all.filter(role => role !== 1 && role !== 14 && !banned.includes(role));
  const desired = [...roles, ...available.filter(role => !roles.includes(role))];
  const stream = [8, 7, 6, 5, 4, 3, 2].map(max => max - 1);
  for (let index = available.length - 1; index > 0; index--) {
    const next = available.indexOf(desired[index]);
    stream.push(next);
    [available[index], available[next]] = [available[next], available[index]];
  }
  engine.randomInt = () => stream.shift();
  action(judge, 'advance');
  assert.deepEqual(room.players.map(player => room.current.picks[player.id]), roles);
  action(judge, 'advance');
  // The 1007 pangolin is generated automatically. Prepare its unrelated
  // entry rule here so individual collaboration tests do not leave a second
  // pending declaration behind.
  // Without the legacy manual option it is already accepted and announced.
  for (const entry of room.current.skills.filter(item => item.automaticReason === 'entry_execution' && ['pending', 'approved'].includes(item.status))) {
    if (entry.status === 'pending') action(judge, 'resolve_skill', { requestId: entry.id, approved: true });
    const collaboration = room.current.skills.find(item => item.id === entry.id).collaboration;
    for (const playerId of (collaboration?.playerIds ?? []).filter(id => !collaboration.acknowledgedPlayerIds?.includes(id))) {
      const participant = room.players.find(player => player.id === playerId);
      action(actors.find(actor => actor.name === participant.name), 'acknowledge_skill_collaboration', { requestId: entry.id });
    }
  }
  if (borrowedRole) action(judge, 'choose_god_role', { roleId: borrowedRole });
  const role = roleId => room.players.find(player => room.current.picks[player.id] === roleId);
  const actorFor = player => actors.find(actor => actor.name === player.name);
  const request = (roleId, payload) => { action(actorFor(role(roleId)), 'request_skill', { payload }); return room.current.skills.at(-1).id; };
  const skill = id => room.current.skills.find(item => item.id === id);
  const view = actor => projectRoom(engine.getPrivateRoom(room.id), roomViewer(engine, engine.getPrivateRoom(room.id), actor));
  const rankings = () => room.players.forEach((player, index) => action(judge, 'rank', { rank: index + 1, playerId: player.id }));
  return { engine, judge, helper, outsider, actors, action, reject, role, actorFor, request, skill, view, rankings, get room() { return room; } };
}

test('refreshing a room never rebuilds or re-logs an unchanged notice', () => {
  // A notice rebuilt on every refresh re-notified players and grew one room
  // to 13 MB of identical audit entries; restores and actions must be stable.
  const options = { godWorkflowVersion: 1, draftWorkflowVersion: 2 };
  const g = fixture(new TournamentEngine({}, options));
  g.action(g.judge, 'start_game');
  g.request(10, { effectiveRound: 4 });
  const targeted = g.request(10, { targetId: g.role(15).id, effectiveRound: 3 });
  g.action(g.judge, 'resolve_skill', { requestId: targeted, approved: true });
  g.request(9, { effectiveRound: 3 });
  const notices = room => room.current.skills.map(item => [item.id, item.judgeUpdates?.length ?? 0, item.collaboration?.playerIds ?? null, item.collaboration?.notifiedAt ?? null]);
  const before = notices(g.room);
  assert.ok(before.filter(([, , playerIds]) => playerIds).length >= 3, 'the pangolin, the targeted fox and the rabbit notify players');
  let saved = g.engine.serialize();
  for (let cycle = 0; cycle < 3; cycle++) {
    const engine = new TournamentEngine(saved, options);
    let room = engine.getPrivateRoom(g.room.id);
    assert.deepEqual(notices(room), before);
    room = engine.action(room.id, g.judge.token, { type: 'rank', rank: 8 - cycle, playerId: room.players[cycle].id, revision: room.revision });
    assert.deepEqual(notices(engine.getPrivateRoom(room.id)), before);
    saved = engine.serialize();
  }
});

test('receipt acknowledgement is idempotent, room-judge only and private from uninvolved players', () => {
  const g = fixture();
  g.action(g.judge, 'start_game');
  const id = g.request(10, { targetId: g.role(15).id, effectiveRound: 4 });
  g.reject(g.actorFor(g.role(10)), 'acknowledge_skill', { requestId: id }, 403);
  g.reject(g.outsider, 'acknowledge_skill', { requestId: id }, 403);
  g.action(g.helper, 'acknowledge_skill', { requestId: id });
  const at = g.skill(id).acknowledgedAt;
  g.action(g.judge, 'acknowledge_skill', { requestId: id });
  assert.equal(g.skill(id).acknowledgedAt, at);
  assert.equal(g.view(g.actorFor(g.role(10))).current.skills.find(item => item.id === id).acknowledgedAt, at);
  for (const actor of [g.actorFor(g.role(15)), g.actorFor(g.role(17)), g.outsider]) assert.equal(g.view(actor).current.skills.find(item => item.id === id).acknowledgedAt, undefined);
  assert.equal(g.skill(id).status, 'pending', 'fox receipt acknowledgement preserves its review state');
});

test('notified pregame execution can be approved before play, but must complete before finishing', () => {
  const g = fixture();
  const target = g.role(10), id = g.request(16, { targetId: target.id });
  g.reject(g.actorFor(g.role(16)), 'notify_skill', { requestId: id }, 403);
  g.reject(g.outsider, 'notify_skill', { requestId: id }, 403);
  g.reject(g.judge, 'notify_skill', { requestId: id, requireEvidence: 'yes' }, 400);
  g.action(g.judge, 'notify_skill', { requestId: id });
  assert.equal(g.skill(id).collaboration.requireEvidence, false);
  assert.match(g.skill(id).collaboration.prompt, /两次黑暗之赐/);
  assert.ok(g.skill(id).acknowledgedAt);
  g.action(g.judge, 'resolve_skill', { requestId: id, approved: true });
  g.action(g.judge, 'start_game');
  g.rankings();
  g.reject(g.judge, 'finish_game', {}, 409);
  g.reject(g.actorFor(g.role(16)), 'complete_skill_collaboration', { requestId: id }, 403);
  g.reject(g.outsider, 'complete_skill_collaboration', { requestId: id, playerId: target.id }, 403);
  g.reject(g.actorFor(target), 'complete_skill_collaboration', { requestId: id, playerId: g.role(17).id }, 403);
  g.action(g.actorFor(target), 'complete_skill_collaboration', { requestId: id });
  const at = g.skill(id).collaboration.completedAt;
  g.action(g.helper, 'complete_skill_collaboration', { requestId: id, playerId: target.id });
  assert.equal(g.skill(id).collaboration.completedAt, at);
  assert.equal(g.skill(id).collaboration.completions.length, 1);
  g.reject(g.judge, 'notify_skill', { requestId: id }, 409);
  g.action(g.judge, 'finish_game');
  g.action(g.judge, 'prepare_settlement');
  g.action(g.judge, 'confirm_settlement');
  assert.equal(g.room.rounds[0].skills.find(item => item.id === id).collaboration.completedAt, at);
});

test('postgame and settlement gates also require notified execution completion', () => {
  const g = fixture(undefined, [15, 10, 17, 9, 8, 11, 16, 13]);
  const participants = [g.role(15), g.role(10), g.role(9)];
  const first = g.request(17, { targetIds: participants.map(player => player.id) });
  const second = g.request(16, { targetId: g.role(17).id });
  for (const id of [first, second]) g.action(g.judge, 'resolve_skill', { requestId: id, approved: true });
  g.action(g.judge, 'start_game');
  g.rankings(); g.action(g.judge, 'finish_game');
  g.action(g.judge, 'notify_skill', { requestId: first });
  g.reject(g.judge, 'prepare_settlement', {}, 409);
  for (const target of participants) g.action(g.helper, 'complete_skill_collaboration', { requestId: first, playerId: target.id });
  g.action(g.judge, 'prepare_settlement');
  g.action(g.helper, 'notify_skill', { requestId: second });
  g.reject(g.judge, 'confirm_settlement', {}, 409);
  g.action(g.actorFor(g.role(17)), 'complete_skill_collaboration', { requestId: second });
  g.action(g.judge, 'confirm_settlement');
});

test('multi-player collaboration has per-person completion and isolated identity projection', () => {
  const g = fixture();
  const targets = [g.role(15), g.role(10), g.role(9)];
  const id = g.request(17, { targetIds: targets.map(player => player.id) });
  g.action(g.judge, 'notify_skill', { requestId: id });
  g.action(g.actorFor(targets[0]), 'complete_skill_collaboration', { requestId: id });
  assert.equal(g.skill(id).collaboration.completedAt, null);
  for (const [index, target] of targets.entries()) {
    const result = g.view(g.actorFor(target)).current.skills.find(item => item.id === id);
    assert.equal(result.visibility, 'collaboration');
    assert.deepEqual(result.collaboration.playerIds, [target.id]);
    assert.deepEqual(result.collaboration.completedPlayerIds, index === 0 ? [target.id] : []);
    assert.equal(Boolean(result.collaboration.completedAt), index === 0);
    assert.equal(result.summary, undefined); assert.equal(result.payload, undefined); assert.equal(result.targetIds, undefined);
    assert.equal(result.collaboration.completions, undefined);
  }
  const unrelated = g.view(g.actorFor(g.role(8))).current.skills.find(item => item.id === id);
  assert.equal(unrelated.visibility, 'status'); assert.equal(unrelated.collaboration, undefined); assert.equal(unrelated.acknowledgedAt, undefined);
  g.reject(g.judge, 'complete_skill_collaboration', { requestId: id }, 400);
  for (const target of targets.slice(1)) g.action(g.helper, 'complete_skill_collaboration', { requestId: id, playerId: target.id });
  assert.ok(g.skill(id).collaboration.completedAt);
  assert.equal(g.skill(id).collaboration.completedPlayerIds.length, 3);
});

test('judge revisions of pending notified targets replace collaboration and keep former target evidence isolated', () => {
  const g = fixture();
  const id = g.request(16, { targetId: g.role(10).id });
  g.action(g.judge, 'notify_skill', { requestId: id });
  g.action(g.judge, 'revise_skill', { requestId: id, payload: { targetId: g.role(17).id } });
  assert.equal(g.skill(id).payload.initialArmorByPlayer[g.role(17).id], 10);
  assert.equal(g.view(g.actorFor(g.role(10))).current.skills.find(item => item.id === id).collaboration, undefined);
  assert.deepEqual(g.skill(id).collaboration.playerIds, [g.role(17).id]);
  assert.deepEqual(g.skill(id).collaboration.completedPlayerIds, []);
  assert.deepEqual(g.skill(id).collaboration.acknowledgedPlayerIds, []);
  g.reject(g.judge, 'notify_skill', { requestId: id }, 409);
  g.action(g.judge, 'resolve_skill', { requestId: id, approved: false });
  g.reject(g.judge, 'complete_skill_collaboration', { requestId: id }, 409);
  g.reject(g.judge, 'notify_skill', { requestId: id }, 409);
  assert.equal(g.view(g.actorFor(g.role(10))).current.skills.find(item => item.id === id).collaboration, undefined);
  g.action(g.judge, 'start_game'); g.rankings(); g.action(g.judge, 'finish_game');
});

test('unresolved fox/viper targets and automatic God scoring cannot be notified while global rabbit declarations can', () => {
  const g = fixture(undefined, undefined, 5);
  const poison = g.request(13, { gameRound: 10, targetRank: 3 });
  g.reject(g.judge, 'notify_skill', { requestId: poison }, 409);
  g.action(g.judge, 'resolve_skill', { requestId: poison, approved: true });
  g.reject(g.judge, 'request_god_skill', { payload: {} }, 409);
  g.action(g.judge, 'start_game');
  for (const passive of g.room.current.skills.filter(item => item.automatic && item.roleId !== 15)) g.reject(g.judge, 'notify_skill', { requestId: passive.id }, 409);
  const fox = g.request(10, { effectiveRound: 4 });
  // A charm notifies only its actual opponent, once that pairing is registered.
  g.reject(g.judge, 'notify_skill', { requestId: fox }, 409);
  assert.equal(g.skill(fox).collaboration, undefined);
  g.action(g.judge, 'revise_skill', { requestId: fox, payload: { targetId: g.role(15).id } });
  g.action(g.judge, 'notify_skill', { requestId: fox });
  assert.deepEqual(g.skill(fox).collaboration.playerIds, [g.role(15).id]);
  const rabbit = g.request(9, { effectiveRound: 3 });
  g.action(g.judge, 'notify_skill', { requestId: rabbit });
  assert.equal(g.skill(rabbit).collaboration.playerIds.length, 7);
  g.action(g.judge, 'revise_skill', { requestId: rabbit, payload: { effectiveRound: 4, gameRound: 3 } });
  assert.deepEqual(g.skill(rabbit).collaboration.completedPlayerIds, [], 'revised timing requires a fresh completion');
  assert.match(g.skill(rabbit).collaboration.prompt, /第 4 回合/);
  g.action(g.judge, 'resolve_skill', { requestId: rabbit, approved: true });
  assert.match(g.skill(rabbit).collaboration.prompt, /全场（包含自己）升级酒馆/);
  g.action(g.judge, 'confirm_viper_target', { requestId: poison, payload: { targetId: g.role(15).id } });
  g.action(g.judge, 'notify_skill', { requestId: poison });
  g.action(g.actorFor(g.role(15)), 'acknowledge_skill_collaboration', { requestId: poison });
  g.action(g.actorFor(g.role(15)), 'complete_skill_collaboration', { requestId: poison });
  assert.ok(g.skill(poison).collaboration.completedAt);
  g.reject(g.judge, 'confirm_viper_target', { requestId: poison, payload: { targetId: g.role(10).id } }, 409);
  g.action(g.judge, 'revise_skill', { requestId: poison, payload: { hits: [{ gameRound: 10, targetRank: 3, targetId: g.role(10).id }] } });
  if (!g.skill(poison).collaboration) g.action(g.judge, 'notify_skill', { requestId: poison });
  assert.deepEqual(g.skill(poison).collaboration.playerIds, [g.role(10).id]);
  assert.equal(g.view(g.actorFor(g.role(15))).current.skills.find(item => item.id === poison).collaboration, undefined, 'former poison target no longer receives the collaboration');
  assert.deepEqual(g.skill(poison).collaboration.completedPlayerIds, []);
  assert.deepEqual(g.skill(poison).collaboration.acknowledgedPlayerIds, []);
  assert.equal(g.skill(poison).collaboration.completedAt, null);
});

test('no-target non-passive collaboration defaults to its actual skill subject and stays intact after restore', () => {
  const g = fixture(undefined, [15, 10, 17, 9, 8, 11, 20, 22]);
  const id = g.request(22, { gameRounds: [6, 8, 10], tribes: ['龙'] });
  g.action(g.judge, 'notify_skill', { requestId: id });
  assert.deepEqual(g.skill(id).collaboration.playerIds, [g.role(22).id]);
  const restored = new TournamentEngine(g.engine.serialize(), { godWorkflowVersion: 1, draftWorkflowVersion: 2, autoConfirmScoreSkills: false });
  let room = restored.getPrivateRoom(g.room.id);
  const snapshot = structuredClone(room.current.skills.find(item => item.id === id).collaboration);
  room = restored.action(room.id, g.actorFor(g.role(22)).token, { type: 'complete_skill_collaboration', requestId: id, revision: room.revision });
  assert.equal(room.current.skills.find(item => item.id === id).collaboration.notifiedAt, snapshot.notifiedAt);
  assert.ok(room.current.skills.find(item => item.id === id).collaboration.completedAt);
});

test('God target notices expose the execution instruction without the borrowed animal or unbound subject', () => {
  const g = fixture(undefined, [15, 17, 9, 8, 11, 20, 13, 21], 10);
  const target = g.role(15), actor = g.actorFor(target);
  g.reject(g.judge, 'request_god_skill', { payload: { targetId: target.id, effectiveRound: 9 } }, 409);
  g.action(g.judge, 'start_game');
  g.action(g.judge, 'bind_god', { gameRound: 8, playerId: g.role(21).id });
  g.action(g.judge, 'request_god_skill', { payload: { targetId: target.id, effectiveRound: 9, gameRound: 8 } });
  const id = g.room.current.skills.at(-1).id;
  assert.equal(g.skill(id).collaboration, undefined, 'a pending God declaration does not yet notify its participant');
  assert.equal(g.view(actor).current.skills.find(item => item.id === id).visibility, 'status');
  g.action(g.judge, 'resolve_skill', { requestId: id, approved: true });
  const targetView = g.view(actor).current.skills.find(item => item.id === id);
  assert.equal(targetView.visibility, 'collaboration'); assert.equal(targetView.roleId, GOD_ROLE_ID); assert.equal(targetView.playerId, undefined);
  assert.equal(targetView.payload, undefined); assert.equal(targetView.targetIds, undefined); assert.equal(targetView.summary, undefined);
  assert.match(targetView.collaboration.prompt, /6 个随从/); assert.deepEqual(targetView.collaboration.playerIds, [target.id]);
  assert.match(targetView.collaboration.prompt, /第 9 回合/);
  assert.equal(targetView.collaboration.mode, 'acknowledgement');
  assert.ok(targetView.collaboration.prompt.includes(g.role(21).name));
  assert.doesNotMatch(targetView.collaboration.prompt, /待裁判告知的共生者/);
  for (const other of g.actors.filter(item => item !== actor)) {
    const view = g.view(other).current.skills.find(item => item.id === id);
    assert.equal(view.visibility, 'status'); assert.equal(view.roleId, GOD_ROLE_ID); assert.equal(view.collaboration, undefined); assert.equal(view.acknowledgedAt, undefined);
  }
  g.action(actor, 'acknowledge_skill_collaboration', { requestId: id });
  assert.ok(g.skill(id).collaboration.completedAt);
  assert.equal(g.skill(id).playerId, g.role(21).id);
});

test('parrot copied active ability uses its effective execution instruction and its own notified target', () => {
  const g = fixture(undefined, [15, 10, 17, 9, 8, 11, 20, 7]);
  const copy = g.request(7, { mode: 'copy', targetId: g.role(10).id });
  g.action(g.judge, 'resolve_skill', { requestId: copy, approved: true });
  g.action(g.judge, 'start_game');
  const id = g.request(7, { mode: 'use', targetId: g.role(15).id, effectiveRound: 4 });
  g.action(g.judge, 'notify_skill', { requestId: id });
  const targetView = g.view(g.actorFor(g.role(15))).current.skills.find(item => item.id === id);
  assert.match(targetView.collaboration.prompt, /6 个随从/);
  assert.ok(targetView.collaboration.prompt.includes(g.role(7).name));
  assert.ok(!targetView.collaboration.prompt.includes(g.role(10).name));
  assert.deepEqual(targetView.collaboration.playerIds, [g.role(15).id]);
  const copiedFrom = g.view(g.actorFor(g.role(10))).current.skills.find(item => item.id === id);
  assert.equal(copiedFrom.visibility, 'status'); assert.equal(copiedFrom.collaboration, undefined);
  g.action(g.judge, 'resolve_skill', { requestId: id, approved: true });
  g.action(g.actorFor(g.role(15)), 'complete_skill_collaboration', { requestId: id });
  assert.ok(g.skill(id).collaboration.completedAt);
});

async function httpHarness(t, executionWorkflowVersion = 1) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-collaboration-'));
  let server, base;
  const controllers = [];
  async function start() {
    server = await createServer({ authEnabled: false, dataFile: join(directory, 'rooms.json'), persistenceMode: 'legacy', presenceGraceMs: 1000000, engineOptions: { godWorkflowVersion: 1, draftWorkflowVersion: 2, autoConfirmScoreSkills: false, executionWorkflowVersion } });
    server.listen(0, '127.0.0.1'); await once(server, 'listening'); base = `http://127.0.0.1:${server.address().port}`;
  }
  async function stop() { for (const controller of controllers) controller.abort(); server.closeEventStreams(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  await start();
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  const g = fixture(server.tournamentEngine);
  prepareHttpBattleTags(server.tournamentEngine, [g.judge, g.helper, g.outsider, ...g.actors]);
  Object.assign(g.room, server.tournamentEngine.getRoom(g.room.id));
  let revision = g.room.revision;
  async function api(path, actor, body, status = 200) {
    const response = await fetch(`${base}${path}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${actor.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const value = await response.json(); assert.equal(response.status, status, JSON.stringify(value));
    if (value.room) revision = value.room.revision;
    return value;
  }
  const action = (actor, type, payload = {}, status = 200) => api(`/api/rooms/${g.room.id}/actions`, actor, { type, ...payload, revision }, status);
  const read = async actor => (await api(`/api/rooms/${g.room.id}`, actor)).room;
  async function upload(actor, requestId, status = 201) {
    const response = await fetch(`${base}/api/rooms/${g.room.id}/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${actor.token}`, 'Content-Type': 'image/png', 'X-Skill-Request': requestId, 'X-File-Name': encodeURIComponent('协作截图.png') }, body: PNG });
    const value = await response.json(); assert.equal(response.status, status, JSON.stringify(value)); return value.attachment;
  }
  async function events(actor) {
    const controller = new AbortController(); controllers.push(controller);
    const response = await fetch(`${base}/api/rooms/${g.room.id}/events?token=${encodeURIComponent(actor.token)}`, { signal: controller.signal });
    const reader = response.body.getReader(), decoder = new TextDecoder(); let pending = '';
    return { async roomAt(minRevision = 0) {
      const timeout = setTimeout(() => controller.abort(), 4000);
      try {
        while (true) {
          const split = pending.indexOf('\n\n');
          if (split >= 0) {
            const event = pending.slice(0, split); pending = pending.slice(split + 2);
            const data = event.split('\n').find(line => line.startsWith('data: '));
            if (data) { const room = JSON.parse(data.slice(6)).room; if (room?.revision >= minRevision) return room; }
          } else { const next = await reader.read(); assert.equal(next.done, false); pending += decoder.decode(next.value, { stream: true }); }
        }
      } finally { clearTimeout(timeout); }
    } };
  }
  return { g, action, read, upload, events, get revision() { return revision; }, get base() { return base; }, async restart() { await stop(); await start(); } };
}

test('HTTP/SSE receipt and manual notices only reveal instructions to actual recipients', async t => {
  const h = await httpHarness(t), g = h.g;
  await h.action(g.judge, 'start_game');
  const owner = g.actorFor(g.role(10)), target = g.actorFor(g.role(15)), unrelated = g.actorFor(g.role(8));
  const response = await h.action(owner, 'request_skill', { payload: { targetId: g.role(15).id, effectiveRound: 4 } });
  const id = response.room.current.skills.at(-1).id;
  const ownerStream = await h.events(owner), targetStream = await h.events(target), otherStream = await h.events(unrelated);
  await h.action(g.judge, 'acknowledge_skill', { requestId: id });
  const received = (await ownerStream.roomAt(h.revision)).current.skills.find(item => item.id === id);
  assert.ok(received.acknowledgedAt); assert.equal(received.status, 'pending');
  await h.action(g.helper, 'notify_skill', { requestId: id });
  const targetView = (await targetStream.roomAt(h.revision)).current.skills.find(item => item.id === id);
  assert.equal(targetView.visibility, 'collaboration'); assert.match(targetView.collaboration.prompt, /6 个随从/);
  const publicView = (await otherStream.roomAt(h.revision)).current.skills.find(item => item.id === id);
  assert.equal(publicView.visibility, 'status'); assert.equal(publicView.collaboration, undefined); assert.equal(publicView.acknowledgedAt, undefined);
  await h.action(unrelated, 'complete_skill_collaboration', { requestId: id }, 403);
  await h.action(g.outsider, 'notify_skill', { requestId: id }, 403);
  await h.action(target, 'complete_skill_collaboration', { requestId: id });
  assert.ok((await ownerStream.roomAt(h.revision)).current.skills.find(item => item.id === id).collaboration.completedAt);
});

test('screenshot collaboration permits approval first, valid self evidence and judge substitute evidence, including restart', async t => {
  const h = await httpHarness(t), g = h.g;
  const targets = [g.role(15), g.role(10), g.role(9)], owner = g.actorFor(g.role(17));
  const response = await h.action(owner, 'request_skill', { payload: { targetIds: targets.map(player => player.id) } });
  const id = response.room.current.skills.at(-1).id;
  await h.upload(g.actorFor(targets[0]), id, 403);
  await h.action(g.judge, 'notify_skill', { requestId: id, requireEvidence: true });
  await h.action(g.judge, 'resolve_skill', { requestId: id, approved: true });
  await h.action(g.actorFor(targets[0]), 'complete_skill_collaboration', { requestId: id }, 409);
  const selfImage = await h.upload(g.actorFor(targets[0]), id);
  const otherImage = await h.upload(g.actorFor(targets[1]), id);
  const judgeImage = await h.upload(g.helper, id);
  await h.action(g.actorFor(targets[0]), 'reply_skill', { requestId: id, attachments: [otherImage.id] }, 403);
  await h.action(g.actorFor(targets[0]), 'reply_skill', { requestId: id, attachments: ['invalid'] }, 400);
  await h.action(g.actorFor(targets[0]), 'reply_skill', { requestId: id, attachments: [selfImage.id] });
  await h.action(g.actorFor(targets[0]), 'complete_skill_collaboration', { requestId: id });
  await h.action(g.actorFor(targets[1]), 'reply_skill', { requestId: id, attachments: [otherImage.id], evidenceForIds: [targets[2].id] }, 403);
  await h.action(g.helper, 'reply_skill', { requestId: id, attachments: [judgeImage.id], evidenceForIds: [g.role(8).id] }, 400);
  await h.action(g.helper, 'reply_skill', { requestId: id, attachments: [judgeImage.id], evidenceForIds: [targets[1].id, targets[2].id] });
  const secondView = (await h.read(g.actorFor(targets[1]))).current.skills.find(item => item.id === id);
  assert.equal(secondView.evidenceSubmitted, true); assert.deepEqual(secondView.replies, []); assert.deepEqual(secondView.collaboration.playerIds, [targets[1].id]);
  const imageResponse = await fetch(`${h.base}${judgeImage.url.replace(g.helper.token, g.actorFor(targets[1]).token)}`);
  assert.equal(imageResponse.status, 403, 'substitute proof acknowledged without revealing judge screenshots to targets');
  await h.restart();
  const restored = (await h.read(g.judge)).current.skills.find(item => item.id === id);
  assert.deepEqual(restored.collaboration.completedPlayerIds, [targets[0].id]);
  await h.action(g.helper, 'complete_skill_collaboration', { requestId: id, playerId: targets[1].id });
  await h.action(g.actorFor(targets[2]), 'complete_skill_collaboration', { requestId: id });
  const completed = (await h.read(owner)).current.skills.find(item => item.id === id);
  assert.ok(completed.collaboration.completedAt); assert.equal(completed.collaboration.completedPlayerIds.length, 3);
  await h.action(g.judge, 'notify_skill', { requestId: id, requireEvidence: false }, 409);
  assert.equal((await h.read(g.judge)).current.skills.find(item => item.id === id).collaboration.completedPlayerIds.length, 3);
});

test('settlement reveals scoring choices but keeps notified completion details isolated', () => {
  const g = fixture();
  const targets = [g.role(15), g.role(10), g.role(9)], id = g.request(17, { targetIds: targets.map(player => player.id) });
  g.action(g.judge, 'notify_skill', { requestId: id });
  g.action(g.judge, 'resolve_skill', { requestId: id, approved: true });
  for (const target of targets) g.action(g.actorFor(target), 'complete_skill_collaboration', { requestId: id });
  g.action(g.judge, 'start_game'); g.rankings(); g.action(g.judge, 'finish_game'); g.action(g.judge, 'prepare_settlement');
  const unrelated = g.view(g.actorFor(g.role(8))).current.skills.find(item => item.id === id);
  assert.deepEqual(unrelated.payload.targetIds, targets.map(player => player.id));
  assert.equal(unrelated.collaboration, undefined); assert.equal(unrelated.acknowledgedAt, undefined);
  const targetView = g.view(g.actorFor(targets[0])).current.skills.find(item => item.id === id);
  assert.deepEqual(targetView.collaboration.playerIds, [targets[0].id]); assert.equal(targetView.collaboration.completions, undefined);
  g.action(g.judge, 'confirm_settlement');
  const history = g.view(g.actorFor(g.role(8))).rounds[0].skills.find(item => item.id === id);
  assert.equal(history.collaboration, undefined); assert.equal(history.acknowledgedAt, undefined);
  const ownHistory = g.view(g.actorFor(targets[0])).rounds[0].skills.find(item => item.id === id);
  assert.deepEqual(ownHistory.collaboration.playerIds, [targets[0].id]);
  assert.deepEqual(ownHistory.collaboration.completedPlayerIds, [targets[0].id]);
});

test('a notified player may acknowledge the alert idempotently, but neither the applicant nor judges may silence it for them', () => {
  const g = fixture(new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2 }));
  g.action(g.judge, 'start_game');
  const target = g.role(15), actor = g.actorFor(target), id = g.request(10, { targetId: target.id, effectiveRound: 4 });
  g.reject(actor, 'acknowledge_skill_collaboration', { requestId: id }, 403);
  g.action(g.judge, 'notify_skill', { requestId: id });
  for (const other of [g.actorFor(g.role(10)), g.actorFor(g.role(8)), g.judge, g.helper, g.outsider]) g.reject(other, 'acknowledge_skill_collaboration', { requestId: id }, 403);
  g.reject(actor, 'acknowledge_skill_collaboration', { requestId: id, playerId: g.role(8).id }, 403);
  g.action(actor, 'acknowledge_skill_collaboration', { requestId: id });
  const collaboration = structuredClone(g.skill(id).collaboration);
  assert.deepEqual(collaboration.acknowledgedPlayerIds, [target.id]); assert.ok(collaboration.acknowledgements[0].acknowledgedAt);
  assert.deepEqual(collaboration.completedPlayerIds, []); assert.equal(collaboration.completedAt, null);
  assert.equal(g.skill(id).status, 'pending');
  g.action(actor, 'acknowledge_skill_collaboration', { requestId: id });
  assert.deepEqual(g.skill(id).collaboration, collaboration);
  g.action(g.judge, 'resolve_skill', { requestId: id, approved: true }); g.rankings();
  g.reject(g.judge, 'finish_game', {}, 409);
  g.action(actor, 'complete_skill_collaboration', { requestId: id });
  g.reject(actor, 'acknowledge_skill_collaboration', { requestId: id }, 409);
  g.action(g.judge, 'finish_game');
});

test('multiple notified participants each have private acknowledgement progress while source and judges see the complete audit', () => {
  const g = fixture(), targets = [g.role(15), g.role(10), g.role(9)], id = g.request(17, { targetIds: targets.map(player => player.id) });
  g.action(g.judge, 'notify_skill', { requestId: id });
  g.action(g.actorFor(targets[0]), 'acknowledge_skill_collaboration', { requestId: id });
  for (const [index, target] of targets.entries()) {
    const collaboration = g.view(g.actorFor(target)).current.skills.find(item => item.id === id).collaboration;
    assert.deepEqual(collaboration.acknowledgedPlayerIds, index === 0 ? [target.id] : []);
    assert.equal(Boolean(collaboration.acknowledgedAt), index === 0); assert.equal(collaboration.acknowledged, index === 0);
    assert.equal(collaboration.acknowledgements, undefined); assert.deepEqual(collaboration.playerIds, [target.id]);
    assert.deepEqual(collaboration.completedPlayerIds, []); assert.equal(collaboration.completedAt, null);
  }
  for (const actor of [g.actorFor(g.role(17)), g.judge, g.helper]) assert.deepEqual(g.view(actor).current.skills.find(item => item.id === id).collaboration.acknowledgedPlayerIds, [targets[0].id]);
  const unrelated = g.view(g.actorFor(g.role(8))).current.skills.find(item => item.id === id);
  assert.equal(unrelated.collaboration, undefined); assert.equal(unrelated.acknowledgedAt, undefined);
  g.action(g.actorFor(targets[1]), 'acknowledge_skill_collaboration', { requestId: id });
  assert.deepEqual(g.view(g.actorFor(targets[0])).current.skills.find(item => item.id === id).collaboration.acknowledgedPlayerIds, [targets[0].id]);
  assert.deepEqual(g.skill(id).collaboration.acknowledgedPlayerIds, [targets[0].id, targets[1].id]);
});

test('old notifications restore as unacknowledged, persist individual alert acknowledgement, and do not reopen rejected alerts', () => {
  const g = fixture(); g.action(g.judge, 'start_game');
  const target = g.role(15), actor = g.actorFor(target), id = g.request(10, { targetId: target.id, effectiveRound: 4 });
  g.action(g.judge, 'notify_skill', { requestId: id });
  const saved = g.engine.serialize(), request = saved.rooms[g.room.id].current.skills.find(item => item.id === id);
  delete request.collaboration.acknowledgedPlayerIds; delete request.collaboration.acknowledgements;
  const engine = new TournamentEngine(saved, { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  let room = engine.getPrivateRoom(g.room.id);
  const before = projectRoom(room, roomViewer(engine, room, actor)).current.skills.find(item => item.id === id).collaboration;
  assert.deepEqual(before.acknowledgedPlayerIds, []); assert.equal(before.acknowledgedAt, null);
  room = engine.action(room.id, actor.token, { type: 'acknowledge_skill_collaboration', requestId: id, revision: room.revision });
  const acknowledgedAt = room.current.skills.find(item => item.id === id).collaboration.acknowledgements[0].acknowledgedAt;
  const restored = new TournamentEngine(engine.serialize(), { godWorkflowVersion: 1, draftWorkflowVersion: 2 }); room = restored.getPrivateRoom(room.id);
  assert.equal(projectRoom(room, roomViewer(restored, room, actor)).current.skills.find(item => item.id === id).collaboration.acknowledgedAt, acknowledgedAt);
  room = restored.action(room.id, g.judge.token, { type: 'resolve_skill', requestId: id, approved: false, revision: room.revision });
  assert.throws(() => restored.action(room.id, actor.token, { type: 'acknowledge_skill_collaboration', requestId: id, revision: room.revision }), error => error.status === 409);
});

test('HTTP/SSE alert acknowledgement immediately reaches source and target, stays private, and cannot satisfy screenshot completion', async t => {
  const h = await httpHarness(t), g = h.g, owner = g.actorFor(g.role(10)), target = g.actorFor(g.role(15)), unrelated = g.actorFor(g.role(8));
  await h.action(g.judge, 'start_game');
  const response = await h.action(owner, 'request_skill', { payload: { targetId: g.role(15).id, effectiveRound: 4 } });
  const id = response.room.current.skills.at(-1).id;
  await h.action(g.helper, 'notify_skill', { requestId: id, requireEvidence: true });
  const sourceStream = await h.events(owner), targetStream = await h.events(target), unrelatedStream = await h.events(unrelated);
  await h.action(g.judge, 'acknowledge_skill_collaboration', { requestId: id }, 403);
  await h.action(unrelated, 'acknowledge_skill_collaboration', { requestId: id }, 403);
  await h.action(target, 'acknowledge_skill_collaboration', { requestId: id });
  const own = (await targetStream.roomAt(h.revision)).current.skills.find(item => item.id === id);
  assert.ok(own.collaboration.acknowledgedAt); assert.equal(own.collaboration.acknowledged, true);
  assert.equal(own.evidenceSubmitted, false); assert.equal(own.collaboration.completedAt, null);
  const source = (await sourceStream.roomAt(h.revision)).current.skills.find(item => item.id === id);
  assert.deepEqual(source.collaboration.acknowledgedPlayerIds, [g.role(15).id]);
  const other = (await unrelatedStream.roomAt(h.revision)).current.skills.find(item => item.id === id);
  assert.equal(other.collaboration, undefined); assert.equal(other.acknowledgedAt, undefined);
  await h.action(target, 'complete_skill_collaboration', { requestId: id }, 409);
  await h.action(g.judge, 'resolve_skill', { requestId: id, approved: true });
  for (const [index, player] of g.room.players.entries()) await h.action(g.judge, 'rank', { rank: index + 1, playerId: player.id });
  await h.action(g.judge, 'finish_game', {}, 409);
  const screenshot = await h.upload(target, id);
  await h.action(target, 'reply_skill', { requestId: id, attachments: [screenshot.id] });
  const withEvidence = (await h.read(target)).current.skills.find(item => item.id === id);
  assert.equal(withEvidence.evidenceSubmitted, true); assert.equal(withEvidence.collaboration.completedAt, null, 'uploading is not automatic execution completion');
  await h.action(target, 'complete_skill_collaboration', { requestId: id });
  await h.action(g.judge, 'finish_game');
});

test('rabbit global upgrade requirement accepts per-player inability screenshots for judge verification', async t => {
  const h = await httpHarness(t, 2), g = h.g;
  await h.action(g.judge, 'start_game');
  const owner = g.actorFor(g.role(9));
  const response = await h.action(owner, 'request_skill', { payload: { effectiveRound: 3 } });
  const id = response.room.current.skills.at(-1).id;
  await h.action(g.judge, 'notify_skill', { requestId: id });
  await h.action(g.judge, 'resolve_skill', { requestId: id, approved: true });
  await h.action(g.actorFor(g.role(15)), 'acknowledge_skill_collaboration', { requestId: id }, 409);
  setTrustedTavernRound(g.engine, g.room.id, 2);
  const rabbit = (await h.read(g.judge)).current.skills.find(item => item.id === id);
  assert.equal(rabbit.collaboration.playerIds.length, 7, '熊受到巨型免疫，不在兔子的通知范围内');
  for (const playerId of rabbit.collaboration.playerIds) {
    const player = g.room.players.find(item => item.id === playerId);
    await h.action(g.actorFor(player), 'acknowledge_skill_collaboration', { requestId: id });
  }
  const target = g.role(15), targetActor = g.actorFor(target), proof = await h.upload(targetActor, id);
  await h.action(targetActor, 'reply_skill', { requestId: id, note: '本回合金币不足，无法升本。', attachments: [proof.id] });
  await h.action(g.judge, 'complete_skill_collaboration', { requestId: id, playerId: target.id, cannotUpgrade: true });
  const verified = (await h.read(g.judge)).current.skills.find(item => item.id === id);
  assert.deepEqual(verified.collaboration.verifiedCannotUpgradePlayerIds, [target.id]);
  assert.equal(verified.collaboration.completedPlayerIds.includes(target.id), true);
  const applicant = g.role(9), ownProof = await h.upload(owner, id);
  await h.action(owner, 'reply_skill', { requestId: id, note: '发动者本人也无法升本。', attachments: [ownProof.id] });
  await h.action(g.judge, 'complete_skill_collaboration', { requestId: id, playerId: applicant.id, cannotUpgrade: true });
  const ownVerified = (await h.read(g.judge)).current.skills.find(item => item.id === id);
  assert.deepEqual(ownVerified.collaboration.verifiedCannotUpgradePlayerIds, [target.id, applicant.id]);
  assert.equal(ownVerified.collaboration.completedPlayerIds.includes(applicant.id), true, 'automatic applicant receipt still permits its screenshot exception to be reviewed');
});
