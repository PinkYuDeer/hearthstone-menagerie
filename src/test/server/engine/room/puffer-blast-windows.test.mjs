import test from 'node:test';
import assert from 'node:assert/strict';
import { secondRound, confirmOpenNotices } from '#test/server/support/room.mjs';

// G28 (user decision 2026-11-10): a pufferfish blast ends the abilities of those it eliminates.
// Real events after their projected elimination (or after a projected terminal) no longer trigger
// their skills; the postgame check and its review both use the blast's projected range.
const neutral = ['deer', 'mouse', 'monkey', 'mandarin-duck', 'flamingo'];
function blastGame(firstKillRound) {
  const s = secondRound(['pufferfish', 'bear', 'rooster', ...neutral], 'weasel');
  s.act('start_game');
  if (firstKillRound < 12) s.act('record_combat', { killerId: s.id(2), victimId: s.id(7), gameRound: firstKillRound, lethal: true });
  s.act('record_combat', { killerId: s.id(3), victimId: s.id(0), gameRound: 12, lethal: true });
  const dead = firstKillRound < 12 ? [0, 7] : [0];
  const alive = [3, 1, 2, 4, 5, 6, 7].filter(seat => !dead.includes(seat));
  s.act('record_rule_fact', { operationId: `G28-physical-board-${firstKillRound}`, kind: 'board.recruitStart', key: { gameRound: 13 }, value: {
    players: [...alive, ...dead.toReversed()].map((seat, index) => ({ playerId: s.id(seat), place: index + 1, health: dead.includes(seat) ? 0 : 30 })) } });
  // The real game goes on; this kill is after the blast when firstKillRound > 12.
  if (firstKillRound > 12) s.act('record_combat', { killerId: s.id(2), victimId: s.id(4), gameRound: firstKillRound, lethal: true });
  confirmOpenNotices(s);
  if (s.room.phase === 'playing') s.act('finish_game');
  return s;
}
const roosterCheck = s => s.privateRoom().current.ruleProjection.postgameChecks.find(row => row.animalKey === 'rooster' && row.hasTrigger !== undefined);
const roosterWork = s => Object.values(s.privateRoom().current.obligations)
  .find(row => row.kind === 'postgameCheck' && row.slot === 'combat' && row.content?.animalKey === 'rooster');

test('G28 rooster eliminated by the blast: a later real first kill does not trigger 仁, and the no-trigger check settles', () => {
  const s = blastGame(15);
  assert.equal(s.room.phase, 'postgame');
  const check = roosterCheck(s);
  assert.equal(check.hasTrigger, false);
  assert.ok(check.throughRound < 15, `the range ends at the blast, not at the real kill (through ${check.throughRound})`);
  assert.throws(() => s.act('submit_postgame_combat_check', { skillRequestId: check.useId, noTrigger: false }), { status: 409 });
  s.act('submit_postgame_combat_check', { skillRequestId: check.useId, noTrigger: true });
  assert.equal(roosterWork(s).state, 'completed');
});

test('G28 counter-case: a real first kill before the blast still triggers 仁 and needs a with-trigger check', () => {
  const s = blastGame(10);
  assert.equal(s.room.phase, 'postgame');
  const check = roosterCheck(s);
  assert.equal(check.hasTrigger, true);
  assert.throws(() => s.act('submit_postgame_combat_check', { skillRequestId: check.useId, noTrigger: true }), { status: 409 });
  s.act('submit_postgame_combat_check', { skillRequestId: check.useId, noTrigger: false });
  assert.equal(roosterWork(s).state, 'completed');
});

test('G28 a pending report of a real kill after the blast does not hold the no-trigger check open', () => {
  const s = blastGame(15);
  const check = roosterCheck(s);
  s.act('record_combat', { killerId: s.id(2), victimId: s.id(5), gameRound: 16, lethal: true }, s.players[2]);
  assert.equal(s.room.current.combatReports.at(-1).status, 'pending');
  s.act('submit_postgame_combat_check', { skillRequestId: check.useId, noTrigger: true });
  assert.equal(roosterWork(s).state, 'completed');
});
