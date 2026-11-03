import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { DemoRooms } from '../lib/demo-rooms.mjs';
import { projectFormalDemoCompanion, applyFormalDemoCompanion } from '../lib/formal-demo-adapter.mjs';
import { TournamentEngine } from '../lib/tournament.mjs';
import { DemoTournamentEngine, DemoController } from '../lib/demo.mjs';

const runtime = { window: {} };
runInNewContext(readFileSync(new URL('../dist/js/roles.js', import.meta.url), 'utf8'), runtime);
runtime.ZOO_ROLES = runtime.window.ZOO_ROLES;
runInNewContext(readFileSync(new URL('../dist/js/battlegrounds-card-visuals.js', import.meta.url), 'utf8'), runtime);
runtime.ZooCardVisuals.install(JSON.parse(readFileSync(new URL('../dist/data/battlegrounds-card-visuals.json', import.meta.url), 'utf8')));
runInNewContext(readFileSync(new URL('../dist/js/formal-companion.js', import.meta.url), 'utf8'), runtime);
const render = runtime.ZooFormalCompanion.formalCompanionMarkup;
const roster = () => Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `演示${i + 1}#1000`, seat: i + 1, membership: 'active' }));
function sample() {
  return { id: 'isolated-demo', workflowVersion: 2, roundNumber: 1, phase: 'postgame', revision: 7, players: roster(),
    current: { picks: { p1: 23 }, skills: [{ id: 'owl', roleId: 23, playerId: 'p1', kind: 'use', status: 'approved', payload: { gameRound: 6 } }],
      rankings: roster().map(p => p.id), battleReports: [], combatEvents: [], damageReports: [], postgameCombatChecks: [], god: {} } };
}
const viewer = { playerId: 'p1' };

test('all four demo perspectives render native summaries through the production hover card with isolated values', () => {
  runInNewContext(readFileSync(new URL('../dist/js/roster-record.js', import.meta.url), 'utf8'), runtime);
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    const room = sample(), before = structuredClone(room);
    room.phase = 'playing';
    const view = { playerId: 'p1', isJudge: ['judge', 'auto'].includes(mode) };
    const projection = projectFormalDemoCompanion({ room, viewer: view, mode });
    assert.equal(projection.rosterStatus.players.length, 8);
    assert.equal(projection.rosterStatus.players[0].tribeRound, 6);
    assert.equal(projection.rosterStatus.players[0].nativeTribe.sourceRound, null);
    assert.equal(projection.rosterStatus.players[1].nativeTribe.state, 'mixed');
    assert.equal(projection.rosterStatus.players[2].nativeTribe.state, 'unknown');
    const html = runtime.ZooFormalCompanion.rosterStatusMarkup({ ...room, formalCompanion: projection }, view);
    assert.match(html, /游戏摘要[\s\S]*所属回合未定/);
    assert.match(html, /开战观测 · 第 6 回合/);
    assert.match(html, /混编战团/);
    assert.deepEqual({ ...room, phase: before.phase }, before, 'teaching projection does not mutate room/account data');
  }
});

test('rabbit teaching clock is isolated and production does not treat declaration parameters as current time', () => {
  const room = sample(); room.phase = 'playing'; room.current.picks = { p1: 9 };
  room.current.skills = [{ id: 'rabbit-example', playerId: 'p1', roleId: 9, kind: 'use', status: 'approved', payload: { gameRound: 5, effectiveRound: 6 },
    collaboration: { mode: 'two_step', playerIds: ['p2'], acknowledgedPlayerIds: [], completedPlayerIds: [] } }];
  room.current.notices = [];
  const real = new TournamentEngine(), demo = new DemoTournamentEngine();
  const realRoom = structuredClone(room), demoRoom = structuredClone(room);
  real.refreshRabbitReceiptWindows(realRoom); demo.refreshRabbitReceiptWindows(demoRoom);
  assert.equal(realRoom.current.skills[0].collaboration.receiptWindow.state, 'unknown');
  assert.equal(demoRoom.current.skills[0].collaboration.receiptWindow.state, 'active');
  const controller = new DemoController(real);
  assert.equal(controller.acknowledgementPlan(realRoom), null);
  assert.equal(room.current.skills[0].collaboration.receiptWindow, undefined);
});

test('all four isolated perspectives share seating visibility and stage-aware preparation controls', () => {
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    const room = sample(); room.settings = { automaticReferee: true }; room.phase = 'lobby';
    const view = { playerId: 'p1', isJudge: ['judge', 'auto'].includes(mode) };
    assert.equal(render({ ...room, formalCompanion: projectFormalDemoCompanion({ room, viewer: view, mode }) }, view), '');
    room.phase = 'pregame'; room.current.skills = []; room.current.picks.p1 = 9;
    let projection = projectFormalDemoCompanion({ room, viewer: view, mode });
    assert.ok(projection.pregameReady.automaticPlayerIds.includes('p1'));
    assert.doesNotMatch(render({ ...room, formalCompanion: projection }, view), /formal-pregame-form/);
    room.current.picks.p1 = 3;
    projection = projectFormalDemoCompanion({ room, viewer: view, mode });
    const html = render({ ...room, formalCompanion: projection }, view);
    assert.equal(html.includes('class="formal-pregame-form"'), !view.isJudge);
    if (!view.isJudge) {
      const before = structuredClone(room);
      const declined = applyFormalDemoCompanion({ room, viewer: view, mode, payload: { type: 'pregame_ready', confirmed: true } });
      assert.ok(declined.projection.pregameReady.declinedPlayerIds.includes('p1'));
      assert.deepEqual(room, before);
      assert.doesNotMatch(render({ ...room, formalCompanion: declined.projection }, view), /formal-pregame-form/);
    }
  }
});
function demoFixture(mode, enabled = true) {
  const rooms = new DemoRooms({ formalCompanionDemo: enabled, now: () => 100000, random: max => Math.max(0, max - 1) });
  const created = rooms.create({ accountId: 'isolated-account' }), entry = rooms.rooms.get(created.room.id);
  rooms.action(created.room.id, created.session.token, { type: 'demo_mode', mode }, 'isolated-account');
  for (let i = 0; i < 8; i++) entry.controller.fillSeat(entry.roomId, entry.session.token);
  const room = entry.engine.getPrivateRoom(entry.roomId), playerId = room.players[0].id;
  room.phase = 'postgame'; room.current.picks = { [playerId]: 23 };
  room.current.rankings = room.players.map(p => p.id);
  room.current.skills = [{ id: 'owl', roleId: 23, playerId, kind: 'use', status: 'approved', payload: { gameRound: 6 } }];
  room.revision++; entry.viewerPlayerId = playerId; entry.openingPlayerId = playerId;
  if (mode === 'test') entry.observer.view = playerId;
  return { rooms, entry, created, playerId, room };
}

test('pure demo projection and forms use independent data without evidence, clocks or assets', () => {
  const room = sample(), before = structuredClone(room), state = {};
  const projection = projectFormalDemoCompanion({ room, state, viewer, mode: 'player' });
  assert.equal(projection.simulated, true); assert.equal(projection.acceptedSources, 0);
  assert.deepEqual(room, before); assert.deepEqual(state, {});
  const html = render({ ...room, formalCompanion: projection }, viewer);
  assert.match(html, /当前为独立演示记录/); assert.match(html, /不改变真实比赛、积分或资产/);
  assert.match(html, /data-report-type="owl_battle"/); assert.match(html, /可随时收起本说明/);
  assert.doesNotMatch(JSON.stringify(projection), /_journal|captureId|accountId|token/);
});

test('manual rehearsal saves receipts, preserves unfinished items and keeps engine facts unchanged', () => {
  const room = sample(), before = structuredClone(room);
  const requirement = projectFormalDemoCompanion({ room, viewer }).requirements.find(r => r.kind === 'manual_completion');
  const payload = { type: 'complete', requirementKey: requirement.key, reportType: 'owl_battle', complete: true,
    values: { gameRound: 3, opponentId: 'p2', outcome: 'win' } };
  const first = applyFormalDemoCompanion({ room, viewer, payload });
  assert.equal(first.projection.manualReceipts.length, 1); assert.equal(first.projection.requirements.filter(r => r.kind === 'manual_completion').length, 1);
  const retry = applyFormalDemoCompanion({ room, state: first.state, viewer, payload });
  assert.equal(retry.projection.manualReceipts.length, 1);
  const done = applyFormalDemoCompanion({ room, state: first.state, viewer, payload: { ...payload, reportType: 'owl_complete_battles', values: { complete: true } } });
  assert.equal(done.projection.requirements.filter(r => r.kind === 'manual_completion').length, 0);
  assert.equal(first.projection.requirements.filter(r => r.kind === 'manual_completion').length, 1);
  assert.equal(done.projection.requirements.filter(r => r.combatManualScope).length, 1,
    'the old receipt-only exercise cannot certify the new complete combat range');
  assert.deepEqual(room, before); assert.deepEqual(room.current.battleReports, []);
});

test('demo review and readiness remain local and reset when their underlying records change', () => {
  const room = sample(); room.current.picks = {}; room.current.skills = [];
  const reviewed = applyFormalDemoCompanion({ room, viewer, payload: { type: 'review' } });
  assert.deepEqual(reviewed.projection.review.confirmedPlayerIds, ['p1']); assert.equal(room.phase, 'postgame');
  room.current.battleReports.push({ id: 'new-isolated-record' });
  assert.deepEqual(projectFormalDemoCompanion({ room, state: reviewed.state, viewer }).review.confirmedPlayerIds, []);
  room.phase = 'pregame';
  room.current.picks.p1 = 3;
  const ready = applyFormalDemoCompanion({ room, viewer, payload: { type: 'pregame_ready', confirmed: true } });
  assert.ok(ready.projection.pregameReady.declinedPlayerIds.includes('p1')); assert.equal(room.phase, 'pregame');
  room.current.picks.p1 = 4;
  assert.equal(projectFormalDemoCompanion({ room, state: ready.state, viewer }).pregameReady.confirmedPlayerIds.includes('p1'), false);
  room.roundNumber++;
  assert.equal(projectFormalDemoCompanion({ room, state: ready.state, viewer }).pregameReady.confirmedPlayerIds.includes('p1'), false);
});

test('demo owner permissions, private forms and typed field checks match the production contract', () => {
  const room = sample(), requirement = projectFormalDemoCompanion({ room, viewer }).requirements[0];
  const payload = { type: 'complete', requirementKey: requirement.key, reportType: 'owl_battle', complete: true,
    values: { gameRound: 3, opponentId: 'p2', outcome: 'win' } };
  assert.throws(() => applyFormalDemoCompanion({ room, viewer: { playerId: 'p2' }, payload }), error => error.status === 403);
  assert.throws(() => applyFormalDemoCompanion({ room, viewer, payload: { ...payload, values: { ...payload.values, bonus: 999 } } }), /未声明字段/);
  assert.throws(() => applyFormalDemoCompanion({ room, viewer: { isJudge: true }, payload: { type: 'review' } }), error => error.status === 403);
  room.current.picks = { p1: 25 }; room.current.skills = [{ id: 'flamingo', playerId: 'p1', roleId: 25, kind: 'use', status: 'approved', payload: { targetId: 'p2' } }];
  assert.equal(projectFormalDemoCompanion({ room, viewer: { playerId: 'p2' } }).requirements.length, 0);
  assert.equal(projectFormalDemoCompanion({ room, viewer }).requirements[0].visibility, 'owner_and_judge');
});

test('actual DemoRooms injects the same production controls in player, judge, auto and test perspectives', () => {
  const entries = [];
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    const f = demoFixture(mode); entries.push(f);
    const snapshot = f.rooms.snapshot(f.entry), isJudge = ['judge', 'auto'].includes(mode), perspective = { isJudge, playerId: isJudge ? null : f.playerId };
    const html = render(snapshot, perspective);
    assert.equal(snapshot.formalCompanion.simulated, true); assert.match(html, /data-report-type="owl_battle"/);
    assert.equal(snapshot.formalCompanion.rosterStatus.players.length, 8);
    const live = runtime.ZooFormalCompanion.rosterStatusMarkup(snapshot, perspective);
    assert.match(live, /对局实时信息/); assert.match(live, /沃金/); assert.match(live, /is-eliminated/);
    assert.match(live, /formal-roster-animal/); assert.match(live, /本局动物：猫头鹰/);
    assert.match(live, /英雄技能 1：克尔苏加德的猫/); assert.match(live, /英雄技能 2：克隆展览/);
    assert.deepEqual(snapshot.formalCompanion.rosterStatus.players[0].heroPowers,
      [{ dbId: 63320, cardId: 'TB_BaconShop_HP_080' }, { dbId: 117410, cardId: 'BG31_HERO_005p' }]);
    assert.match(live, /冰箱磁贴/); assert.match(live, /复仇/);
    assert.match(live, /鹰身人之爪/); assert.match(live, /圣盾。风怒/);
    assert.match(live, new RegExp(`第 ${snapshot.formalCompanion.rosterStatus.players[0].darkGiftsRound} 回合观测`));
    assert.doesNotMatch(html, /formal-roster/);
    assert.match(html, /class="formal-completion-form"/); assert.equal(snapshot.settings.automaticReferee, true);
    const requirement = snapshot.formalCompanion.requirements.find(r => r.kind === 'manual_completion');
    const engineBefore = f.entry.engine.serialize(), coins = snapshot.demo.refreshCoins;
    const result = f.rooms.companion(f.entry.roomId, f.created.session.token, { type: 'complete', requirementKey: requirement.key,
      reportType: 'owl_battle', complete: true, values: { gameRound: 3, opponentId: f.room.players[1].id, outcome: 'win' } }, 'isolated-account');
    assert.equal(result.room.formalCompanion.manualReceipts.length, 1);
    assert.deepEqual(f.entry.engine.serialize(), engineBefore); assert.deepEqual(result.room.demo.refreshCoins, coins);
    assert.equal(f.entry.graduation, null); assert.equal(f.room.current.battleReports.length, 0);
  }
  assert.notEqual(entries[0].entry.formalCompanionState, entries[1].entry.formalCompanionState);
  entries.forEach(f => f.rooms.close());
});

test('demo public roster stays isolated and clears before the next game', () => {
  const room = sample(), before = structuredClone(room);
  const publicState = projectFormalDemoCompanion({ room, viewer });
  assert.equal(publicState.rosterStatus.players.length, 8);
  assert.equal(publicState.rosterStatus.players.filter(p => p.eliminated).length, 7);
  assert.deepEqual(room, before);
  room.phase = 'pregame'; room.roundNumber++;
  assert.deepEqual(projectFormalDemoCompanion({ room, viewer }).rosterStatus, { players: [] });
});

test('independent initial demo choices use all eight production roster rows before heroes appear in all four views', () => {
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    const room = sample(); room.phase = 'pregame'; room.demo = { mode };
    const before = structuredClone(room), perspective = ['judge', 'auto'].includes(mode) ? { isJudge: true } : viewer;
    room.formalCompanion = projectFormalDemoCompanion({ room, viewer: perspective, mode });
    const live = runtime.ZooFormalCompanion.rosterStatusMarkup(room, perspective);
    assert.equal((live.match(/class="formal-roster-player/g) || []).length, 8);
    for (const person of room.players) assert.ok(live.includes(`data-selection-preview-player="${person.id}"`));
    assert.equal(room.formalCompanion.selectionPreviews.players.length, perspective.isJudge ? 16 : 2);
    assert.doesNotMatch(live, /formal-roster-stat is-health|formal-roster-stat is-tier/);
    delete room.formalCompanion;
    assert.deepEqual(room, before, 'rendering never changes simulated actions or assets');
  }
});

test('default demos stay unchanged and companion operations require the owning tab and account', () => {
  const disabled = demoFixture('judge', false);
  assert.equal(disabled.rooms.snapshot(disabled.entry).formalCompanion, undefined);
  assert.throws(() => disabled.rooms.companion(disabled.entry.roomId, disabled.created.session.token, {}, 'isolated-account'), error => error.status === 404);
  const f = demoFixture('player');
  assert.throws(() => f.rooms.companion(f.entry.roomId, 'foreign-token', {}, 'isolated-account'), error => error.status === 403);
  assert.throws(() => f.rooms.companion(f.entry.roomId, f.created.session.token, {}, 'foreign-account'), error => error.status === 403);
  f.rooms.close(); disabled.rooms.close();
});

test('existing browser demo routing maps the shared companion path to the private demo endpoint', () => {
  const context = { window: {} };
  runInNewContext(readFileSync(new URL('../dist/js/demo-room.js', import.meta.url), 'utf8'), context);
  const client = new context.window.ZooDemoClient({}); client.context = { roomId: 'demo-id' };
  assert.equal(client.route('/api/rooms/demo-id/companion'), '/api/demo/rooms/demo-id/companion');
  assert.equal(client.route('/api/rooms/real-id/companion'), '/api/rooms/real-id/companion');
});

test('demo views simulate the lobby party from their own seats with judge-only ratings', () => {
  const room = { ...sample(), phase: 'lobby' };
  const judge = projectFormalDemoCompanion({ room, viewer: { isJudge: true } }).party;
  assert.equal(judge.simulated, true); assert.equal(judge.reporterPlayerId, 'p1');
  assert.deepEqual(judge.members.slice(0, 3).map(item => [item.status, item.name, item.fullTag, item.playerId]),
    [['leader', '演示1#1000', true, 'p1'], ['joined', '演示2#1000', true, 'p2'], ['joined', '演示3', false, 'p3']]);
  assert.ok(judge.members.every(item => Number.isInteger(item.duosRating)));
  const player = projectFormalDemoCompanion({ room, viewer: { playerId: 'p2' } }).party;
  assert.ok(player.members.every(item => !Object.hasOwn(item, 'duosRating')));
  assert.equal(projectFormalDemoCompanion({ room, viewer: {} }).party, null);
  assert.equal(projectFormalDemoCompanion({ room: sample(), viewer: { isJudge: true } }).party, null, 'no party after the game');
  const html = runtime.ZooFormalCompanion.rosterStatusMarkup({ ...room, formalCompanion: projectFormalDemoCompanion({ room, viewer: { isJudge: true } }) }, { isJudge: true });
  assert.match(html, /游戏内队伍 <small>8\/8/); assert.match(html, /双人 \d+/);
});
