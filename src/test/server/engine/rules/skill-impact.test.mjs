import test from 'node:test';
import assert from 'node:assert/strict';
import { accountRoundSkillImpact, attributedEffects, emptySkillImpact } from '#server/engine/rules/index.mjs';

// Historical attribution moved from engine/skill-impact.mjs.
// Source: 02-engine-switch step 1 missing interface.
const players = [{ id: 'p1' }, { id: 'p2' }];
const room = () => ({ id: 'room', players, formerPlayers: [] });
const request = { id: 's1', playerId: 'p1', roleId: 12, status: 'approved', kind: 'use' };
const results = () => [
  { playerId: 'p1', skillScore: 2, trace: [{ playerId: 'p1', delta: 2, sourceId: 'p1', requestId: 's1' }] },
  { playerId: 'p2', skillScore: 0, trace: [] },
];
const round = (trace, extra = {}) => ({ number: 2, rankings: ['p1', 'p2'], picks: { p1: 12, p2: 3 },
  skills: [request], skillTrace: trace, results: results(), ...extra });

test('skill impact: empty impact is all zero samples and null averages', () => {
  const impact = emptySkillImpact();
  assert.equal(impact.samples, 0);
  assert.equal(impact.averageSelfPositive, null);
  assert.equal(impact.averageOpponentNet, null);
});

test('skill impact: own positive scores and opponent penalties are attributed', () => {
  const self = accountRoundSkillImpact(room(), round([{ playerId: 'p1', delta: 2, sourceId: 'p1', requestId: 's1' }]),
    { playerId: 'p1' });
  assert.equal(self.selfPositive, 2); assert.equal(self.selfPositiveCount, 1);
  assert.equal(self.opponentCount, 0); assert.equal(self.receivedPositive, 0);
  const penalty = accountRoundSkillImpact(room(), round(
    [{ playerId: 'p2', delta: -1, sourceId: 'p1', requestId: 's1' }],
    { results: [{ playerId: 'p1', skillScore: 0, trace: [] },
      { playerId: 'p2', skillScore: -1, trace: [{ playerId: 'p2', delta: -1, sourceId: 'p1', requestId: 's1' }] }] }),
  { playerId: 'p1' });
  assert.equal(penalty.opponentNegative, -1); assert.equal(penalty.opponentNegativeCount, 1);
  assert.equal(penalty.opponentCount, 1);
});

test('skill impact: attributed effects keep actor identity only when requested', () => {
  const fixture = round([{ playerId: 'p1', delta: 2, sourceId: 'p1', requestId: 's1' }]);
  const natives = new Map([['p1', results()[0]], ['p2', results()[1]]]);
  assert.deepEqual(attributedEffects(room(), fixture, natives), [{ sourceId: 'p1', playerId: 'p1', delta: 2 }]);
  const withActor = attributedEffects(room(), fixture, natives, { includeGod: true });
  assert.equal(withActor[0].actorType, 'player');
});

test('skill impact: incomplete or inconsistent trace → unknown instead of a wrong sample', () => {
  const missing = round([], { picks: { p1: 12, p2: 3, p3: 4 } });
  delete missing.skillTrace;
  const n = new Map([['p1', results()[0]], ['p2', results()[1]]]);
  assert.equal(attributedEffects(room(), missing, n, { strict: true }), null);
  // A saved trace whose sums disagree with the recorded skill score is not a sample.
  const inconsistent = round([{ playerId: 'p1', delta: 1, sourceId: 'p1', requestId: 's1' }]);
  assert.equal(accountRoundSkillImpact(room(), inconsistent, { playerId: 'p1' }), null);
});
