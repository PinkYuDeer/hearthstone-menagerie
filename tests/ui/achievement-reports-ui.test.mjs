import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readTournamentSource();
const helpers = source.slice(source.indexOf('function canRegisterAchievements('), source.indexOf('function render('));

function fixture(judge = false) {
  const calls = [], messages = [];
  const scope = {
    room: { id: 'room', roundNumber: 1, phase: 'postgame', rounds: [], players: [{ id: 'p1', name: '登记选手' }, { id: 'p2', name: '其他选手' }], current: { achievementReports: [] } },
    busy: false, achievementRegistrationExpanded: false,
    isJudge: () => judge, myPlayer: () => judge ? null : scope.room.players[0], playerName: id => scope.room.players.find(player => player.id === id)?.name,
    escapeHTML: value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'),
    toast: (message, error) => messages.push({ message, error }),
    act: async (type, payload) => { calls.push({ type, payload }); return scope.room; },
    clearFormDraft: () => { scope.cleared = true; },
  };
  runInContext(helpers, createContext(scope));
  return { scope, calls, messages };
}
const form = (extra = {}) => ({ dataset: { room: 'room', round: '1', ...extra } });
const data = (coinCap = '18', playerId = 'p1') => new Map([['coinCap', coinCap], ['playerId', playerId]]);

test('optional registration appears only after the game, with a bounded player form', () => {
  const f = fixture();
  for (const phase of ['lobby', 'draw', 'ban', 'pick', 'pregame', 'playing', 'finished']) {
    f.scope.room.phase = phase;
    assert.equal(f.scope.achievementRegistrationMarkup(), '');
  }
  for (const phase of ['postgame', 'settlement']) {
    f.scope.room.phase = phase;
    const html = f.scope.achievementRegistrationMarkup();
    assert.match(html, /黄金矿工 · 完赛登记/);
    assert.match(html, /可选成就登记/);
    assert.match(html, /未登记也可正常结算/);
    assert.match(html, /不影响积分/);
    assert.match(html, /name="coinCap" type="number" min="0" max="1000" step="1" required/);
    assert.match(html, /type="hidden" name="playerId" value="p1"/);
    assert.doesNotMatch(html, /<select|确认铸币上限/);
  }
});

test('players see only their own coin caps even after another record is approved', () => {
  const f = fixture();
  f.scope.room.current.achievementReports = [
    { id: 'own', playerId: 'p1', coinCap: 18, status: 'pending' },
    { id: 'private', playerId: 'p2', coinCap: 78, status: 'pending' },
    { id: 'public', playerId: 'p2', coinCap: 20, status: 'approved' },
  ];
  const html = f.scope.achievementRegistrationMarkup();
  assert.match(html, /<details open>/);
  assert.match(html, /等待裁判确认/);
  assert.match(html, /value="18"/);
  assert.doesNotMatch(html, /<b>20<\/b>/);
  assert.doesNotMatch(html, /78|其他选手|approve-achievement-report|reject-achievement-report/);
});

test('judge registration can target all players and reviews a specific report version', () => {
  const f = fixture(true);
  f.scope.room.current.achievementReports = [{ id: 'pending', revision: 3, playerId: 'p1', coinCap: 18, status: 'pending' }];
  const html = f.scope.achievementRegistrationMarkup();
  assert.match(html, /<select name="playerId" required>/);
  assert.match(html, /value="p1"/);
  assert.match(html, /value="p2"/);
  assert.match(html, /登记并确认/);
  assert.match(html, /data-action="approve-achievement-report"/);
  assert.match(html, /data-action="reject-achievement-report"/);
  assert.match(html, /data-report-revision="3"/);
  assert.match(html, /data-action="edit-achievement-report"/);
});

test('unknown automatic final caps need a concrete manual value before judge confirmation is offered', () => {
  const f = fixture(true);
  for (const [evidenceState, value] of [['pending_evidence', '待补齐'], ['conflict', '待核对']]) {
    const html = f.scope.achievementReportCardMarkup({ id: 'unknown', playerId: 'p1', coinCap: null,
      status: 'pending', authority: 'ingest_auto', evidenceState }, true);
    assert.match(html, new RegExp(`最终铸币上限 <b>${value}</b>`));
    assert.match(html, /需补齐上限/);
    assert.match(html, /data-action="edit-achievement-report"/);
    assert.doesNotMatch(html, /data-action="approve-achievement-report"/);
  }
});

test('submission rejects blank and invalid caps locally and sends the round context', async () => {
  const f = fixture();
  for (const value of ['', ' ', '17.5', '-1', '1001', 'Infinity', 'text']) await f.scope.submitAchievementReport(form(), data(value));
  assert.equal(f.calls.length, 0);
  assert.equal(f.messages.length, 7);
  await f.scope.submitAchievementReport(form(), data());
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].type, 'report_achievement');
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls[0].payload)), { playerId: 'p1', coinCap: 18, roundNumber: 1 });
  assert.equal(f.scope.cleared, true);
});

test('an unchanged approval does not resubmit while a changed value requests review again', async () => {
  const f = fixture();
  f.scope.room.current.achievementReports = [{ id: 'approved', playerId: 'p1', coinCap: 18, status: 'approved' }];
  assert.match(f.scope.achievementRegistrationMarkup(), /需要裁判重新确认/);
  await f.scope.submitAchievementReport(form(), data());
  assert.equal(f.calls.length, 0);
  await f.scope.submitAchievementReport(form(), data('19'));
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].payload.coinCap, 19);
});

test('busy and stale forms cannot submit facts or resolve a different round', async () => {
  const f = fixture(true), button = { dataset: { round: '1', report: 'fact', reportRevision: '3' } };
  await f.scope.submitAchievementReport(form({ round: '2' }), data());
  await f.scope.submitAchievementReport(form({ room: 'other' }), data());
  f.scope.busy = true;
  await f.scope.submitAchievementReport(form(), data());
  await f.scope.resolveAchievementReport(button, true);
  f.scope.busy = false;
  f.scope.room.roundNumber = 2;
  await f.scope.resolveAchievementReport(button, true);
  assert.equal(f.calls.length, 0);
  f.scope.room.roundNumber = 1;
  await f.scope.resolveAchievementReport(button, false);
  assert.equal(f.calls[0].type, 'resolve_achievement_report');
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls[0].payload)), { reportId: 'fact', reportRevision: 3, approved: false, roundNumber: 1, note: '请核对完赛时的铸币上限后重新登记' });
});

test('a frozen round has no registration form or review controls', async () => {
  const f = fixture(true);
  f.scope.room.rounds.push({ number: 1, confirmedAt: '2026-10-15T00:00:00Z' });
  f.scope.room.current.achievementReports = [{ id: 'pending', playerId: 'p1', coinCap: 18, status: 'pending' }];
  const html = f.scope.achievementRegistrationMarkup();
  assert.doesNotMatch(html, /<form|data-action="(?:approve|reject|edit)-achievement-report"/);
  await f.scope.submitAchievementReport(form(), data());
  await f.scope.resolveAchievementReport({ dataset: { round: '1', report: 'pending', reportRevision: '1' } }, true);
  assert.equal(f.calls.length, 0);
});

test('cards escape historical names and private judge notes', () => {
  const f = fixture(true);
  const html = f.scope.achievementReportCardMarkup({ id: 'fact', playerId: 'old-id', playerName: '<历史选手>', coinCap: 18, status: 'rejected', judgeNote: '<核对说明>' });
  assert.match(html, /&lt;历史选手>/);
  assert.match(html, /&lt;核对说明>/);
  assert.doesNotMatch(html, /<历史选手>|<核对说明>/);
});
