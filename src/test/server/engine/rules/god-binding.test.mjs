import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
import { deriveGodBinding, godBindingPendingEvidence, GOD_BOARD_ROUND } from '#server/engine/rules/adapters/god-binding.mjs';
import { applyProductionFact } from '#test/server/engine/rules/kit/production-facts.mjs';

// The physical board.recruitStart fact at round eight is the only binding
// source after the cutover; the retired rosterStatus projection is gone.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const health = index => index < 5 ? 20 : 0;
const boardPlayers = (order = ids) => order.map((playerId, index) => ({ playerId, place: index + 1, health: health(index) }));
function room() {
  return { id: 'god-binding', roundNumber: 1, phase: 'playing',
    players: ids.map((id, index) => ({ id, name: id, seat: index + 1 })),
    roster: { judges: [{ id: 'judge' }], god: { id: 'god', name: 'God' } }, meta: { baseScores: [9, 7, 6, 5, 4, 3, 2, 1] },
    current: { records: { receipts: createReceiptRecords(), decisions: createDecisionRecords(),  draft: { ...createDraftRecords({ rulesVersion: '1013' }), godAnimalKey: 'cat' }, declarations: createDeclarationRecords() , facts: { ...createFactRecords(), physicalPlacements: [], entries: [] }},
       god: {},
       combatEvents: [], battleReports: [] } };
}
function fact(value, key = { gameRound: GOD_BOARD_ROUND }, players = boardPlayers()) {
  const id = `board:${value.current.records.facts.entries.length}`;
  applyProductionFact(value, { type: 'record_rule_fact', operationId: `god-binding-board-${value.current.records.facts.entries.length}`,
    kind: 'board.recruitStart', key, value: { players } }, { isJudge: true, name: 'Judge' },
  { id: () => id, now: () => '2026-11-08T12:00:00.000Z' });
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
