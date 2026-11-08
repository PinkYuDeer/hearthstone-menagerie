import test from 'node:test';
import assert from 'node:assert/strict';
import { secondRound, declare, rank } from '#test/server/support/room.mjs';
import { roleId } from '#test/server/support/animals.mjs';

// Facts guard 1–2; skunk-duck-sharing.html §3 six examples and §1 bear/turtle.
// Every input is a normal room action; the judge's public adjust command sets the
// documented pre-share scores, and the settlement projection must expose eight rows.
const picks = ['mandarin-duck', 'skunk', 'parrot', 'deer', 'mouse', 'monkey', 'fox', 'cat'];
const bases = [5, 9, 6, 7, 4, 3, 2, 1];
const final = (s, seat) => s.room.current.skillResults.find(row => row.playerId === s.id(seat)).finalScore;
const exact = (s, seats, expected) => {
  for (const seat of seats) assert.equal(final(s, seat), expected);
};
function adjusted(s, changes) {
  for (const [seat, delta] of changes) s.act('adjust', { playerId: s.id(seat), value: delta });
  assert.equal(s.room.phase, 'settlement');
  const rows = s.room.current.skillResults;
  assert.equal(rows.length, 8);
  for (const [seat, delta] of changes) {
    const id = s.id(seat);
    assert.equal(s.room.current.adjustments[id], delta);
    assert.equal(rows.find(row => row.playerId === id).adjustment, delta);
  }
  return s;
}
function pair({ scores, target = 0, outside = false, three = false, god = 'owl' }) {
  const s = secondRound(picks, god);
  declare(s, { targetId: s.id(outside ? 2 : 1) });
  declare(s, { targetId: s.id(target) }, 'native', 1);
  if (three) {
    declare(s, { mode: 'copy', targetId: s.id(0) }, 'native', 2);
    declare(s, { mode: 'use', copiedRoleId: roleId('mandarin-duck'), targetId: s.id(0) }, 'copy', 2);
  }
  s.act('start_game'); rank(s); s.act('finish_game'); s.act('prepare_settlement');
  return adjusted(s, Object.entries(scores).map(([seat, value]) => [Number(seat), value - bases[seat]]));
}

test('G03-1 K1 public example 1: skunk10 reflects duck4 → both 13/4', () => {
  exact(pair({ scores: { 0: 4, 1: 10 } }), [0, 1], 13 / 4);
});
test('G03-2 K1 public example 2: skunk1 reflects duck9 → both10', () => {
  exact(pair({ scores: { 0: 9, 1: 1 } }), [0, 1], 10);
});
test('G03-3 K1 public example 3: skunk10 reflects itself with duck4 → both10', () => {
  exact(pair({ scores: { 0: 4, 1: 10 }, target: 1 }), [0, 1], 10);
});
test('G03-4 K1 public example 4: skunk1 reflects itself with duck9 → both1', () => {
  exact(pair({ scores: { 0: 9, 1: 1 }, target: 1 }), [0, 1], 1);
});
test('G03-5 K1 public example 5: outside skunk reflects duck9 with partner1 → pair9, outside reward2', () => {
  const s = pair({ scores: { 0: 9, 1: 0, 2: 1 }, outside: true });
  exact(s, [0, 2], 9); assert.equal(final(s, 1), 2);
});
test('G03-6 K1 public example 6: skunk10 reflects duck4 with copied partner1 → all25/6', () => {
  const s = pair({ scores: { 0: 4, 1: 10, 2: 1 }, three: true });
  exact(s, [0, 1, 2], 25 / 6);
  const rewards = s.room.current.skillTrace.filter(row => row.reflectionReward);
  assert.equal(rewards.length, 1); assert.equal(rewards[0].delta, -0.5);
});
test('G03-7 K1 public reflected turtle: each pass applies its own armor → skunk19/4, turtle35/8', () => {
  const s = pair({ scores: { 0: 4, 1: 10 }, god: 'turtle' });
  assert.equal(s.room.current.god.boundPlayerId, s.id(0));
  assert.equal(final(s, 1), 19 / 4); assert.equal(final(s, 0), 35 / 8);
});
test('G03-8 K1 public bear member: remove immune member before both means → pair13/4, bear1', () => {
  const s = secondRound(['parrot', 'mandarin-duck', 'skunk', ...picks.slice(3)], 'bear');
  declare(s, { targetId: s.id(2) }, 'native', 1);
  declare(s, { targetId: s.id(1) }, 'native', 2);
  declare(s, { mode: 'copy', targetId: s.id(1) });
  declare(s, { mode: 'use', copiedRoleId: roleId('mandarin-duck'), targetId: s.id(1) }, 'copy');
  s.act('start_game'); rank(s); s.act('finish_game'); s.act('prepare_settlement');
  adjusted(s, [[0, -4], [1, -5], [2, 4]]);
  assert.equal(s.room.current.god.boundPlayerId, s.id(0));
  exact(s, [1, 2], 13 / 4); assert.equal(final(s, 0), 1);
});
