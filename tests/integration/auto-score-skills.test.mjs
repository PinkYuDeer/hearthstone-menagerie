import { ANIMAL_ROLE_COUNT } from '../../lib/skills.mjs';
import { hawkArmorAction } from '../helpers/hawk-armor-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { roleForSkill } from '../../lib/skills.mjs';
import { projectRoom, roomViewer } from '../../lib/visibility.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';
import { prepareHttpBattleTags } from '../helpers/http-battletag-fixture.mjs';
import { prepareEntryNotices, completeEntryNotices } from '../helpers/integration-entry-notices.mjs';

function game(roles, borrowedRole, { legacy = false, engineOverride } = {}) {
  const engine = engineOverride ?? new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2, autoConfirmScoreSkills: !legacy });
  const judge = engine.createSession({ name: '自动结算裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `自动选手${index + 1}`, role: 'player' }));
  if (engineOverride) prepareHttpBattleTags(engine, [judge, ...actors]);
  let room = engine.createRoom(judge.token, { title: '自动结算确认', plannedRounds: 1 });
  const rawAction = (actor, type, payload = {}) => (room = engine.action(room.id, actor.token, hawkArmorAction(room, actor, { type, ...payload, revision: room.revision })));
  const entryGame = { judge, actors, action: rawAction, get room() { return room; } };
  const action = (actor, type, payload = {}) => {
    if (type === 'start_game') prepareEntryNotices(entryGame);
    const value = rawAction(actor, type, payload);
    if (type === 'start_game') completeEntryNotices(entryGame);
    return value;
  };
  const reject = (actor, type, payload, status) => {
    const before = engine.serialize();
    assert.throws(() => action(actor, type, payload), error => error.status === status);
    assert.deepEqual(engine.serialize(), before);
  };
  for (const [index, actor] of actors.entries()) action(actor, 'join', { seat: index + 1 });
  action(judge, 'begin_ban');
  const all = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1);
  const banned = all.filter(role => !roles.includes(role) && role !== borrowedRole).slice(0, 8);
  for (const [index, actor] of actors.entries()) action(actor, 'ban', { roles: [banned[index]] });
  const available = all.filter(role => role !== 1 && role !== 14 && !banned.includes(role));
  const spare = available.filter(role => !roles.includes(role));
  const drawRoles = roles.map(role => available.includes(role) ? role : spare.shift());
  const desired = [...drawRoles, ...available.filter(role => !drawRoles.includes(role))];
  const stream = [8, 7, 6, 5, 4, 3, 2].map(max => max - 1);
  for (let index = available.length - 1; index > 0; index--) {
    const next = available.indexOf(desired[index]); stream.push(next);
    [available[index], available[next]] = [available[next], available[index]];
  }
  engine.randomInt = () => stream.shift();
  action(judge, 'advance');
  assert.deepEqual(room.players.map(player => room.current.picks[player.id]), drawRoles);
  // Lion/monkey declarations are historical/later-game skill fixtures. They
  // are installed explicitly; the real first-game draw above must exclude them.
  if (roles.some(role => !available.includes(role))) {
    engine.getPrivateRoom(room.id).current.picks = Object.fromEntries(room.players.map((player, index) => [player.id, roles[index]]));
  }
  action(judge, 'advance');
  if (borrowedRole) action(judge, 'choose_god_role', { roleId: borrowedRole });
  return { engine, judge, actors, action, reject, get room() { return room; }, get ids() { return room.players.map(player => player.id); }, request(index, payload) { action(actors[index], 'request_skill', { payload }); return room.current.skills.at(-1); } };
}

function payloadFor(role, ids) {
  if ([3, 4, 6, 12, 19, 18].includes(role)) return { targetId: ids[1] };
  if (role === 13) return { gameRound: 10, targetRank: 3 };
  if (role === 14) return { winnerId: ids[1], lastId: ids[2] };
  if (role === 17) return { targetIds: ids.slice(1, 4) };
  return {};
}

for (const role of [3, 4, 6, 12, 13, 14, 19]) test(`native scoring animal ${role} confirms immediately using validated data and a private automatic audit`, () => {
  const roles = [role, ...[15, 10, 17, 9, 8, 11, 20, 13, 21].filter(id => id !== role).slice(0, 7)];
  const g = game(roles);
  if (role === 6) { g.action(g.judge, 'start_game'); for (const [index, id] of g.ids.entries()) g.action(g.judge, 'rank', { rank: index + 1, playerId: id }); g.action(g.judge, 'finish_game'); }
  const request = g.request(0, { ...payloadFor(role, g.ids), automatic: false, status: 'pending' });
  assert.equal(request.status, 'approved'); assert.equal(request.automatic, true); assert.equal(request.automaticReason, 'score_only'); assert.ok(request.resolvedAt);
  assert.ok(request.judgeUpdates.some(update => update.kind === 'automatic_confirmation' && update.effectiveRoleId === role));
  assert.equal(request.payload.automatic, undefined); assert.equal(request.payload.status, undefined);
  g.reject(g.judge, 'notify_skill', { requestId: request.id }, 409);
  g.reject(g.judge, 'resolve_skill', { requestId: request.id, approved: false }, 409);
  g.reject(g.judge, 'revise_skill', { requestId: request.id, payload: {} }, 409);
  const before = structuredClone(request);
  g.action(g.judge, 'resolve_skill', { requestId: request.id, approved: true });
  g.action(g.judge, 'resolve_skill', { requestId: request.id, approved: true, payload: request.payload });
  assert.deepEqual(g.room.current.skills.find(item => item.id === request.id), before);
  const privateRoom = g.engine.getPrivateRoom(g.room.id);
  const own = projectRoom(privateRoom, roomViewer(g.engine, privateRoom, g.actors[0])).current.skills.find(item => item.id === request.id);
  const other = projectRoom(privateRoom, roomViewer(g.engine, privateRoom, g.actors[3])).current.skills.find(item => item.id === request.id);
  assert.equal(own.automaticReason, 'score_only'); assert.deepEqual(own.payload, request.payload);
  assert.equal(other.automaticReason, undefined); assert.equal(other.automatic, undefined); assert.equal(other.targetIds, undefined); assert.equal(other.payload, undefined);
});

for (const role of [1, 5, 8, 9, 10, 16, 18]) test(`execution or additional-record animal ${role} keeps judge confirmation`, () => {
  const roles = [role, ...[14, 10, 17, 9, 8, 11, 20, 13, 15].filter(id => id !== role).slice(0, 7)];
  const g = game(roles);
  if ([1, 8, 9, 10].includes(role)) g.action(g.judge, 'start_game');
  const payload = role === 1 ? { gameRound: 10 } : [8, 9].includes(role) ? { targetId: g.ids[1], effectiveRound: 3 } : [5, 10, 15, 16].includes(role) ? { targetId: g.ids[1] } : payloadFor(role, g.ids);
  if (role === 1) g.reject(g.actors[0], 'request_skill', { payload: { ...payload, automatic: true, automaticReason: 'score_only' } }, 400);
  const request = role === 15 ? g.room.current.skills.find(item => item.playerId === g.ids[0] && item.automaticReason === 'entry_execution') : g.request(0, role === 1 ? payload : { ...payload, automatic: true, automaticReason: 'score_only' });
  assert.equal(request.status, 'pending'); assert.equal(request.automatic, role === 15 ? true : undefined); assert.equal(request.automaticReason, role === 15 ? 'entry_execution' : undefined);
  if ([17, 18].includes(role)) g.reject(g.judge, 'notify_skill', { requestId: request.id }, 409);
  g.action(g.judge, 'resolve_skill', { requestId: request.id, approved: true, ...(role === 9 ? { payload: { canUpgrade: true } } : {}) });
  assert.equal(g.room.current.skills.find(item => item.id === request.id).status, 'approved');
});

// Wolf's three targets and pangolin's entry rule take effect without the judge.
for (const role of [15, 17]) test(`animal ${role} takes effect without judge approval`, () => {
  const roles = [role, ...[14, 10, 17, 9, 8, 11, 20, 13, 15].filter(id => id !== role).slice(0, 7)];
  const g = game(roles);
  const request = role === 15 ? g.room.current.skills.find(item => item.playerId === g.ids[0] && item.automaticReason === 'entry_execution')
    : g.request(0, payloadFor(role, g.ids));
  assert.equal(request.status, 'approved');
  assert.equal(role === 15 ? request.autoAccepted : request.automaticReason, role === 15 ? true : 'score_only');
});

test('elephant needs no application and derives promotion only from its actual registered rank', () => {
  const g = game([2, 10, 17, 9, 8, 11, 20, 13]); g.action(g.judge, 'start_game');
  const auto = g.room.current.skills.find(request => request.playerId === g.ids[0]);
  assert.equal(auto.status, 'approved'); assert.equal(auto.automaticReason, 'elimination_passive');
  assert.equal(auto.payload.rank, undefined);
  g.reject(g.actors[0], 'request_skill', { payload: { rank: 4 } }, 409);
  g.reject(g.judge, 'notify_skill', { requestId: auto.id }, 409);
  g.action(g.judge, 'rank', { rank: 8, playerId: g.ids[0] });
  const updated = g.room.current.skills.find(request => request.id === auto.id);
  assert.equal(updated.payload.rank, 8); assert.equal(updated.status, 'approved');
  assert.equal(g.room.current.skills.filter(request => request.playerId === g.ids[0]).length, 1);
});

test('automatic elephant first-game symbiosis still requires real elimination timing for scoring', () => {
  const g = game([2, 10, 17, 9, 8, 19, 20, 13], 11);
  g.action(g.judge, 'start_game'); g.action(g.judge, 'bind_god', { gameRound: 8, playerId: g.ids[0] });
  g.action(g.judge, 'rank', { rank: 8, playerId: g.ids[0] });
  const automatic = g.room.current.skills.find(request => request.actorType !== 'god' && request.playerId === g.ids[0]);
  assert.equal(automatic.status, 'approved'); assert.equal(automatic.payload.gameRound, undefined);
  assert.ok(g.room.current.timingMissingPlayerIds.includes(g.ids[0]));
  g.action(g.judge, 'set_elimination_round', { playerId: g.ids[0], gameRound: 10 });
  assert.equal(g.room.current.skills.find(item => item.id === automatic.id).payload.gameRound, 10);
});

test('auto-confirmed viper numbers still require judge target registration before finish and keep illegal target edits rejected', () => {
  const g = game([13, 10, 17, 9, 8, 11, 20, 15]);
  const request = g.request(0, { gameRound: 10, targetRank: 3 });
  assert.equal(request.status, 'approved'); assert.equal(request.executionStatus, 'awaiting_target');
  g.action(g.judge, 'start_game');
  for (const [index, id] of g.ids.entries()) g.action(g.judge, 'rank', { rank: index + 1, playerId: id });
  g.reject(g.judge, 'finish_game', {}, 409);
  g.reject(g.actors[0], 'confirm_viper_target', { requestId: request.id, payload: { targetId: g.ids[2] } }, 403);
  g.reject(g.judge, 'confirm_viper_target', { requestId: request.id, payload: { gameRound: 11, targetId: g.ids[2] } }, 409);
  g.action(g.judge, 'confirm_viper_target', { requestId: request.id, payload: { targetId: g.ids[2] } });
  g.action(g.judge, 'finish_game'); g.action(g.judge, 'prepare_settlement');
  assert.ok(g.room.current.skillTrace.some(entry => entry.requestId === request.id));
});

test('viper target registration accepts the giant immune rank holder and scores that hit as immune', () => {
  // 复现 10 月 8 日晚间场：八人局里 vma 是熊（巨型），毒液声明的名次正好轮到它。
  const g = game([13, 10, 17, 9, 8, 11, 20, 15]);
  const request = g.request(0, { gameRound: 10, targetRank: 3 });
  assert.equal(request.executionStatus, 'awaiting_target');
  g.action(g.judge, 'start_game');
  const bear = g.ids[5];
  assert.equal(Number(g.room.current.picks[bear]), 11);
  for (const [index, id] of g.ids.entries()) g.action(g.judge, 'rank', { rank: index + 1, playerId: id });
  g.reject(g.judge, 'finish_game', {}, 409);
  g.action(g.judge, 'confirm_viper_target', { requestId: request.id, payload: { targetId: bear } });
  const recorded = g.room.current.skills.find(item => item.id === request.id);
  assert.equal(recorded.payload.targetId, bear);
  assert.equal(recorded.executionStatus, 'confirmed');
  // 免疫不拦补录，只把这一击的 −2 归零。
  g.action(g.judge, 'finish_game'); g.action(g.judge, 'prepare_settlement');
  const trace = g.room.current.skillTrace.find(entry => entry.requestId === request.id);
  assert.equal(trace.playerId, bear);
  assert.equal(trace.immune, true);
  assert.equal(trace.delta, 0);
  assert.equal(trace.attemptedDelta, -2);
});

for (const copiedRole of [3, 4, 6, 12, 13, 14, 19, 11, 20, 21, 10, 17, 18]) test(`parrot copying ${copiedRole} uses the server classified confirmation requirement`, () => {
  const roles = [7, copiedRole, ...[15, 17, 9, 8, 11, 20, 10, 13].filter(id => id !== copiedRole).slice(0, 6)];
  const g = game(roles);
  const request = g.request(0, { mode: 'copy', targetId: g.ids[1] });
  const automatic = ![10, 18].includes(copiedRole);
  assert.equal(request.status, automatic ? 'approved' : 'pending'); assert.equal(request.automaticReason, automatic ? 'score_only' : undefined);
  g.reject(g.judge, 'notify_skill', { requestId: request.id }, 409);
  if ([11, 21, 20].includes(copiedRole)) {
    const passive = g.room.current.skills.find(item => item.playerId === g.ids[0] && item.kind === 'use');
    assert.equal(passive.automatic, true); assert.equal(passive.status, 'approved'); assert.equal(passive.payload.copiedRoleId, copiedRole);
  }
  if ([3, 4, 12, 13, 14, 19].includes(copiedRole)) {
    const use = g.request(0, { mode: 'use', ...payloadFor(copiedRole, g.ids) });
    assert.equal(use.automaticReason, 'score_only'); assert.equal(use.status, 'approved'); assert.equal(roleForSkill(g.room, use), copiedRole);
  }
});

for (const borrowedRole of [3, 4, 12, 13, 14, 19, 17, 18]) test(`God borrowing ${borrowedRole} preserves first-game timing and confirmation category`, () => {
  const g = game([15, 10, 7, 9, 8, 11, 20, 16], borrowedRole);
  g.action(g.judge, 'request_god_skill', { payload: payloadFor(borrowedRole, g.ids) });
  const request = g.room.current.skills.at(-1);
  assert.equal(request.status, borrowedRole === 18 ? 'pending' : 'approved');
  assert.equal(request.effectStartRound, 9); assert.equal(request.awaitingBinding, true); assert.equal(request.playerId, null);
  assert.equal(request.automaticReason, borrowedRole === 18 ? undefined : 'score_only');
  g.reject(g.judge, 'notify_skill', { requestId: request.id }, 409);
  if (borrowedRole === 18) g.action(g.judge, 'resolve_skill', { requestId: request.id, approved: true });
  g.action(g.judge, 'start_game'); g.action(g.judge, 'bind_god', { gameRound: 8, playerId: g.ids[7] });
  const bound = g.room.current.skills.find(item => item.id === request.id);
  assert.equal(bound.playerId, g.ids[7]); assert.equal(bound.effectStartRound, 9);
  assert.equal(bound.status, 'approved');
});

test('old pending scoring requests stay manually reviewable after restore while new declarations auto-confirm', () => {
  const g = game([19, 14, 17, 9, 8, 11, 20, 15], undefined, { legacy: true });
  const old = g.request(0, { targetId: g.ids[1] }); assert.equal(old.status, 'pending');
  const restored = new TournamentEngine(g.engine.serialize(), { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  let room = restored.getPrivateRoom(g.room.id);
  assert.equal(room.current.skills.find(item => item.id === old.id).status, 'pending');
  assert.throws(() => restored.action(room.id, g.judge.token, { type: 'notify_skill', requestId: old.id, revision: room.revision }), error => error.status === 409);
  room = restored.action(room.id, g.judge.token, { type: 'resolve_skill', requestId: old.id, approved: true, revision: room.revision });
  assert.equal(room.current.skills.find(item => item.id === old.id).automatic, undefined);
  room = restored.action(room.id, g.actors[1].token, { type: 'request_skill', payload: { winnerId: g.ids[0], lastId: g.ids[2] }, revision: room.revision });
  assert.equal(room.current.skills.at(-1).automaticReason, 'score_only');
});

test('HTTP auto-confirmation responds immediately, broadcasts safe SSE status and persists validated audit across restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-auto-score-'));
  let server, base;
  const controller = new AbortController();
  async function start() {
    server = await createServer({ authEnabled: false, dataFile: join(directory, 'rooms.json'), persistenceMode: 'legacy', presenceGraceMs: 1000000, engineOptions: { godWorkflowVersion: 1, draftWorkflowVersion: 2 } });
    server.listen(0, '127.0.0.1'); await once(server, 'listening'); base = `http://127.0.0.1:${server.address().port}`;
  }
  async function stop() { server.closeEventStreams(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  await start();
  t.after(async () => { controller.abort(); await stop(); await rm(directory, { recursive: true, force: true }); });
  const g = game([19, 14, 17, 9, 8, 11, 20, 15], undefined, { engineOverride: server.tournamentEngine });
  const sse = await fetch(`${base}/api/rooms/${g.room.id}/events?token=${g.actors[3].token}`, { signal: controller.signal });
  const reader = sse.body.getReader(), decoder = new TextDecoder(); let pending = '';
  async function roomAt(revision) {
    const timeout = setTimeout(() => controller.abort(), 4000);
    try {
      while (true) {
        const split = pending.indexOf('\n\n');
        if (split >= 0) {
          const event = pending.slice(0, split); pending = pending.slice(split + 2);
          const data = event.split('\n').find(line => line.startsWith('data: '));
          if (data) { const room = JSON.parse(data.slice(6)).room; if (room?.revision >= revision) return room; }
        } else { const next = await reader.read(); assert.equal(next.done, false); pending += decoder.decode(next.value, { stream: true }); }
      }
    } finally { clearTimeout(timeout); }
  }
  const response = await fetch(`${base}/api/rooms/${g.room.id}/actions`, { method: 'POST', headers: { Authorization: `Bearer ${g.actors[0].token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'request_skill', revision: g.room.revision, payload: { targetId: g.ids[1], automatic: false } }) });
  assert.equal(response.status, 200); const { room } = await response.json();
  const request = room.current.skills.at(-1);
  assert.equal(request.status, 'approved'); assert.equal(request.automaticReason, 'score_only');
  const publicRequest = (await roomAt(room.revision)).current.skills.find(item => item.id === request.id);
  assert.equal(publicRequest.status, 'approved'); assert.equal(publicRequest.payload, undefined); assert.equal(publicRequest.targetIds, undefined); assert.equal(publicRequest.automaticReason, undefined);
  controller.abort(); await stop(); await start();
  const restoredResponse = await fetch(`${base}/api/rooms/${g.room.id}`, { headers: { Authorization: `Bearer ${g.judge.token}` } });
  const restored = (await restoredResponse.json()).room.current.skills.find(item => item.id === request.id);
  assert.equal(restored.automaticReason, 'score_only'); assert.equal(restored.resolvedAt, request.resolvedAt); assert.deepEqual(restored.judgeUpdates, request.judgeUpdates);
});
