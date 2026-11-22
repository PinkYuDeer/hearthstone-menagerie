import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestEngine } from '#test/server/support/engine.mjs';
import { httpFixture } from '#test/server/support/http.mjs';

test('profile stats panel → view=summary returns the summaries without match records; history keeps them; other views are refused', async t => {
  const engine = createTestEngine();
  const judge = engine.createSession({ name: 'StatsJudge#1001', role: 'judge' });
  const room = engine.createRoom(judge.token, { title: 'Stats view fixture', plannedRounds: 3 });
  const owner = engine.createSession({ name: 'StatsOwner#1001', role: 'player' });
  const h = await httpFixture(t, { engine, room }, { authenticated: true });
  await h.register(owner);
  const summary = await h.request('/api/account/stats?view=summary', { actor: owner });
  assert.equal(summary.status, 200, JSON.stringify(summary.data));
  assert.deepEqual([Object.hasOwn(summary.data, 'summary'), Object.hasOwn(summary.data, 'matches')], [true, false]);
  assert.equal(Object.hasOwn((await h.request('/api/account/stats', { actor: owner })).data, 'matches'), true);
  assert.equal((await h.request('/api/account/stats?view=all', { actor: owner })).status, 400);
});
