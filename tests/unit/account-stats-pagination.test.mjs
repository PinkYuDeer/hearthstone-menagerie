import test from 'node:test';
import assert from 'node:assert/strict';
import { accountStats } from '../../lib/account-stats.mjs';
import { createAccountHttp } from '../../lib/account-http.mjs';

const accountName = '历次比赛#1234';

function history(count = 23) {
  const rooms = Array.from({ length: count }, (_, index) => ({
    id: `match-${String(index + 1).padStart(2, '0')}`,
    title: `比赛 ${index + 1}`, phase: 'finished', roundNumber: 1,
    createdAt: `2026-10-${String(index + 1).padStart(2, '0')}T12:00:00Z`,
    players: [{ id: 'player', name: accountName }],
    rounds: [{
      number: 1, confirmedAt: '2026-10-23T13:00:00Z', picks: { player: 21 },
      results: [{ playerId: 'player', rank: index % 2 + 1, baseScore: 10, skillScore: index / 2, adjustment: -1, finalScore: 9 + index / 2 }],
    }],
  }));
  return { rooms: Object.fromEntries(rooms.map(room => [room.id, room])) };
}

function mixedHistory() {
  const engine = history();
  engine.rooms['match-01'].rounds[0].results[0].finalScore = 0;
  engine.rooms['match-02'].rounds[0].results[0].finalScore = -2;
  const additions = [
    { id: 'player-pending', players: [{ id: 'player', name: accountName }] },
    { id: 'god-pending', god: { id: 'god', name: accountName } },
    { id: 'judge-only', judges: [{ name: accountName }] },
    { id: 'god-zero', god: { id: 'god', name: accountName }, rounds: [{
      number: 1, confirmedAt: '2026-10-23T13:00:00Z', results: [],
      godResult: { playerId: 'god', judgeName: accountName, finalScore: 0, borrowedRoleId: 21 },
    }] },
    { id: 'god-positive', god: { id: 'god', name: accountName }, rounds: [{
      number: 1, confirmedAt: '2026-10-23T13:00:00Z', results: [],
      godResult: { playerId: 'god', judgeName: accountName, finalScore: 3, borrowedRoleId: 12 },
    }] },
  ];
  for (const [index, addition] of additions.entries()) {
    engine.rooms[addition.id] = {
      title: addition.id, phase: 'playing', roundNumber: 1, players: [], rounds: [],
      createdAt: `2026-10-${24 + index}T12:00:00Z`, ...addition,
    };
  }
  return engine;
}

test('history pages retain full summary and animal totals while returning ten newest matches', () => {
  const engine = history();
  const full = accountStats(engine, accountName);
  const first = accountStats(engine, accountName, { page: 1 });
  const second = accountStats(engine, accountName, { page: 2 });
  const last = accountStats(engine, accountName, { page: 3 });
  assert.equal(full.matches.length, 23, 'existing callers still receive unpaginated history');
  assert.equal(Object.hasOwn(full, 'pagination'), false);
  assert.deepEqual(first.pagination, { page: 1, pageSize: 10, total: 23, pageCount: 3 });
  assert.deepEqual(second.pagination, { page: 2, pageSize: 10, total: 23, pageCount: 3 });
  assert.deepEqual(last.pagination, { page: 3, pageSize: 10, total: 23, pageCount: 3 });
  for (const page of [first, second, last]) {
    assert.deepEqual(page.summary, full.summary, 'summary is never restricted to the current page');
    assert.deepEqual(page.animals, full.animals, 'animal use is never restricted to the current page');
  }
  assert.deepEqual(first.matches, full.matches.slice(0, 10));
  assert.deepEqual(second.matches, full.matches.slice(10, 20));
  assert.deepEqual(last.matches, full.matches.slice(20));
  assert.deepEqual([...first.matches, ...second.matches, ...last.matches], full.matches);
  assert.equal(first.matches[0].roomId, 'match-23');
  assert.equal(last.matches.at(-1).roomId, 'match-01');
  assert.equal(first.matches[0].details[0].baseScore, 10);
  assert.equal(first.matches[0].details[0].skillScore, 11);
  assert.equal(first.matches[0].details[0].adjustment, -1);
});

test('history clamps an oversized page and keeps an empty history on page one', () => {
  const last = accountStats(history(11), accountName, { page: Number.MAX_SAFE_INTEGER, includeAnimals: false });
  assert.deepEqual(last.pagination, { page: 2, pageSize: 10, total: 11, pageCount: 2 });
  assert.deepEqual(last.matches.map(match => match.roomId), ['match-01']);
  assert.equal(last.summary.tournaments, 11);
  assert.equal(Object.hasOwn(last, 'animals'), false);
  const empty = accountStats(history(0), accountName, { page: 99 });
  assert.deepEqual(empty.pagination, { page: 1, pageSize: 10, total: 0, pageCount: 1 });
  assert.deepEqual(empty.matches, []);
  assert.equal(empty.summary.tournaments, 0);
});

test('direct callers may request a different page size with stable date and ID ordering', () => {
  const engine = history(11);
  engine.rooms['match-10'].createdAt = engine.rooms['match-11'].createdAt;
  const paged = accountStats(engine, accountName, { page: 2, pageSize: 3 });
  const full = accountStats(engine, accountName);
  assert.deepEqual(full.matches.slice(0, 2).map(match => match.roomId), ['match-10', 'match-11']);
  assert.deepEqual(paged.pagination, { page: 2, pageSize: 3, total: 11, pageCount: 4 });
  assert.deepEqual(paged.matches, full.matches.slice(3, 6));
  for (const options of [{ page: 0 }, { page: 1.5 }, { page: 1, pageSize: 0 }, { page: 1, pageSize: Infinity }]) {
    assert.throws(() => accountStats(engine, accountName, options), RangeError);
  }
});

function httpFixture(engine = history()) {
  let statsCalls = 0;
  const http = createAccountHttp({
    accounts: { publicProfile: name => name === accountName ? { name: accountName } : null },
    engine,
    stats: (name, options) => { statsCalls++; return accountStats(engine, name, options); },
    json(response, status, data) { response.status = status; response.data = data; },
  });
  async function request(path, authenticated = true) {
    const response = { setHeader() {} };
    await http.handle({ method: 'GET', headers: {}, ...(authenticated ? { account: { name: accountName } } : {}) }, response, new URL(path, 'http://localhost'));
    return response;
  }
  return { request, calls: () => statsCalls };
}

test('account stats HTTP defaults to five records and validates strictly positive decimal page numbers', async () => {
  const fixture = httpFixture();
  const first = await fixture.request('/api/account/stats');
  assert.equal(first.status, 200);
  assert.deepEqual(first.data.pagination, { page: 1, pageSize: 5, total: 23, pageCount: 5 });
  assert.equal(first.data.matches.length, 5);
  assert.equal(Object.hasOwn(first.data, 'animals'), false);
  const second = await fixture.request('/api/account/stats?page=2');
  assert.equal(second.data.matches.length, 5);
  assert.equal(second.data.matches[0].roomId, 'match-18');
  assert.deepEqual(second.data.summary, first.data.summary);
  const last = await fixture.request('/api/account/stats?page=999');
  assert.equal(last.data.pagination.page, 5);
  assert.equal(last.data.matches.length, 3);
  const before = fixture.calls();
  for (const page of ['', '0', '-1', '1.5', '01', '1e2', '0x10', 'NaN', 'Infinity', ' 2 ', '9007199254740992']) {
    await assert.rejects(fixture.request(`/api/account/stats?page=${encodeURIComponent(page)}`), { status: 400 }, page);
  }
  assert.equal(fixture.calls(), before, 'invalid pages must not compute the match history');
  await assert.rejects(fixture.request('/api/account/stats', false), { status: 401 });
});

test('account stats HTTP accepts 5, 10 or 15 records per page and rejects other page sizes before computing history', async () => {
  const fixture = httpFixture();
  const full = accountStats(history(), accountName);
  for (const pageSize of [5, 10, 15]) {
    const first = await fixture.request(`/api/account/stats?pageSize=${pageSize}`);
    assert.equal(first.status, 200);
    assert.deepEqual(first.data.pagination, { page: 1, pageSize, total: 23, pageCount: Math.ceil(23 / pageSize) });
    assert.deepEqual(first.data.matches, full.matches.slice(0, pageSize));
    const second = await fixture.request(`/api/account/stats?page=2&pageSize=${pageSize}`);
    assert.deepEqual(second.data.matches, full.matches.slice(pageSize, pageSize * 2));
    const last = await fixture.request(`/api/account/stats?page=999&pageSize=${pageSize}`);
    assert.equal(last.data.pagination.page, Math.ceil(23 / pageSize));
    assert.deepEqual(last.data.matches, full.matches.slice((Math.ceil(23 / pageSize) - 1) * pageSize));
    for (const response of [first, second, last]) {
      assert.deepEqual(response.data.summary, full.summary);
      assert.equal(Object.hasOwn(response.data, 'animals'), false);
    }
  }
  const before = fixture.calls();
  for (const pageSize of ['', '0', '-5', '1', '20', '5.0', '05', '1e1', '0x0f', 'NaN', 'Infinity', ' 5 ', '9007199254740992']) {
    await assert.rejects(fixture.request(`/api/account/stats?pageSize=${encodeURIComponent(pageSize)}`), { status: 400 }, pageSize);
  }
  assert.equal(fixture.calls(), before, 'invalid page sizes must not compute the match history');
});

test('public profile stats remain summary-only even when a page number is supplied', async () => {
  const fixture = httpFixture();
  const response = await fixture.request(`/api/profile/stats?name=${encodeURIComponent(accountName)}&page=2`);
  assert.equal(response.status, 200);
  assert.deepEqual(Object.keys(response.data), ['summary']);
  assert.equal(response.data.summary.tournaments, 23);
  assert.equal(response.data.summary.rounds, 23);
  assert.equal(Object.hasOwn(response.data, 'matches'), false);
  assert.equal(Object.hasOwn(response.data, 'pagination'), false);
});

test('score filters keep zero and negative confirmed results and exclude pending games and pure referee participation', () => {
  const engine = mixedHistory();
  const full = accountStats(engine, accountName);
  const scored = accountStats(engine, accountName, { score: 'scored' });
  assert.equal(full.matches.length, 28, 'direct callers keep all participation by default');
  assert.equal(scored.matches.length, 25);
  assert.deepEqual(scored.summary, full.summary);
  assert.deepEqual(scored.animals, full.animals);
  assert.deepEqual(scored.matches, full.matches.filter(match => match.details.length));
  for (const id of ['match-01', 'match-02', 'god-zero', 'god-positive']) {
    assert.ok(scored.matches.some(match => match.roomId === id), id);
  }
  for (const id of ['player-pending', 'god-pending', 'judge-only']) {
    assert.equal(scored.matches.some(match => match.roomId === id), false, id);
  }
});

test('role filters combine with score filters before pagination and preserve all-history summary and animal aggregates', () => {
  const engine = mixedHistory();
  const full = accountStats(engine, accountName);
  const players = accountStats(engine, accountName, { score: 'scored', role: 'player', page: 999 });
  assert.deepEqual(players.pagination, { page: 3, pageSize: 10, total: 23, pageCount: 3 });
  assert.deepEqual(players.matches.map(match => match.roomId), ['match-03', 'match-02', 'match-01']);
  const gods = accountStats(engine, accountName, { score: 'scored', role: 'god', page: 999 });
  assert.deepEqual(gods.pagination, { page: 1, pageSize: 10, total: 2, pageCount: 1 });
  assert.deepEqual(gods.matches.map(match => match.roomId), ['god-positive', 'god-zero']);
  const allGods = accountStats(engine, accountName, { score: 'all', role: 'god', page: 1 });
  assert.equal(allGods.pagination.total, 3);
  assert.ok(allGods.matches.some(match => match.roomId === 'god-pending'));
  const allPlayers = accountStats(engine, accountName, { role: 'player', page: 1 });
  assert.equal(allPlayers.pagination.total, 24);
  assert.ok(allPlayers.matches.some(match => match.roomId === 'player-pending'));
  for (const result of [players, gods, allGods, allPlayers]) {
    assert.deepEqual(result.summary, full.summary);
    assert.deepEqual(result.animals, full.animals);
  }
  for (const options of [{ score: '' }, { score: 'pending' }, { role: 'judge' }, { role: 'PLAYER' }]) {
    assert.throws(() => accountStats(engine, accountName, options), RangeError);
  }
});

test('HTTP defaults to scored participation and supports all participation and combined role filtering', async () => {
  const fixture = httpFixture(mixedHistory());
  const first = await fixture.request('/api/account/stats');
  assert.deepEqual(first.data.pagination, { page: 1, pageSize: 5, total: 25, pageCount: 5 });
  assert.equal(first.data.summary.tournaments, 28);
  assert.ok(first.data.matches.every(match => match.details.length > 0));
  const all = await fixture.request('/api/account/stats?score=all');
  assert.equal(all.data.pagination.total, 28);
  for (const id of ['player-pending', 'god-pending', 'judge-only']) {
    assert.ok(all.data.matches.some(match => match.roomId === id), id);
  }
  const gods = await fixture.request('/api/account/stats?score=scored&role=god&page=2');
  assert.deepEqual(gods.data.pagination, { page: 1, pageSize: 5, total: 2, pageCount: 1 });
  assert.ok(gods.data.matches.every(match => match.role === 'god'));
  const players = await fixture.request('/api/account/stats?role=player&page=5');
  assert.equal(players.data.matches.length, 3);
  assert.ok(players.data.matches.every(match => match.role === 'player'));
  const largerPlayerPage = await fixture.request('/api/account/stats?score=scored&role=player&page=2&pageSize=15');
  assert.deepEqual(largerPlayerPage.data.pagination, { page: 2, pageSize: 15, total: 23, pageCount: 2 });
  assert.equal(largerPlayerPage.data.matches.length, 8);
  assert.ok(largerPlayerPage.data.matches.every(match => match.role === 'player' && match.details.length));
  const largerGodPage = await fixture.request('/api/account/stats?score=all&role=god&page=2&pageSize=10');
  assert.deepEqual(largerGodPage.data.pagination, { page: 1, pageSize: 10, total: 3, pageCount: 1 });
  assert.ok(largerGodPage.data.matches.some(match => match.roomId === 'god-pending'));
  for (const data of [all.data, gods.data, players.data, largerPlayerPage.data, largerGodPage.data]) assert.deepEqual(data.summary, first.data.summary);
  const before = fixture.calls();
  for (const query of ['score=', 'score=positive', 'role=', 'role=judge', 'role=Player', 'score=%20all%20']) {
    await assert.rejects(fixture.request('/api/account/stats?' + query), { status: 400 }, query);
  }
  assert.equal(fixture.calls(), before);
  const publicStats = await fixture.request(`/api/profile/stats?name=${encodeURIComponent(accountName)}&score=scored&role=god&page=2`);
  assert.deepEqual(publicStats.data, { summary: first.data.summary });
});
