import { observationInputRoom } from '#test/server/support/observation-inputs.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { setReportCases } from '#test/server/support/fact-fixtures.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts, at } from '#server/engine/rules/index.mjs';

// Fact-reader boundary: persisted report eligibility is resolved before animal arithmetic.
const room = () => (observationInputRoom({ id: 'bird-facts', meta: { gameNumber: 2 }, players: ['A', 'B', 'C'].map(id => ({ id })),
  current: { records: { decisions: createDecisionRecords(),  facts: createFactRecords() }, battleReports: [] } }, { scope: { roomId: 'bird-facts', roomRound: 2, attemptId: null, gameUuid: null }, automatic: { combatEvents: [], battleReports: [], damageReports: [] } }));
const report = (id, { claim = {}, review = {}, observation = null } = {}) => ({
  claim: claim === null ? null : { id, skillRequestId: 'use-A', playerId: 'A', opponentId: 'B',
    gameRound: 7, authority: 'human', ...claim },
  review: review === null ? null : { id, status: 'approved', ...review }, observation: observation ? { id, ...observation } : null });
const binding = { requestId: 'use-A', subjectId: 'A' };
const cases = [['battle.result', { outcome: 'win' }], ['tribe.count', { tribes: ['野兽'], selfCount: 2, opponentCount: 2 }]];

for (const [kind, fields] of cases) {
  const factsFor = value => createRoomFacts(value).restrict([kind], binding);
  test(`${kind} qualification: current subject → physical tribe counts are shared across uses; original identities remain auditable`, () => {
    const value = room();
    setReportCases(value, 'battleClaims', [report('current', { claim: fields }), report('other-use', { claim: { ...fields, skillRequestId: 'use-B' } }),
      report('other-subject', { claim: { ...fields, playerId: 'C' } })]);
    const facts = factsFor(value), observed = facts.list(kind, at(7));
    assert.equal(observed.state, 'known'); assert.equal(observed.items.length, 1);
    assert.equal(observed.items[0].value.id, JSON.stringify(['A', 'B', 7, ...(fields.tribes ? [fields.tribes] : [])]));
    assert.deepEqual(observed.refs.map(ref => ref.identity.reportId), ['current', 'other-use']);
    assert.equal(facts.get(kind, { gameRound: 7 }).value.id, observed.items[0].value.id);
  });

  test(`${kind} qualification: independent approved identities → physical equal counts agree; legacy battle identity guard stays explicit`, () => {
    const value = room();
    setReportCases(value, 'battleClaims', [report('first', { claim: fields }), report('second', { claim: fields })]);
    const evaluate = () => {
      const facts = factsFor(value), byId = facts.get(kind, { id: 'first' }), listed = facts.list(kind, at(7));
      const state = 'known';
      assert.equal(byId.state, state);
      if (state === 'conflict') assert.equal(byId.reason, 'report_identity_ambiguous');
      assert.equal(listed.state, state);
      assert.deepEqual(byId.refs.map(ref => ref.identity.reportId), ['first', 'second']);
      return { byId, listed };
    };
    const original = evaluate(); value.current.records.facts.battleClaims.reverse(); value.current.battleReports.reverse();
    assert.deepEqual(evaluate(), original);
  });

  test(`${kind} qualification: pending/conflicting approval → unresolved fact retains the source for review`, () => {
    for (const [status, state] of [['pending', 'unknown'], ['conflict', 'conflict']]) {
      const value = room(); setReportCases(value, 'battleClaims', [report('review', { claim: { ...fields }, review: { status } })]);
      const facts = factsFor(value), result = facts.get(kind, { id: 'review' });
      assert.equal(result.state, state); assert.equal(facts.list(kind, at(7)).state, state);
      assert.deepEqual(result.refs.map(ref => ref.identity.reportId), ['review']);
    }
  });

  test(`${kind} qualification: retired duplicate → current replacement restores the same physical battle identity`, () => {
    for (const retirement of [{ review: { status: 'withdrawn' } }, { review: { status: 'rejected' } }, { review: { status: 'superseded' } },
      { review: { status: 'suspended' } }, { review: { status: 'revoked' } }, { observation: { withdrawn: true } }, { observation: { ingestCombat: { state: 'inactive' } } }]) {
      const value = room(); setReportCases(value, 'battleClaims', [report('old', retirement.observation ? { claim: null, review: null, observation: { skillRequestId: 'use-A', playerId: 'A', opponentId: 'B',
        gameRound: 7, ...fields, status: 'approved', authority: 'ingest_auto', ...retirement.observation } } : { claim: { ...fields }, ...retirement }), report('replacement', { claim: fields })]);
      const result = factsFor(value).list(kind, at(7));
      assert.equal(result.state, 'known'); assert.equal(result.items.length, 1);
      assert.equal(result.items[0].value.id, JSON.stringify(['A', 'B', 7, ...(fields.tribes ? [fields.tribes] : [])]));
      assert.deepEqual(result.refs.map(ref => ref.identity.reportId), ['replacement']);
    }
  });
}

test('R1.5 tribe.count: contradictory physical counts across uses → conflict retains both observations', () => {
  const value = room(); setReportCases(value, 'battleClaims', [report('first', { claim: { tribes: ['野兽'], selfCount: 2, opponentCount: 2 } }),
    report('second', { claim: { skillRequestId: 'use-B', tribes: ['野兽'], selfCount: 1, opponentCount: 2 } })]);
  const result = createRoomFacts(value).restrict(['tribe.count'], binding).get('tribe.count', { playerId: 'A', gameRound: 7 });
  assert.equal(result.state, 'conflict');
  assert.deepEqual(result.refs.map(ref => ref.identity.reportId), ['first', 'second']);
});
