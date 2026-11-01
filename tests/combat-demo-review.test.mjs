import test from 'node:test';
import assert from 'node:assert/strict';
import { combatDemoFixture } from './helpers/combat-demo-fixture.mjs';
import { effectiveCombatEvents } from '../lib/ingest-combat-state.mjs';
import { applyFormalDemoCompanion } from '../lib/formal-demo-adapter.mjs';

const protectedState = g => ({ totals: structuredClone(g.room().totals), rankings: [...g.room().current.rankings],
  coins: g.room().players.map(player => g.entry.engine.demoRefreshBalance(g.room(), player.id)),
  sessions: structuredClone(g.entry.engine.sessions), graduation: structuredClone(g.entry.graduation) });

for (const mode of ['judge', 'test']) for (const decision of ['keep', 'use_current', 'withdraw'])
  test(`${mode} combat ${decision} changes the isolated real domain and preserves account assets`, t => {
    const g = combatDemoFixture(mode); t.after(() => g.rooms.close());
    const before = protectedState(g); assert.equal(effectiveCombatEvents(g.room()).length, 0);
    assert.equal(g.review().canUseCurrent, true); assert.equal(g.review().canKeep, true);
    const result = g.decision(decision, {}, decision === 'keep' ? 'companion' : 'action');
    assert.deepEqual(protectedState(g), before); assert.equal(g.review(), undefined);
    assert.deepEqual(result.room.formalCompanion.ingestCombatReviews, []);
    const events = effectiveCombatEvents(g.room());
    if (decision === 'withdraw') assert.deepEqual(events, []);
    else { assert.equal(events.length, 1); assert.equal(events[0].killerId, g.ids[decision === 'keep' ? 0 : 2]);
      assert.equal(events[0].ingestCombat.authority, 'human'); }
    if (mode === 'test') assert.match(g.entry.observer.history.at(-1).label, /手动操作/);
  });

for (const mode of ['player', 'auto', 'test-player'])
  test(`${mode} cannot submit a valid leaked combat review through either demo endpoint`, t => {
    const g = combatDemoFixture(mode === 'test-player' ? 'test' : mode); t.after(() => g.rooms.close());
    if (mode === 'test-player') { g.entry.observer.view = g.ids[0]; g.entry.snapshotKey = null; }
    const before = structuredClone(g.entry.engine.serialize());
    for (const endpoint of ['action', 'companion']) assert.throws(() => g.decision('use_current', {}, endpoint), error => error.status === 403);
    assert.deepEqual(g.entry.engine.serialize(), before);
  });

test('demo combat uses ordinary revision, digest, payload checks and cannot be hidden by a receipt', t => {
  const g = combatDemoFixture(); t.after(() => g.rooms.close()); const before = structuredClone(g.entry.engine.serialize());
  for (const [fields, status] of [[{ revision: g.room().revision - 1 }, 409], [{ evidenceDigest: 'stale' }, 409],
    [{ killerId: g.ids[4] }, 400], [{ authority: 'human' }, 400]]) {
    assert.throws(() => g.decision('use_current', fields), error => error.status === status);
    assert.deepEqual(g.entry.engine.serialize(), before);
  }
  assert.throws(() => applyFormalDemoCompanion({ room: g.room(), mode: 'judge', viewer: { isJudge: true },
    payload: { type: 'ingest_combat_evidence_review' } }), error => error.status === 409);
  for (const mode of ['judge', 'player', 'test', 'auto']) {
    const separate = combatDemoFixture(mode); t.after(() => separate.rooms.close());
    const snapshot = separate.rooms.snapshot(separate.entry);
    assert.doesNotMatch(JSON.stringify(snapshot), /"(?:ingestCombatLedger|ingestCombat|retainedPlan|currentPlan|privateDependencies)"/);
  }
});
