import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '#server/engine/tournament.mjs';
import { projectRoom } from '#server/engine/visibility.mjs';
import { publicRoom } from '#server/engine/room/public-room.mjs';
import { room, ids, at } from '#test/server/engine/room/support/fixture.mjs';
import { legacyIdFor } from '#server/engine/rules/ruleset.mjs';

function input() {
  const value = room({ phase: 'playing' });
  Object.assign(value, { roundNumber: 2, workflowVersion: 2, formerPlayers: [], seatHistory: {}, totals: {} });
  Object.assign(value.current, { rankings: Array(ids.length).fill(null), notices: [], skillResults: [], skillTrace: [], godResult: null });
  return value;
}

test('old confirmed-current leak: only archived references publish reply metadata, while judge audit remains complete', () => {
  const value = input(); value.phase = 'finished';
  const use = { id: 'use', playerId: 'A', roleId: legacyIdFor('deer'), kind: 'use', status: 'approved',
    payload: { targetId: 'B' }, replies: [{ id: 'saved', note: 'saved-note', attachments: [] }] };
  value.current.skills = [use]; value.current.picks = { A: legacyIdFor('deer') };
  value.rounds = [{ number: 2, confirmedAt: at, rankings: [...ids], results: [], skillTrace: [], godResult: null,
    skills: structuredClone(value.current.skills), combatEvents: [], achievementReports: [] }];
  use.replies.push({ id: 'temporary', note: 'temporary-private-note', attachments: [] });
  const engine = new TournamentEngine(); engine.rooms.room = structuredClone(value);
  const old = projectRoom(engine.getRoom('room'), {});
  assert.equal(old.current.skills[0].replies.some(reply => reply.id === 'temporary'), true,
    'reproduce the old visibility confirmed clone leaking unreferenced current reply metadata');
  const before = structuredClone(value), dto = publicRoom(value);
  assert.deepEqual(dto.current.skills[0].replies.map(reply => reply.id), ['saved']);
  assert.equal(JSON.stringify(dto).includes('temporary-private-note'), false);
  assert.equal(publicRoom(value, { role: 'judge' }).current.skills[0].replies.length, 2);
  assert.deepEqual(value, before);
});

test('public DTO never touches retired leaves or mutates canonical input', () => {
  const value = input(), poison = (object, keys) => {
    for (const key of keys) Object.defineProperty(object, key, { enumerable: true,
      get() { throw new Error(`retired leaf read: ${key}`); } });
  };
  poison(value.current, ['pufferfishAutomaticEliminations', 'autoWinnerId']);
  value.current.skills = [{ id: 'use', playerId: 'A', roleId: legacyIdFor('deer'), kind: 'use', status: 'approved', payload: { targetId: 'B' } }];
  poison(value.current.skills[0], ['executionStatus', 'effectiveRoleId', 'lionTargetState']);
  value.current.skills[0].collaboration = {}; poison(value.current.skills[0].collaboration, ['waivedReason', 'factWindowClosure']);
  value.current.skills[0].foxWindow = {}; poison(value.current.skills[0].foxWindow, ['targetIds']);
  value.current.formalExecutionPenalties = [{ playerId: 'A' }];
  poison(value.current.formalExecutionPenalties[0], ['suppressedByAssessment', 'suppressedByConflict', 'suppressedByTargetConflict', 'suppressedByLionTarget']);
  value.current.ingestSettlementLedger = {}; poison(value.current.ingestSettlementLedger, ['conflicts']);
  value.current.ingestCombatLedger = { proof: {} }; poison(value.current.ingestCombatLedger.proof, ['ruleTerminalRound']);
  value.formalCompanion = { enabled: true }; poison(value.formalCompanion, ['foxBindingsRejected', 'godBindingRejected']);
  assert.doesNotThrow(() => publicRoom(value, { role: 'judge' }));
  assert.equal(value.current.skills[0].payload.targetId, 'B');
});
