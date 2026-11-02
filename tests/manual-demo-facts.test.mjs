import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DemoRooms } from '../lib/demo-rooms.mjs';
import { createServer } from '../server.mjs';
import { workPath } from '../tools/maintenance/work-root.mjs';
import { manualEvidenceMarkup } from '../dist/js/tournament/manual-evidence.js';
import { ui, actions } from '../dist/js/tournament/runtime.js';

function fixture(mode = 'judge') {
  const rooms = new DemoRooms({ formalCompanionDemo: true, now: () => 100000, random: max => max - 1 });
  const created = rooms.create(), id = created.room.id, token = created.session.token;
  rooms.action(id, token, { type: 'demo_mode', mode });
  const entry = rooms.rooms.get(id);
  for (let index = 0; index < 8; index++) entry.controller.fillSeat(id, token);
  const room = entry.engine.getPrivateRoom(id), ids = room.players.map(player => player.id);
  room.phase = 'postgame'; room.current.rulesVersion = '1013';
  room.current.picks = Object.fromEntries(ids.map((playerId, i) => [playerId, [15, 16, 27, 14, 14, 14, 14, 14][i]]));
  room.current.skills = [{ id: 'pangolin', playerId: ids[0], roleId: 15, kind: 'use', status: 'approved', payload: {} },
    { id: 'hawk', playerId: ids[1], roleId: 16, kind: 'use', status: 'approved', payload: {
      armorBased: true, initialArmorByPlayer: Object.fromEntries(ids.map((playerId, index) => [playerId, index === 7 ? 5 : 0])) } },
    { id: 'dog', playerId: ids[2], roleId: 27, kind: 'use', status: 'approved', payload: {} }];
  room.current.rankings = ids;
  room.current.eliminationRounds = Object.fromEntries(ids.slice(1).map(playerId => [playerId, 12]));
  room.current.battleReports = []; room.current.combatEvents = []; room.current.damageReports = [];
  room.current.postgameCombatChecks = [];
  entry.viewerPlayerId = entry.openingPlayerId = ids[2]; entry.paused = true; entry.snapshotKey = null;
  if (mode === 'test') entry.observer.view = 'judge';
  const snapshot = () => rooms.snapshot(entry);
  const act = (payload, revision = room.revision) => rooms.action(id, token, { revision, ...payload });
  return { rooms, entry, room, ids, snapshot, act };
}
const rulePayload = row => ({ type: 'record_manual_rule_evidence', requestId: row.skillRequestId, playerId: row.playerId,
  gameRound: row.gameRound, evidenceDigest: row.evidenceDigest, facts: { observedCount: 1 },
  confirmedComplete: true, note: '模拟裁判核对完整开战阵容' });
const judgeRule = g => g.snapshot().formalCompanion.requirements.find(row => row.kind === 'ingest_manual_rule');

test('all four demo modes render the production missing-fact controls with the current viewer permissions', t => {
  actions.escapeHTML = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    const g = fixture(mode); t.after(() => g.rooms.close());
    const snapshot = g.snapshot(), viewer = { isJudge: mode !== 'player', playerId: mode === 'player' ? g.ids[2] : null };
    ui.room = snapshot;
    const html = snapshot.formalCompanion.requirements.map(row => manualEvidenceMarkup(row, { players: snapshot.players }, viewer)).join('');
    assert.equal(html.includes('manual-rule-evidence-form'), mode !== 'player');
    if (mode !== 'player') {
      assert.match(html, /hawk-manual-evidence-form/); assert.match(html, /combat-manual-scope-form/);
    } else assert.doesNotMatch(html, /manual-rule-evidence-form|hawk-manual-evidence-form|combat-manual-scope-form/);
    assert.doesNotMatch(JSON.stringify(snapshot.formalCompanion), /privateDependencies|sourceWatermarks|manualFacts"/);
  }
});

for (const mode of ['judge', 'test']) test(`${mode} submits current rule, hawk and complete combat facts into isolated teaching state`, t => {
  const g = fixture(mode); t.after(() => g.rooms.close());
  const before = structuredClone(g.entry.engine.serialize()), old = rulePayload(judgeRule(g));
  const ruleResult = g.act(old).room;
  assert(ruleResult.formalCompanion.requirements.some(row => row.kind === 'ingest_manual_rule' && row.humanConfirmed));
  assert(ruleResult.formalCompanion.registrations.some(row => row.title?.includes('裁判已核对模拟事实')));
  assert.throws(() => g.act(old), error => error.status === 409);
  const hawk = g.snapshot().formalCompanion.requirements.find(row => row.source === 'ingest_hawk').hawkManualEvidence[0];
  g.act({ type: 'record_hawk_manual_evidence', requestId: hawk.requestId, playerId: hawk.playerId,
    digest: hawk.digest, fromRound: hawk.fromRound, throughRound: 12, used: 3, thirdChoiceRound: 4,
    windowClosed: true, terminalKind: 'game_ended', note: '模拟实际主动选择三次' });
  const scope = g.snapshot().formalCompanion.requirements.find(row => row.combatManualScope).combatManualScope;
  g.act({ type: 'review_combat_manual_scope', requestId: scope.requestId, metric: scope.metric,
    evidenceDigest: scope.evidenceDigest, fromRound: scope.fromRound, throughRound: scope.throughRound,
    confirmedComplete: true, noTrigger: true, decision: 'confirm', note: '模拟完整逐轮核对无触发' });
  assert(g.snapshot().formalCompanion.requirements.some(row => row.combatManualScope?.confirmed));
  assert.deepEqual(g.entry.engine.serialize(), before, 'teaching facts never change a domain score, execution receipt, identity or wallet');
  assert.equal(g.entry.formalCompanionState.rounds[1].manualFacts.history.length, 3);
  g.room.current.skills[0].payload = { revisedTeachingDeclaration: true };
  assert.equal(judgeRule(g).humanConfirmed, false, 'changed teaching declarations reopen the old fact');
});

test('manual demo facts reject automatic viewers, players, stale revisions, unknown fields and incomplete facts atomically', t => {
  const judge = fixture(); t.after(() => judge.rooms.close()); const payload = rulePayload(judgeRule(judge));
  const before = structuredClone(judge.entry.engine.serialize());
  assert.throws(() => judge.act(payload, judge.room.revision - 1), error => error.status === 409);
  assert.throws(() => judge.act({ ...payload, verdict: 'satisfied' }), error => error.status === 400);
  assert.throws(() => judge.act({ ...payload, confirmedComplete: false }), error => error.status === 400);
  assert.deepEqual(judge.entry.engine.serialize(), before); assert.equal(judge.entry.formalCompanionState, undefined);
  for (const mode of ['player', 'auto', 'test']) {
    const g = fixture(mode); t.after(() => g.rooms.close());
    if (mode === 'test') { g.entry.observer.view = g.ids[2]; g.entry.snapshotKey = null; }
    const row = g.snapshot().formalCompanion.requirements.find(item => item.kind === 'ingest_manual_rule');
    assert.throws(() => g.act(rulePayload(row)), error => error.status === 403);
  }
});

test('the current demo HTTP action accepts a real test-view missing-rule form without writing live rooms', async t => {
  const root = workPath('tests'); await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'manual-demo-'));
  const server = await createServer({ authEnabled: false, dataFile: join(directory, 'rooms.json'), mengConfig: null,
    demoOptions: { formalCompanionDemo: true, now: () => 100000, random: max => max - 1 } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeEventStreams?.(); server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve)); await rm(directory, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  let room, token;
  const request = async (path, payload, status = 200) => {
    const response = await fetch(origin + path, { method: 'POST', headers: { 'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(payload) });
    const result = await response.json(); assert.equal(response.status, status, JSON.stringify(result)); return result;
  };
  const created = await request('/api/demo/rooms', {}, 201); room = created.room; token = created.session.token;
  const act = async payload => { const result = await request(`/api/demo/rooms/${room.id}/actions`, { revision: room.revision, ...payload }); return room = result.room; };
  await act({ type: 'demo_mode', mode: 'test' });
  await act({ type: 'demo_observer_page', direction: 1 });
  assert.equal(room.phase, 'draw');
  await act({ type: 'demo_observer_pick', playerId: room.players[0].id, roleId: 15 });
  for (let index = 0; index < 3 && room.phase !== 'playing'; index++) await act({ type: 'demo_observer_page', direction: 1 });
  assert.equal(room.phase, 'playing');
  const row = room.formalCompanion.requirements.find(item => item.kind === 'ingest_manual_rule'); assert(row);
  await act(rulePayload(row));
  assert(room.formalCompanion.requirements.some(item => item.kind === 'ingest_manual_rule' && item.humanConfirmed));
  assert.deepEqual(server.tournamentEngine.serialize().rooms, {});
});
