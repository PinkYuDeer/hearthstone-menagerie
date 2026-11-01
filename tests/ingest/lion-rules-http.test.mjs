import test from 'node:test';
import assert from 'node:assert/strict';
import { lionHttpFixture as fixture, lionBoard, lionRecord, assertLionBound, executeLion,
  LION_SELECTION, lionRows } from '../helpers/lion-http-fixture.mjs';
import { recruit, finalOutcomes, confirm } from '../helpers/settlement-http-fixture.mjs';

test('L01 current HTTP lion rejects round nine and creates a server-owned ten-to-eleven declaration', async t => {
  const g = await fixture(t, { declare: false }); await recruit(g, 9);
  await g.declareLion({ round: 9, expected: 400 }); await g.declareLion({ round: 10, expected: 409 });
  assert.equal(g.lion(), undefined);
  await recruit(g, 10); await g.declareLion();
  assert.equal(g.lion().lionSelection, LION_SELECTION); assert.equal(g.lion().payload.gameRound, 10);
  assert.equal(g.lion().payload.effectiveRound, 11); assert.equal(g.lion().payload.targetId, undefined);
  assert.equal(lionRecord(g), undefined);
});

for (const field of ['targetId', 'selection', 'lionSelection', 'source'])
  test(`L01 a public ${field} field cannot choose or downgrade the current lion rule`, async t => {
    const g = await fixture(t, { declare: false }); await recruit(g, 10);
    const value = field === 'targetId' ? g.ids[3] : field === 'source' ? 'companion' : 'last_actual_elimination';
    await g.declareLion({ payload: { [field]: value }, expected: 400 }); assert.equal(g.lion(), undefined);
  });

test('L02 actual atomic eleven board selects the living last place without a single kill or fabricated receipt', async t => {
  const g = await fixture(t), before = structuredClone(g.room().current);
  await lionBoard(g, { health: { [g.ids[6]]: 0, [g.ids[7]]: -4 } });
  assertLionBound(g, 5); assert.deepEqual(g.room().current.rankings, before.rankings);
  assert.deepEqual(g.room().current.eliminationRounds, before.eliminationRounds);
  assert.deepEqual(g.room().current.combatEvents, before.combatEvents);
  assert.notEqual(g.lion().executionConfirmed, true); assert.ok(!g.lion().collaboration.completedAt);
  assert.deepEqual(g.lion().collaboration.acknowledgedPlayerIds, []);
  await g.action(g.judge, 'complete_skill_collaboration', { requestId: g.lion().id }, 409);
  await executeLion(g); const history = await confirmAfterFinal(g);
  assert.equal(history.skills.find(row => row.id === g.lion().id).lionSelection, LION_SELECTION);
});

async function confirmAfterFinal(g, order = g.ids) {
  await finalOutcomes(g, { order }); return confirm(g);
}

test('L02 the lion itself is legal when it is the living last participant on the fixed board', async t => {
  const g = await fixture(t); await lionBoard(g, { order: [...g.ids.slice(1), g.ids[0]] });
  assertLionBound(g, 0); assert.deepEqual(g.lion().collaboration.playerIds, [g.ids[0]]);
  await executeLion(g); const history = await confirmAfterFinal(g, [...g.ids.slice(1), g.ids[0]]);
  assert.equal(history.results.find(row => row.playerId === g.ids[0]).skillScore, 0);
});

test('L02 current target differs from the later last death and final eighth without being reselected', async t => {
  const g = await fixture(t); await lionBoard(g, { health: { [g.ids[7]]: 0 } }); assertLionBound(g, 6);
  await executeLion(g); await finalOutcomes(g, { deaths: { 7: 4, 6: 11, 1: 12 } });
  assertLionBound(g, 6); assert.equal(g.room().current.rankings[7], g.ids[7]);
  assert.notEqual(g.room().current.eliminationRounds[g.ids[6]], g.room().current.eliminationRounds[g.ids[1]]);
  const history = await confirm(g); assert.equal(history.skills.find(row => row.id === g.lion().id).lionTargetId, g.ids[6]);
});

test('L03 approving after a complete cached board binds immediately through the real action transaction', async t => {
  const g = await fixture(t, { declare: false, automaticReferee: false }); await recruit(g, 10);
  await g.declareLion({ approve: false }); assert.equal(g.lion().status, 'pending');
  await lionBoard(g); assert.equal(lionRecord(g), undefined);
  await g.approve(); assertLionBound(g, 7);
});

test('L09 reversed sources, split batches, active duplicate frames and two-service restart preserve the same binding', async t => {
  const g = await fixture(t), frames = await lionBoard(g, { sources: [...g.sources].reverse(), split: true });
  assertLionBound(g, 7); const before = structuredClone(g.room().current);
  await g.replay(frames); assert.deepEqual(g.room().current, before);
  await g.restart(); await g.replay(frames); assert.deepEqual(g.room().current, before);
  assert.equal(g.room().current.skills.filter(row => row.id === g.lion().id).length, 1);
});

test('L05 another round and later final values cannot substitute for the declared effect boundary', async t => {
  const g = await fixture(t); await lionBoard(g, { round: 10 }); assert.equal(lionRecord(g), undefined);
  await lionBoard(g, { round: 12, order: [...g.ids.slice(1), g.ids[0]] }); assert.equal(lionRecord(g), undefined);
  assert.notEqual(g.lion().lionTargetState, 'bound');
});

test('L12 genuine terminal evidence before eleven closes the new request as not applicable', async t => {
  const g = await fixture(t); await finalOutcomes(g, { round: 10 });
  assert.equal(g.lion().lionTargetState, 'not_applicable');
  assert.notEqual(g.lion().executionConfirmed, true); assert.ok(!g.lion().collaboration?.completedAt);
  const history = await confirm(g); assert.equal(history.skills.find(row => row.id === g.lion().id).lionTargetState, 'not_applicable');
});

test('L02 reordered atomic rows preserve the semantic candidate instead of choosing the uploaded last row', async t => {
  const g = await fixture(t), rows = lionRows(g).reverse();
  await lionBoard(g, { rows }); assertLionBound(g, 7);
});
