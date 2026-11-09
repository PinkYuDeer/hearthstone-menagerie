import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
import { legacyIdFor } from '#server/engine/rules/ruleset.mjs';
import { deriveGodBinding, godBindingPendingEvidence, GOD_BOARD_ROUND } from '#server/engine/rules/adapters/god-binding.mjs';

// The physical board.recruitStart fact at round eight is the only binding
// source after the cutover; the retired rosterStatus projection is gone.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const health = index => index < 5 ? 20 : 0;
const boardPlayers = (order = ids) => order.map((playerId, index) => ({ playerId, place: index + 1, health: health(index) }));
const scope = { roomId: 'god-binding', roomRound: 1, attemptId: null, gameUuid: null };
function room() {
  return { id: 'god-binding', roundNumber: 1, phase: 'playing', workflowVersion: 2,
    players: ids.map((id, index) => ({ id, name: id, seat: index + 1 })),
    judges: [{ id: 'judge' }], baseScores: [9, 7, 6, 5, 4, 3, 2, 1], god: { id: 'god', name: 'God' },
    current: { rulesVersion: '1013', picks: {}, physicalRankings: [], god: { borrowedRoleId: legacyIdFor('cat') },
      ruleFacts: [], skills: [], combatEvents: [], battleReports: [] } };
}
function fact(value, key = { gameRound: GOD_BOARD_ROUND }, players = boardPlayers()) {
  value.current.ruleFacts.push({ id: `board:${value.current.ruleFacts.length}`, kind: 'board.recruitStart', key,
    value: { players }, status: 'accepted', authority: 'human', version: 1,
    scope, createdAt: '2026-11-08T12:00:00.000Z', history: [] });
  return value;
}

test('god binding: complete round-eight board binds the last living place and exposes the bound board', () => {
  const value = fact(room());
  const current = deriveGodBinding(value);
  assert.deepEqual(current.rankingsAtBinding, ids);
  assert.deepEqual(current.alivePlayerIds, ids.slice(0, 5));
  assert.equal(current.boundPlayerId, ids.at(-1));
  assert.equal(current.bindingSource, 'companion-board');
  assert.equal(current.boundAtGameRound, GOD_BOARD_ROUND);
});

test('god binding: a missing round-eight board does not bind and reports pending evidence', () => {
  const value = room();
  assert.deepEqual(deriveGodBinding(value).pending.label, '首局共生对象');
  assert.ok(['round_eight_board_missing', 'accepted_fact_missing_or_scope'].includes(deriveGodBinding(value).pending.reason));
  const derivation = deriveScores(RULE_SET, value);
  const pending = godBindingPendingEvidence(value, derivation);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].label, '首局共生对象');
  assert.equal(pending[0].state, 'unknown');
  assert.equal('boundPlayerId' in deriveGodBinding(value), false);
});
