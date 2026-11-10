import assert from 'node:assert/strict';
import { roleId } from '#test/server/support/animals.mjs';
import { sourceScenario, declare, receipts, complete, rank, confirmEntryNotices, confirmOpenNotices, audience } from '#test/server/support/room.mjs';

// Room-layer representative paths (stage 08b task 5): mouse (pre-game), fox
// (in-game) and hedgehog (passive), each native, copied and borrowed by God.
// Scoring of every animal from every source is a rules-layer test
// (engine/rules/animal-source-scores.test.mjs).
const score = (s, seat) => s.room.current.skillResults.find(result => result.playerId === s.id(seat));
const pending = s => s.room.current.skills.filter(skill => skill.status === 'pending');

export function animalCase(key, source) {
  if (!['mouse', 'fox', 'hedgehog'].includes(key)) throw new Error(`No room-layer representative path for ${key}`);
  const s = sourceScenario(key, source);
  const fact = (kind, coordinates, value, name) => s.act('record_rule_fact', { kind, key: coordinates, value,
    operationId: `animal-source-${key}-${source}-${name}` });
  const coverage = (seat, metric, noTrigger = true) => fact('kill.coverage', {
    playerId: s.id(seat), metric, fromRound: 1, throughRound: 20 }, { closed: true, complete: true, noTrigger }, `${seat}-${metric}`);
  const isGod = source === 'god';
  const use = payload => declare(s, { ...payload, ...(source === 'copy' ? { mode: 'use', copiedRoleId: roleId(key) } : {}) }, source);
  if (source === 'copy') declare(s, { mode: 'copy', targetId: s.id(1) });
  let request;
  if (key === 'mouse') request = use({ targetId: s.id(3) });
  if (request) receipts(s, request.id);
  confirmEntryNotices(s);
  s.act('start_game');
  if (key === 'hedgehog') request = s.room.current.skills.find(skill => skill.status === 'approved' && skill.kind !== 'copy'
    && (isGod ? skill.actorType === 'god' : skill.actorType !== 'god' && skill.playerId === s.id(0)));
  if (key === 'fox') {
    request = use({ effectiveRound: 4, gameRound: 3 });
    assert.equal(s.skill(request.id).collaboration, undefined);
    fact('opponent.actual', { playerId: s.id(0), gameRound: 4 }, { opponentId: s.id(3), ghost: false }, 'actual-opponent');
    assert.deepEqual(audience(s, request.id), [s.id(3)]);
  }
  if (request) complete(s, request.id);
  if (key === 'hedgehog') s.act('record_combat', { killerId: s.id(3), victimId: s.id(0), damage: 10, lethal: false, gameRound: 12 });
  rank(s);
  if (key === 'hedgehog' && source === 'copy') coverage(1, 'damage');
  confirmOpenNotices(s);
  if (s.room.phase === 'playing') s.act('finish_game');
  if (s.room.phase === 'postgame') s.act('prepare_settlement');
  assert.equal(s.room.phase, 'settlement');
  assert.equal(pending(s).length, 0);
  assert.equal(score(s, 0).finalScore, { mouse: 7, fox: 5, hedgehog: 5 }[key], `${key}/${source} source final score`);
  if (key === 'hedgehog') assert.equal(score(s, 3).finalScore, 6);
  if (key === 'mouse') assert.equal(score(s, 3).finalScore, 5);
  if (isGod) {
    assert.equal(s.room.current.god.boundPlayerId, s.id(0));
    assert.equal(s.room.current.godResult.finalScore, score(s, 0).finalScore);
  }
}
