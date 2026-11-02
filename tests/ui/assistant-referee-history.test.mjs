import { formatStandingScore } from '../../dist/js/tournament/standings.js';
import { settlementFactsMarkup } from '../../dist/js/tournament/settlement-facts.js';
import { ui as factsUi, actions as factsActions } from '../../dist/js/tournament/runtime.js';
import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readTournamentSource();
const finished = source.slice(source.indexOf('function finishedScoreDetailsMarkup('), source.indexOf('function settlementAdjustmentKey('));
const settlement = source.slice(source.indexOf('function legacySettlementMarkup('), source.indexOf('function historyMarkup('));
const headerStart = source.indexOf('function roomHeaderMarkup(');
const header = source.slice(headerStart, source.indexOf('\n', headerStart));
const refereeSeats = source.slice(source.indexOf('function refereeSeatsMarkup('), source.indexOf('function availableGodRoles('));
const judgeStart = source.indexOf('const isJudge =');
const judge = source.slice(judgeStart, source.indexOf('\n', judgeStart));
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

function fixture() {
  const helper = '离开裁判#1234', currentGod = '现任上帝#1001';
  const godResult = { playerId: 'god', judgeName: currentGod, kind: 'god', finalScore: 9, rank: 1 };
  const room = {
    id: 'test-room', joinCode: 'TEST12', phase: 'finished', roundNumber: 2, plannedRounds: 2,
    judgeName: currentGod, god: { id: 'god', name: currentGod }, judges: [{ id: 'judge-god', name: currentGod }],
    players: [{ id: 'a', name: '选手#2001', seat: 1 }], totals: { a: 18, god: 18 },
    rounds: [
      { number: 1, referees: [{ id: 'judge-god', name: currentGod, role: 'god' }, { id: 'old-helper', name: helper, role: 'auxiliary' }], results: [{ playerId: 'a', rank: 1, finalScore: 9 }], godResult: { ...godResult } },
      { number: 2, referees: [{ id: 'judge-god', name: currentGod, role: 'god' }], results: [{ playerId: 'a', rank: 1, finalScore: 9 }], godResult: { ...godResult } },
    ],
    current: { referees: [], notes: {}, godResult, battleReports: [], combatReports: [] },
  };
  const scope = {
    formatStandingScore,
    room, session: { name: helper, role: 'judge' }, demoSkillActorId: null, auditRoundNumber: 0,
    serverInfo: {}, competitivePeople: () => [...room.players, { ...room.god, kind: 'god' }],
    competitionOrder: () => 0, competitionPlace: () => 1, competitionTied: () => false,
    standingStats: () => ({ highest: 9 }), historyPlaceMarkup: () => '01', roundAnimalInfo: () => null,
    profileNameMarkup: name => `<a href="/profile?name=${encodeURIComponent(name)}">${escape(name)}</a>`,
    escapeHTML: escape, playerName: id => id === 'god' ? room.god.name : room.players.find(player => player.id === id)?.name || id,
    traceMarkup: () => '', signed: score => String(score || 0), roleById: () => null,
    settlementAdjustmentsOpen: () => false, pendingSkills: () => [], settlementProgressMarkup: () => '',
    currentResults: () => [...room.rounds[1].results, room.current.godResult], skillCenterMarkup: () => '', combatMarkup: () => '',
    roomURL: () => '/arena?r=TEST12', roomTitleMarkup: () => '<h1>裁判参与历史</h1>', stepperMarkup: () => '',
  };
  const context = createContext(scope);
  scope.settlementFactsMarkup = (...args) => {
    factsUi.room = room;
    Object.assign(factsActions, { escapeHTML: scope.escapeHTML, playerName: scope.playerName,
      myPlayer: () => room.players.find(player => player.name === scope.session.name),
      isJudge: () => runInContext('isJudge()', context) });
    return settlementFactsMarkup(...args);
  };
  runInContext(`${judge}\n${finished}\n${settlement}\n${header}\n${refereeSeats}`, context);
  return { room, scope, context, helper, currentGod };
}

test('finished totals and selected rounds show archived auxiliary referees after removal', () => {
  const h = fixture();
  const totals = h.scope.finishedScoreDetailsMarkup();
  assert.match(totals, /第 1 局参与裁判/);
  assert.match(totals, /离开裁判#1234<\/a>（辅助裁判）/);
  assert.match(totals, /第 2 局参与裁判/);
  assert.equal((totals.match(/class="panel settlement-facts-panel"/g) || []).length, 2);
  assert.doesNotMatch(totals, /data-fact-action=/, 'archived fact panels stay read-only');
  h.scope.auditRoundNumber = 1;
  const first = h.scope.finishedScoreDetailsMarkup();
  assert.match(first, /离开裁判#1234<\/a>（辅助裁判）/);
  assert.doesNotMatch(first, /data-round-referees="2"/);
  assert.match(first, /data-settlement-facts="1"/);
  assert.doesNotMatch(first, /data-settlement-facts="2"/);
  h.scope.auditRoundNumber = 2;
  assert.doesNotMatch(h.scope.finishedScoreDetailsMarkup(), /离开裁判#1234/);
  assert.equal(runInContext('isJudge()', h.context), false, 'history cannot restore a departed judge membership');
});

test('historical God labels and score owners use the archived names after later transfers', () => {
  const h = fixture();
  h.scope.auditRoundNumber = 1;
  h.room.god.name = '下一位上帝#5000';
  h.room.judges = [{ name: h.room.god.name }];
  const html = h.scope.finishedScoreDetailsMarkup();
  assert.match(html, /现任上帝#1001<\/a>（上帝）/);
  assert.doesNotMatch(html, /下一位上帝#5000/);
  assert.equal((html.match(/离开裁判#1234<\/a>/g) || []).length, 1);
});

test('settlement shows the saved boundary roster and newly present judges once without auxiliary score rows', () => {
  const h = fixture();
  h.room.phase = 'settlement';
  h.room.current.referees = structuredClone(h.room.rounds[0].referees);
  h.room.judges.push({ id: 'new-helper', name: '新裁判#4001' }, { id: 'old-helper', name: h.helper });
  let html = h.scope.legacySettlementMarkup();
  assert.match(html, /本局参与裁判/);
  assert.match(html, /离开裁判#1234<\/a>（辅助裁判）/);
  assert.match(html, /新裁判#4001<\/a>（辅助裁判）/);
  assert.equal((html.match(/离开裁判#1234<\/a>/g) || []).length, 1);
  assert.equal((html.match(/data-settlement-player=/g) || []).length, 2, 'only the player and God score fixture appear in the score table');
  h.room.judges = h.room.judges.filter(referee => referee.name !== h.helper);
  html = h.scope.legacySettlementMarkup();
  assert.match(html, /离开裁判#1234<\/a>（辅助裁判）/);
  assert.doesNotMatch(html, /transfer-god|adjust-form/);
});

test('room headers keep departed participants as read-only labels and avoid duplicate active identities', () => {
  const h = fixture();
  let html = h.scope.roomHeaderMarkup();
  assert.match(html, /辅助裁判 <a[^>]*>离开裁判#1234/);
  assert.match(html, /离开裁判#1234/);
  assert.match(html, /选手视角/);
  assert.doesNotMatch(html, /transfer-god|confirm-dissolve-room/);
  h.room.phase = 'playing';
  assert.match(h.scope.roomHeaderMarkup(), /已参与裁判 <a[^>]*>离开裁判#1234/);
  h.room.judges.push({ name: h.helper });
  html = h.scope.roomHeaderMarkup();
  assert.equal((html.match(/离开裁判#1234<\/a>/g) || []).length, 1);
  assert.doesNotMatch(html, /已参与裁判/);
});

test('archived auxiliary seats remain visible without transfer controls even for a current judge', () => {
  const h = fixture();
  h.scope.session.name = h.currentGod;
  let html = h.scope.refereeSeatsMarkup();
  assert.match(html, /<span>辅助裁判<\/span>[\s\S]*离开裁判#1234/);
  assert.doesNotMatch(html, /data-action="transfer-god"/);
  h.room.phase = 'playing';
  html = h.scope.refereeSeatsMarkup();
  assert.match(html, /辅助裁判 · 已参与/);
  assert.doesNotMatch(html, /data-action="transfer-god"/);
  h.room.judges.push({ id: 'new-helper', name: '仍在场裁判#6000' });
  html = h.scope.refereeSeatsMarkup();
  assert.match(html, /data-judge-name="仍在场裁判#6000"/);
  assert.doesNotMatch(html, /data-judge-name="离开裁判#1234"/);
});

test('archived referee names are escaped and legacy rounds do not borrow the current auxiliary roster', () => {
  const h = fixture();
  h.room.rounds[0].referees[1].name = '<img src=x onerror=alert(1)>#1234';
  h.scope.auditRoundNumber = 1;
  const html = h.scope.finishedScoreDetailsMarkup();
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;#1234/);
  assert.doesNotMatch(html, /<img/);
  delete h.room.rounds[0].referees;
  h.room.judges.push({ name: '仅当前裁判#7000' });
  assert.doesNotMatch(h.scope.finishedScoreDetailsMarkup(), /仅当前裁判#7000/);
  assert.match(h.scope.finishedScoreDetailsMarkup(), /现任上帝#1001<\/a>（上帝）/);
});
