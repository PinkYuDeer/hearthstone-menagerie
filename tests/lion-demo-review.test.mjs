import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { lionDemoFixture } from './helpers/lion-demo-fixture.mjs';
import { applyFormalDemoCompanion, projectFormalDemoCompanion } from '../lib/formal-demo-adapter.mjs';

const runtime = { window: {} };
runInNewContext(readFileSync(new URL('../dist/js/roles.js', import.meta.url), 'utf8'), runtime);
runtime.ZOO_ROLES = runtime.window.ZOO_ROLES;
runInNewContext(readFileSync(new URL('../dist/js/formal-companion.js', import.meta.url), 'utf8'), runtime);
const coins = g => g.room().players.map(player => g.entry.engine.demoRefreshBalance(g.room(), player.id));
const protectedState = g => ({ coins: coins(g), graduation: structuredClone(g.entry.graduation),
  sessions: structuredClone(g.entry.engine.sessions), refreshes: structuredClone(g.room().current.animalRefreshes ?? []),
  totals: structuredClone(g.room().totals), rankings: structuredClone(g.room().current.rankings),
  combatEvents: structuredClone(g.room().current.combatEvents), eliminations: structuredClone(g.room().current.eliminationRounds) });

for (const mode of ['judge', 'test']) for (const decision of ['use_current', 'keep', 'withdraw'])
  test(`isolated ${mode} actual judge ${decision} changes the simulated lion domain and keeps real assets untouched`, t => {
    const g = lionDemoFixture(mode); t.after(() => g.rooms.close());
    assert.equal(g.target().status, 'suspended'); assert.ok(g.review()); const before = protectedState(g);
    const result = g.decision(decision, {}, decision === 'keep' ? 'companion' : 'action');
    assert.deepEqual(protectedState(g), before); assert.equal(g.review(), undefined);
    assert.equal(g.entry.formalCompanionState?.rounds?.[1]?.ingestReviews, undefined);
    assert.deepEqual(result.room.formalCompanion.ingestLionReviews, []);
    assert.equal(g.target().authority, 'human');
    if (decision === 'withdraw') {
      assert.equal(g.target().status, 'suspended'); assert.equal(g.request().collaboration, undefined);
      assert.equal(g.room().current.ingestLionLedger.registrations[g.requestId].withdrawn, true);
      g.board(); assert.equal(g.target().status, 'suspended');
    } else {
      const expected = decision === 'keep' ? g.ids[7] : g.ids[0];
      assert.equal(g.target().status, 'active'); assert.equal(g.target().targetId, expected);
      assert.deepEqual(g.request().collaboration.playerIds, [expected]);
      assert.deepEqual(g.request().collaboration.acknowledgedPlayerIds, []);
      assert.ok(!g.request().collaboration.completedAt); assert.notEqual(g.request().executionConfirmed, true);
      assert.equal(result.room.formalCompanion.registrations.find(item => item.payload?.requestId === g.requestId).payload.targetId, expected);
    }
    if (mode === 'test') assert.match(g.entry.observer.history.at(-1).label, /手动操作/);
  });

for (const mode of ['player', 'auto', 'test-player'])
  test(`${mode} cannot invoke either lion review route with a leaked valid digest`, t => {
    const g = lionDemoFixture(mode === 'test-player' ? 'test' : mode); t.after(() => g.rooms.close());
    if (mode === 'test-player') { g.entry.observer.view = g.ids[0]; g.entry.snapshotKey = null; }
    const before = structuredClone(g.entry.engine.serialize());
    for (const endpoint of ['action', 'companion']) assert.throws(() => g.decision('use_current', {}, endpoint), error => error.status === 403);
    assert.deepEqual(g.entry.engine.serialize(), before); assert.equal(g.target().status, 'suspended');
  });

test('demo stale revision/digest and injected candidates fail atomically through the ordinary engine', t => {
  const g = lionDemoFixture(); t.after(() => g.rooms.close());
  const before = structuredClone(g.entry.engine.serialize()), item = structuredClone(g.review());
  for (const [extra, status] of [[{ revision: g.room().revision - 1 }, 409], [{ evidenceDigest: 'f'.repeat(64) }, 409],
    [{ targetId: g.ids[2] }, 400], [{ players: [] }, 400], [{ authority: 'human' }, 400]]) {
    assert.throws(() => g.decision('use_current', extra), error => error.status === status);
    assert.deepEqual(g.entry.engine.serialize(), before);
  }
  g.decision('use_current'); const applied = structuredClone(g.entry.engine.serialize());
  assert.throws(() => g.rooms.action(g.id, g.token, { type: 'review_ingest_lion', revision: g.room().revision,
    reviewId: item.id, evidenceDigest: item.evidenceDigest, decision: 'keep' }, g.accountId), error => error.status === 409);
  assert.deepEqual(g.entry.engine.serialize(), applied);
});

test('the public demo action cannot forge private target capability or impersonate a review actor', t => {
  for (const mode of ['judge', 'test']) {
    const g = lionDemoFixture(mode); t.after(() => g.rooms.close());
    const before = structuredClone(g.entry.engine.serialize());
    for (const authority of ['INGEST_LION_AUTHORITY', 'ingest_auto', { verified: true }])
      assert.throws(() => g.entry.engine.action(g.id, g.token, { type: 'apply_ingest_lion_target', revision: g.room().revision,
        requestId: g.requestId, gameRound: 11, status: 'active', authority, evidenceDigest: g.review().evidenceDigest,
        players: [] }), error => error.status === 403);
    assert.throws(() => g.decision('use_current', { actorType: 'judge', actorToken: g.token }), error => error.status === 400);
    assert.deepEqual(g.entry.engine.serialize(), before);
  }
});

test('all four demo projections reuse the formal lion review markup and never expose its private boards', t => {
  for (const mode of ['judge', 'player', 'test', 'auto']) {
    const g = lionDemoFixture(mode); t.after(() => g.rooms.close());
    const snapshot = g.rooms.snapshot(g.entry), viewer = mode === 'player' ? { playerId: g.ids[0] } : { isJudge: true };
    const text = JSON.stringify(snapshot);
    assert.doesNotMatch(text, /"(?:ingestLionLedger|formalLionTargets|lionSurvivorBoards|acceptedFacts|sourceRefs|evidenceRefs)"/);
    const html = runtime.ZooFormalCompanion.formalCompanionMarkup(snapshot, viewer);
    assert.equal(html.includes('class="formal-ingest-review-form"'), mode !== 'player');
    if (mode !== 'player') {
      assert.match(html, /data-kind="lion"/); assert.match(html, /采用当前可靠证据/); assert.match(html, /保留原登记/);
    }
  }
});

test('pure receipt adapter cannot hide lion review; historical receipt-only decisions no longer suppress it', t => {
  const g = lionDemoFixture(); t.after(() => g.rooms.close()); const item = g.review();
  const state = { rounds: { 1: { ingestReviews: { [JSON.stringify(['lion', item.id])]: { digest: item.evidenceDigest, decision: 'keep' } } } } };
  assert.equal(projectFormalDemoCompanion({ room: g.room(), state, viewer: { isJudge: true }, mode: 'judge' }).ingestLionReviews.length, 1);
  assert.throws(() => applyFormalDemoCompanion({ room: g.room(), viewer: { isJudge: true }, mode: 'judge', payload: {
    type: 'ingest_lion_review', reviewId: item.id, evidenceDigest: item.evidenceDigest, decision: 'keep', note: '不能只记本地回执' } }), error => error.status === 409);
  assert.equal(g.target().status, 'suspended'); assert.equal(g.review().id, item.id);
});
