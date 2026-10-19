import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';

test('topic opposition API validates reasons, switches exclusively, persists and keeps external support totals', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-discussion-opposition-'));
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
    const value = await response.json();
    assert.equal(response.status, expected, `${path}: ${JSON.stringify(value)}`);
    return value;
  }
  const session = (name, role = 'player') => api('/api/session', { body: { name, role }, expected: 201 });
  await start();
  const author = await session('议题作者#1234');
  const voter = await session('反对玩家#5678');
  const { discussion: topic } = await api('/api/discussions', { token: author.token, expected: 201, body: { kind: 'new', title: '测试动物', animalName: '提议新技能', body: '技能的完整设计方案' } });
  const topicPath = `/api/discussions/${topic.id}`, votePath = `${topicPath}/vote`;
  const reason = '这个机制需要更多测试来确认它对平衡的影响';
  await api(votePath, { body: { direction: 'down', voted: true, reason, token: voter.token }, expected: 401 });
  await api(votePath, { token: voter.token, body: { direction: 'unknown', voted: true, reason }, expected: 400 });
  for (const invalid of [undefined, '字'.repeat(10), '字'.repeat(2001), `${reason}， \n。`]) {
    await api(votePath, { token: voter.token, body: { direction: 'down', voted: true, reason: invalid }, expected: 400 });
  }
  const supported = (await api(votePath, { token: voter.token, body: { voted: true, reason } })).discussion;
  assert.equal(supported.voteCount, 1);
  await api(votePath, { token: voter.token, body: { direction: 'down', voted: true, reason: '太短' }, expected: 400 });
  assert.deepEqual((await api(topicPath)).discussion.boosts, supported.boosts);
  const opposed = (await api(votePath, { token: voter.token, body: { direction: 'down', voted: true, reason } })).discussion;
  assert.equal(opposed.voteCount, 0);
  assert.equal(opposed.opposeCount, 1);
  assert.equal(opposed.votedByMe, false);
  assert.equal(opposed.opposedByMe, true);
  assert.deepEqual(opposed.boosts, []);
  const rotated = await session(voter.name, 'judge');
  const retry = (await api(votePath, { token: rotated.token, body: { direction: 'down', voted: true } })).discussion;
  assert.deepEqual(retry.oppositions, opposed.oppositions);
  assert.equal(retry.updatedAt, opposed.updatedAt);
  assert.equal((await api(votePath, { token: voter.token, body: { voted: false } })).discussion.opposedByMe, true);
  const listed = (await api('/api/discussions', { token: rotated.token })).items.find(item => item.id === topic.id);
  assert.equal(listed.voteCount, 0);
  assert.equal(listed.votedByMe, false);
  assert.equal(listed.opposedByMe, true);
  await stop();
  await start();
  const restoredSession = await session(voter.name);
  const restored = (await api(topicPath, { token: restoredSession.token })).discussion;
  assert.equal(restored.opposedByMe, true);
  assert.equal(restored.opposeCount, 1);
  assert.deepEqual(restored.oppositions, opposed.oppositions);
  const withdrawn = (await api(votePath, { token: restoredSession.token, body: { direction: 'down', voted: false } })).discussion;
  assert.equal(withdrawn.opposedByMe, false);
  assert.deepEqual(withdrawn.oppositions, []);
  await api(votePath, { token: restoredSession.token, body: { direction: 'down', voted: true, reason } });
  const switched = (await api(votePath, { token: restoredSession.token, body: { voted: true, reason } })).discussion;
  assert.equal(switched.voteCount, 1);
  assert.equal(switched.opposeCount, 0);
  assert.equal(switched.votedByMe, true);
  assert.deepEqual(switched.oppositions, []);
});
