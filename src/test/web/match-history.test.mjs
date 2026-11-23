import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInThisContext } from 'node:vm';
import { roomDom } from '#test/web/support/room-dom.mjs';

const web = new URL('../../main/web/', import.meta.url);
const match = { roomId: 'room-1', joinCode: 'ABC123', title: '周末内战', status: 'finished', role: 'player', rounds: 1, totalScore: 7,
  place: 2, tied: false, animals: [{ animalKey: 'fox', name: '狐狸' }],
  details: [{ round: 1, animal: '狐狸', rank: 2, baseScore: 7, skillScore: 0, adjustment: 0, finalScore: 7, skillDetails: [] }] };

test('/matches page → reads the signed-in account\'s scored matches, a filter change asks the server again from page 1', async t => {
  const { document, window } = roomDom(t, 'http://localhost/matches');
  const page = readFileSync(new URL('matches.html', web), 'utf8');
  document.body.innerHTML = /<body[^>]*>([\s\S]*)<\/body>/.exec(page)[1];
  const requests = [], previous = { fetch: globalThis.fetch, ready: globalThis.ZooAccountReady };
  globalThis.fetch = async url => { requests.push(String(url));
    return { ok: true, status: 200, json: async () => ({ summary: { tournaments: 1 }, matches: [requests.length === 1 ? match : { ...match, joinCode: null }], pagination: { page: 1, total: 1 } }) }; };
  globalThis.ZooAccountReady = Promise.resolve({ id: 'account-1', name: 'Viewer#1001' });
  const listener = globalThis.addEventListener;
  globalThis.addEventListener = listener ?? (() => {});
  t.after(() => { globalThis.fetch = previous.fetch; globalThis.ZooAccountReady = previous.ready; globalThis.addEventListener = listener;
    delete globalThis.ZooMatchRecords; });
  for (const file of ['js/match-records.js', 'js/match-history.js']) runInThisContext(readFileSync(new URL(file, web), 'utf8'));
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));
  await settle(); await settle();
  assert.deepEqual(requests, ['/api/account/stats']);
  assert.equal(document.querySelectorAll('#match-history-list .account-match').length, 1);
  assert.equal(document.querySelector('#match-history-list a.account-button').getAttribute('href'), '/arena?r=ABC123');
  const role = document.getElementById('match-history-role');
  role.value = 'god';
  role.dispatchEvent(new window.Event('change'));
  await settle(); await settle();
  assert.equal(document.querySelector('#match-history-list a.account-button').getAttribute('href'), '/arena?r=room-1');
  assert.deepEqual(requests.at(-1), '/api/account/stats?role=god');
});
