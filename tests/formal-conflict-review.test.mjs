import test from 'node:test';
import assert from 'node:assert/strict';
import { projectFormalConflictReview, recordFormalConflictVote } from '../lib/formal-conflict-review.mjs';

const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, seat: i + 1, name: `选手${i + 1}`, membership: 'active' }));
const base = { players, issueKey: 'battle:2:p1:p2', digest: 'current-records-digest', votes: {} };
const project = extra => projectFormalConflictReview({ ...base, ...extra });
const vote = extra => recordFormalConflictVote({ ...base, playerId: 'p1', confirmed: true, ...extra });

test('eight individual participant confirmations resolve only the current issue and digest', () => {
  let votes = {}, review;
  for (const [index, player] of players.entries()) {
    ({ votes, review } = vote({ votes, playerId: player.id, note: `核对 ${index + 1}`, at: '2026-10-20T00:00:00Z' }));
    assert.equal(review.confirmedPlayerIds.length, index + 1);
    assert.equal(review.resolved, index === 7);
  }
  assert.deepEqual(review.neededPlayerIds, []);
  assert.equal(review.rosterComplete, true);
  assert.equal(project({ votes, issueKey: 'another-issue' }).confirmedPlayerIds.length, 0);
  assert.equal(project({ votes, digest: 'changed-records-digest' }).confirmedPlayerIds.length, 0);
  assert.equal(JSON.stringify(review).includes('核对'), false);
});

test('recording is immutable, preserves other issues and makes duplicate delivery a no-op', () => {
  const before = { another: { digest: 'other-digest', byPlayerId: { p8: { note: '其他事项', at: null } } } };
  const frozen = structuredClone(before), first = vote({ votes: before, note: '  我已核对  ', at: 'first' });
  assert.deepEqual(before, frozen); assert.deepEqual(first.votes.another, before.another);
  assert.deepEqual(first.votes[base.issueKey].byPlayerId.p1, { note: '我已核对', at: 'first' });
  const retry = vote({ votes: first.votes, note: '重复提交', at: 'later' });
  assert.deepEqual(retry, first);
});

test('a changed digest invalidates old votes and a new vote begins the new review', () => {
  const first = vote(), digest = 'new-current-records';
  const next = vote({ votes: first.votes, digest, playerId: 'p2' });
  assert.deepEqual(next.review.confirmedPlayerIds, ['p2']);
  assert.deepEqual(Object.keys(next.votes[base.issueKey].byPlayerId), ['p2']);
  assert.equal(first.votes[base.issueKey].digest, base.digest);
});

test('judge, foreign players, missing explicit confirmation and long notes cannot vote', () => {
  for (const extra of [{ isJudge: true }, { isJudge: 'false' }, { playerId: 'foreign' }, { playerId: null }])
    assert.throws(() => vote(extra), error => error.status === 403);
  for (const confirmed of [undefined, false, 'true', 1]) assert.throws(() => vote({ confirmed }), error => error.status === 400);
  for (const note of [null, {}, '字'.repeat(301)]) assert.throws(() => vote({ note }), /最多300字/);
  assert.equal(vote({ note: '字'.repeat(300) }).review.confirmedPlayerIds.length, 1);
});

test('managed, inactive and unseated entries never satisfy the eight-real-player requirement', () => {
  for (const patch of [{ managed: true }, { membership: 'left' }, { seat: null }, { seat: 9 }]) {
    const roster = players.map(p => p.id === 'p8' ? { ...p, ...patch } : p);
    assert.equal(project({ players: roster }).rosterComplete, false);
    assert.throws(() => vote({ players: roster }), error => error.status === 409);
    assert.throws(() => vote({ players: roster, playerId: 'p8' }), error => error.status === 403);
  }
  for (const patch of [{ id: 'p7' }, { seat: 7 }]) assert.equal(project({ players: players.map(p => p.id === 'p8' ? { ...p, ...patch } : p) }).resolved, false);
});

test('projection ignores foreign or malformed stored voter records and never leaks notes', () => {
  const votes = { [base.issueKey]: { digest: base.digest, byPlayerId: { p1: { note: 'private-note' }, p2: false, foreign: { note: 'foreign-note' } } } };
  assert.deepEqual(project({ votes }).confirmedPlayerIds, ['p1']);
  assert.doesNotMatch(JSON.stringify(project({ votes })), /private-note|foreign-note|byPlayerId/);
  assert.equal(project({ votes: { [base.issueKey]: { digest: base.digest, byPlayerId: [] } } }).confirmedPlayerIds.length, 0);
});

test('opaque issue keys use own properties without modifying object prototypes', () => {
  const result = vote({ issueKey: '__proto__' });
  assert.equal(Object.hasOwn(result.votes, '__proto__'), true);
  assert.equal(Object.getPrototypeOf(result.votes), Object.prototype);
  assert.deepEqual(result.review.confirmedPlayerIds, ['p1']);
  assert.equal({}.digest, undefined);
});
