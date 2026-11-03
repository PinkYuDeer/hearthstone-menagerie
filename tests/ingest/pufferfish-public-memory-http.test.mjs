import test from 'node:test';
import assert from 'node:assert/strict';
import { pufferfishHttpFixture, pufferRows } from '../helpers/pufferfish-http-fixture.mjs';
import { outcome } from '../helpers/settlement-http-fixture.mjs';
import { effectiveCombatEvents } from '../../lib/ingest-combat-state.mjs';
import { pufferfishExplosions } from '../../lib/skills.mjs';

const entry = (ownerId, opponentId, damage, damageTarget) =>
  ({ ownerId, opponentId, listOrdinal: 9, damage, damageTarget, isDefeated: false });
const pair = (a, b, damage = 0, target = 100000) =>
  [entry(a, b, damage, target), entry(b, a, damage, target)];

async function publicBlast(g, { health = 0, missing = false, extraDeath = false } = {}) {
  const after = g.health.map((value, index) => index === 0 ? health : extraDeath && index === 2 ? 0 : value);
  const frame = await g.send(g.sources[7], [
    { kind: 'round_changed', gameRound: 10, phase: 'recruit', payload: { round: 10 } },
    { kind: 'player_snapshot', gameRound: 10, phase: 'recruit',
      payload: { boundary: 'round_start', players: pufferRows(g) } },
    { kind: 'round_changed', gameRound: 11, phase: 'recruit', payload: { round: 11 } },
    { kind: 'player_snapshot', gameRound: 11, phase: 'recruit',
      payload: { boundary: 'round_start', players: pufferRows(g, { health: after }).slice(0, missing ? 7 : 8) } },
    { kind: 'public_combat_memory', gameRound: 11, phase: 'recruit', payload: {
      gameUuid: g.sources[7].gameUuid,
      entries: [...pair(1, 5, 30 - health, 1), ...pair(2, 3, extraDeath ? 30 : 0, extraDeath ? 3 : 100000),
        ...pair(4, 6), ...pair(7, 8)],
      evidence: 'client_public_combat_cache', quality: 'supplementary',
      gameBinding: 'observed_current_game', roundAssociation: 'list_ordinal_unverified', autoAdjudication: false,
    } },
  ]);
  g.pufferFrames.push(frame);
  await g.drain();
}

for (const health of [0, -7]) for (const sourceReflection of [false, true])
  test(`one other perspective ends a pufferfish blast at ${health} health with a sole bear${sourceReflection ? ' and source reversal' : ''}`, async t => {
    const g = await pufferfishHttpFixture(t, { roles: ['河豚', 'bear', 'skunk', '小猫', '兔子', '狐狸', '小猫', '兔子'],
      declarations: ids => sourceReflection ? [{ index: 2, payload: { targetId: ids[0] } }] : [] });
    await publicBlast(g, { health });
    const kills = effectiveCombatEvents(g.room());
    assert.equal(kills.length, 1, JSON.stringify(g.room().current.ingestCombatLedger?.proof));
    assert.deepEqual([kills[0].killerId, kills[0].victimId, kills[0].gameRound], [g.ids[4], g.ids[0], 10]);
    const blast = pufferfishExplosions(g.room())[0];
    assert(blast, JSON.stringify(g.room().current.ingestCombatLedger?.proof?.pufferfish));
    assert.deepEqual(blast.protectedPlayerIds, [g.ids[1]]);
    assert.equal(blast.reversed, sourceReflection);
    const blasted = [2, 3, 4, 5, 6, 7];
    assert.deepEqual(g.room().current.rankings, [1, ...(sourceReflection ? blasted.toReversed() : blasted), 0].map(index => g.ids[index]));
    assert.equal(g.room().phase, 'postgame');
    assert.equal((await g.pufferStatus(7)).webState.uploadRequired, false);
    const before = structuredClone(g.room().current.rankings);
    await g.restart(); await g.replay(g.pufferFrames);
    assert.deepEqual(g.room().current.rankings, before);
  });

test('a public pufferfish death registers the other exits and keeps bear plus a skunk recipient playing', async t => {
  const g = await pufferfishHttpFixture(t, { roles: ['河豚', 'bear', 'skunk', '小猫', '兔子', '狐狸', '小猫', '兔子'],
    declarations: ids => [{ index: 2, payload: { targetId: ids[3] } }] });
  await publicBlast(g);
  assert.equal(g.room().phase, 'playing');
  assert.deepEqual(g.room().current.rankings, [null, null, ...[2, 4, 5, 6, 7, 0].map(index => g.ids[index])]);
  assert.deepEqual(new Set(pufferfishExplosions(g.room())[0].protectedPlayerIds), new Set([g.ids[1], g.ids[3]]));
  for (const index of [0, 2, 4, 5, 6, 7]) assert.equal(g.room().current.eliminationRounds[g.ids[index]], 10);
  assert.notEqual((await g.pufferStatus(7)).webState.uploadRequired, false);
  await g.action(g.judge, 'rank', { playerId: g.ids[1], rank: 2 });
  assert.deepEqual(g.room().current.rankings.slice(0, 2), [g.ids[3], g.ids[1]]);
  assert.equal(g.room().phase, 'postgame');
  const review = g.room().current.ingestSettlementReviews.find(row => row.key === 'puffer:survivors' && row.status === 'pending');
  assert(review?.canKeep, 'the explicit human survivor order can be retained');
  await g.action(g.judge, 'review_ingest_settlement', { reviewId: review.id, digest: review.digest, decision: 'keep' });
  assert.equal((await g.pufferStatus(7)).webState.uploadRequired, false);
});

test('a partial public end board retains the real death without inventing a blast order', async t => {
  const g = await pufferfishHttpFixture(t, { roles: ['河豚', 'bear', 'skunk', '小猫', '兔子', '狐狸', '小猫', '兔子'] });
  await publicBlast(g, { missing: true });
  assert.equal(g.room().current.pufferfishPreRankings, undefined);
  assert.equal(g.room().phase, 'playing');
  assert.notEqual((await g.pufferStatus(7)).webState.uploadRequired, false);
});

test('with no immune or reflected survivor the public blast immediately closes all eight places', async t => {
  const g = await pufferfishHttpFixture(t);
  await publicBlast(g);
  assert.deepEqual(pufferfishExplosions(g.room())[0].protectedPlayerIds, []);
  assert.deepEqual(g.room().current.rankings, [...g.ids.slice(1), g.ids[0]]);
  assert.equal(g.room().phase, 'postgame');
  assert.equal((await g.pufferStatus(7)).webState.uploadRequired, false);
});

test('two same-round physical deaths need an immediate board to order the blast population', async t => {
  const g = await pufferfishHttpFixture(t, { roles: ['河豚', 'bear', 'skunk', '小猫', '兔子', '狐狸', '小猫', '兔子'] });
  await publicBlast(g, { extraDeath: true });
  assert.equal(effectiveCombatEvents(g.room()).length, 2, 'both real public kills remain independently recorded');
  assert.equal(g.room().current.pufferfishPreRankings, undefined, 'next-round health cannot order concurrent deaths');
  assert.equal(g.room().phase, 'playing');
  assert.notEqual((await g.pufferStatus(7)).webState.uploadRequired, false);
});

test('a physical final-round public kill closes the pufferfish blast without waiting for another recruitment', async t => {
  const g = await pufferfishHttpFixture(t, { roles: ['河豚', 'bear', 'skunk', '小猫', '兔子', '狐狸', '小猫', '兔子'] });
  for (const index of [2, 3, 4, 5, 6, 7]) {
    await g.send(g.sources[index], [outcome(g, index, index + 1, 9, 9)]);
    g.health[index] = 0;
  }
  await g.drain();
  const order = [g.ids[1], g.ids[0], ...g.ids.slice(2)], after = g.health.map((value, index) => index === 0 ? 0 : value);
  await g.send(g.sources[1], [
    { kind: 'round_changed', gameRound: 10, phase: 'recruit', payload: { round: 10 } },
    { kind: 'player_snapshot', gameRound: 10, phase: 'recruit',
      payload: { boundary: 'round_start', players: pufferRows(g) } },
    { kind: 'player_snapshot', gameRound: 10, phase: 'complete',
      payload: { boundary: 'game_end', players: pufferRows(g, { order, health: after }) } },
    { kind: 'public_combat_memory', gameRound: 10, phase: 'complete', payload: {
      entries: pair(1, 2, 30, 1), evidence: 'client_public_combat_cache', quality: 'supplementary',
      gameBinding: 'observed_current_game', roundAssociation: 'list_ordinal_unverified', autoAdjudication: false,
    } },
    { kind: 'game_ended', gameRound: 10, phase: 'complete', payload: { gameUuid: g.sources[1].gameUuid } },
  ]);
  await g.drain();
  assert.deepEqual(g.room().current.pufferfishPreRankings, order, JSON.stringify(g.room().current.ingestCombatLedger?.proof));
  assert.deepEqual(g.room().current.rankings, order);
  assert.equal(g.room().phase, 'postgame');
  assert.equal((await g.pufferStatus(1)).webState.uploadRequired, false);
});
