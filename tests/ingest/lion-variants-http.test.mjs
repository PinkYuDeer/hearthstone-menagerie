import test from 'node:test';
import assert from 'node:assert/strict';
import { lionHttpFixture as fixture, lionBoard, assertLionBound, executeLion, lionRecord, score, filler,
  LION_SELECTION } from '../helpers/lion-http-fixture.mjs';
import { finalOutcomes, confirm, prepare } from '../helpers/settlement-http-fixture.mjs';

for (const mode of ['native', 'parrot', 'god', 'god-parrot'])
  test(`L03 ${mode} lion declares through HTTP and archives its actual subject and independent execution`, async t => {
    const g = await fixture(t, { mode }); await lionBoard(g); const owner = mode.startsWith('god') ? 7 : mode === 'parrot' ? 1 : 0;
    assert.equal(g.lion().playerId, g.ids[owner]); assert.equal(g.lion().lionSelection, LION_SELECTION);
    assertLionBound(g, 7); assert.equal(g.lion().executionConfirmed, undefined);
    for (const copy of g.room().current.skills.filter(row => row.kind === 'copy')) {
      assert.equal(copy.lionSelection, undefined); assert.equal(lionRecord(g, copy.id), undefined);
    }
    await executeLion(g); await finalOutcomes(g); await prepare(g);
    assert.equal(score(g, owner).skillScore, 0);
    const history = await confirm(g), saved = history.skills.find(row => row.id === g.lion().id);
    assert.equal(saved.playerId, g.ids[owner]); assert.equal(saved.executionConfirmed, true);
    assert.equal(saved.lionSelection, LION_SELECTION); assert.equal(history.skills.filter(row => row.id === saved.id).length, 1);
  });

test('L03 native and a real copied lion share the physical board but retain two independent execution requests', async t => {
  const g = await fixture(t, { mode: 'parrot' }), copiedId = g.lion().id;
  await g.declareLion({ index: 0, payload: { mode: 'use' } }); const nativeId = g.lion().id;
  await lionBoard(g);
  const requests = [nativeId, copiedId].map(id => g.room().current.skills.find(row => row.id === id));
  for (const request of requests) {
    assertLionBound(g, 7, { request }); assert.equal(request.executionConfirmed, undefined);
  }
  await executeLion(g, nativeId); assert.equal(requests[1].executionConfirmed, undefined);
  await executeLion(g, copiedId); await finalOutcomes(g); const history = await confirm(g);
  for (const id of [nativeId, copiedId]) assert.equal(history.skills.filter(row => row.id === id).length, 1);
});

for (const protection of ['native', 'copied', 'god'])
  test(`L04 ${protection} bear stays the original last-living selection and suppresses its actual lion task`, async t => {
    const roles = protection === 'native' ? ['狮子', ...filler.slice(0, 6), 'bear']
      : protection === 'copied' ? ['狮子', 'bear', ...filler.slice(0, 5), 'parrot'] : ['狮子', ...filler.slice(0, 7)];
    const g = await fixture(t, { roles,
      ...(protection === 'copied' ? { declarations: ids => [{ index: 7, payload: { mode: 'copy', targetId: ids[1] } }] } : {}),
      ...(protection === 'god' ? { godAnimal: 'bear' } : {}),
    });
    await lionBoard(g); assertLionBound(g, 7, { immune: true });
    assert.equal(g.lion().collaboration?.playerIds?.length ?? 0, 0); assert.equal(g.lion().executionStatus, 'immune');
    assert.equal(g.lion().executionConfirmed, undefined); await finalOutcomes(g); await prepare(g);
    assert.equal(score(g, 0).skillScore, 0); assert.equal(score(g, 7).skillScore, 0); await confirm(g);
  });

for (const reflector of ['native', 'copied', 'god'])
  test(`L04 actual ${reflector} skunk returns lion to its subject and scores only after real execution`, async t => {
    const roles = reflector === 'native' ? ['狮子', 'skunk', ...filler].slice(0, 8)
      : reflector === 'copied' ? ['狮子', 'skunk', 'parrot', ...filler].slice(0, 8) : ['狮子', ...filler].slice(0, 8);
    const g = await fixture(t, { roles,
      declarations: ids => reflector === 'native' ? [{ index: 1, payload: { targetId: ids[6] } }]
        : reflector === 'copied' ? [{ index: 2, payload: { mode: 'copy', targetId: ids[1] } },
          { index: 2, payload: { mode: 'use', targetId: ids[6] } }] : [],
      ...(reflector === 'god' ? { godAnimal: 'skunk', godPayload: ids => ({ targetId: ids[6] }) } : {}),
    });
    const reflectorIndex = reflector === 'native' ? 1 : reflector === 'copied' ? 2 : 7;
    await lionBoard(g, { health: { [g.ids[7]]: 0 } });
    assertLionBound(g, 6, { actual: 0, reflections: 1 });
    assert.equal(g.lion().executionConfirmed, undefined); assert.deepEqual(g.lion().collaboration.playerIds, [g.ids[0]]);
    await g.action(g.actors[6], 'acknowledge_skill_collaboration', { requestId: g.lion().id }, 403);
    await executeLion(g); const order = [...g.ids.slice(1), g.ids[0]];
    await finalOutcomes(g, { order, deaths: { 0: 11 } }); await prepare(g);
    assert.equal(score(g, reflectorIndex).skillScore, 0.5); assert.equal(score(g, 0).skillScore, 0);
    const entry = score(g, reflectorIndex).trace.find(row => row.reflectedRequestId === g.lion().id);
    assert.equal(entry.nonScoreReflection, true); assert.equal(entry.delta, 0.5);
    const history = await confirm(g); assert.equal(history.results.find(row => row.playerId === g.ids[reflectorIndex]).skillScore, 0.5);
  });

for (const layers of [2, 3]) test(`L04 ${layers} native/copied/God layers preserve exact non-score rewards and actual lion recipient`, async t => {
  const roles = ['狮子', 'skunk', 'parrot', ...filler].slice(0, 8);
  const g = await fixture(t, { roles, declarations: ids => [
    { index: 1, payload: { targetId: ids[6] } }, { index: 2, payload: { mode: 'copy', targetId: ids[1] } },
    { index: 2, payload: { mode: 'use', targetId: ids[6] } },
  ], ...(layers === 3 ? { godAnimal: 'skunk', godPayload: ids => ({ targetId: ids[6] }) } : {}) });
  await lionBoard(g, { health: { [g.ids[7]]: 0 } });
  const actual = layers % 2 ? 0 : 6; assertLionBound(g, 6, { actual, reflections: layers }); await executeLion(g);
  const order = [...g.ids.filter(id => id !== g.ids[actual]), g.ids[actual]];
  await finalOutcomes(g, { order, deaths: { [actual]: 11 } }); await prepare(g);
  const expected = layers === 2 ? [[1, -0.5], [2, 0.5]] : [[1, 0.5], [2, -0.5], [7, 0.5]];
  for (const [index, delta] of expected) {
    assert.equal(score(g, index).skillScore, delta);
    const entries = score(g, index).trace.filter(row => row.reflectedRequestId === g.lion().id);
    assert.equal(entries.length, 1); assert.equal(entries[0].delta, delta); assert.equal(entries[0].backlash, delta < 0);
  }
  const history = await confirm(g);
  for (const [index, delta] of expected) assert.equal(history.results.find(row => row.playerId === g.ids[index]).skillScore, delta);
});
