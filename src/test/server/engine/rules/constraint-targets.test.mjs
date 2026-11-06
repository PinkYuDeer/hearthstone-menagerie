import test from 'node:test';
import assert from 'node:assert/strict';
import { readRoomScoreInputs, lionScope } from '#server/engine/rules/index.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';

// Pure adapter contracts: existing command-owned bindings are read as inputs.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
function room(animalKey, gameRound) {
  const s = scenario().players(ids);
  for (const id of ids) s.pick(id, id === 'A' ? animalKey : 'elephant');
  s.declare('A', { gameRound, effectiveRound: gameRound + 1 }, { status: 'approved' });
  return structuredClone(s.productRoom());
}
const resolution = (room, kind) => readRoomScoreInputs(room).resolutions.find(row => row.kind === kind);

function bindLion(value) {
  const use = value.current.skills[0];
  use.lionSelection = 'last_survivor_at_recruit_start';
  // Pure read boundary: target selection is already qualified by the owning
  // command. Board evaluation belongs to board.recruitStart/lion rule tests.
  const record = { selection: use.lionSelection, status: 'active', requestId: use.id,
    gameRound: 11, targetId: 'G', scope: lionScope(value), authority: 'human' };
  value.current.formalLionTargets = { 11: { byRequestId: { [use.id]: record } } };
  return record;
}

test('lion binding adapter: current qualified binding → target retained without reading final placements or cached effect', () => {
  const value = room('lion', 10), use = value.current.skills[0];
  assert.equal(resolution(value, 'lionTarget').state, 'unknown');
  bindLion(value);
  use.payload.targetId = 'H'; use.effectStatus = 'ineffective';
  value.current.rankings = [...ids].reverse();
  assert.equal(resolution(value, 'lionTarget').targetId, 'G');
});

for (const field of ['roomId', 'roomRound', 'attemptId', 'gameUuid'])
  test(`lion binding adapter: stale ${field} → no qualified target`, () => {
    const value = room('lion', 10), saved = bindLion(value);
    saved.scope[field] = field === 'roomRound' ? 99 : 'other';
    assert.equal(resolution(value, 'lionTarget').state, 'unknown');
    assert.equal(resolution(value, 'lionTarget').targetId, null);
  });

for (const invalid of ['suspended', 'request', 'round', 'target', 'selection', 'missingSelection'])
  test(`lion binding adapter: ${invalid} binding → no legacy or payload fallback`, () => {
    const value = room('lion', 10), use = value.current.skills[0], saved = bindLion(value);
    if (invalid === 'suspended') { saved.status = 'suspended'; use.lionTargetState = 'suspended'; }
    if (invalid === 'request') saved.requestId = 'other';
    if (invalid === 'round') saved.gameRound = 12;
    if (invalid === 'target') saved.targetId = 'unknown';
    if (invalid === 'selection') use.lionSelection = 'historical_explicit_target';
    if (invalid === 'missingSelection') delete use.lionSelection;
    use.payload.targetId = 'H';
    assert.equal(resolution(value, 'lionTarget').state, invalid === 'suspended' ? 'conflict' : 'unknown');
    assert.equal(resolution(value, 'lionTarget').targetId, null);
  });

test('fox binding adapter: actual manual opponent and closed window retained; suspension blocks stale target', () => {
  const value = room('fox', 1), use = value.current.skills[0];
  use.payload.targetId = 'D';
  // A payload alone has no qualified binding authority.
  assert.equal(resolution(value, 'foxTarget'), undefined);
  use.judgeUpdates.push({ kind: 'formal_fox_opponent_binding', targetId: 'D', gameRound: 2, source: 'manual' });
  assert.equal(resolution(value, 'foxTarget').targetId, 'D');
  use.foxWindow = { closedAt: 'closed' };
  assert.equal(resolution(value, 'foxTarget').closed, true);
  use.ingestFoxSuspended = true;
  assert.equal(resolution(value, 'foxTarget').state, 'conflict');
  assert.equal(resolution(value, 'foxTarget').targetId, null);
});
