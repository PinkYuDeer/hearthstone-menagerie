import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { projectRoom, roomViewer } from '../../lib/visibility.mjs';

const roles = [3, 4, 5, 8, 9, 10, 12, 16];

function game(phase = 'postgame', plannedRounds = 2) {
  const engine = new TournamentEngine({}, { randomInt: () => 0 });
  const judge = engine.createSession({ name: '登记裁判#1001', role: 'judge' });
  const helper = engine.createSession({ name: '辅助裁判#1002', role: 'judge' });
  const outsider = engine.createSession({ name: '房外裁判#1003', role: 'judge' });
  const players = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `登记选手${index + 1}#${2001 + index}`, role: 'player' }));
  const created = engine.createRoom(judge.token, { title: '可选完赛成就登记', plannedRounds });
  const act = (actor, type, payload = {}) => engine.action(created.id, actor.token, { type, revision: engine.getPrivateRoom(created.id).revision, ...payload });
  players.forEach((player, index) => act(player, 'join', { seat: index + 1 }));
  act(helper, 'join_judge');
  const current = engine.getPrivateRoom(created.id);
  current.phase = phase;
  current.players.forEach((player, index) => { player.number = index + 1; });
  current.current.picks = Object.fromEntries(current.players.map((player, index) => [player.id, roles[index]]));
  current.current.rankings = current.players.map(player => player.id);
  const ids = [...current.current.rankings];
  const reject = (actor, type, payload = {}, status = 403) => {
    const before = engine.serialize();
    assert.throws(() => act(actor, type, payload), error => error.status === status);
    assert.deepEqual(engine.serialize(), before, 'rejected actions do not change state');
  };
  const view = actor => {
    const room = engine.getPrivateRoom(created.id);
    return projectRoom(room, roomViewer(engine, room, actor));
  };
  return { engine, judge, helper, outsider, players, ids, act, reject, view, get room() { return engine.getPrivateRoom(created.id); } };
}

test('new rooms and restored legacy current rounds default to an empty optional report list', () => {
  const g = game();
  assert.deepEqual(g.room.current.achievementReports, []);
  const state = g.engine.serialize();
  delete state.rooms[g.room.id].current.achievementReports;
  const restored = new TournamentEngine(state);
  assert.deepEqual(restored.getPrivateRoom(g.room.id).current.achievementReports, []);
});

test('players submit only their own report; room judges can directly confirm any player', () => {
  const g = game();
  g.act(g.players[0], 'report_achievement', { coinCap: 18 });
  const report = g.room.current.achievementReports[0];
  assert.equal(report.playerId, g.ids[0]);
  assert.equal(report.playerName, g.players[0].name);
  assert.equal(report.coinCap, 18);
  assert.equal(report.status, 'pending');
  assert.equal(report.resolvedAt, null);
  assert.equal(report.submittedBy.playerId, g.ids[0]);
  g.reject(g.players[1], 'report_achievement', { playerId: g.ids[0], coinCap: 20 });
  g.reject(g.outsider, 'report_achievement', { playerId: g.ids[0], coinCap: 20 });
  g.reject(g.players[1], 'resolve_achievement_report', { reportId: report.id, approved: true });
  g.reject(g.outsider, 'resolve_achievement_report', { reportId: report.id, approved: true });
  g.act(g.helper, 'report_achievement', { playerId: g.ids[1], coinCap: 19 });
  const direct = g.room.current.achievementReports.find(item => item.playerId === g.ids[1]);
  assert.equal(direct.status, 'approved');
  assert.equal(direct.resolvedBy.name, g.helper.name);
  assert.ok(direct.resolvedAt);
});

test('coin cap accepts integer bounds and rejects coercion, fractions, infinity and missing values', () => {
  const g = game();
  for (const coinCap of [undefined, null, '', '18', true, 17.5, -1, 1001, Infinity, -Infinity, NaN]) {
    g.reject(g.players[0], 'report_achievement', { coinCap }, 400);
  }
  g.act(g.players[0], 'report_achievement', { coinCap: 0 });
  g.act(g.players[1], 'report_achievement', { coinCap: 1000 });
  assert.deepEqual(g.room.current.achievementReports.map(report => report.coinCap), [0, 1000]);
});

test('upserts preserve a single report and changing an approved value as a player needs new approval', () => {
  const g = game();
  g.act(g.players[0], 'report_achievement', { coinCap: 18 });
  const first = structuredClone(g.room.current.achievementReports[0]);
  g.act(g.helper, 'resolve_achievement_report', { reportId: first.id, approved: true, note: '已核对截图' });
  const approved = structuredClone(g.room.current.achievementReports[0]);
  assert.equal(approved.status, 'approved');
  assert.equal(approved.resolvedBy.name, g.helper.name);
  g.act(g.players[0], 'report_achievement', { coinCap: 18 });
  assert.deepEqual(g.room.current.achievementReports[0], approved, 'identical approved fact stays approved');
  g.act(g.players[0], 'report_achievement', { coinCap: 17 });
  const changed = g.room.current.achievementReports[0];
  assert.equal(g.room.current.achievementReports.length, 1);
  assert.equal(changed.id, first.id);
  assert.equal(changed.createdAt, first.createdAt);
  assert.equal(changed.status, 'pending');
  assert.equal(changed.coinCap, 17);
  assert.equal(changed.resolvedAt, null);
  assert.equal(changed.resolvedBy, null);
  assert.equal(changed.judgeNote, '');
  assert.ok(changed.revisions.some(revision => revision.status === 'approved' && revision.coinCap === 18));
  g.reject(g.helper, 'resolve_achievement_report', { reportId: first.id, reportRevision: approved.revision, approved: true }, 409);
  g.act(g.judge, 'resolve_achievement_report', { reportId: first.id, reportRevision: changed.revision, approved: true });
  assert.equal(g.room.current.achievementReports[0].coinCap, 17);
  assert.equal(g.room.current.achievementReports[0].status, 'approved');
});

test('a rejection remains rejected until a new submission, and judges can correct directly', () => {
  const g = game();
  g.act(g.players[0], 'report_achievement', { coinCap: 22 });
  const { id } = g.room.current.achievementReports[0];
  g.reject(g.judge, 'resolve_achievement_report', { reportId: id, approved: 'true' }, 400);
  g.act(g.judge, 'resolve_achievement_report', { reportId: id, approved: false, note: '不是完赛上限' });
  assert.equal(g.room.current.achievementReports[0].status, 'rejected');
  g.reject(g.helper, 'resolve_achievement_report', { reportId: id, approved: true }, 409);
  g.act(g.players[0], 'report_achievement', { coinCap: 18 });
  assert.equal(g.room.current.achievementReports[0].status, 'pending');
  g.act(g.helper, 'report_achievement', { playerId: g.ids[0], coinCap: 19 });
  assert.equal(g.room.current.achievementReports.length, 1);
  assert.equal(g.room.current.achievementReports[0].status, 'approved');
  assert.equal(g.room.current.achievementReports[0].coinCap, 19);
});

test('reports are restricted to the unconfirmed postgame and settlement round', () => {
  for (const phase of ['lobby', 'draw', 'ban', 'pick', 'pregame', 'playing', 'finished']) {
    const g = game(phase);
    g.reject(g.players[0], 'report_achievement', { coinCap: 18 }, 409);
    g.reject(g.judge, 'report_achievement', { playerId: g.ids[0], coinCap: 18 }, 409);
  }
  for (const phase of ['postgame', 'settlement']) {
    const g = game(phase);
    g.reject(g.players[0], 'report_achievement', { coinCap: 18, roundNumber: 2 }, 409);
    g.act(g.players[0], 'report_achievement', { coinCap: 18, roundNumber: 1 });
    const { id } = g.room.current.achievementReports[0];
    g.reject(g.judge, 'resolve_achievement_report', { reportId: id, approved: true, roundNumber: 2 }, 409);
    g.room.rounds.push({ number: 1, confirmedAt: '2026-10-15T00:00:00Z' });
    g.reject(g.players[0], 'report_achievement', { coinCap: 19 }, 409);
    g.reject(g.judge, 'resolve_achievement_report', { reportId: id, approved: true }, 409);
  }
});

test('pending and rejected values stay private even during settlement and after archival', () => {
  const g = game('settlement');
  g.act(g.players[0], 'report_achievement', { coinCap: 37 });
  assert.equal(g.view(g.players[0]).current.achievementReports[0].coinCap, 37);
  assert.equal(g.view(g.helper).current.achievementReports[0].coinCap, 37);
  for (const actor of [g.players[1], g.outsider, null]) assert.deepEqual(g.view(actor).current.achievementReports, []);
  const { id } = g.room.current.achievementReports[0];
  g.act(g.judge, 'resolve_achievement_report', { reportId: id, approved: false, note: '私密说明' });
  g.act(g.players[1], 'report_achievement', { coinCap: 40 });
  g.act(g.judge, 'confirm_settlement');
  assert.equal(g.room.rounds[0].achievementReports.length, 2);
  assert.deepEqual(g.view(g.players[2]).rounds[0].achievementReports, []);
  assert.deepEqual(g.view(null).rounds[0].achievementReports, []);
  assert.equal(g.view(g.players[0]).rounds[0].achievementReports[0].judgeNote, '私密说明');
  assert.equal(g.view(g.helper).rounds[0].achievementReports.length, 2);
});

test('approved coin-cap facts remain private to their owner and judges after archival', () => {
  const g = game();
  g.act(g.players[0], 'report_achievement', { coinCap: 77 });
  const { id } = g.room.current.achievementReports[0];
  g.act(g.judge, 'resolve_achievement_report', { reportId: id, approved: false, note: '私密旧说明' });
  g.act(g.players[0], 'report_achievement', { coinCap: 18 });
  g.act(g.helper, 'resolve_achievement_report', { reportId: id, approved: true, note: '私密审核说明' });
  const before = g.engine.serialize();
  for (const actor of [g.players[1], g.outsider, null]) assert.deepEqual(g.view(actor).current.achievementReports, []);
  assert.equal(g.view(g.players[0]).current.achievementReports[0].coinCap, 18);
  assert.ok(g.view(g.helper).current.achievementReports[0].revisions.some(revision => revision.coinCap === 77));
  assert.deepEqual(g.engine.serialize(), before, 'visibility does not modify reports');
  g.act(g.judge, 'prepare_settlement');
  g.act(g.judge, 'confirm_settlement');
  assert.deepEqual(g.view(g.players[1]).rounds[0].achievementReports, []);
  assert.equal(g.view(g.players[0]).rounds[0].achievementReports[0].coinCap, 18);
  assert.equal(g.view(g.helper).rounds[0].achievementReports[0].judgeNote, '私密审核说明');
});

test('optional reports do not change scores or block normal settlement and reset for the next round', () => {
  const g = game();
  const baseline = new TournamentEngine(g.engine.serialize());
  g.act(g.players[0], 'report_achievement', { coinCap: 18 });
  g.act(g.helper, 'report_achievement', { playerId: g.ids[1], coinCap: 19 });
  g.act(g.players[2], 'report_achievement', { coinCap: 21 });
  g.act(g.judge, 'resolve_achievement_report', { reportId: g.room.current.achievementReports[2].id, approved: false });
  const snapshot = structuredClone(g.room.current.achievementReports);
  for (const type of ['prepare_settlement', 'confirm_settlement']) {
    g.act(g.judge, type);
    baseline.action(g.room.id, g.judge.token, { type, revision: baseline.getPrivateRoom(g.room.id).revision });
  }
  assert.equal(g.room.phase, 'ban');
  assert.equal(g.room.roundNumber, 2);
  assert.deepEqual(g.room.current.achievementReports, []);
  assert.deepEqual(g.room.rounds[0].achievementReports, snapshot);
  assert.deepEqual(g.room.rounds[0].results, baseline.getPrivateRoom(g.room.id).rounds[0].results);
  assert.deepEqual(g.room.totals, baseline.getPrivateRoom(g.room.id).totals);
});

test('archived reports keep the original player identity when a new account inherits their seat', () => {
  const g = game();
  g.act(g.helper, 'report_achievement', { playerId: g.ids[0], coinCap: 18 });
  g.act(g.judge, 'prepare_settlement');
  g.act(g.judge, 'confirm_settlement');
  const archived = structuredClone(g.room.rounds[0].achievementReports);
  g.act(g.players[0], 'leave');
  const replacement = g.engine.createSession({ name: '接席选手#3001', role: 'player' });
  g.act(replacement, 'join', { seat: 1, inheritPlayerId: g.ids[0], confirmInheritance: true });
  const currentSeat = g.room.players.find(player => player.seat === 1);
  assert.notEqual(currentSeat.id, g.ids[0]);
  assert.deepEqual(g.room.rounds[0].achievementReports, archived);
  assert.equal(archived[0].playerId, g.ids[0]);
  assert.equal(archived[0].playerName, g.players[0].name);
  assert.deepEqual(g.view(replacement).rounds[0].achievementReports, [], 'inheriting a seat does not inherit private coin-cap facts');
  const restored = new TournamentEngine(g.engine.serialize());
  assert.deepEqual(restored.getPrivateRoom(g.room.id).rounds[0].achievementReports, archived);
});

test('final settlement freezes the report and overtime archives it before resetting current facts', () => {
  const g = game('settlement', 1);
  g.act(g.players[0], 'report_achievement', { coinCap: 18 });
  g.act(g.judge, 'confirm_settlement');
  assert.equal(g.room.phase, 'finished');
  const snapshot = structuredClone(g.room.rounds[0].achievementReports);
  g.reject(g.players[0], 'report_achievement', { coinCap: 20 }, 409);
  g.reject(g.judge, 'resolve_achievement_report', { reportId: snapshot[0].id, approved: true }, 409);
  g.act(g.judge, 'add_overtime');
  assert.deepEqual(g.room.rounds[0].achievementReports, snapshot);
  assert.deepEqual(g.room.current.achievementReports, []);
});
