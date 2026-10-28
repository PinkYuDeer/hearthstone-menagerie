import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from '../../server.mjs';

// Room changes reach browsers when they happen: a change after a quiet period
// is pushed at once, and only a burst within the minimum gap is merged.
test('live room updates are pushed immediately and only bursts are merged', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-sse-publish-'));
  const gapMs = 1500;
  const server = await createServer({ authEnabled: false, dataFile: join(directory, 'rooms.json'), persistenceMode: 'legacy',
    ssePublishIntervalMs: gapMs, engineOptions: { randomInt: () => 0, godWorkflowVersion: 1, draftWorkflowVersion: 2 } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`, controller = new AbortController();
  t.after(async () => {
    controller.abort(); server.closeEventStreams(); server.closeAllConnections();
    await new Promise(done => server.close(done)); await rm(directory, { recursive: true, force: true });
  });
  async function api(path, { method = 'GET', token, body, status = 200 } = {}) {
    const response = await fetch(base + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const result = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(result)}`);
    return result;
  }
  const session = (name, role = 'player') => api('/api/session', { method: 'POST', body: { name, role }, status: 201 });
  const judge = await session('裁判#9000', 'judge');
  const { room } = await api('/api/rooms', { method: 'POST', token: judge.token, body: { title: '推送测试' }, status: 201 });
  const joinSeat = async (actor, seat) => {
    const current = (await api(`/api/rooms/${room.id}`)).room;
    await api(`/api/rooms/${room.id}/actions`, { method: 'POST', token: actor.token, body: { type: 'join', seat, revision: current.revision } });
  };
  const players = await Promise.all([1, 2, 3, 4].map(seat => session(`选手${seat}#100${seat}`)));

  const response = await fetch(`${base}/api/rooms/${room.id}/events?token=${encodeURIComponent(judge.token)}`, { signal: controller.signal });
  const reader = response.body.getReader(), decoder = new TextDecoder(), arrivals = [];
  let buffered = '';
  void (async () => {
    try {
      for (;;) {
        const part = await reader.read(); if (part.done) return;
        buffered += decoder.decode(part.value, { stream: true });
        while (buffered.includes('\n\n')) {
          const end = buffered.indexOf('\n\n'), message = buffered.slice(0, end); buffered = buffered.slice(end + 2);
          const data = message.split('\n').find(line => line.startsWith('data: '));
          if (data) arrivals.push({ at: Date.now(), room: JSON.parse(data.slice(6)).room });
        }
      }
    } catch { /* aborted at teardown */ }
  })();
  const until = async (predicate, ms = 3000) => {
    const limit = Date.now() + ms;
    while (!predicate()) { assert.ok(Date.now() < limit, 'expected a live update'); await delay(10); }
  };
  await until(() => arrivals.length === 1); // initial snapshot
  await delay(gapMs + 50);

  // A single change after a quiet period arrives without waiting for the gap.
  let started = Date.now();
  await joinSeat(players[0], 1);
  await until(() => arrivals.length === 2);
  assert.ok(arrivals[1].at - started < gapMs / 2, `isolated change took ${arrivals[1].at - started} ms`);
  assert.equal(arrivals[1].room.players.length, 1);

  // A burst right after it is merged into one trailing update with the latest room.
  started = Date.now();
  await joinSeat(players[1], 2); await joinSeat(players[2], 3); await joinSeat(players[3], 4);
  await until(() => arrivals.at(-1).room.players.length === 4);
  const burst = arrivals.slice(2);
  assert.ok(burst.length <= 2, `burst produced ${burst.length} updates`);
  assert.ok(burst.at(-1).at - arrivals[1].at >= gapMs - 50, 'the merged update respects the minimum gap');
  await delay(gapMs + 50);
  assert.equal(arrivals.length, 2 + burst.length, 'no extra update without a change');
});
