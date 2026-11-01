import test from 'node:test';
import assert from 'node:assert/strict';
import { lionHttpFixture as fixture, lionBoard, lionRows, lionRecord, lionReviews, assertLionBound,
  manualLionBoard, swap, readLionView, lionSseView } from '../helpers/lion-http-fixture.mjs';
import { cache } from '../helpers/settlement-http-fixture.mjs';
import { runtimeSkillEffect } from '../../lib/skills.mjs';

for (const defect of ['missing_row', 'duplicate_player', 'duplicate_place', 'no_place'])
  test(`L05 ${defect} current HTTP snapshots never fabricate a complete lion boundary`, async t => {
    const g = await fixture(t), rows = lionRows(g);
    if (defect === 'missing_row') rows.pop();
    if (defect === 'duplicate_player') rows[7] = { ...rows[0], placement: 8 };
    if (defect === 'duplicate_place') rows[7].placement = 7;
    if (defect === 'no_place') delete rows[7].placement;
    await lionBoard(g, { rows }); assert.equal(lionRecord(g), undefined);
    assert.equal(runtimeSkillEffect(g.room(), g.lion()).awaitingTarget, true);
  });

for (const boundary of ['wrong_phase', 'wrong_boundary'])
  test(`L05 ${boundary} cannot replace the actual recruit round-start board`, async t => {
    const g = await fixture(t); await lionBoard(g, boundary === 'wrong_phase' ? { phase: 'combat' } : { boundary: 'combat_end' });
    assert.equal(lionRecord(g), undefined); assert.notEqual(g.lion().lionTargetState, 'bound');
  });

test('L05 seven prior rows plus one later row cannot be assembled into an automatic lion atomic board', async t => {
  const g = await fixture(t), rows = lionRows(g);
  await lionBoard(g, { rows: rows.slice(0, 7) }); await lionBoard(g, { rows: rows.slice(7) });
  assert.equal(lionRecord(g), undefined); await lionBoard(g); assertLionBound(g, 7);
});

for (const health of [null, '', 1.5]) test(`L05 human atomic board rejects health ${JSON.stringify(health)} without coercion`, async t => {
  const g = await fixture(t); await lionBoard(g); const rows = lionRows(g); rows[7].health = health;
  const before = structuredClone(g.room()); await manualLionBoard(g, { rows, expected: 400 }); assert.deepEqual(g.room(), before);
});

test('L06 a real reliable A-to-B correction suspends the old binding before a current-digest judge review', async t => {
  const g = await fixture(t); await lionBoard(g); assertLionBound(g, 7);
  await lionBoard(g, { order: swap(g.ids, 6, 7) });
  assert.equal(lionRecord(g).status, 'suspended'); assert.equal(runtimeSkillEffect(g.room(), g.lion()).awaitingTarget, true);
  const review = lionReviews(g).find(row => row.requestId === g.lion().id); assert.ok(review);
  assert.equal(review.previousTargetId, g.ids[7]); assert.equal(review.currentTargetId, g.ids[6]); assert.equal(review.canUseCurrent, true);
  await g.action(g.judge, 'review_ingest_lion', { reviewId: review.id, evidenceDigest: review.evidenceDigest,
    decision: 'use_current', note: '核对当前完整同轮八人榜，采用存活末位更正' });
  assertLionBound(g, 6); assert.deepEqual(g.lion().collaboration.acknowledgedPlayerIds, []);
  assert.equal(g.lion().executionConfirmed, undefined);
});

test('L06 source disagreement creates no candidate and resolves only against the newest complete board digest', async t => {
  const g = await fixture(t); await lionBoard(g); await lionBoard(g, { order: swap(g.ids, 6, 7), sources: [g.sources[0]] });
  assert.equal(lionRecord(g).status, 'suspended'); const conflict = lionReviews(g).find(row => row.requestId === g.lion().id);
  assert.ok(conflict); assert.equal(conflict.canUseCurrent, false);
  await g.action(g.judge, 'review_ingest_lion', { reviewId: conflict.id, evidenceDigest: conflict.evidenceDigest,
    decision: 'use_current', note: '冲突不能通过' }, 409);
  await lionBoard(g, { order: swap(g.ids, 6, 7) }); const current = lionReviews(g).find(row => row.requestId === g.lion().id);
  assert.ok(current); assert.notEqual(current.evidenceDigest, conflict.evidenceDigest);
  await g.action(g.judge, 'review_ingest_lion', { reviewId: conflict.id, evidenceDigest: conflict.evidenceDigest,
    decision: 'keep', note: '旧摘要不能解当前阻塞' }, 409);
  await g.action(g.judge, 'review_ingest_lion', { reviewId: current.id, evidenceDigest: current.evidenceDigest,
    decision: 'use_current', note: '全部来源重新得到一致完整榜' }); assertLionBound(g, 6);
});

test('L06 same-value new seals and unrelated round boards keep the binding, evidence digest and notification intact', async t => {
  const g = await fixture(t); await lionBoard(g); const before = structuredClone(lionRecord(g));
  const collaboration = structuredClone(g.lion().collaboration), evidenceDigest = g.lion().lionEvidenceDigest;
  await lionBoard(g, { sources: [...g.sources].reverse(), observedAt: '2026-11-01T12:03:00Z' });
  await lionBoard(g, { round: 12, order: swap(g.ids, 0, 7) }); assertLionBound(g, 7);
  assert.equal(lionRecord(g).boardDigest, before.boardDigest); assert.equal(g.lion().lionEvidenceDigest, evidenceDigest);
  assert.deepEqual(g.lion().collaboration, collaboration); assert.equal(lionReviews(g).length, 0);
});

for (const change of ['same_value', 'different_value'])
  test(`L07 human ${change} complete board ownership survives later current automatic corrections`, async t => {
    const g = await fixture(t); await lionBoard(g);
    await manualLionBoard(g, { ...(change === 'different_value' ? { order: swap(g.ids, 5, 7) } : {}) });
    const humanTarget = change === 'same_value' ? 7 : 5; assertLionBound(g, humanTarget);
    assert.equal(lionRecord(g).authority, 'human'); await lionBoard(g, { order: swap(g.ids, 6, 7) });
    assert.equal(lionRecord(g).targetId, g.ids[humanTarget]); assert.equal(lionRecord(g).authority, 'human');
  });

for (const failure of ['insert', 'commit']) test(`L10 ${failure} failure rolls back the actual lion target, room, cache and consumer cursor before retry`, async t => {
  const g = await fixture(t), before = structuredClone(g.room()), beforeCache = cache(g);
  if (failure === 'insert') g.db.exec("CREATE TRIGGER lion_http_fail BEFORE INSERT ON ingest_room_event_applications BEGIN SELECT RAISE(ABORT,'lion application failure'); END");
  else g.db.exec('CREATE TABLE lion_http_parent(id INTEGER PRIMARY KEY); CREATE TABLE lion_http_child(id INTEGER REFERENCES lion_http_parent(id) DEFERRABLE INITIALLY DEFERRED); CREATE TRIGGER lion_http_fail AFTER INSERT ON ingest_room_event_applications BEGIN INSERT INTO lion_http_child VALUES(1); END');
  const frames = await lionBoard(g, { drain: false });
  await assert.rejects(g.drain(), failure === 'insert' ? /lion application failure/ : /FOREIGN KEY/);
  assert.deepEqual(g.room(), before); assert.deepEqual(cache(g), beforeCache);
  g.db.exec('DROP TRIGGER lion_http_fail'); await g.drain(); assertLionBound(g, 7);
  const applied = cache(g); await g.restart(); await g.replay(frames); assert.deepEqual(cache(g), applied); assertLionBound(g, 7);
});

test('L11 four actual API and SSE roles never receive the private lion board ledger or source proof', async t => {
  const g = await fixture(t); await lionBoard(g); await lionBoard(g, { order: swap(g.ids, 6, 7), sources: [g.sources[0]] });
  const response = await fetch(g.websiteOrigin + '/api/session', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'LionObserver#9100', role: 'player' }) });
  assert.equal(response.status, 201); const observer = await response.json();
  for (const [index, actor] of [g.judge, g.actors[0], g.actors[3], observer].entries()) {
    for (const view of [await readLionView(g, actor), await lionSseView(t, g, actor)]) {
      const text = JSON.stringify(view);
      assert.doesNotMatch(text, /"(?:ingestLionLedger|ingestSettlementLedger|acceptedFacts|evidenceRefs|sourceWatermarks|sourceContext|roundStartBoards)"/);
      assert.doesNotMatch(text, /settlement-capture-\d|anonymous-semantic-fixture/);
      if (index > 0) assert.doesNotMatch(text, /"ingestLionReviews"/);
    }
  }
  const review = lionReviews(g)[0]; assert.ok(review);
  await g.action(g.actors[0], 'review_ingest_lion', { reviewId: review.id, evidenceDigest: review.evidenceDigest,
    decision: 'keep', note: '选手不能代裁判决定' }, 403);
  await manualLionBoard(g, { actor: observer, expected: 403 }); await manualLionBoard(g, { actor: g.actors[0], expected: 403 });
});
