import test from 'node:test';
import assert from 'node:assert/strict';
import { createBattlegroundsArtCache } from '../lib/battlegrounds-art.mjs';

const jpeg = () => new Response(new Uint8Array([255, 216, 255, 224, 0, 1]), { headers: { 'content-type': 'image/jpeg' } });

test('art cache accepts only pinned card identities and a fixed nonredirecting JPEG origin', async () => {
  const requests = [], cache = createBattlegroundsArtCache({ fetcher: async (...args) => { requests.push(args); return jpeg(); } });
  for (const id of ['../BG35_814', 'https://example.com/', 'UNKNOWN_UNPINNED', '__proto__']) assert.equal((await cache.get(id)).status, 404);
  assert.equal(requests.length, 0);
  assert.equal((await cache.get('BG35_814')).status, 200);
  const [url, options] = requests[0];
  assert.equal(url, 'https://art.hearthstonejson.com/v1/256x/BG35_814.jpg');
  assert.equal(options.redirect, 'error'); assert.equal(options.headers.accept, 'image/jpeg');
  await cache.get('BG35_814'); assert.equal(requests.length, 1, 'repeat art is served from memory');
});

test('art cache bounds decoded input and backs off missing or nonimage responses', async () => {
  let clock = 0, calls = 0;
  const cache = createBattlegroundsArtCache({ now: () => clock, fetcher: async () => {
    calls++; return new Response('not an image', { headers: { 'content-type': 'text/html' } });
  } });
  assert.equal((await cache.get('BG35_814')).status, 404);
  await cache.get('BG35_814'); assert.equal(calls, 1);
  clock += 300001; await cache.get('BG35_814'); assert.equal(calls, 2);
  for (const response of [new Response(new Uint8Array(262145), { headers: { 'content-type': 'image/jpeg' } }),
    new Response('bad jpeg', { headers: { 'content-type': 'image/jpeg' } })]) {
    const invalid = createBattlegroundsArtCache({ fetcher: async () => response });
    assert.equal((await invalid.get('BG35_814')).status, 404);
  }
});

test('art downloads coalesce duplicates, queue visible cards and bound upstream concurrency', async () => {
  let active = 0, peak = 0, calls = 0; const release = [];
  const cache = createBattlegroundsArtCache({ fetcher: async () => {
    calls++; active++; peak = Math.max(peak, active);
    await new Promise(resolve => release.push(resolve)); active--; return jpeg();
  } });
  const ids = ['BG35_814', 'BG35_814_G', 'BG29_815', 'BG29_815_G', 'BG_LOE_077', 'TB_BaconUps_045'];
  const first = ids.map(id => cache.get(id)), repeated = cache.get(ids[0]);
  assert.equal(calls, 4);
  while (release.length || active) { release.splice(0).forEach(done => done()); await new Promise(resolve => setImmediate(resolve)); }
  const all = await Promise.all([...first, repeated]);
  assert.ok(all.every(result => result.status === 200)); assert.equal(calls, ids.length); assert.equal(peak, 4);
});

test('art LRU evicts old bytes within a fixed budget and never writes a disk cache', async () => {
  let calls = 0;
  const cache = createBattlegroundsArtCache({ maxBytes: 6, fetcher: async () => { calls++; return jpeg(); } });
  await cache.get('BG35_814'); await cache.get('BG29_815'); await cache.get('BG35_814');
  assert.equal(calls, 3);
});
