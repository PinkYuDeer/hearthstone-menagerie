import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { formatStandingScore } from '../../dist/js/tournament/standings.js';

const source = readTournamentSource();
const listFunction = source.slice(source.indexOf('function roomListMarkup(){'), source.indexOf('function historicalLobbyMarkup()'));
const clickStart = source.indexOf("document.addEventListener('click',async event=>{const button=event.target.closest('button')");
const clickHandler = source.slice(clickStart, source.indexOf('\n});', clickStart) + 5);

function harness(count = 81) {
  const rooms = Array.from({ length: count }, (_, i) => ({
    id: `match-${i + 1}`, joinCode: `H${String(i + 1).padStart(5, '0')}`,
    title: `历史赛事 ${i + 1}`, phase: 'finished', roundNumber: 3, plannedRounds: 3,
    winners: [{ id: 'p1', name: '获胜者#1234', score: 20.5 }],
  }));
  rooms.splice(2, 0, { id: 'active-match', title: '仍在进行', phase: 'playing', roundNumber: 1, plannedRounds: 3, occupied: 8 });
  let click;
  const list = { innerHTML: '', scrollIntoView() {}, querySelector() { return null; } };
  const context = vm.createContext({ rooms, list, formatStandingScore, app: {}, document: {
    addEventListener(type, handler) { if (type === 'click') click = handler; },
    getElementById() { return list; },
  } });
  const escapeDeclaration = source.split('\n').find(line => line.startsWith('const escapeHTML ='));
  vm.runInContext(`let room=null,session={role:'player'},hallView='history',historyPage=1;const historyPageSize=40;let roomList=rooms;const phaseLabels={playing:'游戏进行'};${escapeDeclaration}\n${listFunction}\n${clickHandler}`, context);
  return { rooms, list, read: expression => vm.runInContext(expression, context), click: (page, disabled = false) => click({ target: { closest: () => ({ disabled, dataset: { action: 'history-page', page: String(page) }, hasAttribute: () => false }) } }) };
}

test('archive limits each page to 40 completed matches and paginates without omissions', async () => {
  const h = harness();
  const first = h.read('roomListMarkup()');
  assert.equal((first.match(/data-room=/g) || []).length, 40);
  assert.match(first, /data-room="match-40"/);
  assert.doesNotMatch(first, /data-room="match-41"|仍在进行/);
  assert.match(first, /共 81 场 · 1–40 场/);
  assert.match(first, /data-page="0" disabled/);
  await h.click(2);
  assert.equal((h.list.innerHTML.match(/data-room=/g) || []).length, 40);
  assert.match(h.list.innerHTML, /data-room="match-41"/);
  assert.match(h.list.innerHTML, /data-room="match-80"/);
  await h.click(3);
  assert.equal((h.list.innerHTML.match(/data-room=/g) || []).length, 1);
  assert.match(h.list.innerHTML, /共 81 场 · 81–81 场/);
  assert.match(h.list.innerHTML, /data-page="4" disabled/);
  await h.click(2);
  assert.match(h.list.innerHTML, /共 81 场 · 41–80 场/);
});

test('refresh clamps the page after matches resume or disappear, including an empty archive', async () => {
  const h = harness();
  await h.click(3);
  h.rooms.splice(35);
  assert.equal((h.read('roomListMarkup()').match(/data-room=/g) || []).length, 34);
  assert.equal(h.read('historyPage'), 1);
  h.rooms.splice(0);
  const empty = h.read('roomListMarkup()');
  assert.match(empty, /empty-state/);
  assert.doesNotMatch(empty, /history-pagination/);
  assert.equal(h.read('historyPage'), 1);
});

test('archive renders tied winners safely and rounds fractional scores without changing results', () => {
  const h = harness(1);
  h.rooms[0].title = '<img onerror="alert(1)">';
  h.rooms[0].winners = [
    { id: 'god', name: '上帝<&>#2345', score: -0.5 },
    { id: 'player', name: '选手#1234', score: 0 },
    { id: 'third', name: '循环小数#4567', score: 17.333333333333332 },
    { id: 'fourth', name: '选手#2345', score: 15.25 },
    { id: 'fifth', name: '选手#3456', score: 20 },
  ];
  const markup = h.read('roomListMarkup()');
  assert.match(markup, /并列获胜/);
  assert.match(markup, /上帝&lt;&amp;&gt;#2345/);
  assert.match(markup, /history-winner-score">-0\.5<small> 分/);
  assert.match(markup, /history-winner-score">0<small> 分/);
  assert.match(markup, /history-winner-score">17\.33<small> 分/);
  assert.match(markup, /history-winner-score">15\.25<small> 分/);
  assert.match(markup, /history-winner-score">20<small> 分/);
  assert.doesNotMatch(markup, /17\.333/);
  assert.equal(h.rooms[0].winners[2].score, 17.333333333333332);
  assert.doesNotMatch(markup, /<img|获胜者待同步/);
  delete h.rooms[0].winners;
  assert.match(h.read('roomListMarkup()'), /获胜者待同步/);
});

test('pagination ignores disabled or invalid clicks and leaves active room browsing unchanged', async () => {
  const h = harness();
  await h.click(2, true);
  await h.click('invalid');
  assert.equal(h.read('historyPage'), 1);
  h.read("hallView='active'");
  await h.click(2);
  const markup = h.read('roomListMarkup()');
  assert.equal(h.read('historyPage'), 1);
  assert.match(markup, /data-room="active-match"/);
  assert.doesNotMatch(markup, /历史赛事|history-pagination|history-room-grid/);
});
