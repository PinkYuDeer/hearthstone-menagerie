import test from 'node:test';
import assert from 'node:assert/strict';
import { preserveCombatManualAction } from '../../lib/ingest-combat-ledger.mjs';
import { effectiveCombatEvents } from '../../lib/ingest-combat-state.mjs';
import { ids, room, board, death, snapshot, harness } from './combat-proof-fixtures.mjs';

const pending = g => (g.value.current.ingestCombatReviews ?? []).filter(item => item.kind === 'combat_evidence' && item.status === 'pending');
const saved = g => g.value.current.ingestCombatLedger.registrations[`kill:${ids[1]}`];
const killHarness = () => { const value = room(); board(value, 1); death(value, ids[1], 1); return harness(value); };

test('real IDs, cloned room replacements, replay and provenance-only mirror changes keep one effective ordinary kill', () => {
  const g = killHarness(); const first = g.apply(snapshot(g.value, { mirror: false }));
  assert.equal(first.actions.length, 1); assert.equal(saved(g).recordId, 'domain-1'); assert.equal(saved(g).status, 'active');
  assert.equal(effectiveCombatEvents(g.value).length, 1);
  assert.equal(g.apply(snapshot(g.value)).actions.length, 0); assert.equal(pending(g).length, 0);
  const restart = harness(JSON.parse(JSON.stringify(g.value)));
  assert.equal(restart.apply(snapshot(restart.value, { observedAt: '2026-11-02T01:00:00Z' })).actions.length, 0);
  assert.equal(effectiveCombatEvents(restart.value).length, 1);
});

test('actual correction suspends old kill immediately, current digest refreshes and use_current/withdraw preserve human authority', () => {
  const g = killHarness(); g.apply(snapshot(g.value));
  g.apply(snapshot(g.value, { lethal: false, actual: 0 }));
  assert.equal(effectiveCombatEvents(g.value).length, 0); assert.equal(saved(g).status, 'suspended');
  const old = structuredClone(pending(g)[0]); assert.equal(old.canUseCurrent, false);
  g.apply(snapshot(g.value)); const current = pending(g)[0]; assert.notEqual(current.evidenceDigest, old.evidenceDigest);
  assert.equal(current.canUseCurrent, true); assert.equal(effectiveCombatEvents(g.value).length, 0);
  assert.throws(() => g.review(old, 'use_current'), error => error.status === 409);
  g.review(current, 'use_current'); assert.equal(effectiveCombatEvents(g.value).length, 1); assert.equal(saved(g).manual, true);
  g.apply(snapshot(g.value, { unknown: true })); assert.equal(effectiveCombatEvents(g.value).length, 1);
  const w = killHarness(); w.apply(snapshot(w.value)); w.apply(snapshot(w.value, { unknown: true }));
  w.review(pending(w)[0], 'withdraw'); w.apply(snapshot(w.value));
  assert.equal(effectiveCombatEvents(w.value).length, 0); assert.equal(saved(w).withdrawn, true);
});

test('keep restores exact retained kill under human ownership and injected review fields never mutate records', () => {
  const g = killHarness(); g.apply(snapshot(g.value)); g.apply(snapshot(g.value, { unknown: true }));
  const item = pending(g)[0], before = structuredClone(g.value);
  assert.throws(() => g.review(item, 'keep', { killerId: ids[2] }), error => error.status === 400);
  assert.deepEqual(g.value, before);
  g.review(item, 'keep'); assert.equal(effectiveCombatEvents(g.value).length, 1);
  assert.equal(saved(g).recordId, 'domain-1'); assert.equal(saved(g).manual, true);
});

test('every review decision requires a nonempty human explanation before changing any record', () => {
  for (const decision of ['keep', 'withdraw', 'use_current']) {
    const g = killHarness(); g.apply(snapshot(g.value)); g.apply(snapshot(g.value, { unknown: true }));
    if (decision === 'use_current') g.apply(snapshot(g.value));
    const item = pending(g)[0], before = structuredClone(g.value);
    for (const note of [undefined, null, '', ' \r\n ']) {
      assert.throws(() => g.review(item, decision, { note }), error => error.status === 400);
      assert.deepEqual(g.value, before);
    }
    g.review(item, decision, { note: '  Explicit human evidence checked  ' });
    assert.equal(g.value.current.ingestCombatReviews.find(row => row.id === item.id).note, 'Explicit human evidence checked');
  }
});

test('v2 exact automatic ID migrates once and rev4/unknown suspends only automatic records', () => {
  const value = room(); board(value, 1); death(value, ids[1], 1);
  value.current.combatEvents.push({ id: 'legacy-auto', killerId: ids[0], victimId: ids[1], gameRound: 1, lethal: true, ingestEvidenceVersion: 2 });
  value.formalCompanion.combatRegistrations = { [`1:${ids[1]}`]: { eventId: 'legacy-auto', killerId: ids[0], victimId: ids[1], gameRound: 1 } };
  const g = harness(value); g.apply(snapshot(g.value));
  assert.equal(saved(g).recordId, 'legacy-auto'); assert.equal(g.value.current.combatEvents.length, 1);
  assert.equal(effectiveCombatEvents(g.value).length, 1);
  assert.equal(g.value.current.ingestCombatLedger.migrations.registrationV2, 1);
  assert.equal(g.apply(snapshot(g.value)).actions.length, 0);
  g.apply(snapshot(g.value, { unknown: true })); assert.equal(effectiveCombatEvents(g.value).length, 0);
  const human = room(); board(human, 1); death(human, ids[1], 1);
  human.current.combatEvents.push({ id: 'human-same', killerId: ids[0], victimId: ids[1], gameRound: 1, lethal: true });
  const h = harness(human); h.apply(snapshot(h.value));
  assert.equal(saved(h).manual, true); h.apply(snapshot(h.value, { unknown: true }));
  assert.equal(effectiveCombatEvents(h.value)[0].id, 'human-same'); assert.equal(h.value.current.combatEvents[0].ingestCombat, undefined);
});

test('resolved legacy keep and explicit legacy withdrawal migrate human ownership and cannot be regenerated', () => {
  for (const withdrawn of [false, true]) {
    const value = room(); board(value, 1); death(value, ids[1], 1);
    if (!withdrawn) value.current.combatEvents.push({ id: 'old', killerId: ids[0], victimId: ids[1], gameRound: 1, lethal: true, ingestEvidenceVersion: 2 });
    value.formalCompanion.combatRegistrations = { [`1:${ids[1]}`]: { eventId: 'old', killerId: ids[0], victimId: ids[1], gameRound: 1, manualOverride: withdrawn } };
    value.current.ingestCombatReviews = [{ eventId: 'old', status: 'resolved', approved: true }];
    const g = harness(value); g.apply(snapshot(g.value)); assert.equal(saved(g).manual, true);
    g.apply(snapshot(g.value, { unknown: true })); assert.equal(effectiveCombatEvents(g.value).length, withdrawn ? 0 : 1);
  }
});

test('same value explicit human record action takes ownership before future source correction', () => {
  const g = killHarness(); g.apply(snapshot(g.value)); const before = structuredClone(g.value);
  preserveCombatManualAction(before, g.value, { type: 'record_combat', killerId: ids[0], victimId: ids[1], gameRound: 1 });
  assert.equal(saved(g).manual, true); g.apply(snapshot(g.value, { unknown: true }));
  assert.equal(effectiveCombatEvents(g.value).length, 1); assert.equal(pending(g).length, 0);
});

test('attempt replacement retires only precise old automatic markers before rebuilding its new ledger', () => {
  const g = killHarness(); g.apply(snapshot(g.value));
  g.value.current.combatEvents.push({ id: 'human-other', killerId: ids[2], victimId: ids[3], gameRound: 1, lethal: true });
  g.value.current.companionAttemptId = 'new-attempt';
  const result = g.apply(null);
  assert.equal(result.actions[0].operation, 'suspend');
  assert.equal(result.actions[0].annotation.retireScope.scopeKey.includes('combat-attempt'), true);
  assert.deepEqual(effectiveCombatEvents(g.value).map(item => item.id), ['human-other']);
  assert.equal(g.value.current.ingestCombatLedger.scope.attemptId, 'new-attempt');
  assert.equal(g.apply(null).actions.length, 0);
});

test('old pending v2 reviews are superseded in place and replaced by one current version review', () => {
  const value = room(); board(value, 1); death(value, ids[1], 1);
  value.current.combatEvents.push({ id: 'legacy', killerId: ids[0], victimId: ids[1], gameRound: 1, lethal: true, ingestEvidenceVersion: 2 });
  value.formalCompanion.combatRegistrations = { [`1:${ids[1]}`]: { eventId: 'legacy', killerId: ids[0], victimId: ids[1], gameRound: 1 } };
  value.current.ingestCombatReviews = [{ id: 'old-review', eventId: 'legacy', status: 'pending' }];
  const g = harness(value); g.apply(snapshot(g.value, { unknown: true }));
  assert.equal(g.value.current.ingestCombatReviews.find(item => item.id === 'old-review').status, 'superseded');
  assert.equal(pending(g).length, 1); assert.equal(effectiveCombatEvents(g.value).length, 0);
});
