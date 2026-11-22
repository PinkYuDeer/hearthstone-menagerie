import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { runIngestCommand } from '#server/engine/room/command.mjs';
import { INGEST_CAPABILITY_COMMANDS } from '#server/engine/room/authority.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { room, sessions, at } from '#test/server/engine/room/support/fixture.mjs';
import { sealedBoard } from '#test/server/engine/room/support/sealed-board.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

// Retired 2026-11-10 by user ruling: one sealed upload is one reconcile_rules command and one derivation.
const RETIRED_INGEST_KINDS = ['facts', 'pangolin', 'tavern_upgrade', 'opening', 'settlement', 'coin_cap', 'hawk', 'lion', 'combat'];

test('G26 采集只有 companion 与 reconcile 两种能力；已删除的分领域命令和能力名 403，不写入、不推导', () => {
  assert.deepEqual(Object.keys(INGEST_CAPABILITY_COMMANDS), ['companion', 'reconcile']);
  const input = room();
  let calls = 0, counter = 0;
  const engine = new RoomEngine({ sessions: sessions(), rooms: { room: input } }, {
    derive(set, value) { calls++; return deriveScores(set, value); }, now: () => at, id: () => `guard-${++counter}` });
  const snapshot = sealedBoard(engine.getPrivateRoom('room')), restored = calls;
  const refused = run => {
    const state = engine.serialize(), before = calls;
    assert.throws(run, { status: 403 });
    assert.deepEqual(engine.serialize(), state); assert.equal(calls, before);
  };
  for (const kind of RETIRED_INGEST_KINDS) {
    refused(() => runIngestCommand(engine, 'room', { type: `ingest_${kind}_evidence`, snapshot }, `ingest_${kind}`));
    refused(() => runIngestCommand(engine, 'room', { type: 'reconcile_rules', snapshot }, `ingest_${kind}`));
    refused(() => runIngestCommand(engine, 'room', { type: `ingest_${kind}_evidence`, snapshot }, 'reconcile'));
  }
  refused(() => runIngestCommand(engine, 'room', { type: 'reconcile_rules', snapshot }, 'ingest_reconcile'));
  // The same sealed upload through the remaining entry is admitted with exactly one derivation.
  assert.deepEqual(engine.reconcileRules('room', snapshot), { changed: true });
  assert.equal(calls - restored, 1);
  assert.equal(stored(engine.storedRoom('room')).observations.admissions.at(-1).kind, 'reconcile');
});
