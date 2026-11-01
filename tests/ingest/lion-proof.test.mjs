import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateIngestLionProof, isIngestLionRequest } from '../../lib/ingest-lion-proof.mjs';
import { applyLionTargetEvidence, evaluateLionSurvivorBoard, lionScope } from '../../lib/lion-rule.mjs';
import { room, rows, ids, board, clock, god } from './lion-proof-fixtures.mjs';

const proof = value => evaluateIngestLionProof({ room: value, requestId: 'lion-request' });
test('lion proof selects the last real living place including zero and negative trailing deaths without mutating facts', () => {
  const value = room(); board(value, { players: rows(ids, { [ids[6]]: 0, [ids[7]]: -5 }) });
  value.current.rankings = [...ids].reverse(); value.current.eliminationRounds[ids[0]] = 11;
  value.current.combatEvents.push({ victimId: ids[0], gameRound: 11, lethal: true });
  const before = structuredClone(value), result = proof(value);
  assert.equal(result.state, 'satisfied'); assert.equal(result.targetId, ids[5]); assert.deepEqual(value, before);
  assert.equal(result.runtimeDependencies.originalTargetId, ids[5]); assert.deepEqual(result.runtimeDependencies.targetIds, [ids[5]]);
});

test('lion may select itself and row upload order is not rank order', () => {
  const value = room(); board(value, { players: rows([...ids.slice(1), ids[0]]).reverse() });
  assert.equal(proof(value).targetId, ids[0]);
});

for (const [name, change, state] of [
  ['missing row', record => record.value.players.pop(), 'pending_evidence'],
  ['duplicate place', record => record.value.players[7].place = 7, 'conflict'],
  ['duplicate player', record => record.value.players[7].playerId = ids[0], 'conflict'],
  ['unknown player', record => record.value.players[7].playerId = 'foreign', 'conflict'],
  ['null health', record => record.value.players[7].health = null, 'conflict'],
  ['fractional health', record => record.value.players[7].health = 0.5, 'conflict'],
  ['alive conflict', record => record.value.players[7].dead = true, 'conflict'],
  ['all dead', record => record.value.players.forEach(item => item.health = 0), 'conflict'],
  ['unrelated round', record => record.value.gameRound = 12, 'pending_evidence'],
  ['combat phase', record => record.value.phase = 'combat', 'pending_evidence'],
  ['round end boundary', record => record.value.boundary = 'round_end', 'pending_evidence'],
  ['wrong game scope', record => record.scope.gameUuid = 'other-game', 'pending_evidence'],
  ['missing seal', record => delete record.sealId, 'pending_evidence'],
  ['unaccepted board', record => record.status = 'conflict', 'conflict'],
  ['disputed accepted board', record => record.dispute = { value: { reason: 'withdrawn_source' } }, 'conflict'],
]) test(`lion atomic evidence rejects ${name}`, () => {
  const value = room(), record = board(value); change(record); assert.equal(proof(value).state, state);
});

test('lion never substitutes final ranks, latest public boards, scalar places or a different round', () => {
  const value = room(); board(value, { gameRound: 10 }); board(value, { gameRound: 12 });
  value.current.rankings = ids; value.formalCompanion.leaderboards = { 11: rows() };
  value.formalCompanion.players = ids.map((id, i) => ({ playerId: id, place: i + 1, health: 30 }));
  assert.equal(proof(value).state, 'pending_evidence'); assert.equal(proof(value).targetId, null);
});

test('only approved server-marked effective lion uses qualify; copied declaration is not a use', () => {
  for (const edit of [request => delete request.lionSelection, request => request.kind = 'copy', request => request.roleId = 10]) {
    const value = room(); board(value); edit(value.current.skills[0]); assert.equal(isIngestLionRequest(value, value.current.skills[0]), false);
    assert.equal(proof(value).state, 'not_applicable');
  }
  const value = room(); board(value); value.current.skills[0].status = 'pending'; assert.equal(proof(value).state, 'pending_evidence');
  value.current.skills[0].status = 'rejected'; assert.equal(proof(value).state, 'not_applicable');
});

test('lion declaration timing and real eight-player roster are proof dependencies', () => {
  for (const edit of [request => request.payload.gameRound = 9, request => request.payload.effectiveRound = 12]) {
    const value = room(); board(value); edit(value.current.skills[0]); assert.equal(proof(value).state, 'conflict');
  }
  const value = room(); board(value); value.players[7].managed = true;
  assert.equal(proof(value).reason, 'lion_eight_real_players_required');
});

test('semantic proof digest ignores seal/cursor, row ordering, other rounds and final placement', () => {
  const value = room(), record = board(value), first = proof(value);
  record.value.players.reverse(); record.sealId = 'later-seal'; record.eventId = 'later-event'; record.cursor = 98;
  record.roomRev = 200; record.contextRevision = 300; board(value, { gameRound: 12 }); value.current.rankings = [...ids].reverse();
  const next = proof(value); assert.equal(next.evidenceDigest, first.evidenceDigest);
  assert.notDeepEqual(next.evidenceRefs, first.evidenceRefs);
  record.value.players[0].health = 29; assert.notEqual(proof(value).evidenceDigest, first.evidenceDigest);
});

test('real reflection and bear immunity change dependency digest without changing selected board target', () => {
  const value = room(); board(value); const first = proof(value);
  value.current.picks[ids[1]] = 12;
  value.current.skills.push({ id: 'reflection', playerId: ids[1], roleId: 12, status: 'approved', kind: 'use', payload: { targetId: ids[7] } });
  const reflected = proof(value); assert.equal(reflected.targetId, first.targetId); assert.notEqual(reflected.evidenceDigest, first.evidenceDigest);
  assert.deepEqual(reflected.runtimeDependencies.targetIds, [ids[0]]); assert.deepEqual(reflected.runtimeDependencies.reflectionRequestIds, ['reflection']);
  value.current.skills.push({ id: 'bear', playerId: ids[7], roleId: 11, status: 'approved', kind: 'use', payload: {} });
  value.current.picks[ids[7]] = 11;
  const immune = proof(value); assert.equal(immune.targetId, ids[7]); assert.equal(immune.runtimeDependencies.immune, true);
  assert.notEqual(immune.evidenceDigest, reflected.evidenceDigest);
});

test('copied use needs the actual approved copy and a God use follows its actual bound subject', () => {
  const value = room(), request = value.current.skills[0]; request.roleId = 7; request.payload.copiedRoleId = 1;
  value.current.picks[ids[0]] = 7;
  value.current.skills.push({ id: 'copy', playerId: ids[0], roleId: 7, status: 'approved', kind: 'copy', payload: { copiedRoleId: 1, targetId: ids[1] } });
  board(value); const first = proof(value); assert.equal(first.state, 'satisfied');
  value.current.skills[1].payload.targetId = ids[2]; assert.notEqual(proof(value).evidenceDigest, first.evidenceDigest);
  value.current.skills[1].status = 'rejected'; assert.equal(proof(value).state, 'not_applicable');
  request.roleId = 1; god(value, 2);
  const bound = proof(value); assert.equal(bound.playerId, ids[2]); assert.equal(bound.runtimeDependencies.sourceId, ids[2]);
  value.current.god.boundPlayerId = ids[3]; request.playerId = ids[3]; assert.notEqual(proof(value).evidenceDigest, bound.evidenceDigest);
  value.current.god.boundPlayerId = null; assert.equal(proof(value).reason, 'lion_awaiting_actual_subject');
});

test('an invalidated selected identity produces a suspension-ready conflict rather than aborting proof evaluation', () => {
  const value = room(); board(value); const initial = proof(value); value.current.picks[ids[0]] = 10;
  const changed = proof(value); assert.equal(changed.state, 'conflict'); assert.equal(changed.reason, 'lion_runtime_identity_invalid');
  assert.notEqual(changed.evidenceDigest, initial.evidenceDigest); assert.equal(changed.value, null);
});

test('early complete clock closes an unoccurred effect but cannot erase a proven effect boundary', () => {
  const value = room(); assert.equal(proof(value).state, 'pending_evidence'); clock(value, 10);
  assert.equal(proof(value).state, 'not_applicable'); assert.equal(proof(value).reason, 'lion_game_ended_before_effect_round');
  board(value); assert.equal(proof(value).state, 'conflict'); assert.equal(proof(value).reason, 'lion_board_after_proven_earlier_end');
  value.formalCompanion.gameClockBinding.gameUuid = 'stale'; assert.equal(proof(value).state, 'satisfied');
});

test('request-owned human complete board stays authoritative when another same-round request changes shared board', () => {
  const value = room(); board(value); const initial = proof(value);
  applyLionTargetEvidence(value, value.current.skills[0], { ...initial.value, status: 'active', authority: 'human',
    evidenceDigest: initial.evidenceDigest, players: initial.value.board.players });
  const different = evaluateLionSurvivorBoard({ room: value, gameRound: 11, players: rows([...ids.slice(1), ids[0]]) });
  value.current.lionSurvivorBoards[11] = { ...different, scope: lionScope(value), authority: 'human' };
  assert.equal(proof(value).targetId, ids[7]); assert.equal(proof(value).authority, 'human');
  assert.equal(proof(value).evidenceDigest, initial.evidenceDigest);
});
