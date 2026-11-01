import test from 'node:test';
import assert from 'node:assert/strict';
import { settlementHttpFixture as fixture, finalOutcomes, recruit, settledGroup, outcome, prepare, confirm } from '../helpers/settlement-http-fixture.mjs';

const reviews = g => (g.room().current.ingestSettlementReviews ?? []).filter(row => row.status === 'pending');
const swap = (ids, a, b) => ids.map((id, i) => i === a ? ids[b] : i === b ? ids[a] : id);
const score = (g, index) => g.room().current.skillResults.find(row => row.playerId === g.ids[index]);
const readView = async (g, actor) => {
  const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}?token=${actor.token}`);
  assert.equal(response.status, 200); return response.json();
};
async function sseView(t, g, actor) {
  const controller = new AbortController(); t.after(() => controller.abort());
  const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}/events?token=${actor.token}`, { signal: controller.signal });
  assert.equal(response.status, 200); const reader = response.body.getReader(), decoder = new TextDecoder(); let buffered = '';
  while (true) {
    const part = await reader.read(); assert.equal(part.done, false); buffered += decoder.decode(part.value, { stream: true });
    if (!buffered.includes('\n\n')) continue;
    const data = buffered.slice(0, buffered.indexOf('\n\n')).split('\n').find(line => line.startsWith('data: '));
    if (data) { controller.abort(); return JSON.parse(data.slice(6)); }
    buffered = buffered.slice(buffered.indexOf('\n\n') + 2);
  }
}

for (const defect of ['missing_player', 'provisional', 'no_rank']) test(`S02 ${defect} evidence never fabricates complete final rankings`, async t => {
  const g = await fixture(t);
  await finalOutcomes(g, { sources: g.sources.slice(0, 7) });
  if (defect !== 'missing_player') await g.send(g.sources[7], [{ kind: 'player_outcome', gameRound: 12, phase: 'complete',
    payload: { playerId: 8, playState: 'LOST', eliminated: true, eliminationRound: 6,
      ...(defect === 'provisional' ? { placementStatus: 'observed_leaderboard', placement: 8 } : {}) } }]);
  await g.drain(); assert.equal(g.room().current.rankings.filter(Boolean).length < 8, true);
  await g.action(g.judge, 'finish_game', {}, 409);
});

test('V04 seven old rows plus one new row cannot be combined into an automatic atomic viper board', async t => {
  const g = await fixture(t, { animal: 'viper' });
  for (const source of g.sources) await g.send(source, [{ kind: 'player_snapshot', gameRound: 6, phase: 'recruit',
    payload: { boundary: 'round_start', players: g.living().slice(0, 7) } }]);
  await g.drain();
  for (const source of g.sources) await g.send(source, [{ kind: 'player_snapshot', gameRound: 6, phase: 'recruit',
    payload: { boundary: 'round_start', players: g.living().slice(7) } }]);
  await g.drain(); assert.equal(g.request().payload.targetId, undefined); assert.equal(g.request().executionStatus, 'awaiting_target');
  await recruit(g, 6); assert.equal(g.request().payload.targetId, g.ids[1]);
});

test('S03 reversed source arrival, split terminal frames and live restart preserve the actual automatic records', async t => {
  const g = await fixture(t), frames = [];
  for (const source of [...g.sources].reverse()) {
    const rank = source.i + 1;
    frames.push(await g.send(source, [outcome(g, source.i, rank, 14 - rank, 12)]));
    frames.push(await g.send(source, [{ kind: 'game_ended', gameRound: 12, phase: 'complete', payload: { gameUuid: 'settlement-http-game' } }]));
  }
  await g.drain(); assert.deepEqual(g.room().current.rankings, g.ids);
  const before = structuredClone(g.room()); await g.replay(frames); assert.deepEqual(g.room(), before);
  await g.restart(); await g.replay(frames);
  // Each real source reconnect publishes a presence edge and may advance the
  // room revision; actual rules, ledger, reviews and complete state stay equal.
  assert.ok(g.room().revision >= before.revision);
  assert.deepEqual({ ...g.room(), revision: before.revision }, before);
  await confirm(g);
});

test('S06 tied physical ranks are retained as unresolved and never silently split by source arrival', async t => {
  const g = await fixture(t);
  for (const source of [...g.sources].reverse()) await g.send(source, [outcome(g, source.i, source.i >= 6 ? 7 : source.i + 1,
    source.i >= 6 ? 5 : 14 - source.i, 14), { kind: 'game_ended', gameRound: 14, phase: 'complete', payload: { gameUuid: 'settlement-http-game' } }]);
  await g.drain(); assert.notEqual(g.room().current.rankings.filter(Boolean).length, 8);
  await g.action(g.judge, 'finish_game', {}, 409);
});

test('V05 manual same-target confirmation remains authoritative after a reliable board correction', async t => {
  const g = await fixture(t, { animal: 'viper' }); await recruit(g, 6);
  await g.action(g.judge, 'confirm_viper_target', { requestId: g.request().id, payload: { targetId: g.ids[1] } });
  await recruit(g, 6, { order: swap(g.ids, 1, 2) });
  assert.equal(g.request().payload.targetId, g.ids[1]); assert.ok(reviews(g).length);
});

test('V05 conflicting source boards suspend the old actual viper score and reject stale or unauthorized review', async t => {
  const g = await fixture(t, { animal: 'viper' }); await recruit(g, 6);
  await recruit(g, 6, { order: swap(g.ids, 1, 2), sources: [g.sources[0]] });
  const review = reviews(g).find(row => row.requirement === 'viper_target'); assert.ok(review);
  await g.action(g.actors[0], 'review_ingest_settlement', { reviewId: review.id, digest: review.digest,
    decision: 'keep', note: '选手无权裁定' }, 403);
  await g.action(g.judge, 'review_ingest_settlement', { reviewId: review.id, digest: '0'.repeat(64),
    decision: 'keep', note: '陈旧摘要不可通过' }, 409);
  await finalOutcomes(g); await g.action(g.judge, 'finish_game', {}, 409);
});

test('P03 split settlement cannot partially reorder a pair before every real member outcome arrives', async t => {
  const g = await fixture(t, { animal: 'panda' });
  for (const source of g.sources) await g.send(source, [outcome(g, 0, 4, 5, 5), outcome(g, 3, 3, 5, 5)]);
  await g.drain();
  const settlement = { id: 'split-panda-settlement', observationRound: 6, players: [
    { playerId: 1, rank: 3, previousRank: 4, eliminationRound: 5 }, { playerId: 4, rank: 4, previousRank: 3, eliminationRound: 5 }] };
  for (const source of g.sources) await g.send(source, [outcome(g, 0, 3, 5, 6, { settlement })]);
  await g.drain(); assert.equal(g.room().current.rankings[3], g.ids[0]);
  for (const source of g.sources) await g.send(source, [outcome(g, 3, 4, 5, 6, { settlement })]);
  await g.drain(); assert.equal(g.room().current.rankings[2], g.ids[0]);
  assert.ok(g.request().payload.overrides.some(row => row.playerId === g.ids[3] && row.delta === 1));
});

test('P05 a new reliable order revises only automatic panda timing while preserving an explicit human override', async t => {
  const g = await fixture(t, { animal: 'panda' });
  for (const source of g.sources) await g.send(source, [outcome(g, 0, 4, 5, 5), outcome(g, 3, 3, 5, 5)]);
  await g.drain(); const members = [{ index: 0, rank: 3, previousRank: 4, deathRound: 5 }, { index: 3, rank: 4, previousRank: 3, deathRound: 5 }];
  await settledGroup(g, members);
  await g.action(g.judge, 'adjudicate_panda', { requestId: g.request().id,
    payload: { overrides: [{ playerId: g.ids[4], delta: 0, reason: '裁判明确保留的独立时点' }] } });
  await settledGroup(g, members.map(row => ({ ...row, rank: row.previousRank, previousRank: row.rank })), { round: 7, id: 'settlement-correction-2' });
  const pending = reviews(g).find(row => row.requirement === 'panda_order');
  if (pending) await g.action(g.judge, 'review_ingest_settlement', { reviewId: pending.id, digest: pending.digest,
    decision: 'use_current', note: '核对完整同轮结算更正' });
  const human = g.request().payload.overrides.find(row => row.playerId === g.ids[4]);
  assert.deepEqual(human, { playerId: g.ids[4], delta: 0, reason: '裁判明确保留的独立时点' });
  const order = [g.ids[1], g.ids[2], g.ids[3], g.ids[0], ...g.ids.slice(4)];
  await finalOutcomes(g, { order, deaths: { 0: 5, 3: 5 } }); await prepare(g);
  assert.equal(score(g, 3).skillScore, -1); assert.equal(score(g, 4).skillScore, 0); await confirm(g);
});

test('settlement private evidence remains absent from four real API and SSE viewers', async t => {
  const g = await fixture(t, { animal: 'viper' }); await recruit(g, 6);
  await recruit(g, 6, { order: swap(g.ids, 1, 2), sources: [g.sources[0]] });
  const response = await fetch(g.websiteOrigin + '/api/session', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'SettlementOutsider#9100', role: 'player' }) });
  const outsider = await response.json(); assert.equal(response.status, 201);
  for (const [index, actor] of [g.judge, g.actors[0], g.actors[3], outsider].entries()) {
    for (const view of [await readView(g, actor), await sseView(t, g, actor)]) {
      const text = JSON.stringify(view);
      assert.doesNotMatch(text, /"(?:outcomes|settledOrders|acceptedFacts|sourceWatermarks|sourceContext|supersededRefs|verifiedOutcomes)"/);
      assert.doesNotMatch(text, /"ingestSettlement(?:Facts|Registrations)"/);
      if (index > 0) assert.doesNotMatch(text, /"ingestSettlementReviews"/);
    }
  }
});

for (const invalid of ['dice', 'dice1', 'koiRoll']) test(`K03 ${invalid} mutation cannot change a real server roll or its history`, async t => {
  const g = await fixture(t, { animal: 'koi', dice: [1, 6] }); await finalOutcomes(g); await g.action(g.judge, 'finish_game');
  await g.action(g.actors[0], 'request_skill', { payload: {} }); const before = structuredClone(g.room());
  const payload = invalid === 'dice' ? { dice: [6, 6] } : invalid === 'dice1' ? { dice1: 6, dice2: 6 }
    : { koiRoll: { id: 'client-roll', dice: [6, 6] }, dice: [6, 6] };
  await g.action(g.judge, 'revise_skill', { requestId: g.request().id, payload }, 409);
  assert.deepEqual(g.room(), before); await prepare(g); assert.equal(score(g, 0).skillScore, -3); await confirm(g);
});

for (const animal of ['weasel', 'koi']) test(`${animal} cannot consume its personal postgame choice or RNG before the actual final window`, async t => {
  const g = await fixture(t, { animal }), before = structuredClone(g.room()), calls = g.randomCalls;
  await g.action(g.actors[0], 'request_skill', { payload: animal === 'weasel' ? { targetId: g.ids[1] } : {} }, 409);
  assert.deepEqual(g.room(), before); assert.equal(g.randomCalls, calls);
});
