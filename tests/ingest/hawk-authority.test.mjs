import test from 'node:test';
import assert from 'node:assert/strict';
import { runtimeSkillEffect } from '../../lib/skills.mjs';
import { hawkExecutionSatisfied } from '../../lib/ingest-hawk-ledger.mjs';
import { hawkFixture, hawkSnapshot, applyHawk, hawkReview, reviewHawk } from './hawk-fixtures.mjs';

const picks = [{ choiceId: 1 }, { choiceId: 2 }, { choiceId: 3 }];
const active = g => (g.room().current.formalExecutionPenalties ?? []).filter(item => item.active);

test('pending participant armor does not own or block reliable automatic initial armor', () => {
  const g = hawkFixture(), initialArmorByPlayer = Object.fromEntries(g.ids.map(id => [id, 0]));
  g.act(g.actors[0], 'declare_hawk_armor', { requestId: g.requestId, payload: { initialArmorByPlayer } });
  assert.equal(g.request().status, 'pending');
  applyHawk(g, { picks });
  assert.equal(g.request().status, 'approved'); assert.deepEqual(runtimeSkillEffect(g.room(), g.request()).targetIds, [g.ids[1]]);
  assert.equal(active(g).length, 1); assert.equal(g.room().current.ingestHawkLedger.registrations[`armor:${g.requestId}`].authority, 'ingest_auto');
});

test('judge-approved same-value armor owns its scope through corrections and restart', () => {
  const g = hawkFixture(); applyHawk(g);
  const initialArmorByPlayer = structuredClone(g.request().payload.initialArmorByPlayer);
  g.act(g.judge, 'revise_skill', { requestId: g.requestId, payload: { initialArmorByPlayer } });
  applyHawk(g, { armor: [10, 0, 20, 0, 0, 0, 0, 0] });
  assert.deepEqual(runtimeSkillEffect(g.room(), g.request()).targetIds, [g.ids[1]]);
  assert.equal(hawkReview(g, 'armor'), undefined);
  g.engine.restore(g.engine.serialize()); applyHawk(g, { armor: [10, 0, 20, 0, 0, 0, 0, 0] });
  assert.deepEqual(g.request().payload.initialArmorByPlayer, initialArmorByPlayer);
});

test('withdrawn execution remains a human tombstone; stale digest and payload injection cannot change it', () => {
  const g = hawkFixture(); applyHawk(g, { picks }); applyHawk(g, { picks: picks.slice(0, 2) });
  const old = structuredClone(hawkReview(g));
  applyHawk(g, { picks: picks.slice(0, 1) });
  const before = g.engine.serialize();
  assert.throws(() => reviewHawk(g, 'use_current', 'execution', { digest: old.digest }), error => error.status === 409);
  assert.deepEqual(g.engine.serialize(), before);
  assert.throws(() => reviewHawk(g, 'use_current', 'execution', { initialArmorByPlayer: {} }), /未知字段/);
  assert.deepEqual(g.engine.serialize(), before);
  reviewHawk(g, 'withdraw'); assert.equal(active(g).length, 0);
  g.engine.restore(g.engine.serialize()); applyHawk(g, { picks });
  assert.equal(active(g).length, 0); assert.equal(hawkExecutionSatisfied(g.room(), g.request()), false);
});

test('independent reliable armor conflicts cannot select a source by arrival order', () => {
  for (const reversed of [false, true]) {
    const g = hawkFixture();
    const snapshot = hawkSnapshot(g, { mutate: sources => {
      sources[1].summary.rounds[1].players[2].observations[0].value.armor = 9;
      if (reversed) sources.reverse();
    } });
    g.engine.applyIngestHawkEvidence(g.id, snapshot);
    assert.deepEqual(runtimeSkillEffect(g.room(), g.request()).targetIds, []); assert.equal(active(g).length, 0);
  }
});

test('parrot separately chooses activation and receives independent actual subjects while copy itself creates no execution', () => {
  const g = hawkFixture(); g.room().phase = 'pregame'; g.room().current.picks[g.ids[2]] = 7;
  g.act(g.actors[2], 'request_skill', { payload: { mode: 'copy', targetId: g.ids[0] } });
  const copyId = g.room().current.skills.at(-1).id;
  g.act(g.judge, 'resolve_skill', { requestId: copyId, approved: true });
  g.act(g.actors[2], 'request_skill', { payload: { mode: 'use' } });
  const useId = g.room().current.skills.at(-1).id;
  g.act(g.judge, 'resolve_skill', { requestId: useId, approved: true }); g.room().phase = 'playing';
  applyHawk(g, { armor: [10, 20, 15, 0, 0, 0, 0, 0], picks });
  const use = g.room().current.skills.find(item => item.id === useId);
  assert.deepEqual(runtimeSkillEffect(g.room(), use).targetIds, [g.ids[1]]);
  const records = g.room().current.formalExecutionEvidence;
  assert.equal(records.some(item => item.requestId === copyId), false);
  assert.ok(records.some(item => item.requestId === useId));
  assert.equal(active(g).filter(item => item.playerId === g.ids[1]).length, 1);
  assert.deepEqual(new Set(active(g)[0].sourceRequestIds), new Set([g.requestId, useId]));
});

for (const roomRound of [1, 2]) test(`God hawk actual choice window in game ${roomRound} uses its authoritative start`, () => {
  const g = hawkFixture(); g.room().roundNumber = roomRound; g.room().formalCompanion.roomRound = roomRound;
  g.room().current.picks[g.ids[0]] = 3;
  Object.assign(g.room().current.god, { borrowedRoleId: 16, boundPlayerId: g.ids[0], effectStartRound: roomRound === 1 ? 9 : 1, boundAtGameRound: roomRound === 1 ? 9 : 1 });
  Object.assign(g.request(), { actorType: 'god', ownerId: g.room().god.id });
  const earlier = picks.map(pick => ({ ...pick, round: 1 }));
  applyHawk(g, { rounds: 10, picks: earlier });
  assert.equal(active(g).length, roomRound === 1 ? 0 : 1);
  const effective = picks.map(pick => ({ ...pick, round: 9 }));
  if (roomRound === 1) {
    applyHawk(g, { rounds: 10, picks: effective });
    assert.ok(hawkReview(g)); reviewHawk(g, 'use_current'); assert.equal(active(g).length, 1);
    assert.equal(g.room().current.formalExecutionEvidence[0].details.effectFromRound, 9);
  }
});

test('each reflected original target derives actual subject independently and bear immunity stays authoritative', () => {
  const g = hawkFixture();
  g.room().current.picks[g.ids[3]] = 11;
  g.room().current.picks[g.ids[4]] = 12;
  g.room().current.skills.push({ id: 'hawk-reflector', roleId: 12, playerId: g.ids[4], kind: 'use', status: 'approved', payload: { targetId: g.ids[1] } });
  applyHawk(g, { armor: [10, 20, 21, 22, 0, 0, 0, 0], picks: picks.map(pick => ({ ...pick, owner: 0 })) });
  const effects = runtimeSkillEffect(g.room(), g.request());
  assert.deepEqual(new Set(effects.targetIds), new Set([g.ids[0], g.ids[2]]));
  assert.equal(active(g).length, 1); assert.equal(active(g)[0].playerId, g.ids[0]);
  assert.equal(g.room().current.formalExecutionEvidence.some(item => item.playerId === g.ids[3]), false);
});

test('failed domain action rolls initial armor, ledger, execution and penalties back together', () => {
  const g = hawkFixture(), original = g.engine.action.bind(g.engine), before = g.engine.serialize();
  g.engine.action = (...args) => {
    const result = original(...args);
    if (args[2]?.type === 'apply_ingest_hawk_execution') throw new Error('injected persistence boundary failure');
    return result;
  };
  assert.throws(() => applyHawk(g, { picks }), /injected/); assert.deepEqual(g.engine.serialize(), before);
  g.engine.action = original; applyHawk(g, { picks }); assert.equal(active(g).length, 1);
});

test('a proven God game ending before the actual effect is satisfied as not applicable before binding or armor checks', () => {
  const g = hawkFixture(); g.room().current.picks[g.ids[0]] = 3;
  Object.assign(g.room().current.god, { borrowedRoleId: 16, boundPlayerId: null, effectStartRound: 9 });
  Object.assign(g.request(), { actorType: 'god', ownerId: g.room().god.id, playerId: null, declaredBeforeBinding: true, declarationPhase: 'pre' });
  g.room().current.rankings = [...g.ids]; g.room().current.eliminationRounds[g.ids[1]] = 7;
  applyHawk(g, { rounds: 7 });
  assert.equal(hawkExecutionSatisfied(g.room(), g.request()), true);
  assert.equal(g.request().payload.initialArmorByPlayer, undefined);
  assert.equal(g.request().collaboration?.completedAt ?? null, null);
});
