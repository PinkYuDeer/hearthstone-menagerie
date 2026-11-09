import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
import { legacyIdFor } from '#server/engine/rules/ruleset.mjs';
import { deriveGodBinding, godBindingPendingEvidence, GOD_BOARD_ROUND } from '#server/engine/rules/adapters/god-binding.mjs';
import { roundEightGodRanking } from '#server/ingest/integration/ingest-room-projection.mjs';

// Old and new sources must agree on the same synthetic observation: the legacy
// rosterStatus board and the physical board.recruitStart fact.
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
function legacyCompanion(value, order = ids) {
  value.formalCompanion = { enabled: true, version: 2, roomRound: 1, gameUuid: 'god-binding-game',
    rosterStatus: { gameRound: 8, players: order.map((playerId, index) => ({ playerId, place: index + 1,
      placeRound: 8, eliminated: health(index) <= 0, eliminationRound: health(index) <= 0 ? 6 : null,
      gameRank: health(index) <= 0 ? index + 1 : null })) } };
  return value;
}
function fact(value, key = { gameRound: GOD_BOARD_ROUND }, players = boardPlayers()) {
  value.current.ruleFacts.push({ id: `board:${value.current.ruleFacts.length}`, kind: 'board.recruitStart', key,
    value: { players }, status: 'accepted', authority: 'human', version: 1,
    scope, createdAt: '2026-11-08T12:00:00.000Z', history: [] });
  return value;
}

test('god binding equivalence: complete round-eight board gives the same last place and alive list as the old rosterStatus ranking', () => {
  const value = legacyCompanion(fact(room()));
  const legacy = roundEightGodRanking(value), current = deriveGodBinding(value);
  assert.deepEqual(legacy, { rankings: ids, alivePlayerIds: ids.slice(0, 5) });
  assert.deepEqual(current.rankingsAtBinding, legacy.rankings);
  assert.deepEqual(current.alivePlayerIds, legacy.alivePlayerIds);
  assert.equal(current.boundPlayerId, legacy.rankings.at(-1));
  assert.equal(current.bindingSource, 'companion-board');
  assert.equal(current.boundAtGameRound, GOD_BOARD_ROUND);
});

test('god binding equivalence: an incomplete board does not bind in either source, and the new source reports pending evidence', () => {
  const value = legacyCompanion(room());
  assert.equal(roundEightGodRanking({ ...value, formalCompanion: { ...value.formalCompanion,
    rosterStatus: { gameRound: 7, players: value.formalCompanion.rosterStatus.players } } }), null);
  assert.deepEqual(deriveGodBinding(value).pending.label, '首局共生对象');
  assert.ok(['round_eight_board_missing', 'accepted_fact_missing_or_scope'].includes(deriveGodBinding(value).pending.reason));
  const derivation = deriveScores(RULE_SET, value);
  const pending = godBindingPendingEvidence(value, derivation);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].label, '首局共生对象');
  assert.equal(pending[0].state, 'unknown');
  assert.equal('boundPlayerId' in deriveGodBinding(value), false);
});
