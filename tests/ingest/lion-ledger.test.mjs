import test from 'node:test';
import assert from 'node:assert/strict';
import { applyLionTargetEvidence } from '../../lib/lion-rule.mjs';
import { lionEvidenceBlockers, lionEvidenceRegistrations, preserveLionManualAction } from '../../lib/ingest-lion-ledger.mjs';
import { rows, ids, board, clock, god, harness } from './lion-proof-fixtures.mjs';

const pending = value => value.current.ingestLionReviews?.filter(item => item.status === 'pending') ?? [];
const target = (value, id = 'lion-request') => value.current.formalLionTargets?.[11]?.byRequestId?.[id];
const saved = value => value.current.ingestLionLedger.registrations['lion-request'];

test('first complete automatic board binds once and remains idempotent across serialized restart and provenance-only changes', () => {
  const g = harness(); board(g.value); const first = g.apply(); assert.equal(first.actions.length, 1);
  assert.equal(target(g.value).status, 'active'); assert.equal(target(g.value).targetId, ids[7]);
  assert.equal(target(g.value).authority, 'ingest_auto'); assert.equal(g.value.current.skills[0].executionConfirmed, false);
  assert.equal(g.value.current.skills[0].collaboration, undefined); assert.deepEqual(g.value.current.combatEvents, []);
  const before = structuredClone(g.value); assert.equal(g.apply().actions.length, 0); assert.deepEqual(g.value, before);
  const restarted = harness(JSON.parse(JSON.stringify(g.value))); assert.equal(restarted.apply().actions.length, 0);
  const record = restarted.value.current.ingestSettlementLedger.acceptedFacts.roundStartBoards[11];
  record.cursor = 50; record.sealId = 'new-seal'; record.eventId = 'new-event'; record.value.players.reverse();
  assert.equal(restarted.apply().actions.length, 0); assert.equal(pending(restarted.value).length, 0);
  assert.equal(saved(restarted.value).currentProvenance[0].cursor, 50);
});

test('changed complete board suspends old binding before review and current adoption uses complete recomputed rows', () => {
  const g = harness(); board(g.value); g.apply(); const request = g.value.current.skills[0];
  request.collaboration = { playerIds: [ids[7]], acknowledgedPlayerIds: [ids[7]], completedAt: 'old-completed' };
  request.executionConfirmed = true; request.executionEliminationId = 'actual-old-death';
  g.value.current.rankings[7] = ids[7]; g.value.current.eliminationRounds[ids[7]] = 11;
  board(g.value, { players: rows([...ids.slice(1), ids[0]]) }); const correction = g.apply();
  assert.equal(correction.actions[0].status, 'suspended'); assert.equal(target(g.value).status, 'suspended');
  assert.equal(request.executionConfirmed, false); assert.equal(request.executionEliminationId, undefined); assert.equal(request.collaboration, undefined);
  assert.equal(request.lionExecutionHistory.at(-1).executionConfirmed, true);
  assert.equal(g.value.current.rankings[7], ids[7]); assert.equal(g.value.current.eliminationRounds[ids[7]], 11);
  const item = pending(g.value)[0]; assert.equal(item.previousTargetId, ids[7]); assert.equal(item.currentTargetId, ids[0]);
  assert.equal(item.canUseCurrent, true); assert.equal(item.canKeep, true);
  g.review(item, 'use_current'); assert.equal(target(g.value).status, 'active'); assert.equal(target(g.value).authority, 'human');
  assert.equal(target(g.value).targetId, ids[0]); assert.equal(request.collaboration, undefined); assert.equal(request.executionConfirmed, false);
  const count = g.actions.length; g.apply(); assert.equal(g.actions.length, count); assert.equal(pending(g.value).length, 0);
});

test('source removal and wrong scope both suspend an existing automatic target with a concrete current review', () => {
  for (const edit of [value => delete value.current.ingestSettlementLedger.acceptedFacts.roundStartBoards[11],
    value => value.current.ingestSettlementLedger.acceptedFacts.roundStartBoards[11].scope.gameUuid = 'old-game']) {
    const g = harness(); board(g.value); g.apply(); edit(g.value); g.apply();
    assert.equal(target(g.value).status, 'suspended'); assert.equal(pending(g.value).length, 1);
    assert.equal(pending(g.value)[0].canUseCurrent, false); assert.equal(pending(g.value)[0].canKeep, true);
    const count = g.actions.length; g.apply(); assert.equal(g.actions.length, count); assert.equal(pending(g.value).length, 1);
  }
});

test('conflict restoration keeps suspension until a real current-digest choice and supersedes obsolete review', () => {
  const g = harness(); board(g.value); g.apply(); board(g.value, { status: 'conflict' }); g.apply();
  const conflict = structuredClone(pending(g.value)[0]); board(g.value); g.apply(); const restored = pending(g.value)[0];
  assert.equal(target(g.value).status, 'suspended'); assert.notEqual(restored.evidenceDigest, conflict.evidenceDigest);
  assert.equal(restored.canUseCurrent, true);
  assert.throws(() => g.review(conflict, 'use_current'), error => error.status === 409);
  g.review(restored, 'use_current'); g.apply(); assert.equal(target(g.value).status, 'active'); assert.equal(pending(g.value).length, 0);
});

test('stale digest, target injection and board injection cannot mutate a suspended registration', () => {
  const g = harness(); board(g.value); g.apply(); board(g.value, { players: rows([...ids.slice(1), ids[0]]) }); g.apply();
  const item = pending(g.value)[0], before = structuredClone(g.value);
  assert.throws(() => g.review({ ...item, evidenceDigest: 'f'.repeat(64) }, 'use_current'), error => error.status === 409);
  assert.deepEqual(g.value, before);
  for (const extra of [{ targetId: ids[5] }, { players: rows() }, { currentValue: { targetId: ids[5] } }]) {
    assert.throws(() => g.review(item, 'use_current', extra), error => error.status === 400); assert.deepEqual(g.value, before);
  }
  board(g.value, { players: rows(ids, { [ids[0]]: 20 }) });
  assert.throws(() => g.review(item, 'use_current'), error => error.status === 409);
});

test('keeping an old target establishes human ownership only with its retained complete original boundary board', () => {
  const g = harness(); board(g.value); g.apply(); board(g.value, { players: rows([...ids.slice(1), ids[0]]) }); g.apply();
  const item = pending(g.value)[0]; g.review(item, 'keep'); assert.equal(target(g.value).targetId, ids[7]);
  assert.equal(target(g.value).authority, 'human'); assert.equal(target(g.value).board.players.length, 8);
  g.apply(); assert.equal(target(g.value).targetId, ids[7]); assert.equal(pending(g.value).length, 0);
});

test('retained values with an altered round, phase or boundary never authorize keep', () => {
  for (const [field, invalid] of [['gameRound', 12], ['phase', 'combat'], ['boundary', 'round_end']]) {
    const g = harness(); board(g.value); g.apply(); board(g.value, { status: 'conflict' }); g.apply();
    saved(g.value).retainedValue.board[field] = invalid; g.apply(); const item = pending(g.value)[0];
    assert.equal(item.canKeep, false); assert.throws(() => g.review(item, 'keep'), error => error.status === 409);
  }
});

test('withdrawal is request-owned, persists through replay, and leaves another same-round human board usable', () => {
  const g = harness(); g.value.current.skills.push({ ...structuredClone(g.value.current.skills[0]), id: 'other-lion', playerId: ids[1] });
  board(g.value); g.apply(); board(g.value, { status: 'conflict' }); g.apply();
  const first = pending(g.value).find(item => item.requestId === 'lion-request'); g.review(first, 'withdraw');
  assert.equal(saved(g.value).withdrawn, true); assert.equal(target(g.value).status, 'suspended');
  const other = pending(g.value).find(item => item.requestId === 'other-lion'); g.review(other, 'keep');
  assert.equal(target(g.value, 'other-lion').authority, 'human'); assert.ok(g.value.current.lionSurvivorBoards[11]);
  board(g.value); g.apply(); assert.equal(target(g.value).status, 'suspended'); assert.equal(saved(g.value).status, 'withdrawn');
  assert.equal(target(g.value, 'other-lion').status, 'active'); assert.equal(pending(g.value).length, 0);
  const restarted = harness(JSON.parse(JSON.stringify(g.value))); restarted.apply(); assert.equal(target(restarted.value).status, 'suspended');
});

test('a real same-value human board takes ownership without erasing acknowledgements or reviving on automatic correction', () => {
  const g = harness(); board(g.value); g.apply(); const before = structuredClone(g.value), request = g.value.current.skills[0];
  request.collaboration = { playerIds: [ids[7]], acknowledgedPlayerIds: [ids[7]], completedAt: 'real-complete' }; request.executionConfirmed = true;
  const record = target(g.value);
  applyLionTargetEvidence(g.value, request, { requestId: request.id, gameRound: 11, status: 'active', authority: 'human',
    evidenceDigest: record.evidenceDigest, players: record.board.players });
  preserveLionManualAction(before, g.value, { type: 'record_lion_survivor_board', requestId: request.id });
  assert.equal(saved(g.value).manual, true); assert.equal(request.executionConfirmed, true); assert.equal(request.collaboration.completedAt, 'real-complete');
  board(g.value, { players: rows([...ids.slice(1), ids[0]]) }); g.apply(); assert.equal(target(g.value).targetId, ids[7]);
  assert.equal(request.executionConfirmed, true); assert.equal(pending(g.value).length, 0);
});

test('manual ownership without its complete physical board cannot relabel a new automatic candidate human', () => {
  const g = harness(); board(g.value); g.apply(); saved(g.value).manual = true;
  delete g.value.current.formalLionTargets; delete g.value.current.lionSurvivorBoards;
  board(g.value, { players: rows([...ids.slice(1), ids[0]]) }); const count = g.actions.length; g.apply();
  assert.equal(g.actions.length, count); assert.equal(target(g.value), undefined); assert.equal(saved(g.value).status, 'suspended');
  assert.equal(pending(g.value).length, 1);
});

test('actual God subject or reflection changes suspend the old target even when the same board target remains', () => {
  for (const type of ['god', 'reflection']) {
    const g = harness();
    if (type === 'god') god(g.value, 1);
    board(g.value); g.apply();
    if (type === 'god') { g.value.current.god.boundPlayerId = ids[2]; g.value.current.skills[0].playerId = ids[2]; }
    else { g.value.current.picks[ids[1]] = 12;
      g.value.current.skills.push({ id: 'new-reflection', playerId: ids[1], roleId: 12, status: 'approved', kind: 'use', payload: { targetId: ids[7] } }); }
    g.apply(); assert.equal(target(g.value).status, 'suspended'); assert.equal(pending(g.value)[0].currentTargetId, ids[7]);
  }
});

test('a rejected declaration, changed selected identity or revoked copied source suspends its old automatic target', () => {
  for (const type of ['rejected', 'identity', 'copy']) {
    const g = harness();
    if (type === 'copy') {
      g.value.current.picks[ids[0]] = 7; g.value.current.skills[0].roleId = 7; g.value.current.skills[0].payload.copiedRoleId = 1;
      g.value.current.skills.push({ id: 'copy', playerId: ids[0], roleId: 7, kind: 'copy', status: 'approved',
        payload: { copiedRoleId: 1, targetId: ids[1] } });
    }
    board(g.value); g.apply(); assert.equal(target(g.value).status, 'active');
    if (type === 'rejected') g.value.current.skills[0].status = 'rejected';
    else if (type === 'identity') g.value.current.picks[ids[0]] = 10;
    else g.value.current.skills[1].status = 'rejected';
    g.apply(); assert.equal(target(g.value).status, 'suspended'); assert.equal(pending(g.value).length, 1);
    assert.equal(pending(g.value)[0].canKeep, false);
  }
});

test('proof scope reset discards old owned registration and never binds the old accepted board in another attempt', () => {
  const g = harness(); board(g.value); g.apply(); g.value.current.companionAttemptId = 'next-attempt'; g.apply();
  assert.equal(saved(g.value).status, 'pending'); assert.equal(saved(g.value).appliedValue, undefined);
  assert.equal(pending(g.value).length, 0); assert.equal(g.actions.length, 1);
});

test('accepted early complete records not applicable once and manual adoption of that conclusion remains idempotent', () => {
  const g = harness(); clock(g.value, 10); g.apply(); assert.equal(target(g.value).status, 'not_applicable');
  const count = g.actions.length; g.apply(); assert.equal(g.actions.length, count); assert.equal(pending(g.value).length, 0);
  const h = harness(); board(h.value); h.apply(); delete h.value.current.ingestSettlementLedger.acceptedFacts.roundStartBoards[11]; clock(h.value, 10); h.apply();
  h.review(pending(h.value)[0], 'use_current'); const manualCount = h.actions.length; h.apply();
  assert.equal(target(h.value).status, 'not_applicable'); assert.equal(h.actions.length, manualCount); assert.equal(pending(h.value).length, 0);
});

test('safe owned and blocker projections contain no raw board, provenance, private source or execution history', () => {
  const g = harness(); board(g.value); g.apply(); board(g.value, { status: 'conflict' }); g.apply();
  const allowed = new Set(['id', 'canUseCurrent', 'canKeep', 'requestId', 'playerId', 'gameRound', 'state', 'reason',
    'currentTargetId', 'previousTargetId', 'evidenceDigest', 'authority']);
  for (const item of [...lionEvidenceBlockers(g.value), ...lionEvidenceRegistrations(g.value)]) {
    assert.ok(Object.keys(item).every(key => allowed.has(key))); assert.equal(item.requestId, 'lion-request');
    assert.equal(JSON.stringify(item).includes('seal-1'), false); assert.equal(JSON.stringify(item).includes('board'), false);
  }
});
