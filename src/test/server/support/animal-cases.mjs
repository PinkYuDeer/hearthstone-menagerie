import assert from 'node:assert/strict';

import { sourceScenario, declare, receipts, complete, rank, settle, confirmEntryNotices, confirmOpenNotices, statusOf }
  from '#test/server/support/room.mjs';

/**
 * Room-level representatives of the animal source table: one animal per declaration path, each through the public
 * room commands to settlement. Every animal's own three-source score is asserted at rule level in its animal test;
 * these only prove the room hands its records to the rule engine (stage 06 task 4).
 */
export const REPRESENTATIVE_ANIMALS = Object.freeze(['elephant', 'mouse', 'monkey', 'lion', 'parrot']);

const passive = new Set(['elephant']);
const pre = new Set(['mouse', 'monkey']);
const score = (s, seat) => s.stored().live.skillResults.find(result => result.playerId === s.id(seat));
const pending = s => s.stored().decisions.declarationReviews.filter(review => review.status === 'pending');
const order = [1, 3, 2, 0, 4, 5, 6, 7];

export function animalCase(key, source) {
  if (key === 'parrot' && source === 'copy') {
    const s = sourceScenario('parrot', 'native');
    assert.throws(() => declare(s, { mode: 'copy', targetId: s.id(0) }), { status: 400 });
    s.start();
    settle(s);
    assert.equal(score(s, 0).finalScore, 5);
    return;
  }
  const s = sourceScenario(key, source);
  const isGod = source === 'god';
  const use = payload => declare(s, { ...payload, ...(source === 'copy' ? { mode: 'use', copiedAnimalKey: key } : {}) }, source);
  if (source === 'copy') declare(s, { mode: 'copy', targetId: s.id(1) });
  let request;
  const input = () => {
    switch (key) {
      case 'mouse': return { targetId: s.id(3) };
      case 'monkey': return { predictions: order.map((seat, index) => ({ playerId: s.id(seat), rank: index + 1 })) };
      case 'lion': return { gameRound: 10 };
      default: return {};
    }
  };
  if (key === 'parrot') {
    request = declare(s, { mode: 'copy', targetId: s.id(3) }, source);
    const copied = s.stored().review(request.id)?.payload?.copiedAnimalKey ?? request.payload.copiedAnimalKey;
    assert.equal(copied, s.stored().draft.picks[s.id(3)]);
    // Fixture seat 3 is mouse. Exercise the real copied public grant.
    request = declare(s, { mode: 'use', targetId: s.id(3) }, source);
  } else if (pre.has(key)) request = use(input());
  if (request) receipts(s, request.id);
  confirmEntryNotices(s);
  s.start();
  const ownUse = skill => isGod ? skill.actorType === 'god' : skill.actorType !== 'god' && skill.playerId === s.id(0);
  const approvedOwn = skill => statusOf(s, skill.id) === 'approved' && skill.kind !== 'copy' && ownUse(skill);
  if (passive.has(key)) request = s.stored().uses.find(approvedOwn);
  if (key === 'lion') {
    request = use(input());
    const players = order.map((seat, index) => ({ playerId: s.id(seat), place: index + 1, health: 30 }));
    assert.throws(() => s.act('record_lion_survivor_board', { requestId: request.id, gameRound: 11, players: players.slice(1), confirmed: true, note: 'controlled test board' }), { status: 400 });
    s.act('record_lion_survivor_board', { requestId: request.id, gameRound: 11, players, confirmed: true, note: 'controlled test board' });
    assert.equal(s.stored().execution(request.id).lionTargetId, s.id(7));
  }
  if (request) complete(s, request.id);
  rank(s, undefined, {});
  confirmOpenNotices(s);
  if (s.stored().phase === 'playing') s.act('finish_game');
  if (s.stored().phase === 'postgame') s.prepare();
  assert.equal(s.stored().phase, 'settlement');
  assert.equal(pending(s).length, 0);
  const expected = ({ elephant: 7, mouse: 7, monkey: 13, parrot: 7 })[key] ?? 5;
  assert.equal(score(s, 0).finalScore, expected, `${key}/${source} source final score`);
  if (key === 'mouse') assert.equal(score(s, 3).finalScore, 5);
  if (isGod) {
    assert.equal(s.stored().binding.boundPlayerId, s.id(0));
    assert.equal(s.stored().live.godResult.finalScore, score(s, 0).finalScore);
  }
}
