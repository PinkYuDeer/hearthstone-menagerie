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

function httpFixture() {
  const engine = history();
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

test('account stats HTTP defaults to ten records and validates strictly positive decimal page numbers', async () => {
  const fixture = httpFixture();
  const first = await fixture.request('/api/account/stats');
  assert.equal(first.status, 200);
  assert.deepEqual(first.data.pagination, { page: 1, pageSize: 10, total: 23, pageCount: 3 });
  assert.equal(first.data.matches.length, 10);
  assert.equal(Object.hasOwn(first.data, 'animals'), false);
  const second = await fixture.request('/api/account/stats?page=2');
  assert.equal(second.data.matches.length, 10);
  assert.deepEqual(second.data.summary, first.data.summary);
  const last = await fixture.request('/api/account/stats?page=999');
  assert.equal(last.data.pagination.page, 3);
  assert.equal(last.data.matches.length, 3);
  const before = fixture.calls();
  for (const page of ['', '0', '-1', '1.5', '01', '1e2', '0x10', 'NaN', 'Infinity', ' 2 ', '9007199254740992']) {
    await assert.rejects(fixture.request(`/api/account/stats?page=${encodeURIComponent(page)}`), { status: 400 }, page);
  }
  assert.equal(fixture.calls(), before, 'invalid pages must not compute the match history');
  await assert.rejects(fixture.request('/api/account/stats', false), { status: 401 });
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
