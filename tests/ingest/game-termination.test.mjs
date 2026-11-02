import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptedEarlyGameEnd } from '../../lib/ingest-game-termination.mjs';
import { combatScope } from '../../lib/ingest-combat-common.mjs';
import { room as combatRoom, fact, ids, board } from './combat-proof-fixtures.mjs';

function endedRoom(round = 7) {
  const room = combatRoom(), scope = combatScope(room);
  room.current.rankings = [...ids];
  room.current.ingestSettlementLedger = { scope, acceptedFacts: {
    placements: Object.fromEntries(ids.map((id, index) => [id, fact(room, index + 1)])),
    eliminations: Object.fromEntries(ids.slice(1).map(id => [id, fact(room, round)])), roundStartBoards: {},
  }, proof: { scope: structuredClone(scope), snapshotRef: { digest: 'a'.repeat(64) }, conflicts: [],
    verifiedOutcomes: ids.map((playerId, index) => ({ playerId, rank: index + 1,
      ...(index ? { eliminationRound: round } : {}), evidenceRefs: [{ eventId: `physical-final:${playerId}` }] })) } };
  return room;
}

test('accepted eight-player physical terminal proof permits ending before God can take effect', () => {
  const room = endedRoom(8);
  assert.equal(acceptedEarlyGameEnd(room, 9), true);
  room.phase = 'playing'; assert.equal(acceptedEarlyGameEnd(room, 9), true);
});

const blocked = {
  phase_only: room => { delete room.current.ingestSettlementLedger; room.phase = 'complete'; },
  partial_ranking: room => { room.current.rankings[7] = null; },
  missing_accepted_final: room => { delete room.current.ingestSettlementLedger.acceptedFacts.placements[ids[7]]; },
  missing_verified_final: room => { room.current.ingestSettlementLedger.proof.verifiedOutcomes.pop(); },
  unproven_final: room => { room.current.ingestSettlementLedger.proof.verifiedOutcomes[0].evidenceRefs = []; },
  conflicting_final: room => { room.current.ingestSettlementLedger.proof.verifiedOutcomes[0].rank = 2; },
  wrong_ledger_scope: room => { room.current.ingestSettlementLedger.scope.attemptId = 'previous-game'; },
  wrong_proof_scope: room => { room.current.ingestSettlementLedger.proof.scope.gameUuid = 'previous-game'; },
  wrong_fact_scope: room => { room.current.ingestSettlementLedger.acceptedFacts.placements[ids[2]].scope = { ...combatScope(room), roomRound: 2 }; },
  pending_placement: room => { room.current.ingestSettlementLedger.acceptedFacts.placements[ids[2]].status = 'pending'; },
  disputed_placement: room => { room.current.ingestSettlementLedger.acceptedFacts.placements[ids[2]].dispute = { reason: 'source_conflict' }; },
  disputed_elimination: room => { room.current.ingestSettlementLedger.acceptedFacts.eliminations[ids[2]].dispute = { reason: 'source_conflict' }; },
  missing_elimination: room => { delete room.current.ingestSettlementLedger.acceptedFacts.eliminations[ids[2]]; },
  proof_conflict: room => { room.current.ingestSettlementLedger.proof.conflicts.push({ reason: 'outcome_conflict' }); },
  invalid_snapshot: room => { room.current.ingestSettlementLedger.proof.snapshotRef.digest = 'unsealed'; },
  later_recruit: room => { board(room, 8); },
  conflicted_later_recruit: room => { board(room, 8); room.current.ingestSettlementLedger.acceptedFacts.roundStartBoards[8].status = 'conflict'; },
  managed_replacement: room => { room.players[7].managed = true; },
};
for (const [name, mutate] of Object.entries(blocked)) test(`future God binding cannot be bypassed by ${name}`, () => {
  const room = endedRoom(); mutate(room); assert.equal(acceptedEarlyGameEnd(room, 9), false);
});

test('round-nine actual ending and later room games cannot bypass a required God binding', () => {
  assert.equal(acceptedEarlyGameEnd(endedRoom(9), 9), false);
  const room = endedRoom(); room.roundNumber = 2; assert.equal(acceptedEarlyGameEnd(room, 9), false);
});
