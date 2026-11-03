import test from 'node:test';
import assert from 'node:assert/strict';
import { animalHttpFixture } from '../helpers/animal-http-fixture.mjs';
import { roleForSkill, runtimeSkillEffect } from '../../lib/skills.mjs';

const PRIVATE_HAND = 'PRIVATE_TAVERN_HAND_MINION_20261101';
const declaration = g => g.room().current.skills.find(row => row.playerId === g.ids[0]
  && row.status === 'approved' && [8, 9].includes(roleForSkill(g.room(), row)));
const records = g => (g.room().current.formalExecutionEvidence ?? []).filter(row => row.requestId === declaration(g).id && row.gameRound === 6);
const record = (g, playerId = g.ids[0]) => records(g).find(row => row.playerId === playerId);
const penalties = g => (g.room().current.formalExecutionPenalties ?? []).filter(row => row.active);
const assessment = (g, playerId = g.ids[0]) => (g.room().current.formalUpgradeAssessments ?? [])
  .find(row => row.requestId === declaration(g).id && row.playerId === playerId && row.gameRound === 6);
const reviews = g => (g.room().current.ingestRuleReviews ?? []).filter(row => row.status === 'pending');
const markers = g => g.runtime.ingest.store.readRoomEvents({ limit: 1000 }).filter(row => row.type === 'rule_snapshot');
const cache = g => Object.fromEntries(['ingest_room_event_consumers', 'ingest_room_event_applications',
  'ingest_rule_evidence', 'ingest_rule_evidence_chunks', 'ingest_rule_evidence_heads']
  .map(table => [table, g.db.prepare(`SELECT * FROM ${table} ORDER BY 1`).all()]));
const receiptLedger = g => Object.fromEntries(['notifiedAt', 'acknowledgedPlayerIds', 'acknowledgements',
  'completedPlayerIds', 'completions', 'completedAt'].map(key => [key, structuredClone(declaration(g).collaboration?.[key])]));
async function action(g, actor, type, payload = {}, expected = 200) {
  const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}/actions`, { method: 'POST',
    headers: { authorization: `Bearer ${actor.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ type, ...payload, revision: g.room().revision }) });
  const value = await response.json();
  assert.equal(response.status, expected, JSON.stringify(value)); return value;
}
async function fixture(t, animalKey, options = {}) {
  const g = await animalHttpFixture(t, { gameRound: 1, tavernAnimal: animalKey, ...options });
  assert.deepEqual(declaration(g).payload, { gameRound: 5, effectiveRound: 6 });
  assert.ok(receiptLedger(g).notifiedAt); assert.ok(receiptLedger(g).acknowledgedPlayerIds.length);
  assert.equal(receiptLedger(g).completedAt, null); assert.deepEqual(receiptLedger(g).completedPlayerIds, []);
  return g;
}
function capacity(source, { canUpgrade = false, maximum = false, trigger = 'round_start' } = {}) {
  const playerId = source.i + 1;
  return { kind: 'tavern_upgrade_affordability', gameRound: 6, phase: 'recruit', visibility: 'owner_private',
    evidence: { ownerPlayerId: playerId }, payload: { playerId, round: 6, trigger,
      quality: maximum ? 'observed_maximum_tier' : 'observed_complete', canUpgrade: maximum ? false : canUpgrade,
      upgradeCost: maximum ? null : 7, availableCoins: maximum ? null : canUpgrade ? 8 : 1,
      boardMinionCount: 0, handMinionCount: maximum ? 0 : 1, coinSpellCount: 0, bloodCoinSpellCount: 0,
      corruptedCoinSpellCount: 0, shortfall: maximum ? null : canUpgrade ? -2 : 5,
      boardComplete: !maximum, handComplete: !maximum, tavernTier: maximum ? 7 : 2, maximumTavernTier: maximum ? 7 : null,
      board: [], hand: maximum ? [] : [{ entityId: 80000 + playerId, cardId: PRIVATE_HAND, controller: playerId,
        zone: 'HAND', cardType: 'MINION', definitionComplete: true }],
      evidence: maximum ? ['maximum_tavern_tier_observed'] : ['estimate:upgrade_cost-resources'] } };
}
const opening = (source, tier = 2) => [
  { kind: 'round_changed', gameRound: 6, phase: 'recruit', payload: { round: 6 } },
  { kind: 'player_snapshot', gameRound: 6, phase: 'recruit', payload: { boundary: 'round_start',
    players: [{ playerId: source.i + 1, health: 30, armor: 0, tavernTier: tier }] } },
];
const upgrade = source => ({ kind: 'tavern_upgraded', gameRound: 6, phase: 'recruit', payload: {
  playerId: source.i + 1, action: 'upgrade_tavern', fromTier: 2, toTier: 3, evidence: 'observed_tavern_tier_increase' } });
const closing = (source, tier = 2) => ({ kind: 'combat_start_protection', gameRound: 6, phase: 'combat', payload: {
  trigger: 'combat_setup_complete', quality: 'complete', localPlayerId: source.i + 1,
  players: [{ playerId: source.i + 1, health: 30, armor: 0, damageCap: 15, immune: false, iceBlock: false, tavernTier: tier }] } });
async function startWindow(g, observations) {
  const frames = [];
  for (const source of g.sources) {
    const config = observations(source), tier = config.maximum ? 7 : 2;
    frames.push({ source, frame: await g.send(source, [...opening(source, tier),
      ...(config.capacity ? [capacity(source, { ...config.capacity, maximum: config.maximum })] : []),
      ...(config.upgraded ? [upgrade(source)] : [])]) });
  }
  await g.runtime.website.drainIngestRoomEvents(); return frames;
}
async function closeWindow(g, observations, drain = true) {
  const frames = [];
  for (const source of g.sources) {
    const config = observations(source);
    frames.push({ source, frame: await g.send(source, [closing(source, config.maximum ? 7 : config.upgraded ? 3 : 2)]) });
  }
  if (drain) await g.runtime.website.drainIngestRoomEvents(); return frames;
}
async function rankings(g) {
  for (const source of g.sources) await g.send(source, [{ kind: 'player_outcome', gameRound: 7, phase: 'complete',
    payload: { playerId: source.i + 1, finalPlacement: source.i + 1, placementStatus: 'final', terminalEvidence: 'observed_terminal_outcome',
      ...(source.i ? { eliminated: true, eliminationRound: 7 } : {}) } }]);
  await g.runtime.website.drainIngestRoomEvents(); assert.deepEqual(g.room().current.rankings, g.ids);
}
function score(g, playerId = g.ids[0]) {
  g.engine.calculateSkills(g.room()); return g.engine.results(g.room()).find(row => row.playerId === playerId);
}
async function invalidateUpgrade(g, frames) {
  const seq = frames[0].frame.events.find(row => row.kind === 'tavern_upgraded').seq;
  return g.send(g.sources[0], [{ kind: 'session_context', gameRound: 6, phase: 'combat',
    payload: { perspectiveOwner: null, appliesFromSeq: seq, appliesThroughSeq: g.sources[0].seq } }]);
}
function privateAbsent(room) {
  assert.doesNotMatch(JSON.stringify(room), /PRIVATE_TAVERN_|friendlyBoard|opponentBoard|sourceWatermarks|payload_json|resourceProof|inputProof/);
  assert.equal(room.formalCompanion?.ingest, undefined); assert.equal(room.formalCompanion?.actualBattles, undefined);
}
async function roomView(g, actor) {
  const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}`, { headers: { authorization: `Bearer ${actor.token}` } });
  assert.equal(response.status, 200); return (await response.json()).room;
}
async function sse(t, g, actor) {
  const controller = new AbortController(); t.after(() => controller.abort());
  const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}/events?token=${actor.token}`, { signal: controller.signal });
  assert.equal(response.status, 200); const reader = response.body.getReader(), decoder = new TextDecoder(); let buffered = '';
  return async () => {
    while (true) {
      while (!buffered.includes('\n\n')) {
        const part = await reader.read(); if (part.done) throw new Error('unexpected_sse_end');
        buffered += decoder.decode(part.value, { stream: true });
      }
      const boundary = buffered.indexOf('\n\n'), message = buffered.slice(0, boundary); buffered = buffered.slice(boundary + 2);
      const data = message.split('\n').find(line => line.startsWith('data: '));
      if (data) return JSON.parse(data.slice(6)).room;
    }
  };
}

for (const animalKey of ['cat', 'rabbit']) test(`real HTTP ${animalKey} upgrade stays provisional, closes on prepared combat and reaches the final score and finish gate`, async t => {
  const g = await fixture(t, animalKey), ledger = receiptLedger(g);
  const observations = source => ({ upgraded: animalKey === 'rabbit' || source.i === 0 });
  const frames = await startWindow(g, observations);
  assert.equal(record(g)?.verdict, animalKey === 'cat' ? 'violation' : 'satisfied');
  assert.equal(record(g).details.windowClosed, false); assert.equal(penalties(g).length, 0);
  assert.equal(declaration(g).executionConfirmed, false);
  frames.push(...await closeWindow(g, observations));
  const targets = runtimeSkillEffect(g.room(), declaration(g)).targetIds;
  assert.equal(records(g).length, targets.length); assert.ok(targets.includes(g.ids[0])); assert.ok(!targets.includes(g.ids[4]));
  assert.equal(record(g).details.windowClosed, true); assert.equal(declaration(g).executionConfirmed, animalKey !== 'cat');
  assert.equal(declaration(g).executionStatus, animalKey === 'cat' ? 'violation' : 'confirmed');
  assert.deepEqual(receiptLedger(g), ledger);
  for (const { source, frame } of frames) await g.request(source, frame);
  await g.runtime.website.drainIngestRoomEvents(); assert.deepEqual(receiptLedger(g), ledger);
  await rankings(g); const result = score(g), delta = animalKey === 'cat' ? -3 : 0;
  assert.equal(result.penaltyScore, delta); assert.equal(result.finalScore, result.baseScore + result.skillScore + delta);
  assert.equal(penalties(g).length, animalKey === 'cat' ? 1 : 0);
  await action(g, g.judge, 'finish_game'); assert.ok(['postgame', 'settlement'].includes(g.room().phase));
  assert.deepEqual(receiptLedger(g), ledger);
});

test('real HTTP complete unchanged cat windows satisfy every actual target without affordability or fabricated receipts', async t => {
  const g = await fixture(t, 'cat'), ledger = receiptLedger(g), observations = () => ({});
  await startWindow(g, observations); assert.equal(records(g).length, 0);
  await closeWindow(g, observations);
  assert.equal(records(g).length, runtimeSkillEffect(g.room(), declaration(g)).targetIds.length);
  assert.ok(records(g).every(row => row.verdict === 'satisfied' && row.details.windowClosed && !row.details.upgraded));
  assert.equal(g.room().current.formalUpgradeAssessments?.length ?? 0, 0); assert.equal(penalties(g).length, 0);
  assert.deepEqual(receiptLedger(g), ledger); await rankings(g); await action(g, g.judge, 'finish_game');
});

for (const ability of ['capable', 'cannot', 'unknown', 'maximum']) test(`real HTTP rabbit ${ability} capacity yields the correct conclusion, score and completion gate`, async t => {
  const g = await fixture(t, 'rabbit'), ledger = receiptLedger(g);
  const observations = source => source.i ? { upgraded: true } : {
    maximum: ability === 'maximum', ...(ability === 'unknown' ? {} : { capacity: { canUpgrade: ability === 'capable' } }),
  };
  await startWindow(g, observations); await closeWindow(g, observations);
  assert.deepEqual(receiptLedger(g), ledger);
  if (ability === 'unknown') {
    assert.equal(record(g), undefined); assert.equal(assessment(g), undefined);
    assert.equal(declaration(g).executionConfirmed, false); assert.equal(declaration(g).executionStatus, 'pending_evidence');
    assert.equal(penalties(g).length, 0); await rankings(g); await action(g, g.judge, 'finish_game', {}, 409);
  } else {
    const cannot = ability !== 'capable';
    assert.equal(record(g).verdict, cannot ? 'satisfied' : 'violation');
    assert.equal(record(g).details.windowClosed, true); assert.equal(Boolean(record(g).details.cannotUpgrade), cannot);
    assert.equal(assessment(g).acceptedCannotUpgrade, cannot); assert.equal(assessment(g).canUpgrade, !cannot);
    assert.equal(assessment(g).atMaximumTier, ability === 'maximum');
    assert.equal(declaration(g).executionConfirmed, cannot); assert.equal(declaration(g).executionStatus, cannot ? 'confirmed' : 'violation');
    const snapshot = await g.readSnapshot(markers(g).at(-1).value.snapshotId);
    assert.doesNotMatch(JSON.stringify(snapshot), /PRIVATE_TAVERN_HAND/);
    const ownRound = snapshot.sources.find(row => row.sourceId === g.sources[0].captureId).rounds.find(row => row.round === 6);
    if (ability !== 'maximum') {
      assert.equal(ownRound.sections.affordability[0].value.resourceProof.complete, true);
      assert.equal(ownRound.sections.affordability[0].value.resourceProof.playerId, g.ids[0]);
    }
    await rankings(g); const result = score(g), delta = cannot ? 0 : -3;
    assert.equal(result.penaltyScore, delta); assert.equal(result.finalScore, result.baseScore + result.skillScore + delta);
    await action(g, g.judge, 'finish_game'); assert.deepEqual(receiptLedger(g), ledger);
  }
});

test('real HTTP completed trinket boundary replaces round-start capacity, freezes against intra-round estimates and survives replay', async t => {
  const g = await fixture(t, 'rabbit'), source = g.sources[0], observations = item => item.i ? { upgraded: true } : { capacity: { canUpgrade: true } };
  await startWindow(g, observations); assert.equal(assessment(g).canUpgrade, true); assert.equal(record(g), undefined);
  const choice = { gameRound: 6, phase: 'recruit', visibility: 'owner_private', evidence: { ownerPlayerId: 1 },
    payload: { localPlayerId: 1, choiceId: 'actual-trinket-6', category: 'trinket', quality: 'observed', candidates: ['TRINKET_TEST'] } };
  await g.send(source, [{ ...choice, kind: 'selection_snapshot' }]); await g.runtime.website.drainIngestRoomEvents();
  assert.equal(record(g), undefined); assert.equal(penalties(g).length, 0);
  const completed = await g.send(source, [{ ...choice, kind: 'selection_picked', payload: { ...choice.payload, quality: 'server_confirmed', selected: ['TRINKET_TEST'] } },
    capacity(source, { trigger: 'trinket_selection_completed' })]);
  await g.runtime.website.drainIngestRoomEvents(); assert.equal(assessment(g).trigger, 'trinket_selection_completed');
  assert.equal(assessment(g).canUpgrade, false); assert.equal(record(g).details.cannotUpgrade, true);
  await closeWindow(g, observations); assert.equal(declaration(g).executionConfirmed, true); assert.equal(penalties(g).length, 0);
  const marker = markers(g).at(-1), immutable = await g.readSnapshot(marker.value.snapshotId);
  await g.send(source, [capacity(source, { canUpgrade: true, trigger: 'intra_round_change' })]);
  await g.runtime.website.drainIngestRoomEvents(); assert.equal(assessment(g).trigger, 'trinket_selection_completed');
  assert.equal(assessment(g).canUpgrade, false); assert.equal(reviews(g).length, 0); assert.equal(penalties(g).length, 0);
  await g.restart(); await g.request(source, completed); await g.runtime.website.drainIngestRoomEvents();
  assert.equal(assessment(g).canUpgrade, false); assert.deepEqual(await g.readSnapshot(marker.value.snapshotId), immutable);
});

test('real HTTP cat reflection requires upgrading for its actual reflected recipient while the bear remains immune', async t => {
  const g = await fixture(t, 'cat', { reflectTavernTarget: 0 }), observations = source => ({ upgraded: source.i === 0 });
  const effect = runtimeSkillEffect(g.room(), declaration(g));
  assert.ok(effect.restrictionReversals.some(row => row.targetId === g.ids[0] && row.reversed));
  assert.ok(!effect.targetIds.includes(g.ids[4]));
  await startWindow(g, observations); await closeWindow(g, observations);
  assert.equal(record(g).requirement, 'upgrade_tavern'); assert.equal(record(g).verdict, 'satisfied');
  assert.equal(record(g, g.ids[4]), undefined); assert.equal(penalties(g).length, 0); assert.equal(declaration(g).executionConfirmed, true);
});

test('real HTTP judge capacity review requires its current digest, rejects injected fields and removes only the automatic exception', async t => {
  const g = await fixture(t, 'rabbit'), observations = source => source.i ? { upgraded: true } : { capacity: {} };
  await startWindow(g, observations); await closeWindow(g, observations);
  const ledger = receiptLedger(g), evidenceDigest = assessment(g).currentIngestEvidence.digest;
  assert.match(evidenceDigest, /^[a-f0-9]{64}$/);
  const payload = { requestId: declaration(g).id, playerId: g.ids[0], gameRound: 6, acceptedCannotUpgrade: false,
    evidenceDigest, note: '裁判核对冻结资源后拒绝无法升本豁免' };
  const before = structuredClone(g.room());
  await action(g, g.judge, 'review_formal_upgrade_affordability', { ...payload, evidenceDigest: '0'.repeat(64) }, 409);
  await action(g, g.judge, 'review_formal_upgrade_affordability', { ...payload, verdict: 'violation' }, 400);
  for (const actor of [g.actors[0], g.actors[1]]) await action(g, actor, 'review_formal_upgrade_affordability', payload, 403);
  assert.deepEqual(g.room(), before);
  await action(g, g.judge, 'review_formal_upgrade_affordability', payload);
  assert.equal(assessment(g).acceptedCannotUpgrade, false); assert.equal(record(g).verdict, 'violation');
  assert.equal(Boolean(record(g).details.cannotUpgrade), false); assert.equal(penalties(g).length, 1);
  assert.deepEqual(receiptLedger(g), ledger); await rankings(g); assert.equal(score(g).penaltyScore, -3);
  await action(g, g.judge, 'finish_game');
});

for (const decision of ['keep', 'withdraw']) test(`real HTTP late source correction suspends the cat penalty; judge ${decision} survives both service restarts and replay`, async t => {
  const g = await fixture(t, 'cat'), ledger = receiptLedger(g), observations = source => ({ upgraded: source.i === 0 });
  const frames = await startWindow(g, observations); frames.push(...await closeWindow(g, observations));
  assert.equal(record(g).verdict, 'violation'); assert.equal(penalties(g).length, 1);
  const marker = markers(g).at(-1), immutable = await g.readSnapshot(marker.value.snapshotId);
  const correction = await invalidateUpgrade(g, frames); await g.runtime.website.drainIngestRoomEvents();
  assert.equal(record(g).verdict, 'conflict'); assert.equal(record(g).previousConclusion.verdict, 'violation');
  assert.equal(penalties(g).length, 0); assert.equal(reviews(g).length, 1);
  const review = structuredClone(reviews(g)[0]); assert.equal(review.canKeep, true);
  await g.restart(); assert.deepEqual(reviews(g)[0], review); assert.deepEqual(await g.readSnapshot(marker.value.snapshotId), immutable);
  await action(g, g.judge, 'review_ingest_rule', { reviewId: review.id, digest: review.digest, decision,
    note: '裁判核对原始升级事件和迟到视角更正后作出决定' });
  assert.equal(record(g).source, 'judge'); assert.equal(record(g).verdict, decision === 'keep' ? 'violation' : 'withdrawn');
  assert.equal(penalties(g).length, decision === 'keep' ? 1 : 0); assert.deepEqual(receiptLedger(g), ledger);
  const saved = structuredClone(records(g)), savedPenalties = structuredClone(g.room().current.formalExecutionPenalties), savedCache = cache(g);
  await g.restart();
  for (const { source, frame } of frames) await g.request(source, frame);
  await g.request(g.sources[0], correction); await g.runtime.website.drainIngestRoomEvents();
  assert.deepEqual(records(g), saved); assert.deepEqual(g.room().current.formalExecutionPenalties, savedPenalties);
  assert.deepEqual(cache(g), savedCache); assert.deepEqual(await g.readSnapshot(marker.value.snapshotId), immutable);
  await rankings(g); assert.equal(score(g).penaltyScore, decision === 'keep' ? -3 : 0);
  await action(g, g.judge, 'finish_game', {}, decision === 'keep' ? 200 : 409);
  assert.deepEqual(receiptLedger(g), ledger);
});

for (const commitFailure of [false, true]) test(`real HTTP tavern ${commitFailure ? 'COMMIT' : 'insert'} failure rolls room, evidence, assessment, penalty, chunk cache and cursor back atomically`, async t => {
  const g = await fixture(t, 'rabbit'), observations = source => source.i ? { upgraded: true } : { capacity: {} };
  await startWindow(g, observations);
  const beforeRoom = structuredClone(g.room()), beforeCache = cache(g);
  if (commitFailure) g.db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE tavern_guard_parent(id INTEGER PRIMARY KEY);
    CREATE TABLE tavern_guard_child(id INTEGER REFERENCES tavern_guard_parent DEFERRABLE INITIALLY DEFERRED);
    CREATE TRIGGER reject_tavern_cache AFTER INSERT ON ingest_rule_evidence BEGIN INSERT INTO tavern_guard_child VALUES(999); END`);
  else g.db.exec(`CREATE TRIGGER reject_tavern_cache BEFORE INSERT ON ingest_rule_evidence
    BEGIN SELECT RAISE(ABORT,'forced_tavern_cache_failure'); END`);
  await closeWindow(g, observations, false);
  await assert.rejects(g.runtime.website.drainIngestRoomEvents(), commitFailure ? /FOREIGN KEY/ : /forced_tavern_cache_failure/);
  assert.deepEqual(g.room(), beforeRoom); assert.deepEqual(cache(g), beforeCache);
  g.db.exec('DROP TRIGGER reject_tavern_cache'); await g.runtime.website.drainIngestRoomEvents();
  assert.equal(record(g).details.windowClosed, true); assert.equal(assessment(g).acceptedCannotUpgrade, true);
  assert.equal(declaration(g).executionConfirmed, true); assert.equal(penalties(g).length, 0);
});

test('real HTTP judge, owner, other participant and true outsider API/SSE expose no private payload; only the judge can resolve the review', async t => {
  const g = await fixture(t, 'cat'), observations = source => ({ upgraded: source.i === 0 });
  const frames = await startWindow(g, observations); await closeWindow(g, observations);
  await g.send(g.sources[0], [{ kind: 'board_snapshot', gameRound: 6, phase: 'combat', visibility: 'owner_private', evidence: { ownerPlayerId: 1 },
    payload: { localPlayerId: 1, opponentPlayerId: 2, trigger: 'combat_setup_complete', quality: 'complete',
      friendlyBoardComplete: true, opponentBoardComplete: true, friendlyBoard: [{ entityId: 97001, cardId: 'PRIVATE_TAVERN_BOARD_CARD',
        cardType: 'MINION', controller: 1, zone: 'PLAY', definitionComplete: true }], opponentBoard: [] } }]);
  await g.runtime.website.drainIngestRoomEvents();
  assert.match(JSON.stringify(await g.readSnapshot(markers(g).at(-1).value.snapshotId)), /PRIVATE_TAVERN_BOARD_CARD/);
  await invalidateUpgrade(g, frames); await g.runtime.website.drainIngestRoomEvents();
  const review = reviews(g)[0]; assert.ok(review?.canKeep);
  const response = await fetch(`${g.websiteOrigin}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'TavernOutsider#9000', role: 'player' }) });
  assert.equal(response.status, 201); const outsider = await response.json(), readers = [];
  const payload = { reviewId: review.id, digest: review.digest, decision: 'keep', note: '裁判私密复核真实升本证据' };
  for (const actor of [g.judge, g.actors[0], g.actors[1], outsider]) {
    const view = await roomView(g, actor); privateAbsent(view);
    const next = await sse(t, g, actor), initial = await next(); privateAbsent(initial); readers.push(next);
    if (actor === g.judge) assert.ok(view.current.ingestRuleReviews.some(row => row.id === review.id));
    else {
      assert.equal(view.current.ingestRuleReviews, undefined); assert.equal(initial.current.ingestRuleReviews, undefined);
      await action(g, actor, 'review_ingest_rule', payload, 403);
    }
  }
  await action(g, g.judge, 'review_ingest_rule', payload);
  for (let i = 0; i < readers.length; i++) {
    const update = await readers[i](); privateAbsent(update);
    if (i) assert.equal(update.current.ingestRuleReviews, undefined);
  }
  assert.equal(record(g).source, 'judge'); assert.equal(penalties(g).length, 1);
});
