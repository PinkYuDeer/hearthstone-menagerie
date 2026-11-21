import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRoom, setStored, stored } from '#test/server/support/room-builder.mjs';
import { demoBoardPlan } from '#server/tournament/demo-lion.mjs';

const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
// An isolated plan DTO is deliberate here: the module must preserve the independent
// observation boundary, not re-run scoring or fabricate a live-game command.
function fixture() {
  const request = submittedUse({ id: 'independent-board', animalKey: 'lion', playerId: 'A',
    payload: { gameRound: 10, effectiveRound: 11 } });
  return buildRoom({ id: 'isolated-board-module', revision: 7, players: ids.map((id, index) => ({ id, seat: index + 1 })),
    decisions: { declarationReviews: [{ id: request.id, status: 'approved' }] }, declarations: { uses: [request] },
    draft: { picks: { A: 'lion' } }, facts: { entries: [], physicalPlacements: [...ids].reverse(), eliminationRounds: { B: 10, C: 11 } },
    live: { rankings: [...ids].reverse(), combatEvents: [], ruleProjection: { terminal: { state: 'unknown', value: null },
      executionStates: { [request.id]: { effectiveAnimalKey: 'lion', lionTargetState: 'awaiting_board' } } } } });
}

test('demo board: independent seats and physical death rounds produce the complete recruit observation without final-rank fallback', () => {
  const room = fixture(), before = structuredClone(room);
  const plan = demoBoardPlan(room, 'isolated-judge', null, { mode: 'judge' });
  assert.equal(plan.token, 'isolated-judge');
  assert.equal(plan.playerId, 'A');
  assert.equal(plan.animalKey, 'lion');
  assert.equal(plan.lesson, 'lion-survivor-board');
  assert.equal(plan.payload.type, 'record_lion_survivor_board');
  assert.equal(plan.payload.requestId, 'independent-board');
  assert.equal(plan.payload.gameRound, 11);
  assert.equal(plan.payload.revision, stored(room).revision);
  assert.equal(plan.payload.confirmed, true);
  assert.deepEqual(plan.payload.players.map(player => player.playerId), ['A', 'C', 'D', 'E', 'F', 'G', 'H', 'B']);
  assert.equal(plan.payload.players.find(player => player.playerId === 'B').health, 0);
  assert.ok(plan.payload.players.find(player => player.playerId === 'C').health > 0,
    'a same-round death happens after the recruit-start observation');
  assert.deepEqual(plan.payload.players.map(player => player.place), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(room, before);
});

test('demo board: wrong request, closed boundary, withdrawn declaration or non-eight roster yields no synthetic observation', () => {
  assert.equal(demoBoardPlan(fixture(), 'isolated-judge', 'another-request'), null);
  for (const change of [
    room => { setStored(room, 'phase', 'pregame'); },
    room => { stored(room).players.pop(); },
    room => { stored(room).declarations.uses[0].withdrawal.active = true; },
    room => { stored(room).declarations.uses[0].kind = 'copy'; },
    room => { stored(room).live.ruleProjection.executionStates['independent-board'].lionTargetState = 'bound'; },
    room => { stored(room).live.ruleProjection.terminal = { state: 'known', value: 10 }; },
    room => { stored(room).facts.eliminationRounds = Object.fromEntries(ids.map(id => [id, 10])); },
  ]) {
    const room = fixture();
    change(room);
    assert.equal(demoBoardPlan(room, 'isolated-judge'), null);
  }
});
