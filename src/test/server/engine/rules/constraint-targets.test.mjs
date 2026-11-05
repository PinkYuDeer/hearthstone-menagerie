import test from 'node:test';
import assert from 'node:assert/strict';
import { readRoomScoreInputs } from '#server/engine/rules/index.mjs';
import { applyLionTargetEvidence } from '#server/engine/lion-rule.mjs';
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

test('lion binding adapter: complete recruit board binds living last; suspension or scope change → not known', () => {
  const value = room('lion', 10), use = value.current.skills[0];
  assert.equal(resolution(value, 'lionTarget').state, 'unknown');
  use.lionSelection = 'last_survivor_at_recruit_start';
  const players = ids.map((playerId, index) => ({ playerId, place: index + 1, health: index === 7 ? 0 : 30 }));
  applyLionTargetEvidence(value, use, { status: 'active', gameRound: 11, players,
    evidenceDigest: 'a'.repeat(64), authority: 'human' }, { at: 'recorded', by: { role: 'judge' } });
  assert.equal(resolution(value, 'lionTarget').targetId, 'G');
  const saved = value.current.formalLionTargets[11].byRequestId[use.id];
  saved.status = 'suspended';
  assert.notEqual(resolution(value, 'lionTarget').state, 'known');
  saved.status = 'active'; saved.scope.roomRound++;
  assert.notEqual(resolution(value, 'lionTarget').state, 'known');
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
