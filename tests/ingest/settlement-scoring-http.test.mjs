import test from 'node:test';
import assert from 'node:assert/strict';
import { settlementHttpFixture as fixture, finalOutcomes, recruit, prepare, confirm } from '../helpers/settlement-http-fixture.mjs';

const native = (animal, ...others) => [animal, ...others,
  ...['狮子', '小猫', '兔子', '狐狸', '苍鹰', '白狼', '蜘蛛', '猫头鹰'].filter(value => !others.includes(value))].slice(0, 8);
const score = (g, index) => g.room().current.skillResults.find(row => row.playerId === g.ids[index]);
const orderAt = (ids, index, rank) => { const order = ids.filter((_, i) => i !== index); order.splice(rank - 1, 0, ids[index]); return order; };

for (const rank of [3, 4, 8]) test(`C02 native elephant at final place ${rank} is a single real passive with correct base/skill/history`, async t => {
  const g = await fixture(t, { animal: 'elephant' }), order = orderAt(g.ids, 0, rank);
  await finalOutcomes(g, { order }); await prepare(g);
  assert.equal(score(g, 0).rank, rank); assert.equal(score(g, 0).skillScore, rank >= 4 ? 2 : 0);
  const id = g.request().id; const history = await confirm(g);
  assert.equal(history.skills.filter(row => row.id === id).length, 1);
});

test('C03 mouse exchanges only real base scores with eighth place through the final archive', async t => {
  const g = await fixture(t, { animal: 'mouse' }), order = orderAt(g.ids, 0, 2);
  await finalOutcomes(g, { order }); await prepare(g);
  assert.deepEqual([score(g, 0).baseScore, score(g, 0).skillScore, score(g, 0).finalScore], [7, -6, 1]);
  assert.deepEqual([score(g, 7).baseScore, score(g, 7).skillScore, score(g, 7).finalScore], [1, 6, 7]);
  await confirm(g);
});
for (const immune of ['owner_eighth', 'target_first']) test(`C03 mouse ${immune} keeps both original base values`, async t => {
  const g = await fixture(t, { animal: 'mouse' });
  const order = orderAt(g.ids, immune === 'owner_eighth' ? 0 : 7, immune === 'owner_eighth' ? 8 : 1);
  await finalOutcomes(g, { order }); await prepare(g);
  assert.equal(score(g, 0).skillScore, 0); assert.equal(score(g, 7).skillScore, 0); await confirm(g);
});

for (const rank of [2, 8]) test(`C04 deer at ${rank} adopts only target base and leaves target untouched`, async t => {
  const g = await fixture(t, { animal: 'deer' }), order = orderAt(g.ids, 0, rank);
  await finalOutcomes(g, { order }); await prepare(g);
  const targetRank = order.indexOf(g.ids[7]) + 1;
  const bases = [9, 7, 6, 5, 4, 3, 2, 1];
  assert.equal(score(g, 0).finalScore, rank === 8 ? 1 : bases[targetRank - 1]);
  assert.equal(score(g, 7).skillScore, 0); await confirm(g);
});

for (const hits of [0, 3, 8]) test(`C14 monkey ${hits} actual predictions score one per correct bound player`, async t => {
  const g = await fixture(t, { animal: 'monkey' });
  const order = hits === 8 ? g.ids : hits === 0 ? [...g.ids.slice(1), g.ids[0]]
    : [...g.ids.slice(0, 3), ...g.ids.slice(4), g.ids[3]];
  await finalOutcomes(g, { order }); await prepare(g); assert.equal(score(g, 0).skillScore, hits);
  assert.equal(score(g, 0).trace.filter(row => row.label?.includes('竞猜')).length, 8); await confirm(g);
});

for (const protection of ['turtle_owner', 'turtle_target', 'bear_target', 'none']) test(`C05/C06/C11 real weasel ${protection} preserves base and applies protection to actual score`, async t => {
  const roles = protection === 'turtle_owner' ? native('turtle', 'weasel')
    : native('weasel', protection === 'turtle_target' ? 'turtle' : protection === 'bear_target' ? 'bear' : '狮子');
  const owner = protection === 'turtle_owner' ? 1 : 0, target = protection === 'turtle_owner' ? 0 : 1;
  const g = await fixture(t, { animal: roles[0], roles, declarations: () => [] });
  await finalOutcomes(g); await g.action(g.judge, 'finish_game');
  if (protection === 'bear_target') {
    await g.action(g.actors[owner], 'request_skill', { payload: { targetId: g.ids[target] } }, 409);
    assert.equal(g.room().current.skills.some(row => row.playerId === g.ids[owner] && !row.automatic), false);
  } else {
    await g.action(g.actors[owner], 'request_skill', { payload: { targetId: g.ids[target] } });
    await g.approve(); await g.acknowledge();
  }
  await prepare(g);
  assert.equal(score(g, owner).skillScore, protection === 'bear_target' ? 0 : 1);
  assert.equal(score(g, target).skillScore, protection.startsWith('turtle') || protection === 'bear_target' ? 0 : -1);
  const history = await confirm(g); assert.equal(history.results[0].baseScore, 9);
});

for (const reflectedSign of ['positive', 'negative']) test(`C12 skunk reflects ${reflectedSign} weasel effect once with locked half benefit`, async t => {
  const roles = native('weasel', 'skunk');
  const target = reflectedSign === 'positive' ? 0 : 2;
  const g = await fixture(t, { animal: 'weasel', roles, declarations: ids => [{ index: 1, payload: { targetId: ids[target] } }] });
  await finalOutcomes(g); await g.action(g.judge, 'finish_game');
  await g.action(g.actors[0], 'request_skill', { payload: { targetId: g.ids[2] } }); await g.approve(); await g.acknowledge();
  await prepare(g);
  assert.equal(score(g, target).skillScore, reflectedSign === 'positive' ? -1 : 1);
  assert.equal(score(g, 1).skillScore, reflectedSign === 'positive' ? -0.5 : 0.5); await confirm(g);
});

test('C19 a real duck binding averages the final pair once and preserves base fields', async t => {
  const g = await fixture(t, { animal: 'mandarin-duck' }); await finalOutcomes(g); await prepare(g);
  assert.equal(score(g, 0).finalScore, 7.5); assert.equal(score(g, 2).finalScore, 7.5);
  assert.equal(score(g, 0).baseScore, 9); assert.equal(score(g, 2).baseScore, 6); await confirm(g);
});

test('C19 native and copied duck form one three-person component retaining 22/3 precision in history', async t => {
  const g = await fixture(t, { animal: 'mandarin-duck', roles: native('mandarin-duck', 'parrot'), declarations: ids => [
    { index: 0, payload: { targetId: ids[2] } }, { index: 1, payload: { mode: 'copy', targetId: ids[0] } },
    { index: 1, payload: { mode: 'use', targetId: ids[2] } },
  ] });
  await finalOutcomes(g); await prepare(g);
  for (const index of [0, 1, 2]) assert.equal(score(g, index).finalScore, 22 / 3);
  const history = await confirm(g);
  for (const id of g.ids.slice(0, 3)) assert.equal(history.results.find(row => row.playerId === id).finalScore, 22 / 3);
});

test('C19 a true seventh/eighth duck pair receives its two bonuses before one average', async t => {
  const g = await fixture(t, { animal: 'mandarin-duck', declarations: ids => [{ index: 0, payload: { targetId: ids[7] } }] });
  await finalOutcomes(g, { order: orderAt(g.ids, 0, 7) }); await prepare(g);
  assert.equal(score(g, 0).finalScore, 2.5); assert.equal(score(g, 7).finalScore, 2.5); await confirm(g);
});

test('C19 the real duck average includes another animal and both actual judge adjustments before confirmation', async t => {
  const g = await fixture(t, { animal: 'mandarin-duck', roles: native('mandarin-duck', 'weasel') });
  await finalOutcomes(g); await g.action(g.judge, 'finish_game');
  await g.action(g.actors[1], 'request_skill', { payload: { targetId: g.ids[0] } }); await g.approve(); await g.acknowledge();
  await prepare(g); await g.action(g.judge, 'adjust', { playerId: g.ids[0], value: 2, note: '核对主体额外积分' });
  await g.action(g.judge, 'adjust', { playerId: g.ids[2], value: 3, note: '核对绑定对象额外积分' });
  for (const index of [0, 2]) assert.equal(score(g, index).finalScore, 9.5, '(9-1+2+6+3)/2');
  assert.equal(score(g, 0).baseScore, 9); assert.equal(score(g, 2).baseScore, 6); assert.equal(score(g, 1).skillScore, 1);
  const history = await confirm(g);
  for (const id of [g.ids[0], g.ids[2]]) assert.equal(history.results.find(row => row.playerId === id).finalScore, 9.5);
});

for (const dice of [[1, 6], [3, 5], [6, 6]]) test(`C28 native koi ${dice.join('/')} uses one immutable server roll and correct score`, async t => {
  const g = await fixture(t, { animal: 'koi', dice }); await finalOutcomes(g); await g.action(g.judge, 'finish_game');
  const before = g.randomCalls; await g.action(g.actors[0], 'request_skill', { payload: { dice: [2, 2] } });
  assert.equal(g.randomCalls - before, 2); assert.deepEqual(g.request().payload.dice, dice);
  await prepare(g); assert.equal(score(g, 0).skillScore, dice[0] === 6 && dice[1] === 6 ? 6 : (dice[0] <= 2 ? -1 : 1) * dice[1] / 2);
  await confirm(g);
});

test('C28 copied koi receives its own server roll through the owner HTTP action', async t => {
  const g = await fixture(t, { animal: 'koi', roles: native('koi', 'parrot'), dice: [3, 5],
    declarations: ids => [{ index: 1, payload: { mode: 'copy', targetId: ids[0] } }] });
  await finalOutcomes(g); await g.action(g.judge, 'finish_game'); const calls = g.randomCalls;
  await g.action(g.actors[1], 'request_skill', { payload: { mode: 'use', dice: [6, 6] } });
  assert.equal(g.randomCalls - calls, 2); assert.deepEqual(g.request(1).payload.dice, [3, 5]);
  await prepare(g); assert.equal(score(g, 1).skillScore, 2.5); await confirm(g);
});

test('C13 copied viper has a separate original declaration and binds only the specified atomic board', async t => {
  const g = await fixture(t, { animal: 'viper', roles: native('viper', 'parrot'), declarations: ids => [
    { index: 0, payload: { gameRound: 6, targetRank: 2 } }, { index: 1, payload: { mode: 'copy', targetId: ids[0] } },
    { index: 1, payload: { mode: 'use', gameRound: 6, targetRank: 3 } },
  ] });
  await recruit(g, 6); assert.equal(g.request(0).payload.targetId, g.ids[1]); assert.equal(g.request(1).payload.targetId, g.ids[2]);
  await finalOutcomes(g); await prepare(g); assert.equal(score(g, 1).skillScore, -2); assert.equal(score(g, 2).skillScore, -2); await confirm(g);
});
