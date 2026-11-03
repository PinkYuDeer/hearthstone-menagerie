import test from 'node:test';
import assert from 'node:assert/strict';
import { settlementHttpFixture as fixture, finalOutcomes, recruit, settledGroup, outcome, prepare, confirm, cache } from '../helpers/settlement-http-fixture.mjs';

const score = (g, index) => g.room().current.skillResults.find(row => row.playerId === g.ids[index]);
const reviews = g => (g.room().current.ingestSettlementReviews ?? []).filter(row => row.status === 'pending');
const swap = (ids, a, b) => ids.map((id, i) => i === a ? ids[b] : i === b ? ids[a] : id);

test('S01 real eight-source terminal facts reach preparation, judge confirmation and persistent score history', async t => {
  const g = await fixture(t); const frames = await finalOutcomes(g);
  assert.deepEqual(g.room().current.rankings, g.ids);
  assert.equal(g.room().current.eliminationRounds[g.ids[7]], 6);
  await prepare(g); assert.equal(score(g, 0).finalScore, 9);
  const passiveId = g.request().id;
  const history = await confirm(g); assert.deepEqual(history.rankings, g.ids); assert.equal(history.skills.filter(row => row.id === passiveId).length, 1);
  const before = structuredClone(g.room().rounds); await g.restart();
  // Finished feeder accounts are retired, so this is a rejected replay attempt.
  // Active-room successful replay is covered independently by S03 and S08.
  const rejected = await g.replay(frames, { expected: 503 });
  assert.equal(rejected.length, 8); assert.ok(rejected.every(value => value.resetRequired === true));
  assert.deepEqual(g.room().rounds, before, 'rejected replay cannot silently edit the confirmed archive');
});

test('S04 a complete real same-round settlement atomically corrects automatic seventh/eighth before final scoring', async t => {
  const g = await fixture(t), frames = [];
  for (const source of g.sources) frames.push(await g.send(source, [outcome(g, 6, 7, 5, 5), outcome(g, 7, 8, 5, 5)]));
  await g.drain(); assert.equal(g.room().current.rankings[6], g.ids[6]);
  frames.push(...await settledGroup(g, [{ index: 6, rank: 8, previousRank: 7, deathRound: 5 },
    { index: 7, rank: 7, previousRank: 8, deathRound: 5 }], { split: true }));
  assert.equal(g.room().current.rankings[6], g.ids[7]); assert.equal(g.room().current.rankings[7], g.ids[6]);
  const expected = swap(g.ids, 6, 7); await finalOutcomes(g, { order: expected, deaths: { 6: 5, 7: 5 } });
  await prepare(g); assert.equal(reviews(g).length, 0); await confirm(g);
});

test('S05 a judge writing the same automatic rank takes ownership before a later correction', async t => {
  const g = await fixture(t);
  for (const source of g.sources) await g.send(source, [outcome(g, 6, 7, 5, 5), outcome(g, 7, 8, 5, 5)]);
  await g.drain(); await g.action(g.judge, 'rank', { playerId: g.ids[6], rank: 7 });
  await settledGroup(g, [{ index: 6, rank: 8, previousRank: 7, deathRound: 5 }, { index: 7, rank: 7, previousRank: 8, deathRound: 5 }]);
  assert.equal(g.room().current.rankings[6], g.ids[6]); assert.equal(g.room().current.rankings[7], g.ids[7]);
  assert.ok(reviews(g).length, 'manual same-value ownership must cause a current evidence review');
});

for (const failure of ['insert', 'commit']) test(`S08 ${failure} failure rolls back actual room, evidence cache and cursor before retry`, async t => {
  const g = await fixture(t), before = structuredClone(g.room()), beforeCache = cache(g);
  if (failure === 'insert') g.db.exec("CREATE TRIGGER settlement_fail BEFORE INSERT ON ingest_room_event_applications BEGIN SELECT RAISE(ABORT,'settlement application failure'); END");
  else g.db.exec("CREATE TABLE settlement_parent(id INTEGER PRIMARY KEY); CREATE TABLE settlement_child(id INTEGER REFERENCES settlement_parent(id) DEFERRABLE INITIALLY DEFERRED); CREATE TRIGGER settlement_fail AFTER INSERT ON ingest_room_event_applications BEGIN INSERT INTO settlement_child VALUES(1); END");
  const frames = await finalOutcomes(g, { drain: false });
  await assert.rejects(g.drain(), failure === 'insert' ? /settlement application failure/ : /FOREIGN KEY/);
  assert.deepEqual(g.room(), before); assert.deepEqual(cache(g), beforeCache);
  g.db.exec('DROP TRIGGER settlement_fail'); await g.drain(); assert.deepEqual(g.room().current.rankings, g.ids);
  const applied = cache(g); await g.restart(); await g.replay(frames); assert.deepEqual(cache(g), applied);
});

test('V01 viper binds the declared place on one complete round-start board and archives the actual minus two', async t => {
  const g = await fixture(t, { animal: 'viper' }); await recruit(g, 6);
  assert.equal(g.request().payload.targetId, g.ids[1]); assert.equal(g.request().executionStatus, 'confirmed');
  await finalOutcomes(g); await prepare(g); assert.equal(score(g, 1).skillScore, -2);
  const history = await confirm(g); assert.equal(history.results.find(row => row.playerId === g.ids[1]).finalScore, 5);
});

test('V05 an already confirmed automatic viper hit is reevaluated on reliable atomic board correction', async t => {
  const g = await fixture(t, { animal: 'viper' }); await recruit(g, 6);
  assert.equal(g.request().payload.targetId, g.ids[1]);
  await recruit(g, 6, { order: swap(g.ids, 1, 2), observedAt: '2026-11-01T11:59:59Z' });
  const pending = reviews(g);
  if (pending.length) await g.action(g.judge, 'review_ingest_settlement', { reviewId: pending[0].id,
    digest: pending[0].digest, decision: 'use_current', note: '核对同轮完整八人原子榜' });
  assert.equal(g.request().payload.targetId, g.ids[2]);
  await finalOutcomes(g); await prepare(g); assert.equal(score(g, 1).skillScore, 0); assert.equal(score(g, 2).skillScore, -2);
  await confirm(g);
});

test('C13 the current one-group rule rejects two round/place groups without creating a declaration', async t => {
  const g = await fixture(t, { animal: 'viper', start: false, declarations: () => [] }), before = structuredClone(g.room());
  await g.action(g.actors[0], 'request_skill', { payload: { hits: [
    { gameRound: 6, targetRank: 1 }, { gameRound: 7, targetRank: 3 },
  ] } }, 400);
  assert.deepEqual(g.room(), before); assert.equal(g.request(), undefined);
});

test('P02 same-round numbers use final placements without requiring a separate settled-order proof', async t => {
  const g = await fixture(t, { animal: 'panda' }), order = [g.ids[1], g.ids[2], g.ids[3], g.ids[0], ...g.ids.slice(4)];
  await finalOutcomes(g, { order, deaths: { 0: 10, 3: 10 } });
  await g.action(g.judge, 'finish_game'); assert.equal(g.room().phase, 'settlement');
  assert.equal(score(g, 3).skillScore, -1); assert.equal(score(g, 4).skillScore, 1); await confirm(g);
});

test('P03 a complete Core settlement updates final placements and panda scores without timing overrides', async t => {
  const g = await fixture(t, { animal: 'panda' });
  for (const source of g.sources) await g.send(source, [outcome(g, 0, 4, 5, 5), outcome(g, 3, 3, 5, 5)]);
  await g.drain(); await settledGroup(g, [{ index: 0, rank: 3, previousRank: 4, deathRound: 5 },
    { index: 3, rank: 4, previousRank: 3, deathRound: 5 }]);
  const order = [g.ids[1], g.ids[2], g.ids[0], g.ids[3], ...g.ids.slice(4)];
  await finalOutcomes(g, { order, deaths: { 0: 5, 3: 5 } }); await prepare(g);
  assert.equal(score(g, 3).skillScore, 1); assert.equal(score(g, 1).skillScore, -1); assert.equal(score(g, 0).skillScore, 0);
  assert.deepEqual(g.request().payload.overrides ?? [], []);
  await confirm(g);
});

test('K02 server koi retry and restart keep exactly the original two random draws and dice', async t => {
  const g = await fixture(t, { animal: 'koi', dice: [6, 6] }); await finalOutcomes(g);
  await g.action(g.judge, 'finish_game'); const calls = g.randomCalls;
  await g.action(g.actors[0], 'request_skill', { payload: { dice: [1, 1] } });
  assert.equal(g.randomCalls - calls, 2); assert.deepEqual(g.request().payload.dice, [6, 6]); const roll = structuredClone(g.request().koiRoll);
  await g.action(g.actors[0], 'request_skill', { payload: { dice: [1, 1] } }, 409);
  assert.equal(g.randomCalls - calls, 2, 'rejected repeat must validate before RNG');
  await g.restart(); await g.action(g.actors[0], 'request_skill', { payload: {} }, 409);
  assert.equal(g.randomCalls - calls, 2); assert.deepEqual(g.request().koiRoll, roll);
  await prepare(g); assert.equal(score(g, 0).skillScore, 6);
  const history = await confirm(g); assert.deepEqual(history.skills.find(row => row.id === g.request().id).koiRoll, roll);
});

test('K03 a judge cannot revise a server koi roll into client dice', async t => {
  const g = await fixture(t, { animal: 'koi', dice: [3, 5] }); await finalOutcomes(g); await g.action(g.judge, 'finish_game');
  await g.action(g.actors[0], 'request_skill', { payload: {} }); const before = structuredClone(g.room());
  await g.action(g.judge, 'revise_skill', { requestId: g.request().id, payload: { dice: [6, 6] } }, 409);
  assert.deepEqual(g.room(), before); await prepare(g); assert.equal(score(g, 0).skillScore, 2.5); await confirm(g);
});
