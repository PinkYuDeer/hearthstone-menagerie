import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';

test('five leading opposition API votes void a topic, persist its timeline, and close further participation', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-discussion-opposition-threshold-'));
  const dataFile = join(directory, 'rooms.json');
  let server, base;
  async function start() {
    server = await createServer({ authEnabled: false, dataFile });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}`;
  }
  async function stop() {
    server.closeEventStreams?.();
    server.closeAllConnections?.();
    if (server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
  t.after(async () => { if (server) await stop(); await rm(directory, { recursive: true, force: true }); });
  async function api(path, { token, body, expected = 200 } = {}) {
    const response = await fetch(`${base}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const result = await response.json();
    assert.equal(response.status, expected, `${path}: ${JSON.stringify(result)}`);
    return result;
  }
  await start();
  const author = await api('/api/session', { body: { name: '议题作者#1234', role: 'player' }, expected: 201 });
  const topic = (await api('/api/discussions', { token: author.token, expected: 201,
    body: { kind: 'new', title: '反对门槛测试', animalName: '提议一个全新机制', body: '这是一份完整的机制设计方案' },
  })).discussion;
  const path = `/api/discussions/${topic.id}`;
  const reason = '这个机制需要更多测试来确认它对平衡的影响';
  let fifth;
  for (let i = 0; i < 5; i++) {
    const session = await api('/api/session', { body: { name: `反对玩家${i}#5678`, role: 'player' }, expected: 201 });
    fifth = (await api(`${path}/vote`, { token: session.token, body: { direction: 'down', voted: true, reason } })).discussion;
    assert.equal(fifth.status, i === 4 ? 'voided' : 'pending');
  }
  assert.equal(fifth.opposeCount, 5);
  assert.equal(fifth.voteCount, 0);
  assert.equal(fifth.timeline.direction, 'down');
  assert.ok(fifth.timeline.oppositionReachedAt);
  assert.equal(fifth.timeline.voidedAt, fifth.timeline.oppositionReachedAt);
  assert.equal(fifth.canEdit, false);
  assert.equal((await api('/api/discussions?status=voided')).statusCounts.voided, 1);
  assert.equal((await api('/api/discussions?status=voided')).items[0].id, topic.id);
  await api(`${path}/vote`, { token: author.token, body: { voted: true, reason }, expected: 409 });
  await api(`${path}/comments`, { token: author.token, body: { body: '关闭后的新留言' }, expected: 409 });
  await stop();
  await start();
  const restored = (await api(path)).discussion;
  assert.equal(restored.status, 'voided');
  assert.deepEqual(restored.timeline, fifth.timeline);
  assert.equal(restored.opposeCount, 5);
  assert.deepEqual(restored.oppositions.map(({ canModerate, ...item }) => item), fifth.oppositions.map(({ canModerate, ...item }) => item));
});
