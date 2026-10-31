import { ANIMAL_ROLE_COUNT } from '../../lib/skills.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { calcSettlement, eliminationRoundFor } from '../../lib/skills.mjs';
import { roomViewer, projectRoom } from '../../lib/visibility.mjs';
import { createServer } from '../../server.mjs';
import { prepareHttpBattleTags } from '../helpers/http-battletag-fixture.mjs';
import { prepareEntryNotices, completeEntryNotices } from '../helpers/integration-entry-notices.mjs';

function game(engine = new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2, autoConfirmScoreSkills: false }), { roles = [17, 18, 7, 10, 15, 8, 9, 22], borrowedRole, start = true } = {}) {
  const judge = engine.createSession({ name: '击杀裁判', role: 'judge' });
  const helper = engine.createSession({ name: '辅助击杀裁判', role: 'judge' });
  const outsider = engine.createSession({ name: '未入房击杀裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `击杀选手${index + 1}`, role: 'player' }));
  let room = engine.createRoom(judge.token, { title: '选手击杀登记', plannedRounds: 1 });
  const action = (actor, type, payload = {}) => (room = engine.action(room.id, actor.token, { type, ...payload, revision: room.revision }));
  const reject = (actor, type, payload, status) => { const before = engine.serialize(); assert.throws(() => action(actor, type, payload), error => error.status === status); assert.deepEqual(engine.serialize(), before); };
  for (const [index, actor] of actors.entries()) action(actor, 'join', { seat: index + 1 });
  action(helper, 'join_judge'); action(judge, 'begin_ban');
  const all = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1), banned = all.filter(role => !roles.includes(role) && role !== borrowedRole).slice(0, 8);
  for (const [index, actor] of actors.entries()) action(actor, 'ban', { roles: [banned[index]] });
  const available = all.filter(role => role !== 1 && role !== 14 && !banned.includes(role)), desired = [...roles, ...available.filter(role => !roles.includes(role))], stream = [8, 7, 6, 5, 4, 3, 2].map(max => max - 1);
  for (let index = available.length - 1; index > 0; index--) { const next = available.indexOf(desired[index]); stream.push(next); [available[index], available[next]] = [available[next], available[index]]; }
  engine.randomInt = () => stream.shift(); action(judge, 'advance'); action(judge, 'advance');
  if (borrowedRole) action(judge, 'choose_god_role', { roleId: borrowedRole });
  const request = (index, payload) => { action(actors[index], 'request_skill', { payload }); return room.current.skills.at(-1).id; };
  const approve = id => action(judge, 'resolve_skill', { requestId: id, approved: true });
  const wolfId = roles.includes(17) ? request(roles.indexOf(17), { targetIds: room.players.slice(3, 6).map(player => player.id) }) : null;
  const spiderId = roles.includes(18) ? request(roles.indexOf(18), { targetId: room.players[3].id }) : null;
  for (const id of [wolfId, spiderId].filter(Boolean)) approve(id);
  const entryGame = { judge, actors, action, get room() { return room; } };
  prepareEntryNotices(entryGame);
  if (start) { action(judge, 'start_game'); completeEntryNotices(entryGame); }
  const ids = room.players.map(player => player.id);
  const fields = (killer = 0, victim = 3, gameRound = 5) => ({ killerId: ids[killer], victimId: ids[victim], gameRound, lethal: true });
  const report = (index, skillRequestId, data) => { action(actors[index], 'record_combat', { skillRequestId, ...data }); return room.current.combatReports.at(-1).id; };
  const rankings = () => ids.forEach((playerId, index) => action(judge, 'rank', { rank: index + 1, playerId }));
  const scores = () => {
    const ranked = { ...room, current: { ...room.current, rankings: ids } };
    return Object.fromEntries(calcSettlement(ranked).results.map(result => [result.playerId, result.skillScore]));
  };
  const view = actor => projectRoom(engine.getPrivateRoom(room.id), roomViewer(engine, engine.getPrivateRoom(room.id), actor));
  return { engine, judge, helper, outsider, actors, ids, fields, wolfId, spiderId, action, reject, report, request, approve, rankings, scores, view, get room() { return room; } };
}

test('wolf and spider applicants register pending real kills, with ownership, target and input validation', () => {
  const g = game();
  g.reject(g.actors[0], 'record_combat', { ...g.fields(), skillRequestId: 'missing' }, 409);
  g.reject(g.actors[3], 'record_combat', { ...g.fields(), skillRequestId: g.wolfId }, 403);
  g.reject(g.actors[0], 'record_combat', { ...g.fields(), skillRequestId: g.spiderId }, 403);
  g.reject(g.outsider, 'record_combat', { ...g.fields() }, 403);
  g.reject(g.actors[0], 'record_combat', { ...g.fields(0, 7), skillRequestId: g.wolfId }, 400);
  g.reject(g.actors[0], 'record_combat', { ...g.fields(2, 3), skillRequestId: g.wolfId }, 400);
  g.reject(g.actors[1], 'record_combat', { ...g.fields(2, 4), skillRequestId: g.spiderId }, 400);
  g.reject(g.actors[0], 'record_combat', { ...g.fields(), lethal: false, skillRequestId: g.wolfId }, 400);
  g.reject(g.actors[0], 'record_combat', { ...g.fields(), damage: -1, skillRequestId: g.wolfId }, 400);
  const wolf = g.report(0, g.wolfId, g.fields()), spider = g.report(1, g.spiderId, g.fields());
  assert.equal(g.room.current.combatReports.length, 2); assert.equal(g.room.current.combatEvents.length, 0);
  assert.equal(g.room.current.combatReports[0].status, 'pending'); assert.equal(g.room.current.combatReports[0].eventId, null);
  assert.equal(eliminationRoundFor(g.room, g.ids[3]), undefined);
  assert.equal(g.scores()[g.ids[0]], 0, 'unapproved wolf and spider reports do not score');
  g.reject(g.actors[0], 'record_combat', { ...g.fields(), skillRequestId: g.wolfId }, 409);
  g.reject(g.actors[0], 'resolve_combat_report', { reportId: wolf, approved: true }, 403);
  g.reject(g.outsider, 'resolve_combat_report', { reportId: spider, approved: true }, 403);
  g.reject(g.helper, 'resolve_combat_report', { reportId: wolf, approved: 'yes' }, 400);
});

test('two skills reporting the same true kill share one canonical event and avoid duplicate hunting points', () => {
  const g = game(), first = g.report(0, g.wolfId, g.fields()), second = g.report(1, g.spiderId, g.fields());
  g.action(g.helper, 'resolve_combat_report', { reportId: first, approved: true });
  g.action(g.helper, 'resolve_combat_report', { reportId: second, approved: true });
  assert.equal(g.room.current.combatEvents.length, 1);
  assert.equal(g.room.current.combatReports[0].eventId, g.room.current.combatReports[1].eventId);
  assert.deepEqual(g.room.current.combatEvents[0].reportIds, [first, second]);
  assert.equal(g.scores()[g.ids[0]], 0, 'wolf +2 and killing poisoned target -2, exactly once each');
  assert.equal(eliminationRoundFor(g.room, g.ids[3]), 5);
  g.reject(g.actors[0], 'remove_combat_report', { reportId: first }, 403);
  g.action(g.judge, 'remove_combat_report', { reportId: first });
  assert.equal(g.room.current.combatEvents.length, 1, 'the remaining skill report still owns the true kill');
  g.action(g.judge, 'remove_combat_report', { reportId: second });
  assert.equal(g.room.current.combatEvents.length, 0, 'sole report-created event removed with its last report');
});

test('judge direct assistance deduplicates reported kills and protects a separately confirmed event from report withdrawal', () => {
  const g = game(), id = g.report(0, g.wolfId, g.fields());
  g.action(g.helper, 'record_combat', g.fields());
  g.action(g.helper, 'resolve_combat_report', { reportId: id, approved: true });
  assert.equal(g.room.current.combatEvents.length, 1); assert.equal(g.room.current.combatEvents[0].directRecorded, true);
  g.action(g.judge, 'remove_combat_report', { reportId: id });
  assert.equal(g.room.current.combatEvents.length, 1); assert.equal(g.scores()[g.ids[0]], 0);
  const second = g.report(1, g.spiderId, g.fields());
  g.action(g.judge, 'resolve_combat_report', { reportId: second, approved: true });
  const eventId = g.room.current.combatEvents[0].id;
  g.action(g.judge, 'remove_combat', { eventId });
  assert.equal(g.room.current.combatEvents.length, 0);
  assert.equal(g.room.current.combatReports.find(report => report.id === second).status, 'revoked');
});

test('wolf deaths and spider self-hunts use approved actual kills, and rejected/withdrawn registrations remain audit only', () => {
  const g = game();
  const death = g.report(0, g.wolfId, g.fields(4, 0, 6));
  g.action(g.judge, 'resolve_combat_report', { reportId: death, approved: true });
  assert.equal(g.scores()[g.ids[0]], -2);
  const self = g.report(1, g.spiderId, g.fields(1, 3, 7));
  g.action(g.judge, 'resolve_combat_report', { reportId: self, approved: true });
  assert.equal(g.scores()[g.ids[1]], 1);
  const rejected = g.report(0, g.wolfId, g.fields(0, 5, 8));
  g.action(g.helper, 'resolve_combat_report', { reportId: rejected, approved: false, note: '回合填错，请重新登记' });
  assert.equal(g.room.current.combatReports.at(-1).judgeNote, '回合填错，请重新登记');
  const withdrawn = g.report(0, g.wolfId, g.fields(0, 5, 8));
  g.reject(g.actors[1], 'remove_combat_report', { reportId: withdrawn }, 403);
  g.action(g.actors[0], 'remove_combat_report', { reportId: withdrawn });
  assert.equal(g.room.current.combatReports.at(-1).status, 'withdrawn');
  assert.equal(g.room.current.combatEvents.length, 2);
});

test('pending combat reports gate finish and settlement, postgame submission works, and confirmed history stores complete audit', () => {
  const g = game(), first = g.report(0, g.wolfId, g.fields());
  g.rankings(); g.reject(g.judge, 'finish_game', {}, 409);
  g.action(g.judge, 'resolve_combat_report', { reportId: first, approved: false });
  g.action(g.judge, 'finish_game');
  assert.equal(g.room.phase, 'postgame', 'poison needs explicit final confirmation even when no kill was registered');
  const post = g.report(0, g.wolfId, g.fields(0, 4, 9));
  g.reject(g.judge, 'prepare_settlement', {}, 409);
  g.action(g.judge, 'resolve_combat_report', { reportId: post, approved: true });
  g.action(g.judge, 'submit_postgame_combat_check', { skillRequestId: g.spiderId, noTrigger: true });
  g.action(g.judge, 'prepare_settlement');
  const saved = g.engine.serialize();
  saved.rooms[g.room.id].current.combatReports.push({ ...saved.rooms[g.room.id].current.combatReports[0], id: 'legacy-pending-report', status: 'pending' });
  const restored = new TournamentEngine(saved, { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const room = restored.getPrivateRoom(g.room.id);
  assert.throws(() => restored.action(room.id, g.judge.token, { type: 'confirm_settlement', revision: room.revision }), error => error.status === 409);
  g.action(g.judge, 'confirm_settlement');
  assert.equal(g.room.rounds[0].combatReports.length, 2);
  assert.equal(g.room.rounds[0].combatReports[1].status, 'approved');
  assert.equal(g.room.rounds[0].results.find(result => result.playerId === g.ids[0]).skillScore, 2);
  const historyEvent = g.view(g.actors[3]).rounds[0].combatEvents[0];
  assert.equal(historyEvent.reportIds, undefined); assert.equal(historyEvent.recordedBy, undefined);
});

for (const role of [17, 18]) test(`parrot using copied ${role} may submit only its own approved kill registration`, () => {
  const g = game(undefined, { start: false });
  const copy = g.request(2, { mode: 'copy', targetId: g.ids[role === 17 ? 0 : 1] }); g.approve(copy);
  const use = g.request(2, { mode: 'use', ...(role === 17 ? { targetIds: [g.ids[0], g.ids[3], g.ids[4]] } : { targetId: g.ids[3] }) });
  g.reject(g.actors[2], 'record_combat', { ...g.fields(2, 3), skillRequestId: use }, 409);
  g.approve(use); g.action(g.judge, 'start_game');
  g.reject(g.actors[role === 17 ? 0 : 1], 'record_combat', { ...g.fields(2, 3), skillRequestId: use }, 403);
  const id = g.report(2, use, g.fields(2, 3));
  assert.equal(g.room.current.combatReports.at(-1).status, 'pending');
  g.action(g.helper, 'resolve_combat_report', { reportId: id, approved: true });
  assert.equal(g.scores()[g.ids[2]], role === 17 ? 0 : -1, 'copied wolf +2 or spider +1 combine independently with original spider -2');
});

for (const role of [17, 18]) test(`God borrowing ${role} is judge-assisted without disclosing the secret ability to its host`, () => {
  const roles = role === 17 ? [18, 7, 10, 15, 8, 9, 22, 6] : [17, 7, 10, 15, 8, 9, 22, 6];
  const g = game(undefined, { start: false, roles, borrowedRole: role });
  g.action(g.judge, 'request_god_skill', { payload: role === 17 ? { targetIds: g.ids.slice(3, 6) } : { targetId: g.ids[3] } });
  const request = g.room.current.skills.at(-1); g.approve(request.id); g.action(g.judge, 'start_game');
  g.action(g.judge, 'bind_god', { gameRound: 8, playerId: g.ids[7] });
  g.reject(g.actors[7], 'record_combat', { ...g.fields(7, 3, 10), skillRequestId: request.id }, 403);
  g.action(g.helper, 'record_combat', { ...g.fields(7, 3, 10), skillRequestId: request.id });
  assert.equal(g.room.current.combatEvents.length, 1); assert.equal(g.room.current.combatReports.length, 0);
  assert.equal(g.view(g.actors[7]).current.skills.find(item => item.id === request.id).payload, undefined);
});

test('private combat reports remain owner-only, canonical events hide report associations, and restore preserves pending audit', () => {
  const g = game(), wolf = g.report(0, g.wolfId, g.fields()), spider = g.report(1, g.spiderId, g.fields());
  assert.deepEqual(g.view(g.actors[0]).current.combatReports.map(report => report.id), [wolf]);
  assert.deepEqual(g.view(g.actors[1]).current.combatReports.map(report => report.id), [spider]);
  assert.deepEqual(g.view(g.actors[3]).current.combatReports, []);
  assert.equal(g.view(g.helper).current.combatReports.length, 2);
  g.action(g.helper, 'resolve_combat_report', { reportId: wolf, approved: true });
  const event = g.view(g.actors[3]).current.combatEvents[0];
  for (const field of ['reportIds', 'recordedBy', 'skillRequestId', 'directRecorded']) assert.equal(event[field], undefined);
  const restored = new TournamentEngine(g.engine.serialize(), { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  let room = restored.getPrivateRoom(g.room.id);
  assert.equal(room.current.combatReports.find(report => report.id === spider).status, 'pending');
  room = restored.action(room.id, g.helper.token, { type: 'resolve_combat_report', reportId: spider, approved: true, revision: room.revision });
  assert.equal(room.current.combatEvents.length, 1);
  assert.equal(room.current.combatReports.find(report => report.id === spider).eventId, room.current.combatReports.find(report => report.id === wolf).eventId);
});

test('HTTP/SSE player submissions, judge assistance, privacy and pending audit persist across server restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-combat-reports-'));
  let server, base;
  const controller = new AbortController();
  async function start() {
    server = await createServer({ authEnabled: false, dataFile: join(directory, 'rooms.json'), persistenceMode: 'legacy', presenceGraceMs: 1000000, engineOptions: { godWorkflowVersion: 1, draftWorkflowVersion: 2, autoConfirmScoreSkills: false } });
    server.listen(0, '127.0.0.1'); await once(server, 'listening'); base = `http://127.0.0.1:${server.address().port}`;
  }
  async function stop() { server.closeEventStreams(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  await start();
  t.after(async () => { controller.abort(); await stop(); await rm(directory, { recursive: true, force: true }); });
  const g = game(server.tournamentEngine);
  prepareHttpBattleTags(server.tournamentEngine, [g.judge, g.helper, g.outsider, ...g.actors]);
  Object.assign(g.room, server.tournamentEngine.getRoom(g.room.id));
  let revision = g.room.revision;
  async function action(actor, type, payload, expectedStatus = 200) {
    const response = await fetch(`${base}/api/rooms/${g.room.id}/actions`, { method: 'POST', headers: { Authorization: `Bearer ${actor.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ type, revision, ...payload }) });
    const value = await response.json(); assert.equal(response.status, expectedStatus, JSON.stringify(value)); if (value.room) revision = value.room.revision; return value.room;
  }
  async function read(actor) { const response = await fetch(`${base}/api/rooms/${g.room.id}`, { headers: { Authorization: `Bearer ${actor.token}` } }); assert.equal(response.status, 200); return (await response.json()).room; }
  const sse = await fetch(`${base}/api/rooms/${g.room.id}/events?token=${g.actors[3].token}`, { signal: controller.signal });
  const reader = sse.body.getReader(), decoder = new TextDecoder(); let pending = '';
  async function roomAt(minRevision) {
    const timeout = setTimeout(() => controller.abort(), 4000);
    try {
      while (true) {
        const split = pending.indexOf('\n\n');
        if (split >= 0) {
          const event = pending.slice(0, split); pending = pending.slice(split + 2); const data = event.split('\n').find(line => line.startsWith('data: '));
          if (data) { const room = JSON.parse(data.slice(6)).room; if (room?.revision >= minRevision) return room; }
        } else { const next = await reader.read(); assert.equal(next.done, false); pending += decoder.decode(next.value, { stream: true }); }
      }
    } finally { clearTimeout(timeout); }
  }
  await action(g.actors[3], 'record_combat', { ...g.fields(), skillRequestId: g.wolfId }, 403);
  const own = await action(g.actors[0], 'record_combat', { ...g.fields(), skillRequestId: g.wolfId });
  const report = own.current.combatReports.at(-1);
  assert.equal(report.status, 'pending'); assert.equal(own.current.combatEvents.length, 0);
  assert.deepEqual((await roomAt(revision)).current.combatReports, []);
  await action(g.outsider, 'resolve_combat_report', { reportId: report.id, approved: true }, 403);
  const judgeView = await action(g.helper, 'resolve_combat_report', { reportId: report.id, approved: true });
  assert.equal(judgeView.current.combatEvents.length, 1);
  const unrelated = await roomAt(revision);
  assert.deepEqual(unrelated.current.combatReports, []); assert.equal(unrelated.current.combatEvents[0].reportIds, undefined);
  const pendingSpider = await action(g.actors[1], 'record_combat', { ...g.fields(), skillRequestId: g.spiderId });
  const spider = pendingSpider.current.combatReports.at(-1);
  controller.abort(); await stop(); await start();
  const restored = await read(g.judge); revision = restored.revision;
  assert.equal(restored.current.combatReports.find(item => item.id === spider.id).status, 'pending');
  await action(g.judge, 'resolve_combat_report', { reportId: spider.id, approved: true });
  assert.equal((await read(g.judge)).current.combatEvents.length, 1);
});
