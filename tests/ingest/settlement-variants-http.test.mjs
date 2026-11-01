import test from 'node:test';
import assert from 'node:assert/strict';
import { settlementHttpFixture as fixture, finalOutcomes, recruit, settledGroup, prepare, confirm } from '../helpers/settlement-http-fixture.mjs';

const filler = ['狮子', '小猫', '兔子', '狐狸', '苍鹰', '白狼', '蜘蛛', '猫头鹰'];
const score = (g, index) => g.room().current.skillResults.find(row => row.playerId === g.ids[index]);

for (const animal of ['mouse', 'deer', 'monkey']) test(`copied ${animal} uses a real owner declaration and final facts rather than another actor's score`, async t => {
  const payload = ids => animal === 'monkey' ? { predictions: ids.map((playerId, i) => ({ playerId, rank: i + 1 })) }
    : { targetId: ids[7] };
  const g = await fixture(t, { animal, roles: [animal, 'parrot', ...filler].slice(0, 8), declarations: ids => [
    { index: 1, payload: { mode: 'copy', targetId: ids[0] } }, { index: 1, payload: { mode: 'use', ...payload(ids) } },
  ] });
  await finalOutcomes(g); await prepare(g);
  assert.equal(score(g, 1).skillScore, animal === 'monkey' ? 8 : -6);
  assert.equal(score(g, 7).skillScore, animal === 'mouse' ? 6 : 0); await confirm(g);
});

test('native mouse and copied mouse share one target-side exchange while both owners receive the target base', async t => {
  const g = await fixture(t, { animal: 'mouse', roles: ['mouse', 'parrot', ...filler].slice(0, 8), declarations: ids => [
    { index: 0, payload: { targetId: ids[7] } }, { index: 1, payload: { mode: 'copy', targetId: ids[0] } },
    { index: 1, payload: { mode: 'use', targetId: ids[7] } },
  ] });
  await finalOutcomes(g); await prepare(g);
  assert.equal(score(g, 0).finalScore, 1); assert.equal(score(g, 1).finalScore, 1);
  assert.equal(score(g, 7).finalScore, 9); await confirm(g);
});

test('C03 a real mouse declaration remains one actual exchange after active replay and both-service restart', async t => {
  const g = await fixture(t, { animal: 'mouse' }), frames = await finalOutcomes(g), id = g.request().id;
  await prepare(g); const before = structuredClone(g.room().current);
  await g.replay(frames); assert.deepEqual(g.room().current, before);
  await g.restart(); await g.replay(frames); assert.deepEqual(g.room().current, before);
  assert.equal(g.room().current.skills.filter(row => row.id === id).length, 1);
  assert.equal(score(g, 0).skillScore, -8); assert.equal(score(g, 0).finalScore, 1);
  assert.equal(score(g, 7).skillScore, 8); assert.equal(score(g, 7).finalScore, 9);
  for (const index of [0, 7]) assert.equal(score(g, index).trace.filter(row => row.requestId === id).length, 1);
  const history = await confirm(g); assert.equal(history.skills.filter(row => row.id === id).length, 1);
  assert.equal(history.results.find(row => row.playerId === g.ids[0]).finalScore, 1);
  assert.equal(history.results.find(row => row.playerId === g.ids[7]).finalScore, 9);
});

for (const animal of ['mouse', 'deer', 'monkey']) test(`${animal} uses a later complete same-round correction for its actual final score`, async t => {
  const g = await fixture(t, { animal }), moved = animal === 'monkey' ? 6 : 0;
  const oldOrder = animal === 'monkey' ? g.ids : [...g.ids.slice(1, 7), g.ids[0], g.ids[7]];
  await finalOutcomes(g, { order: oldOrder, deaths: { [moved]: 5, 7: 5 } });
  assert.equal(g.room().current.rankings[6], g.ids[moved]);
  await settledGroup(g, [{ index: moved, rank: 8, previousRank: 7, deathRound: 5 },
    { index: 7, rank: 7, previousRank: 8, deathRound: 5 }], { round: 13, id: `${animal}-late-final-correction` });
  assert.equal(g.room().current.rankings[7], g.ids[moved]); await prepare(g);
  assert.equal(score(g, 0).skillScore, animal === 'monkey' ? 6 : 0);
  if (animal !== 'monkey') assert.equal(score(g, 7).skillScore, 0);
  const history = await confirm(g); assert.equal(history.rankings[7], g.ids[moved]);
  assert.equal(history.results.find(row => row.playerId === g.ids[0]).skillScore, animal === 'monkey' ? 6 : 0);
});

test('copied weasel still waits for its real postgame owner choice and applies one plus/minus pair', async t => {
  const g = await fixture(t, { animal: 'weasel', roles: ['weasel', 'parrot', ...filler].slice(0, 8),
    declarations: ids => [{ index: 1, payload: { mode: 'copy', targetId: ids[0] } }] });
  await finalOutcomes(g); await g.action(g.judge, 'finish_game');
  await g.action(g.actors[1], 'request_skill', { payload: { mode: 'use', targetId: g.ids[2] } });
  await g.approve(); await g.acknowledge(); await prepare(g);
  assert.equal(score(g, 1).skillScore, 1); assert.equal(score(g, 2).skillScore, -1); await confirm(g);
});

test('C06 a real weasel choice survives reliable final-order correction, active replay and restart without a second pair', async t => {
  const g = await fixture(t, { animal: 'weasel' }), order = [...g.ids.slice(2), g.ids[0], g.ids[1]];
  const frames = await finalOutcomes(g, { order, deaths: { 0: 5, 1: 5 } }); await g.action(g.judge, 'finish_game');
  await g.action(g.actors[0], 'request_skill', { payload: { targetId: g.ids[1] } }); await g.approve(); await g.acknowledge();
  const id = g.request().id;
  frames.push(...await settledGroup(g, [{ index: 0, rank: 8, previousRank: 7, deathRound: 5 },
    { index: 1, rank: 7, previousRank: 8, deathRound: 5 }], { round: 13, id: 'weasel-after-choice-correction' }));
  await g.replay(frames); await g.restart(); await g.replay(frames); await prepare(g);
  assert.equal(g.room().current.skills.filter(row => row.id === id).length, 1);
  assert.equal(g.room().current.rankings[7], g.ids[0]); assert.equal(g.room().current.rankings[6], g.ids[1]);
  assert.equal(score(g, 0).skillScore, 1); assert.equal(score(g, 1).skillScore, -1);
  assert.equal(score(g, 0).finalScore, 2); assert.equal(score(g, 1).finalScore, 1);
  for (const index of [0, 1]) assert.equal(score(g, index).trace.filter(row => row.requestId === id).length, 1);
  const history = await confirm(g); assert.equal(history.skills.filter(row => row.id === id).length, 1);
  assert.equal(history.results.find(row => row.playerId === g.ids[0]).finalScore, 2);
  assert.equal(history.results.find(row => row.playerId === g.ids[1]).finalScore, 1);
});

test('copied panda is one real automatic passive with independently computed final-rank effects', async t => {
  const g = await fixture(t, { animal: 'panda', roles: ['panda', 'parrot', ...filler].slice(0, 8),
    declarations: ids => [{ index: 1, payload: { mode: 'copy', targetId: ids[0] } }] });
  await finalOutcomes(g); await prepare(g);
  assert.equal(score(g, 0).skillScore, 0); assert.equal(score(g, 1).skillScore, 1); assert.equal(score(g, 2).skillScore, 2);
  const copied = g.request(1); assert.equal(copied.automatic, true);
  const history = await confirm(g); assert.equal(history.skills.filter(row => row.id === copied.id).length, 1);
});

for (const animal of ['mouse', 'deer', 'monkey', 'mandarin-duck']) test(`God ${animal} retains the real first-game host and its post-nine effect`, async t => {
  const godPayload = ids => animal === 'monkey' ? { predictions: ids.map((playerId, i) => ({ playerId, rank: i + 1 })) }
    : { targetId: ids[2] };
  const g = await fixture(t, { animal: '狮子', roles: filler, godAnimal: animal, godPayload });
  await finalOutcomes(g, { deaths: { 7: 9 } }); await prepare(g);
  if (animal === 'mouse' || animal === 'deer') assert.equal(score(g, 7).skillScore, 0, 'an eighth-place host cannot swap or adopt');
  if (animal === 'monkey') assert.equal(score(g, 7).skillScore, 8);
  if (animal === 'mandarin-duck') {
    assert.equal(score(g, 7).finalScore, 3.5); assert.equal(score(g, 2).finalScore, 3.5);
  }
  const history = await confirm(g); assert.equal(history.godResult.boundPlayerId, g.ids[7]);
});

test('God viper ignores its pre-nine declaration and binds its real ninth-round numeric target', async t => {
  const g = await fixture(t, { animal: '狮子', roles: filler, godAnimal: 'viper',
    godPayload: () => ({ gameRound: 9, targetRank: 2 }) });
  await recruit(g, 9); const request = g.room().current.skills.find(row => row.actorType === 'god' && row.kind !== 'copy');
  assert.equal(request.payload.targetId, g.ids[1]); await finalOutcomes(g, { deaths: { 7: 9 } }); await prepare(g);
  assert.equal(score(g, 1).skillScore, -2); await confirm(g);
});

test('God panda does not retrospectively score a participant proven dead before symbiosis entry', async t => {
  const g = await fixture(t, { animal: '狮子', roles: filler, godAnimal: 'panda' });
  const order = [...g.ids.slice(0, 3), g.ids[7], ...g.ids.slice(3, 7)];
  await finalOutcomes(g, { order, deaths: { 7: 10, 6: 8, 5: 9, 4: 9, 3: 9 } }); await prepare(g);
  assert.equal(score(g, 6).skillScore, 0); assert.equal(score(g, 5).skillScore, 1);
  assert.equal(score(g, 0).skillScore, -1); await confirm(g);
});

test('God koi uses the same immutable two server dice and archives the bound-host contribution', async t => {
  const g = await fixture(t, { animal: '狮子', roles: filler, godAnimal: 'koi', dice: [3, 5] });
  await finalOutcomes(g, { deaths: { 7: 9 } }); await g.action(g.judge, 'finish_game'); const calls = g.randomCalls;
  await g.action(g.judge, 'request_god_skill', { payload: { dice: [6, 6] } });
  assert.equal(g.randomCalls - calls, 2); const request = g.room().current.skills.find(row => row.actorType === 'god' && row.kind !== 'copy');
  assert.deepEqual(request.payload.dice, [3, 5]);
  await g.action(g.judge, 'request_god_skill', { payload: {} }, 409); assert.equal(g.randomCalls - calls, 2);
  await prepare(g); assert.equal(score(g, 7).skillScore, 2.5);
  const history = await confirm(g); assert.deepEqual(history.skills.find(row => row.id === request.id).koiRoll, request.koiRoll);
});
