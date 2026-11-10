import test from 'node:test';
import assert from 'node:assert/strict';
import { finishedGameRoundFor, runtimeSkillEffect } from '#server/engine/record-readers.mjs';
import { legacyIdFor } from '#server/engine/rules/ruleset.mjs';
import { combatEliminationTiming } from '#server/ingest/combat/ingest-combat-state.mjs';

// Archived achievement readers are frozen-record only. A live room must use the
// rule pipeline; these tests prove the boundary instead of silently reading it.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
function archivedRoom() {
  return { id: 'archive-readers', roundNumber: 2, phase: 'playing', workflowVersion: 2,
    players: ids.map((id, index) => ({ id, name: id, number: index + 1 })),
    current: { number: 2, confirmedAt: '2026-11-08T00:00:00.000Z', rulesVersion: '1013', picks: {},
      rankings: [...ids], skills: [], combatEvents: [], eliminationRounds: { B: 9 }, adjustments: {}, notes: {} } };
}
const liveRoom = () => { const room = archivedRoom(); delete room.current.confirmedAt; delete room.current.number; return room; };
const request = () => ({ id: 'archive-use', playerId: 'A', roleId: legacyIdFor('elephant'), kind: 'use',
  status: 'approved', payload: {} });

test('archive readers: live room is rejected instead of falling back to the old engine', () => {
  for (const read of [() => finishedGameRoundFor(liveRoom()), () => runtimeSkillEffect(liveRoom(), request())]) {
    assert.throws(read, { name: 'TypeError', message: /confirmed archive rounds only/ });
  }
});

test('archive readers: confirmed round keeps the saved final round and declaration projection', () => {
  const room = archivedRoom();
  assert.equal(finishedGameRoundFor(room), 9);
  const effect = runtimeSkillEffect(room, request());
  assert.equal(effect.roleId, legacyIdFor('elephant'));
  assert.deepEqual(effect.targetIds, []);
  assert.equal(effect.ineffective, false);
});

test('archive timing: blast-derived authority is ignored on live rooms', () => {
  const archived = archivedRoom();
  archived.current.pufferfishAutomaticEliminations = { B: 9 };
  assert.equal(combatEliminationTiming(archived, 'B').authority, 'derived');
  const live = structuredClone(archived);
  delete live.current.confirmedAt;
  delete live.current.number;
  assert.equal(combatEliminationTiming(live, 'B').authority, 'human');
});
