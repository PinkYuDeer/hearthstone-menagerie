import test from 'node:test';
import assert from 'node:assert/strict';
import { settlementHttpFixture as fixture, finalOutcomes, recruit, prepare, confirm } from '../helpers/settlement-http-fixture.mjs';

const filler = ['狮子', '小猫', '兔子', '狐狸', '苍鹰', '白狼', '蜘蛛', '猫头鹰'];
const rolesWith = (first, second) => [first, second, ...filler].slice(0, 8);
const score = (g, index) => g.room().current.skillResults.find(row => row.playerId === g.ids[index]);
const orderAt = (ids, index, rank) => { const order = ids.filter((_, i) => i !== index); order.splice(rank - 1, 0, ids[index]); return order; };

test('C02 copied elephant is a single automatic passive and applies the same real eighth-place uplift', async t => {
  const g = await fixture(t, { animal: 'elephant', roles: rolesWith('elephant', 'parrot'),
    declarations: ids => [{ index: 1, payload: { mode: 'copy', targetId: ids[0] } }] });
  await finalOutcomes(g, { order: orderAt(g.ids, 1, 8) }); await prepare(g);
  assert.equal(score(g, 1).baseScore, 1); assert.equal(score(g, 1).skillScore, 2);
  const copyUse = g.request(1); assert.equal(copyUse.automatic, true);
  const history = await confirm(g); assert.equal(history.skills.filter(row => row.id === copyUse.id).length, 1);
});

for (const deathRound of [8, 9]) test(`C02 God elephant only uplifts the host eliminated at ${deathRound} when its real window applies`, async t => {
  const g = await fixture(t, { animal: 'turtle', godAnimal: 'elephant' });
  assert.equal(g.room().current.god.boundPlayerId, g.ids[7]);
  await finalOutcomes(g, { round: 15, deaths: { 7: deathRound } }); await prepare(g);
  assert.equal(score(g, 7).baseScore, 1); assert.equal(score(g, 7).skillScore, deathRound === 9 ? 2 : 0);
  const godUse = g.room().current.skills.find(row => row.actorType === 'god' && row.kind !== 'copy'); assert.ok(godUse);
  const history = await confirm(g); assert.equal(history.godResult.boundPlayerId, g.ids[7]);
});

for (const protection of ['turtle', 'bear']) for (const deathRound of [8, 9])
  test(`C02 native elephant under God ${protection} uses its actual death ${deathRound} before final history`, async t => {
    const g = await fixture(t, { animal: '狮子', roles: [...filler.slice(0, 7), 'elephant'], godAnimal: protection });
    assert.equal(g.room().current.god.boundPlayerId, g.ids[7]);
    await finalOutcomes(g, { round: 15, deaths: { 7: deathRound } }); await prepare(g);
    const delta = deathRound === 8 ? 2 : protection === 'turtle' ? 1 : 0;
    assert.equal(score(g, 7).baseScore, 1); assert.equal(score(g, 7).skillScore, delta);
    assert.equal(score(g, 7).finalScore, 1 + delta);
    const elephant = g.request(7), entry = score(g, 7).trace.find(row => row.requestId === elephant.id);
    assert.equal(entry.effectRound, deathRound); assert.equal(entry.delta, delta);
    if (deathRound === 9) assert.equal(entry[protection === 'bear' ? 'immune' : 'turtleAdjusted'], true);
    const history = await confirm(g), result = history.results.find(row => row.playerId === g.ids[7]);
    assert.equal(result.skillScore, delta); assert.equal(result.finalScore, 1 + delta);
    assert.equal(history.skills.filter(row => row.id === elephant.id).length, 1);
  });

for (const reflector of ['native', 'copied', 'god'])
  test(`C02 ${reflector} skunk reflects the actual elephant uplift and archives both signed scores`, async t => {
    const roles = reflector === 'native' ? rolesWith('elephant', 'skunk') : reflector === 'copied'
      ? ['elephant', 'skunk', 'parrot', ...filler].slice(0, 8) : ['elephant', ...filler].slice(0, 8);
    const g = await fixture(t, { animal: 'elephant', roles,
      declarations: ids => reflector === 'native' ? [{ index: 1, payload: { targetId: ids[0] } }]
        : reflector === 'copied' ? [{ index: 2, payload: { mode: 'copy', targetId: ids[1] } },
          { index: 2, payload: { mode: 'use', targetId: ids[0] } }] : [],
      ...(reflector === 'god' ? { godAnimal: 'skunk', godPayload: ids => ({ targetId: ids[0] }) } : {}),
    });
    const owner = reflector === 'native' ? 1 : reflector === 'copied' ? 2 : 7;
    await finalOutcomes(g, { order: orderAt(g.ids, 0, 8), round: 15, deaths: { 0: 9 } }); await prepare(g);
    assert.equal(score(g, 0).baseScore, 1); assert.equal(score(g, 0).skillScore, -2); assert.equal(score(g, 0).finalScore, -1);
    assert.equal(score(g, owner).skillScore, -1);
    const elephant = g.request(0), entry = score(g, 0).trace.find(row => row.requestId === elephant.id);
    assert.equal(entry.originalDelta, 2); assert.equal(entry.reflected, true); assert.equal(entry.effectRound, 9);
    const history = await confirm(g);
    assert.equal(history.results.find(row => row.playerId === g.ids[0]).finalScore, -1);
    assert.equal(history.results.find(row => row.playerId === g.ids[owner]).skillScore, -1);
    assert.equal(history.skills.filter(row => row.id === elephant.id).length, 1);
  });

test('C05 God weasel gives its natural turtle host half of the positive animal point', async t => {
  const roles = [...filler.slice(0, 7), 'turtle'];
  const g = await fixture(t, { animal: '狮子', roles, godAnimal: 'weasel' });
  await finalOutcomes(g, { deaths: { 7: 9 } }); await g.action(g.judge, 'finish_game');
  await g.action(g.judge, 'request_god_skill', { payload: { targetId: g.ids[2] } }); await g.approve(); await g.acknowledge();
  await prepare(g); assert.equal(score(g, 7).skillScore, 0.5); assert.equal(score(g, 2).skillScore, -1);
  await confirm(g);
});

test('C05 the real skunk reverses a positive God weasel score before turtle immunity and keeps its negative half share', async t => {
  const g = await fixture(t, { animal: '狮子', roles: [...filler.slice(0, 6), 'skunk', 'turtle'], godAnimal: 'weasel',
    declarations: ids => [{ index: 6, payload: { targetId: ids[7] } }] });
  await finalOutcomes(g, { round: 15, deaths: { 7: 9 } }); await g.action(g.judge, 'finish_game');
  await g.action(g.judge, 'request_god_skill', { payload: { targetId: g.ids[2] } }); await g.approve(); await g.acknowledge();
  await prepare(g); assert.equal(score(g, 7).skillScore, 0); assert.equal(score(g, 6).skillScore, -0.5);
  const request = g.room().current.skills.find(row => row.actorType === 'god' && row.kind !== 'copy');
  const entry = score(g, 7).trace.find(row => row.requestId === request.id);
  assert.equal(entry.originalDelta, 1); assert.equal(entry.delta, 0);
  assert.equal(entry.reflected, true); assert.equal(entry.turtleAdjusted, true);
  const history = await confirm(g);
  assert.equal(history.results.find(row => row.playerId === g.ids[7]).skillScore, 0);
  assert.equal(history.results.find(row => row.playerId === g.ids[6]).skillScore, -0.5);
});

test('C05 the real skunk reverses a negative weasel score before turtle positive halving', async t => {
  const g = await fixture(t, { animal: 'weasel', roles: ['weasel', 'turtle', 'skunk', ...filler].slice(0, 8),
    declarations: ids => [{ index: 2, payload: { targetId: ids[1] } }] });
  await finalOutcomes(g); await g.action(g.judge, 'finish_game');
  await g.action(g.actors[0], 'request_skill', { payload: { targetId: g.ids[1] } }); await g.approve(); await g.acknowledge();
  await prepare(g); assert.equal(score(g, 1).skillScore, 0.5); assert.equal(score(g, 2).skillScore, 0.5);
  const entry = score(g, 1).trace.find(row => row.requestId === g.request(0).id);
  assert.equal(entry.originalDelta, -1); assert.equal(entry.delta, 0.5);
  assert.equal(entry.reflected, true); assert.equal(entry.turtleAdjusted, true);
  const history = await confirm(g);
  assert.equal(history.results.find(row => row.playerId === g.ids[1]).skillScore, 0.5);
  assert.equal(history.results.find(row => row.playerId === g.ids[2]).skillScore, 0.5);
});

for (const protection of ['turtle', 'bear']) test(`C05/C11 God ${protection} applies to the real koi host after round nine`, async t => {
  const g = await fixture(t, { animal: '狮子', roles: [...filler.slice(0, 7), 'koi'], godAnimal: protection, dice: [6, 6] });
  await finalOutcomes(g, { deaths: { 7: 9 } }); await g.action(g.judge, 'finish_game');
  await g.action(g.actors[7], 'request_skill', { payload: {} }); await prepare(g);
  assert.equal(score(g, 7).skillScore, protection === 'turtle' ? 3 : 0);
  assert.deepEqual(g.request(7).koiRoll.dice, [6, 6]); await confirm(g);
});

test('C05 copied turtle is automatic and protects its real owner from a postgame negative effect', async t => {
  const g = await fixture(t, { animal: 'turtle', roles: ['turtle', 'parrot', 'weasel', ...filler].slice(0, 8),
    declarations: ids => [{ index: 1, payload: { mode: 'copy', targetId: ids[0] } }] });
  const id = g.request(1).id; await finalOutcomes(g); await g.action(g.judge, 'finish_game');
  await g.action(g.actors[2], 'request_skill', { payload: { targetId: g.ids[1] } }); await g.approve(); await g.acknowledge();
  await prepare(g); assert.equal(score(g, 1).skillScore, 0); assert.equal(score(g, 2).skillScore, 1);
  await g.restart(); assert.equal(g.request(1).id, id); await confirm(g);
});

test('C11 copied bear retains its immutable passive identity and rejects a free target choice', async t => {
  const g = await fixture(t, { animal: 'bear', roles: ['bear', 'parrot', 'weasel', ...filler].slice(0, 8),
    declarations: ids => [{ index: 1, payload: { mode: 'copy', targetId: ids[0] } }] });
  const id = g.request(1).id; await finalOutcomes(g); await g.action(g.judge, 'finish_game');
  await g.action(g.actors[2], 'request_skill', { payload: { targetId: g.ids[1] } }, 409);
  await prepare(g); assert.equal(score(g, 1).skillScore, 0); await g.restart(); assert.equal(g.request(1).id, id); await confirm(g);
});

test('C13 a numeric viper hit on a bear is recorded but contributes zero after shared immunity', async t => {
  const g = await fixture(t, { animal: 'viper', roles: ['viper', 'bear', ...filler].slice(0, 8) });
  await recruit(g, 6); assert.equal(g.request().payload.targetId, g.ids[1]);
  await finalOutcomes(g); await prepare(g); assert.equal(score(g, 1).skillScore, 0);
  assert.equal(g.request().executionStatus, 'confirmed'); await confirm(g);
});

test('C13 a real numeric viper self-hit reverses to the authoritative plus two in history', async t => {
  const g = await fixture(t, { animal: 'viper', declarations: () => [{ index: 0, payload: { gameRound: 6, targetRank: 1 } }] });
  await recruit(g, 6); assert.equal(g.request().payload.targetId, g.ids[0]);
  await finalOutcomes(g); await prepare(g); assert.equal(score(g, 0).skillScore, 2);
  const history = await confirm(g); assert.equal(history.results.find(row => row.playerId === g.ids[0]).finalScore, 11);
});

test('C12 God skunk reflects the actual post-nine effect and archives the host half benefit', async t => {
  const g = await fixture(t, { animal: 'weasel', roles: ['weasel', ...filler].slice(0, 8), godAnimal: 'skunk',
    godPayload: ids => ({ targetId: ids[2] }) });
  await finalOutcomes(g, { deaths: { 7: 9 } }); await g.action(g.judge, 'finish_game');
  await g.action(g.actors[0], 'request_skill', { payload: { targetId: g.ids[2] } }); await g.approve(); await g.acknowledge();
  await prepare(g); assert.equal(score(g, 2).skillScore, 1); assert.equal(score(g, 7).skillScore, 0.5);
  const history = await confirm(g); assert.equal(history.godResult.boundPlayerId, g.ids[7]);
  assert.equal(history.results.find(row => row.playerId === g.ids[7]).skillScore, 0.5);
});

test('C12 self reflection changes the recipient score without creating a second benefit', async t => {
  const g = await fixture(t, { animal: 'weasel', roles: ['weasel', 'skunk', ...filler].slice(0, 8),
    declarations: ids => [{ index: 1, payload: { targetId: ids[1] } }] });
  await finalOutcomes(g); await g.action(g.judge, 'finish_game');
  await g.action(g.actors[0], 'request_skill', { payload: { targetId: g.ids[1] } }); await g.approve(); await g.acknowledge();
  await prepare(g); assert.equal(score(g, 1).skillScore, 1);
  assert.equal(score(g, 1).trace.filter(row => row.label?.includes('收益')).length, 0); await confirm(g);
});

test('C12 native and copied skunk use two fixed reflection layers rather than arrival order', async t => {
  const g = await fixture(t, { animal: 'weasel', roles: ['weasel', 'skunk', 'parrot', ...filler].slice(0, 8),
    declarations: ids => [{ index: 1, payload: { targetId: ids[3] } },
      { index: 2, payload: { mode: 'copy', targetId: ids[1] } }, { index: 2, payload: { mode: 'use', targetId: ids[3] } }] });
  await finalOutcomes(g); await g.action(g.judge, 'finish_game');
  await g.action(g.actors[0], 'request_skill', { payload: { targetId: g.ids[3] } }); await g.approve(); await g.acknowledge();
  await prepare(g); assert.equal(score(g, 3).skillScore, -1); assert.equal(score(g, 1).skillScore, 0.5);
  assert.equal(score(g, 2).skillScore, -0.5); await confirm(g);
});
