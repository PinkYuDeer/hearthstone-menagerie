import test from 'node:test';
import assert from 'node:assert/strict';
import { pufferfishHttpFixture as fixture, pufferQuietThrough, pufferRecruit, pufferAttack,
  pufferBoard, pufferTerminal, pufferState, pufferFinalize } from '../helpers/pufferfish-http-fixture.mjs';
import { effectiveCombatEvents } from '../../lib/ingest-combat-state.mjs';
import { pufferfishExplosions } from '../../lib/skills.mjs';
import { combatView, combatSse } from '../helpers/combat-http-fixture.mjs';

for (const mode of ['native', 'parrot', 'god', 'god-parrot'])
  test(`C-P01 ${mode} pufferfish binds its eight-source actual causal board and persists domain score history`, async t => {
    const g = await fixture(t, { mode }); await pufferQuietThrough(g, 9);
    const order = [3, 4, 0, 1, 2, 5, 6, 7], victim = g.owner;
    await pufferAttack(g, { order, board: false });
    const kill = effectiveCombatEvents(g.room()).find(row => row.victimId === g.ids[victim]); assert(kill);
    assert.equal(kill.ingestPufferfishTrigger, undefined);
    assert.equal(g.room().current.pufferfishPreRankings, undefined, 'a kill alone cannot confirm the blast');
    assert.equal((await g.pufferStatus()).webState.uploadRequired, undefined);
    await pufferBoard(g, { order });
    const expected = [...order.filter(index => index !== victim), victim];
    assert.deepEqual(g.room().current.rankings, expected.map(index => g.ids[index]), JSON.stringify({
      puffer: g.room().current.ingestCombatLedger?.proof?.pufferfish,
      boards: g.room().current.ingestSettlementLedger?.acceptedFacts?.lethalBoards,
      reviews: g.room().current.ingestCombatReviews }));
    assert.equal(effectiveCombatEvents(g.room()).length, 1);
    assert.equal(effectiveCombatEvents(g.room())[0].id, kill.id);
    assert.equal(g.room().phase, 'postgame');
    const stopped = (await g.pufferStatus()).webState;
    assert.equal(stopped.state, 'in_room'); assert.equal(stopped.uploadRequired, false);
    assert.equal(stopped.uploadReason, 'pufferfish_finished');
    const stable = pufferState(g); await g.replay(g.pufferFrames); await g.restart(); await g.replay(g.pufferFrames);
    assert.deepEqual(pufferState(g), stable, 'duplicate and restarted deliveries cannot add or reorder a blast');
    await pufferTerminal(g);
    const history = await pufferFinalize(g, expected);
    assert.equal(history.combatEvents.filter(row => row.victimId === g.ids[victim]).length, 1);
    assert.deepEqual(history.pufferfishPreRankings, order.map(index => g.ids[index]));
    if (mode.startsWith('god')) assert.equal(history.skills.find(row => row.id === g.pufferUse().id).actorType, 'god');
  });

test('C-P06 pufferfish causal payload stays private in judge/owner/player/outsider API and SSE and cannot be forged publicly', async t => {
  const g = await fixture(t); await pufferQuietThrough(g, 9); await pufferAttack(g);
  const before = structuredClone(g.room());
  await g.action(g.judge, 'apply_ingest_combat_record', { operation: 'annotate',
    logicalKey: `kill:${g.ids[0]}`, recordType: 'combat', recordId: effectiveCombatEvents(g.room())[0].id,
    authority: 'ingest_auto', evidenceDigest: 'a'.repeat(64), annotation: {
      pufferfishTrigger: effectiveCombatEvents(g.room())[0].ingestPufferfishTrigger } }, 403);
  assert.deepEqual(g.room(), before);
  const response = await fetch(`${g.websiteOrigin}/api/session`, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'PufferOutsider#9300', role: 'player' }) });
  assert.equal(response.status, 201); const outsider = await response.json();
  for (const [index, actor] of [g.judge, g.actors[0], g.actors[2], outsider].entries())
    for (const view of [await combatView(g, actor), await combatSse(t, g, actor)]) {
      const text = JSON.stringify(view);
      assert.doesNotMatch(text, /"(?:ingestPufferfishTrigger|ingestPufferfishManualTrigger|ingestCombatLedger|sourceContext|sourceWatermarks|evidenceRefs|appliedPlan|retainedPlan|currentPlan|ingestCombat)"/);
      assert.doesNotMatch(text, /agent-settlement-capture-|settlement-capture-/);
      if (index > 0) assert.doesNotMatch(text, /"ingestCombatReviews"/);
    }
  await pufferTerminal(g); await pufferFinalize(g, [1, 2, 3, 4, 5, 6, 7, 0]);
});

for (const defect of ['pre_attack', 'incomplete', 'setup'])
  test(`C-P02 ${defect} board keeps a real pufferfish kill separate from an unproven blast`, async t => {
    const g = await fixture(t); await pufferQuietThrough(g, 9);
    await pufferAttack(g, { boardFirst: defect === 'pre_attack', missingBoard: defect === 'incomplete',
      boundary: defect === 'setup' ? 'combat_setup_complete' : 'lethal_combat' });
    assert.equal(effectiveCombatEvents(g.room()).length, 1);
    assert.equal(effectiveCombatEvents(g.room())[0].ingestPufferfishTrigger, undefined);
    assert.equal(g.room().current.pufferfishPreRankings, undefined);
    assert.equal(g.room().phase, 'playing');
    await g.action(g.judge, 'finish_game', {}, 409);
    await pufferBoard(g);
    await pufferTerminal(g);
    await pufferFinalize(g, [1, 2, 3, 4, 5, 6, 7, 0]);
  });

test('C-P03 stopped upload accepts an already authorized correction, suspends only the blast and resumes after current judge review', async t => {
  const g = await fixture(t); await pufferQuietThrough(g, 9); await pufferAttack(g);
  const killId = effectiveCombatEvents(g.room())[0].id;
  assert.equal((await g.pufferStatus()).webState.uploadRequired, false);
  await pufferBoard(g, { order: [2, 1, 3, 4, 5, 6, 7, 0] });
  assert.equal(effectiveCombatEvents(g.room()).length, 1, 'a board correction does not erase the genuine kill');
  assert.equal(effectiveCombatEvents(g.room())[0].id, killId);
  assert.equal(effectiveCombatEvents(g.room())[0].ingestPufferfishTrigger, undefined);
  assert.equal(g.room().current.pufferfishPreRankings, undefined);
  assert.equal(g.room().phase, 'playing');
  assert.notEqual((await g.pufferStatus()).webState.uploadRequired, false);
  const old = structuredClone(g.pufferReviews()[0]); assert(old?.canUseCurrent);
  await pufferBoard(g, { order: [3, 2, 1, 4, 5, 6, 7, 0] });
  const current = g.pufferReviews()[0]; assert(current?.canUseCurrent);
  assert.notEqual(current.evidenceDigest, old.evidenceDigest);
  const before = structuredClone(g.room());
  await g.pufferReview(old, 'use_current', g.judge, 409); assert.deepEqual(g.room(), before);
  await g.pufferReview(current, 'use_current', g.actors[0], 403); assert.deepEqual(g.room(), before);
  await g.pufferReview(current);
  assert.equal(effectiveCombatEvents(g.room())[0].id, killId);
  assert.equal((await g.pufferStatus()).webState.uploadRequired, false);
  const stable = pufferState(g); await g.restart(); await g.replay(g.pufferFrames);
  assert.deepEqual(pufferState(g), stable);
  await pufferTerminal(g); await pufferFinalize(g, [3, 2, 1, 4, 5, 6, 7, 0]);
});

test('C-P04 bear immunity and three real native/copy/god skunk layers reverse only the source and score every layer once', async t => {
  const g = await fixture(t, { roles: ['河豚', 'bear', 'skunk', 'parrot', '小猫', '兔子', '狐狸', '小猫'],
    declarations: ids => [{ index: 2, payload: { targetId: ids[0] } },
      { index: 3, payload: { mode: 'copy', targetId: ids[2] } },
      { index: 3, payload: { mode: 'use', targetId: ids[0] } }],
    godAnimal: 'skunk', godHost: 7, godPayload: ids => ({ targetId: ids[0] }) });
  await pufferQuietThrough(g, 9); const order = [3, 4, 0, 1, 2, 5, 6, 7];
  await pufferAttack(g, { order, reverse: true, split: true });
  const blast = pufferfishExplosions(g.room())[0]; assert.equal(blast.sourceLayers.length, 3);
  assert.equal(blast.reversed, true); assert.deepEqual(blast.protectedPlayerIds, [g.ids[1]]);
  const expected = [1, 7, 6, 5, 2, 4, 3, 0];
  assert.deepEqual(g.room().current.rankings, expected.map(index => g.ids[index]));
  await g.restart(); await g.replay(g.pufferFrames); await pufferTerminal(g);
  const history = await pufferFinalize(g, expected, { 2: 0.5, 3: -0.5, 7: 0.5 });
  const rewards = history.results.flatMap(row => row.trace.filter(item => item.nonScoreReflection));
  assert.equal(rewards.length, 3); assert(rewards.every(row => row.reflectedRequestId === g.pufferUse().id));
});

for (const reverse of [false, true])
  test(`C-P05 two real same-round native/copied deaths use causal populations through ${reverse ? 'reversed split' : 'forward'} HTTP delivery`, async t => {
    const g = await fixture(t, { roles: ['河豚', 'parrot', 'skunk', '小猫', 'bear', '兔子', '狐狸', '小猫'],
      declarations: ids => [{ index: 1, payload: { mode: 'copy', targetId: ids[0] } },
        { index: 2, payload: { targetId: ids[1] } }] });
    await pufferQuietThrough(g, 9); await pufferRecruit(g, 10);
    const first = { victim: 0, killer: 5, rank: 8, order: [2, 3, 4, 1, 5, 6, 7, 0],
      boardHealth: Array.from({ length: 8 }, (_, i) => i === 0 ? 0 : 30), peers: false, start: false, drain: false };
    const second = { victim: 1, killer: 4, rank: 2, order: [4, 1, 2, 3, 5, 6, 7, 0],
      boardHealth: Array.from({ length: 8 }, (_, i) => i < 2 ? 0 : 30), peers: false, start: false, drain: false };
    for (const entry of reverse ? [second, first] : [first, second])
      await pufferAttack(g, { ...entry, reverse, split: reverse });
    await g.drain();
    const blasts = pufferfishExplosions(g.room()); assert.equal(blasts.length, 2);
    assert.deepEqual(blasts.map(blast => blast.event.victimId), [g.ids[0], g.ids[1]]);
    assert.deepEqual(blasts[1].alivePlayerIds, [g.ids[4]], 'second blast cannot revive the first blast recipients');
    assert.equal(effectiveCombatEvents(g.room()).length, 2);
    const expected = [4, 1, 2, 3, 5, 6, 7, 0];
    assert.deepEqual(g.room().current.rankings, expected.map(index => g.ids[index]));
    const stable = pufferState(g); await g.restart(); await g.replay(g.pufferFrames); assert.deepEqual(pufferState(g), stable);
    await pufferTerminal(g, { order: expected.map(index => g.ids[index]) });
    const history = await pufferFinalize(g, expected, { 2: 1 });
    assert.equal(history.combatEvents.length, 2);
    assert.equal(history.pufferfishAdditionalEliminations[g.ids[1]], blasts[1].event.id);
  });
