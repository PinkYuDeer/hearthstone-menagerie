import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts, at } from '#server/engine/rules/index.mjs';

// Fact-reader boundary: persisted report eligibility is resolved before animal arithmetic.
const room = () => ({ id: 'bird-facts', roundNumber: 2, players: ['A', 'B', 'C'].map(id => ({ id })),
  current: { battleReports: [] } });
const report = (id, fields = {}) => ({ id, skillRequestId: 'use-A', playerId: 'A', opponentId: 'B',
  gameRound: 7, status: 'approved', authority: 'human', ...fields });
const binding = { requestId: 'use-A', subjectId: 'A' };
const cases = [['battle.result', { outcome: 'win' }], ['tribe.count', { selfCount: 2, opponentCount: 2 }]];

for (const [kind, fields] of cases) {
  const factsFor = value => createRoomFacts(value).restrict([kind], binding);
  test(`${kind} qualification: current use and subject → unrelated reports never enter the animal list`, () => {
    const value = room();
    value.current.battleReports = [report('current', fields), report('other-use', { ...fields, skillRequestId: 'use-B' }),
      report('other-subject', { ...fields, playerId: 'C' })];
    const facts = factsFor(value), observed = facts.list(kind, at(7));
    assert.equal(observed.state, 'known'); assert.equal(observed.items.length, 1);
    assert.equal(observed.items[0].value.id, JSON.stringify(['A', 'B', 7]));
    assert.deepEqual(observed.refs.map(ref => ref.identity.reportId), ['current']);
    assert.equal(facts.get(kind, { gameRound: 7 }).value.id, observed.items[0].value.id);
  });

  test(`${kind} qualification: two independent approved identities in one use/round → conflict preserves both sources`, () => {
    const value = room();
    value.current.battleReports = [report('first', fields), report('second', fields)];
    const evaluate = () => {
      const facts = factsFor(value), byId = facts.get(kind, { id: 'first' }), listed = facts.list(kind, at(7));
      assert.equal(byId.state, 'conflict'); assert.equal(byId.reason, 'report_identity_ambiguous');
      assert.equal(listed.state, 'conflict');
      assert.deepEqual(byId.refs.map(ref => ref.identity.reportId), ['first', 'second']);
      return { byId, listed };
    };
    const original = evaluate(); value.current.battleReports.reverse();
    assert.deepEqual(evaluate(), original);
  });

  test(`${kind} qualification: pending/conflicting approval → unresolved fact retains the source for review`, () => {
    for (const [status, state] of [['pending', 'unknown'], ['conflict', 'conflict']]) {
      const value = room(); value.current.battleReports = [report('review', { ...fields, status })];
      const facts = factsFor(value), result = facts.get(kind, { id: 'review' });
      assert.equal(result.state, state); assert.equal(facts.list(kind, at(7)).state, state);
      assert.deepEqual(result.refs.map(ref => ref.identity.reportId), ['review']);
    }
  });

  test(`${kind} qualification: retired duplicate → current replacement restores the same physical battle identity`, () => {
    for (const retirement of [{ status: 'withdrawn' }, { status: 'rejected' }, { status: 'superseded' },
      { status: 'suspended' }, { status: 'revoked' }, { withdrawn: true }, { ingestCombat: { state: 'inactive' } }]) {
      const value = room(); value.current.battleReports = [report('old', { ...fields, ...retirement }), report('replacement', fields)];
      const result = factsFor(value).list(kind, at(7));
      assert.equal(result.state, 'known'); assert.equal(result.items.length, 1);
      assert.equal(result.items[0].value.id, JSON.stringify(['A', 'B', 7]));
      assert.deepEqual(result.refs.map(ref => ref.identity.reportId), ['replacement']);
    }
  });
}
