import test from 'node:test';
import assert from 'node:assert/strict';
import { formalPregameReadiness, formalPregameChoiceDigest } from '../lib/formal-pregame-readiness.mjs';
import { ROLE_SKILL_STAGES, PASSIVE_ROLE_IDS } from '../lib/skills.mjs';

function fixture(roleId) {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, seat: index + 1 }));
  return { phase: 'pregame', roundNumber: 2, players, current: { picks: Object.fromEntries(players.map(p => [p.id, roleId])), skills: [], god: {} } };
}
test('all 28 animals require opt-out only for an unsubmitted pregame active skill', () => {
  for (let roleId = 1; roleId <= 28; roleId++) {
    const room = fixture(roleId), ready = formalPregameReadiness(room);
    const pre = ROLE_SKILL_STAGES[roleId].includes('pre') && !PASSIVE_ROLE_IDS.includes(roleId);
    assert.equal(ready.declinablePlayerIds.includes('p1'), pre, `role ${roleId}`);
    assert.equal(ready.automaticPlayerIds.includes('p1'), !pre, `role ${roleId}`);
  }
});
test('approved declarations are automatically ready, pending declarations cannot be skipped', () => {
  const room = fixture(3);
  room.current.skills = [{ id: 'used', playerId: 'p1', roleId: 3, kind: 'use', status: 'approved', payload: { targetId: 'p2' } },
    { id: 'pending', playerId: 'p2', roleId: 3, kind: 'use', status: 'pending', payload: { targetId: 'p1' } }];
  const ready = formalPregameReadiness(room, { p2: formalPregameChoiceDigest(room, 'p2') });
  assert.ok(ready.automaticPlayerIds.includes('p1'));
  assert.ok(ready.pendingPlayerIds.includes('p2'));
  assert.equal(ready.declinablePlayerIds.includes('p2'), false);
  assert.equal(ready.confirmedPlayerIds.includes('p2'), false);
});
test('parrot needs its copy choice and any active pregame use, but copied later-stage/passive abilities are automatic', () => {
  for (const copiedRoleId of [5, 9, 28, 3]) {
    const room = fixture(7); room.current.picks.p2 = copiedRoleId;
    room.current.skills.push({ id: 'copy', playerId: 'p1', roleId: 7, kind: 'copy', status: 'approved', payload: { targetId: 'p2', copiedRoleId } });
    const ready = formalPregameReadiness(room);
    assert.equal(ready.declinablePlayerIds.includes('p1'), copiedRoleId === 3);
    assert.equal(ready.automaticPlayerIds.includes('p1'), copiedRoleId !== 3);
  }
});
test('an opt-out is scoped to the owner choice and current game, never another participant change', () => {
  const room = fixture(3), receipts = { p1: formalPregameChoiceDigest(room, 'p1') };
  room.current.picks.p2 = 4;
  assert.ok(formalPregameReadiness(room, receipts).declinedPlayerIds.includes('p1'));
  room.current.picks.p1 = 4;
  assert.equal(formalPregameReadiness(room, receipts).confirmedPlayerIds.includes('p1'), false);
  room.current.picks.p1 = 3; room.roundNumber++;
  assert.equal(formalPregameReadiness(room, receipts).confirmedPlayerIds.includes('p1'), false);
});
