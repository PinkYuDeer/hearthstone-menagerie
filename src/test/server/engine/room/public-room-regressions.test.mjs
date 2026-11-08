import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '#server/engine/tournament.mjs';
import { projectRoom } from '#server/engine/visibility.mjs';
import { publicRoom } from '#server/engine/room/public-room.mjs';
import { room, ids, at } from '#test/server/engine/room/support/fixture.mjs';
import { legacyIdFor, GOD_ROLE_ID } from '#server/engine/rules/ruleset.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
import { projectExecutionStates } from '#server/engine/rules/adapters/execution-state-projection.mjs';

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

// Source: coverage-requests.mjs returns before any deleted-cache read while
// coverage is inactive; an empty ledger has no retired public requirements.
test('inactive ban coverage without ledger entries retains the legacy empty list for every viewer', () => {
  const value = input(); value.phase = 'ban';
  value.current.combatCoverageLedger = { current: {} };
  const engine = new TournamentEngine(); engine.rooms.room = structuredClone(value);
  const viewers = [{ role: 'judge' }, { role: 'player', playerId: 'A' }, { role: 'observer' }];
  for (const actor of viewers) {
    const old = projectRoom(engine.getRoom('room'), { isJudge: actor.role === 'judge', playerId: actor.playerId ?? null });
    assert.deepEqual(old.current.combatCoverageRequirements, []);
    assert.deepEqual(publicRoom(value, actor).current.combatCoverageRequirements, old.current.combatCoverageRequirements);
  }
});

// Source: skills.mjs godEffectState reads death caches only in the first game.
// Later games retain the safe binding/window and declared-before-binding branch.
test('later-game God without a notice keeps legacy bound, waiting and declaration-conflict states', () => {
  const keys = ['awaitingBinding', 'effectStartRound', 'effectStatus', 'ineffectiveReason'];
  for (const sample of [
    { animal: 'deer', bound: 'A', target: 'B', beforeBinding: false, status: 'active' },
    { animal: 'deer', bound: null, target: 'B', beforeBinding: false, status: 'awaiting_binding' },
    { animal: 'mouse', bound: 'A', target: 'A', beforeBinding: true, status: 'ineffective' },
  ]) {
    const value = input();
    value.god = { id: 'GOD', name: 'Judge', roleId: GOD_ROLE_ID };
    value.current.god = { borrowedRoleId: legacyIdFor(sample.animal), boundPlayerId: sample.bound, effectStartRound: 1 };
    value.current.skills = [{ id: 'god-use', actorType: 'god', ownerId: 'GOD', playerId: sample.bound,
      roleId: legacyIdFor(sample.animal), kind: 'use', status: 'approved', resolvedAt: at,
      declaredBeforeBinding: sample.beforeBinding, payload: { targetId: sample.target }, replies: [], judgeUpdates: [] }];
    const engine = new TournamentEngine(); engine.rooms.room = structuredClone(value);
    const old = projectRoom(engine.getRoom('room'), { isJudge: true }).current.skills[0];
    assert.equal(old.effectStatus, sample.status);
    const derived = deriveScores(RULE_SET, value), states = projectExecutionStates(value, derived);
    value.current.ruleProjection = { executionStates: states };
    const current = publicRoom(value, { role: 'judge' }).current.skills[0];
    assert.equal(current.effectStatus, sample.status);
    assert.deepEqual(Object.fromEntries(keys.map(key => [key, current[key]])),
      Object.fromEntries(keys.map(key => [key, states['god-use'][key]])));
  }
});
