import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { join } from 'node:path';
import { animalHttpFixture } from '../helpers/animal-http-fixture.mjs';
import { ROLE_NAMES, roleForSkill, runtimeSkillEffect, skillNotices } from '../../lib/skills.mjs';
import { evaluateIngestOpeningRule } from '../../lib/ingest-opening-rules.mjs';
import { signCardData } from '../../tools/battle-collector/publish-card-data.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

// This callback is trusted test configuration. Uploaded metadata never adds
// cards to it. The signed directory/HTTP registry is tested separately.
const rawCatalog = await readFile(new URL('../../tools/battle-collector/src/Zoo.Collector.Core/Data/CardMetadata.254477.json', import.meta.url), 'utf8');
const seed = JSON.parse(rawCatalog), cards = Object.create(null);
for (const group of seed.groups) for (const cardId of group.cardIds) cards[cardId] = Object.freeze({
  race: group.race, races: Object.freeze([...group.races]), tavernTier: group.tavernTier, rarity: group.rarity });
Object.freeze(cards);
const CATALOG = Object.freeze({ build: seed.build, revision: 1, sourceSha256: seed.sourceSha256,
  payloadSha256: createHash('sha256').update(rawCatalog).digest('hex'), cards });
const CARD = { dragon: 'BG21_014', dual: 'BG23_HERO_305_Buddy', all: 'BG24_017', neutral: 'AT_121' };
const signingKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PRIVATE_CARD = 'PRIVATE_OPENING_FOX_BOARD_20261101';
const roleId = animalKey => ROLE_NAMES.indexOf(animalKey === 'fox' ? '狐狸' : '孔雀');
const request = g => g.room().current.skills.find(row => row.playerId === g.ids[0]
  && row.kind === 'use' && roleForSkill(g.room(), row) === roleId(g.animalKey));
const registrations = g => (g.room().current.ingestOpeningRegistrations ?? []).filter(row => row.requestId === request(g).id);
const reports = g => (g.room().current.battleReports ?? []).filter(row => row.skillRequestId === request(g).id);
const records = g => (g.room().current.formalExecutionEvidence ?? []).filter(row => row.requestId === request(g).id);
const penalties = g => (g.room().current.formalExecutionPenalties ?? []).filter(row => row.active);
const reviews = g => (g.room().current.ingestRuleReviews ?? []).filter(row => row.status === 'pending');
const markers = g => g.runtime.ingest.store.readRoomEvents({ limit: 1000 }).filter(row => row.type === 'rule_snapshot');
const cache = g => Object.fromEntries(['ingest_room_event_consumers', 'ingest_room_event_applications',
  'ingest_rule_evidence', 'ingest_rule_evidence_chunks', 'ingest_rule_evidence_heads']
  .map(table => [table, g.db.prepare(`SELECT * FROM ${table} ORDER BY 1`).all()]));
const ledger = g => Object.fromEntries(['acknowledgedPlayerIds', 'acknowledgements', 'completedPlayerIds',
  'completions', 'completedAt'].map(key => [key, structuredClone(request(g).collaboration?.[key])]));
async function action(g, actor, type, payload = {}, expected = 200) {
  const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}/actions`, { method: 'POST',
    headers: { authorization: `Bearer ${actor.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ type, ...payload, revision: g.room().revision }) });
  const value = await response.json(); assert.equal(response.status, expected, JSON.stringify(value)); return value;
}
async function fixture(t, animalKey, options = {}) {
  const { getVerifiedCardCatalog = build => String(build) === CATALOG.build ? CATALOG : null, ...rest } = options;
  const g = await animalHttpFixture(t, { gameRound: 1, openingAnimal: animalKey,
    websiteOptions: { getVerifiedCardCatalog }, ...rest });
  g.animalKey = animalKey;
  assert.ok(request(g), 'the actual owner must submit its real declaration');
  assert.equal(request(g).status, 'approved');
  if (animalKey === 'fox') {
    assert.deepEqual(request(g).payload, { gameRound: 5, effectiveRound: 6 });
    assert.equal(request(g).collaboration, undefined);
  }
  return g;
}
async function diagnostic(g, gameRound = 6) {
  const snapshot = await g.readSnapshot(markers(g).at(-1).value.snapshotId);
  return JSON.stringify(evaluateIngestOpeningRule({ room: g.room(), snapshot, requestId: request(g).id,
    gameRound, getVerifiedCardCatalog: build => String(build) === CATALOG.build ? CATALOG : null }));
}
async function signedFixture(t, { initiallyPublished = true } = {}) {
  const parent = workPath('tests'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'opening-signed-catalog-'));
  const put = async (revision, race = 'DRAGON', corrupt = false) => {
    const metadata = structuredClone(seed);
    Object.assign(metadata.groups.find(group => group.cardIds.includes(CARD.dragon)), { race, races: [race] });
    const identity = Object.fromEntries(['build', 'locale', 'sourceUrl', 'sourceSha256', 'sourceCardCount'].map(key => [key, seed[key]]));
    const envelope = signCardData({ metadata, definitions: { ...identity, schemaVersion: 1, definitions: {} }, revision }, signingKey);
    if (corrupt) envelope.signature = 'AA==';
    await writeFile(join(directory, seed.build + '.json'), JSON.stringify(envelope)); return envelope;
  };
  const signed = initiallyPublished ? await put(1) : null;
  const g = await fixture(t, 'peacock', { websiteOptions: { cardDataDirectory: directory, cardDataPublicKey: signingKey.publicKey } });
  t.after(() => rm(directory, { recursive: true, force: true }));
  return { g, put, signed };
}
function entities(owner, count, cardId = PRIVATE_CARD, metadata = {}) {
  return Array.from({ length: count }, (_, i) => ({ entityId: owner * 1000 + i + 1, cardId,
    cardType: 'MINION', controller: owner, zone: 'PLAY', definitionComplete: true,
    attack: 2, health: 3, metadata: { ...cards[cardId], catalogBuild: CATALOG.build,
      gameBuild: CATALOG.build, catalogSourceSha256: CATALOG.sourceSha256,
      catalogVersionStatus: 'build_match', ...metadata } }));
}
const living = () => Array.from({ length: 8 }, (_, i) => ({ playerId: i + 1, health: 30, armor: 0,
  tavernTier: 4, playState: 'PLAYING' }));
function pairing(owner, opponent, round, extra = {}) {
  return { kind: 'combat_pairing', gameRound: round, phase: 'recruit', payload: { round, playerId: owner,
    localPlayerId: owner, opponentPlayerId: opponent, source: 'next_opponent_player_id',
    boundary: 'next_opponent_observed', pairingScope: 'scheduled_in_recruit', ghost: false,
    players: living(), ...extra } };
}
async function recruit(g, round, { pairs = [2, 1, 4, 3, 6, 5, 8, 7], pairExtra = () => ({}), sources = g.sources } = {}) {
  const frames = [];
  for (const source of sources) frames.push({ source, frame: await g.send(source, [
    { kind: 'round_changed', gameRound: round, phase: 'recruit', payload: { round } },
    { kind: 'player_snapshot', gameRound: round, phase: 'recruit', payload: { boundary: 'round_start', players: living() } },
    ...(pairs[source.i] ? [pairing(source.i + 1, pairs[source.i], round, pairExtra(source))] : []),
  ]) });
  await g.runtime.website.drainIngestRoomEvents(); return frames;
}
async function opening(g, round, { boards = {}, pairs = [2, 1, 4, 3, 6, 5, 8, 7], complete = () => true,
  build = CATALOG.build, buildAfter = false, sources = g.sources, drain = true } = {}) {
  const frames = [];
  for (const source of sources) {
    const owner = source.i + 1, opponent = pairs[source.i], buildEvent = { kind: 'game_build_observed', gameRound: round,
      phase: 'recruit', payload: { build, catalogBuild: build, catalogStatus: 'build_match',
        gameBuild: build, catalogSourceSha256: CATALOG.sourceSha256, catalogVersionStatus: 'build_match' } };
    const board = { kind: 'board_snapshot', gameRound: round, phase: 'combat', visibility: 'owner_private',
      evidence: { ownerPlayerId: owner }, payload: { trigger: 'combat_setup_complete', quality: 'complete',
        localPlayerId: owner, opponentPlayerId: opponent, friendlyBoardComplete: complete(owner, source),
        opponentBoardComplete: complete(opponent, source), friendlyBoard: Object.hasOwn(boards, owner) ? boards[owner] : [],
        opponentBoard: Object.hasOwn(boards, opponent) ? boards[opponent] : [] } };
    frames.push({ source, frame: await g.send(source, [
      ...(build && !buildAfter ? [buildEvent] : []),
      { kind: 'combat_start_protection', gameRound: round, phase: 'combat', payload: { trigger: 'combat_setup_complete',
        quality: 'complete', localPlayerId: owner, opponentPlayerId: opponent,
        players: living().map(player => ({ ...player, damageCap: 15, immune: false, iceBlock: false })) } },
      board, ...(build && buildAfter ? [buildEvent] : []),
    ]) });
  }
  if (drain) await g.runtime.website.drainIngestRoomEvents(); return frames;
}
async function rankings(g, round = 11) {
  for (const source of g.sources) await g.send(source, [{ kind: 'player_outcome', gameRound: round, phase: 'complete',
    payload: { playerId: source.i + 1, finalPlacement: source.i + 1, placementStatus: 'final',
      terminalEvidence: 'observed_terminal_outcome', ...(source.i ? { eliminated: true, eliminationRound: round } : {}) } }]);
  await g.runtime.website.drainIngestRoomEvents(); assert.deepEqual(g.room().current.rankings, g.ids);
}
function scores(g) { g.engine.calculateSkills(g.room()); return g.engine.results(g.room()); }
async function invalidate(g, frames, predicate = () => true) {
  for (const { source, frame } of frames) {
    const selected = frame.events.filter(predicate); if (!selected.length) continue;
    await g.send(source, [{ kind: 'session_context', gameRound: 6, phase: 'combat', payload: {
      perspectiveOwner: null, appliesFromSeq: selected[0].seq, appliesThroughSeq: selected.at(-1).seq } }]);
  }
  await g.runtime.website.drainIngestRoomEvents();
}
function privateAbsent(room) {
  assert.doesNotMatch(JSON.stringify(room), /PRIVATE_OPENING_|"(?:friendlyBoard|opponentBoard|sourceWatermarks|payload_json)":/);
  assert.equal(room.current.ingestOpeningRegistrations, undefined);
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

for (const count of [0, 6, 7]) test(`real HTTP fox binds during recruit, evaluates ${count} target minions and keeps score/receipts across replay and restart`, async t => {
  const g = await fixture(t, 'fox');
  const frames = await recruit(g, 6);
  assert.equal(request(g).payload.targetId, g.ids[1]);
  assert.deepEqual(request(g).collaboration.playerIds, [g.ids[1]]);
  assert.deepEqual(request(g).collaboration.acknowledgedPlayerIds, []);
  await action(g, g.actors[1], 'acknowledge_skill_collaboration', { requestId: request(g).id });
  const beforeLedger = ledger(g);
  frames.push(...await opening(g, 6, { boards: { 2: entities(2, count) } }));
  assert.equal(records(g).length, 1); assert.equal(records(g)[0].verdict, count === 7 ? 'violation' : 'satisfied');
  assert.equal(records(g)[0].details.observedCount, count); assert.equal(records(g)[0].details.boardComplete, true);
  assert.equal(penalties(g).length, count === 7 ? 1 : 0); assert.deepEqual(ledger(g), beforeLedger);
  assert.equal(request(g).foxWindow.closedAt, undefined);
  await recruit(g, 7); assert.ok(request(g).foxWindow.closedAt);
  assert.deepEqual(runtimeSkillEffect(g.room(), request(g)).activeTargetIds, []);
  assert.equal(skillNotices(g.room()).some(row => row.requestId === request(g).id), false);
  const savedRecords = structuredClone(records(g));
  await g.restart(); for (const { source, frame } of frames) await g.request(source, frame);
  await g.runtime.website.drainIngestRoomEvents(); assert.deepEqual(records(g), savedRecords);
  assert.equal(penalties(g).length, count === 7 ? 1 : 0); assert.deepEqual(ledger(g), beforeLedger);
  await rankings(g); const result = scores(g).find(row => row.playerId === g.ids[1]);
  assert.equal(result.penaltyScore, count === 7 ? -3 : 0);
  assert.equal(result.finalScore, result.baseScore + result.skillScore + result.penaltyScore);
  await action(g, g.judge, 'finish_game');
});

test('real HTTP fox accepts a complete target-side opponentBoard while unrelated friendly board remains incomplete', async t => {
  const g = await fixture(t, 'fox'); await recruit(g, 6);
  await opening(g, 6, { boards: { 2: entities(2, 7) }, sources: [g.sources[0]], complete: player => player === 2 });
  assert.equal(records(g)[0].playerId, g.ids[1]); assert.equal(records(g)[0].verdict, 'violation');
  assert.equal(penalties(g).length, 1);
});

for (const pairKind of ['unknown', 'ghost', 'wrong_scope']) test(`real HTTP fox ${pairKind} pairing cannot notify, punish or finish an unproven window`, async t => {
  const g = await fixture(t, 'fox');
  await recruit(g, 6, { pairs: pairKind === 'unknown' ? [null, null, 4, 3, 6, 5, 8, 7] : undefined,
    pairExtra: source => source.i > 1 ? {} : pairKind === 'ghost' ? { ghost: true } : pairKind === 'wrong_scope'
      ? { pairingScope: 'observed_battle_result', source: 'last_battle', boundary: 'last_battle_observed' } : {} });
  assert.equal(request(g).payload.targetId, undefined); assert.equal(request(g).collaboration, undefined);
  assert.equal(records(g).length, 0); assert.equal(penalties(g).length, 0);
  await rankings(g); await action(g, g.judge, 'finish_game', {}, 409);
});

test('real HTTP fox reflection evaluates the actual source and keeps the original opponent out of its penalty', async t => {
  const g = await fixture(t, 'fox', { reflectOpeningTarget: 1 }); await recruit(g, 6);
  const effect = runtimeSkillEffect(g.room(), request(g)); assert.deepEqual(effect.targetIds, [g.ids[0]]);
  await opening(g, 6, { boards: { 1: entities(1, 7), 2: entities(2, 0) } });
  assert.equal(records(g)[0].playerId, g.ids[0]); assert.equal(records(g)[0].verdict, 'violation');
  assert.equal(penalties(g)[0].playerId, g.ids[0]);
});

test('real HTTP fox bear opponent is immune without a fabricated notification or penalty', async t => {
  const g = await fixture(t, 'fox'), pairs = [5, 3, 2, 6, 1, 4, 8, 7]; await recruit(g, 6, { pairs });
  assert.equal(request(g).payload.targetId, g.ids[4]); assert.equal(runtimeSkillEffect(g.room(), request(g)).immune, true);
  await opening(g, 6, { pairs, boards: { 5: entities(5, 7) } });
  assert.equal(penalties(g).length, 0);
  assert.deepEqual(request(g).collaboration?.playerIds ?? [], []);
  assert.equal(skillNotices(g.room()).find(row => row.requestId === request(g).id)?.immune, true);
  assert.ok(registrations(g).some(row => row.requirement === 'maximum_six_minions' && row.status === 'not_applicable'));
});

for (const active of [false, true]) test(`real HTTP fox manual penalty active=${active} remains authoritative after source correction and replay`, async t => {
  const g = await fixture(t, 'fox'); await recruit(g, 6);
  const frames = await opening(g, 6, { boards: { 2: entities(2, 7) } }), penalty = penalties(g)[0]; assert.ok(penalty);
  await action(g, g.judge, 'review_formal_execution_penalty', { penaltyId: penalty.id, active, note: '裁判人工核对本次执行罚分' });
  await invalidate(g, frames, row => row.kind === 'board_snapshot');
  assert.equal(g.room().current.formalExecutionPenalties.find(row => row.id === penalty.id).active, active);
  await g.restart(); for (const { source, frame } of frames) await g.request(source, frame);
  await g.runtime.website.drainIngestRoomEvents();
  assert.equal(g.room().current.formalExecutionPenalties.find(row => row.id === penalty.id).active, active);
});

test('real HTTP fox target correction suspends the old penalty and creates a fresh notification only after judge withdrawal', async t => {
  const g = await fixture(t, 'fox'), initialPairs = [2, 1, 4, 3, 6, 5, 8, 7];
  const frames = await recruit(g, 6, { pairs: initialPairs });
  await action(g, g.actors[1], 'acknowledge_skill_collaboration', { requestId: request(g).id });
  const oldLedger = ledger(g), oldSnapshot = markers(g).at(-1);
  await opening(g, 6, { boards: { 2: entities(2, 7) } }); assert.equal(penalties(g).length, 1);
  await invalidate(g, frames, row => row.kind === 'combat_pairing');
  const newPairs = [3, 4, 1, 2, 6, 5, 8, 7]; await recruit(g, 6, { pairs: newPairs });
  await opening(g, 6, { pairs: newPairs, boards: { 3: entities(3, 6) } });
  assert.equal(penalties(g).length, 0);
  const review = reviews(g).find(row => row.requirement === 'fox_actual_opponent'); assert.ok(review); assert.equal(review.canKeep, false);
  await action(g, g.judge, 'review_ingest_rule', { reviewId: review.id, digest: review.digest, decision: 'keep', note: '不应保留失效目标' }, 409);
  await action(g, g.judge, 'review_ingest_rule', { reviewId: review.id, digest: review.digest, decision: 'withdraw', note: '裁判核对当前可靠实际配对后撤销旧目标' });
  assert.equal(request(g).payload.targetId, g.ids[2]); assert.deepEqual(request(g).collaboration.playerIds, [g.ids[2]]);
  assert.deepEqual(request(g).collaboration.acknowledgedPlayerIds, []);
  assert.deepEqual(request(g).collaboration.completedPlayerIds, []); assert.equal(request(g).collaboration.completedAt, null);
  assert.ok(oldLedger.acknowledgedPlayerIds.includes(g.ids[1]));
  assert.equal((await g.readSnapshot(oldSnapshot.value.snapshotId)).digest, oldSnapshot.value.digest);
  const state = structuredClone(g.room()); await g.restart(); await g.runtime.website.drainIngestRoomEvents(); assert.deepEqual(g.room(), state);
});

test('real HTTP peacock counts three declared openings once and reaches actual +1/0/-1 scores and finish', async t => {
  const g = await fixture(t, 'peacock'), frames = [];
  for (const [round, self, opponent] of [[6, 2, 2], [8, 2, 1], [10, 0, 0]]) {
    frames.push(...await recruit(g, round));
    frames.push(...await opening(g, round, { boards: { 1: entities(1, self, CARD.dragon), 2: entities(2, opponent, CARD.dual) } }));
    const row = reports(g).find(item => item.gameRound === round); assert.ok(row, await diagnostic(g, round)); assert.equal(row.status, 'approved');
    assert.equal(row.selfCount, self); assert.equal(row.opponentCount, opponent);
  }
  assert.equal(reports(g).length, 3); assert.equal(penalties(g).length, 0);
  const saved = structuredClone(reports(g)); await g.restart();
  for (const { source, frame } of frames) await g.request(source, frame);
  await g.runtime.website.drainIngestRoomEvents(); assert.deepEqual(reports(g), saved);
  await rankings(g); const rows = scores(g);
  assert.equal(rows.find(row => row.playerId === g.ids[0]).skillScore, 0);
  assert.equal(rows.find(row => row.playerId === g.ids[1]).skillScore, -1);
  for (const row of rows) assert.equal(row.finalScore, row.baseScore + row.skillScore + row.penaltyScore);
  await action(g, g.judge, 'finish_game');
});

test('real HTTP peacock proven terminal skips only later declaration rounds, preserving the actual first score', async t => {
  const g = await fixture(t, 'peacock'); await recruit(g, 6);
  await opening(g, 6, { boards: { 1: entities(1, 2, CARD.dragon), 2: entities(2, 2, CARD.dragon) } });
  for (const source of g.sources) await g.send(source, [{ kind: 'game_ended', gameRound: 7, phase: 'complete',
    payload: { gameUuid: 'animal-http-game', quality: 'complete' } }]);
  await g.runtime.website.drainIngestRoomEvents();
  assert.equal(reports(g).length, 1);
  assert.ok([8, 10].every(round => registrations(g).some(row => row.gameRound === round && row.status === 'not_applicable')));
  await rankings(g, 7); assert.equal(scores(g).find(row => row.playerId === g.ids[0]).skillScore, 1);
  await action(g, g.judge, 'finish_game');
});

for (const kind of ['dual_all', 'neutral', 'dynamic_primary', 'blank']) test(`real HTTP peacock ${kind} uses verified entity-once and Core dynamic race semantics`, async t => {
  const neutral = ['neutral', 'blank'].includes(kind);
  const g = await fixture(t, 'peacock', { openingTribes: neutral ? ['中立'] : ['龙', '元素'] }); await recruit(g, 6);
  const self = kind === 'dual_all' ? [...entities(1, 1, CARD.dual), { ...entities(1, 1, CARD.all)[0], entityId: 1099, premium: true }]
    : kind === 'neutral' ? [...entities(1, 1, CARD.neutral), { ...entities(1, 1, CARD.all)[0], entityId: 1099 }]
      : entities(1, 1, CARD.dual, { race: kind === 'blank' ? 'BLANK' : 'BEAST', races: ['DRAGON', 'ELEMENTAL'], raceSource: 'log_primary_tag' });
  await opening(g, 6, { boards: { 1: self, 2: entities(2, 2, neutral ? CARD.neutral : CARD.dragon) } });
  assert.equal(reports(g).length, 1, await diagnostic(g)); assert.equal(reports(g)[0].selfCount, kind === 'dual_all' ? 2 : kind === 'dynamic_primary' ? 0 : 1);
  assert.equal(reports(g)[0].opponentCount, 2); assert.equal(penalties(g).length, 0);
});

for (const invalid of ['unknown_build', 'late_build', 'missing_build', 'unknown_card', 'numeric_race', 'incomplete',
  'wrong_controller', 'duplicate_entity', 'too_many', 'null_board', 'mismatched_game_build'])
  test(`real HTTP peacock ${invalid} remains unproven and cannot finish with a fabricated zero count`, async t => {
    const g = await fixture(t, 'peacock'); await recruit(g, 6);
    let board = entities(1, invalid === 'too_many' ? 8 : 2, invalid === 'unknown_card' ? 'UPLOADED_UNKNOWN_CARD' : CARD.dragon,
      invalid === 'numeric_race' ? { race: '24', raceSource: 'log_primary_tag' }
        : invalid === 'mismatched_game_build' ? { gameBuild: '253932' } : {});
    if (invalid === 'wrong_controller') board.forEach(row => { row.controller = 8; });
    if (invalid === 'duplicate_entity') board[1].entityId = board[0].entityId;
    if (invalid === 'null_board') board = null;
    await opening(g, 6, { boards: { 1: board, 2: entities(2, 2, CARD.dragon) },
      build: invalid === 'unknown_build' ? '999999' : invalid === 'missing_build' ? null : CATALOG.build,
      buildAfter: invalid === 'late_build', complete: player => invalid !== 'incomplete' || player !== 1 });
    assert.equal(reports(g).length, 0); assert.equal(penalties(g).length, 0);
    await rankings(g); await action(g, g.judge, 'finish_game', {}, 409);
  });

for (const decision of ['keep', 'withdraw']) test(`real HTTP peacock correction suspends real scoring; judge ${decision} survives restart and replay`, async t => {
  const g = await fixture(t, 'peacock'); await recruit(g, 6);
  const frames = await opening(g, 6, { boards: { 1: entities(1, 2, CARD.dragon), 2: entities(2, 2, CARD.dragon) } });
  assert.equal(reports(g).length, 1); const original = structuredClone(reports(g)[0]);
  await rankings(g);
  assert.equal(scores(g).find(row => row.playerId === g.ids[0]).skillScore, 1);
  const marker = markers(g).at(-1), snapshot = await g.readSnapshot(marker.value.snapshotId);
  await invalidate(g, frames, row => row.kind === 'board_snapshot');
  assert.notEqual(reports(g)[0].status, 'approved');
  assert.equal(scores(g).find(row => row.playerId === g.ids[0]).skillScore, 0);
  const review = reviews(g).find(row => row.requirement === 'peacock_opening_counts'); assert.ok(review?.canKeep);
  await action(g, g.judge, 'review_ingest_rule', { reviewId: review.id, digest: '0'.repeat(64), decision, note: '过时证据摘要' }, 409);
  await action(g, g.judge, 'review_ingest_rule', { reviewId: review.id, digest: review.digest, decision, note: '裁判核对原开战场面及迟到视角修正' });
  assert.equal(reports(g)[0].id, original.id); assert.equal(reports(g)[0].status === 'approved', decision === 'keep');
  assert.equal(scores(g).find(row => row.playerId === g.ids[0]).skillScore, decision === 'keep' ? 1 : 0);
  const saved = structuredClone(reports(g)); await g.restart();
  for (const { source, frame } of frames) await g.request(source, frame);
  await g.runtime.website.drainIngestRoomEvents(); assert.deepEqual(reports(g), saved);
  assert.deepEqual(await g.readSnapshot(marker.value.snapshotId), snapshot);
});

test('real HTTP peacock judge can use current reliable counts once, rejects missing/stale evidence and preserves both report histories on restart', async t => {
  const g = await fixture(t, 'peacock'); await recruit(g, 6);
  const originalFrames = await opening(g, 6, { boards: { 1: entities(1, 2, CARD.dragon), 2: entities(2, 2, CARD.dragon) } });
  const originalReport = structuredClone(reports(g)[0]); assert.equal(originalReport.status, 'approved');
  await rankings(g); assert.equal(scores(g).find(row => row.playerId === g.ids[0]).skillScore, 1);
  await invalidate(g, originalFrames, row => row.kind === 'board_snapshot');
  const missing = structuredClone(reviews(g).find(row => row.requirement === 'peacock_opening_counts'));
  assert.ok(missing); assert.notEqual(missing.canUseCurrent, true);
  const payload = { reviewId: missing.id, digest: missing.digest, decision: 'use_current', note: '裁判核对当前可靠开战计数' };
  await action(g, g.judge, 'review_ingest_rule', payload, 409);
  await action(g, g.judge, 'review_ingest_rule', { ...payload, selfCount: 7, opponentCount: 0 }, 400);
  const currentFrames = await opening(g, 6, { boards: { 1: entities(1, 2, CARD.dragon), 2: entities(2, 1, CARD.dragon) } });
  const review = reviews(g).find(row => row.requirement === 'peacock_opening_counts'); assert.ok(review?.canUseCurrent);
  assert.notEqual(review.digest, missing.digest);
  const judgeView = await roomView(g, g.judge); privateAbsent(judgeView);
  const publicReview = judgeView.current.ingestRuleReviews.find(row => row.id === review.id);
  assert.equal(publicReview.canUseCurrent, true);
  assert.deepEqual(publicReview.currentCounts, { selfCount: 2, opponentCount: 1, opponentId: g.ids[1], notApplicable: false });
  assert.equal(publicReview.currentConclusion, undefined); assert.equal(publicReview.currentEvidenceDigest, undefined);
  for (const actor of [g.actors[0], g.actors[1], g.actors[2]]) {
    const view = await roomView(g, actor); privateAbsent(view); assert.equal(view.current.ingestRuleReviews, undefined);
  }
  await action(g, g.judge, 'review_ingest_rule', payload, 409);
  const currentPayload = { ...payload, reviewId: review.id, digest: review.digest };
  await action(g, g.actors[0], 'review_ingest_rule', currentPayload, 403);
  await action(g, g.judge, 'review_ingest_rule', currentPayload);
  assert.equal(reports(g).length, 2);
  assert.equal(reports(g).find(row => row.id === originalReport.id).status, 'withdrawn');
  const approved = reports(g).find(row => row.status === 'approved'); assert.ok(approved);
  assert.notEqual(approved.id, originalReport.id); assert.equal(approved.selfCount, 2); assert.equal(approved.opponentCount, 1);
  const result = scores(g); assert.equal(result.find(row => row.playerId === g.ids[0]).skillScore, 0);
  assert.equal(result.find(row => row.playerId === g.ids[1]).skillScore, -1);
  const saved = structuredClone(reports(g)), savedRegistrations = structuredClone(registrations(g));
  await g.restart(); for (const { source, frame } of [...originalFrames, ...currentFrames]) await g.request(source, frame);
  await g.runtime.website.drainIngestRoomEvents();
  assert.deepEqual(reports(g), saved); assert.deepEqual(registrations(g), savedRegistrations);
  assert.equal(reports(g).filter(row => row.status === 'approved').length, 1);
});

test('real HTTP peacock verified catalog revision changes suspend the original report instead of silently replacing it', async t => {
  let catalog = CATALOG;
  const g = await fixture(t, 'peacock', { getVerifiedCardCatalog: build => String(build) === CATALOG.build ? catalog : null });
  await recruit(g, 6); await opening(g, 6, { boards: { 1: entities(1, 2, CARD.dragon), 2: entities(2, 2, CARD.dragon) } });
  const reportId = reports(g)[0].id;
  catalog = Object.freeze({ ...CATALOG, revision: 2, payloadSha256: 'e'.repeat(64) });
  await g.send(g.sources[0], [{ kind: 'game_state', gameRound: 6, phase: 'combat', payload: { step: 'MAIN_COMBAT' } }]);
  await g.runtime.website.drainIngestRoomEvents();
  assert.equal(reports(g).length, 1); assert.equal(reports(g)[0].id, reportId); assert.equal(reports(g)[0].status, 'suspended');
  assert.ok(reviews(g).some(row => row.requirement === 'peacock_opening_counts' && row.canKeep));
});

test('real signed catalog HTTP drives peacock scores; idle directory replacement and invalid signatures suspend old scores without cursor churn', async t => {
  const { g, put, signed } = await signedFixture(t);
  let response = await fetch(`${g.websiteOrigin}/collector/v1/card-data/${CATALOG.build}`, { redirect: 'manual' });
  assert.equal(response.status, 200); assert.deepEqual(await response.json(), signed);
  await recruit(g, 6); await opening(g, 6, { boards: { 1: entities(1, 2, CARD.dragon), 2: entities(2, 2, CARD.dragon) } });
  assert.equal(reports(g).length, 1); assert.equal(reports(g)[0].status, 'approved');
  assert.equal(registrations(g).find(row => row.requirement === 'peacock_opening_counts' && row.gameRound === 6).catalogDependencies[0].revision, 1);
  await rankings(g); assert.equal(scores(g).find(row => row.playerId === g.ids[0]).skillScore, 1);
  const beforeCache = cache(g), eventCount = g.runtime.ingest.store.readRoomEvents({ limit: 1000 }).length;
  await put(2, 'BEAST'); const result = await g.runtime.website.drainIngestRoomEvents();
  assert.equal(result.processed, 0); assert.equal(reports(g)[0].status, 'suspended');
  assert.equal(scores(g).find(row => row.playerId === g.ids[0]).skillScore, 0);
  assert.ok(reviews(g).some(row => row.requirement === 'peacock_opening_counts' && row.canKeep));
  assert.deepEqual(cache(g), beforeCache); assert.equal(g.runtime.ingest.store.readRoomEvents({ limit: 1000 }).length, eventCount);
  const paused = structuredClone(g.room()); await g.runtime.website.drainIngestRoomEvents();
  assert.deepEqual(g.room(), paused); assert.deepEqual(cache(g), beforeCache);
  await put(3, 'DRAGON', true); await g.runtime.website.drainIngestRoomEvents();
  assert.equal(reports(g)[0].status, 'suspended'); assert.equal(scores(g).find(row => row.playerId === g.ids[0]).skillScore, 0);
  const marker = registrations(g).find(row => row.requirement === 'peacock_opening_counts' && row.gameRound === 6).currentIngestEvidence;
  assert.equal(marker.state, 'pending_evidence', 'invalid signature must remove the previously trusted catalog');
  response = await fetch(`${g.websiteOrigin}/collector/v1/card-data/${CATALOG.build}`); assert.equal(response.status, 503);
  const invalid = structuredClone(g.room()); await g.runtime.website.drainIngestRoomEvents();
  assert.deepEqual(g.room(), invalid); assert.deepEqual(cache(g), beforeCache);
});

test('real signed catalog idle reevaluation rolls back a failed website transaction and retries the prepared revision', async t => {
  const { g, put } = await signedFixture(t); await recruit(g, 6);
  await opening(g, 6, { boards: { 1: entities(1, 2, CARD.dragon), 2: entities(2, 2, CARD.dragon) } });
  await rankings(g); assert.equal(scores(g).find(row => row.playerId === g.ids[0]).skillScore, 1);
  const before = structuredClone(g.room()), beforeCache = cache(g);
  g.db.exec(`CREATE TRIGGER reject_idle_catalog BEFORE UPDATE ON rooms
    BEGIN SELECT RAISE(ABORT,'forced_idle_catalog_failure'); END`);
  await put(2, 'BEAST');
  await assert.rejects(g.runtime.website.drainIngestRoomEvents(), /forced_idle_catalog_failure/);
  assert.deepEqual(g.room(), before); assert.deepEqual(cache(g), beforeCache);
  g.db.exec('DROP TRIGGER reject_idle_catalog'); await g.runtime.website.drainIngestRoomEvents();
  assert.equal(reports(g)[0].status, 'suspended'); assert.equal(scores(g).find(row => row.playerId === g.ids[0]).skillScore, 0);
  assert.ok(reviews(g).some(row => row.requirement === 'peacock_opening_counts'));
  assert.deepEqual(cache(g), beforeCache);
});

test('real signed catalog published while idle atomically creates report and safe registration and clears the corresponding pending requirement', async t => {
  const { g, put } = await signedFixture(t, { initiallyPublished: false }); await recruit(g, 6);
  await opening(g, 6, { boards: { 1: entities(1, 2, CARD.dragon), 2: entities(2, 2, CARD.dragon) } });
  assert.equal(reports(g).length, 0);
  const beforeView = await roomView(g, g.judge);
  const matchesPending = row => row.source === 'ingest_opening' && row.skillRequestId === request(g).id && row.gameRound === 6;
  const matchesRegistration = row => row.payload?.requestId === request(g).id && row.payload?.gameRound === 6
    && row.payload?.requirement === 'peacock_opening_counts';
  assert.ok(beforeView.formalCompanion.requirements.some(matchesPending), JSON.stringify(beforeView.formalCompanion.requirements));
  assert.ok(!beforeView.formalCompanion.registrations.some(matchesRegistration));
  const beforeCache = cache(g); await put(1); const drained = await g.runtime.website.drainIngestRoomEvents();
  assert.equal(drained.processed, 0); assert.equal(reports(g).length, 1); assert.equal(reports(g)[0].status, 'approved');
  const afterView = await roomView(g, g.judge); privateAbsent(afterView);
  assert.ok(afterView.formalCompanion.registrations.some(matchesRegistration), JSON.stringify(afterView.formalCompanion.registrations));
  assert.ok(!afterView.formalCompanion.requirements.some(matchesPending));
  assert.deepEqual(cache(g), beforeCache);
  const saved = structuredClone(g.room()); await g.runtime.website.drainIngestRoomEvents();
  assert.deepEqual(g.room(), saved); assert.deepEqual(cache(g), beforeCache);
});

for (const animalKey of ['fox', 'peacock']) for (const commitFailure of [false, true])
  test(`real HTTP ${animalKey} ${commitFailure ? 'COMMIT' : 'insert'} failure atomically rolls domain, score, snapshots, chunks and cursor back`, async t => {
    const g = await fixture(t, animalKey); await recruit(g, 6);
    const before = structuredClone(g.room()), beforeCache = cache(g);
    if (commitFailure) g.db.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE opening_guard_parent(id INTEGER PRIMARY KEY);
      CREATE TABLE opening_guard_child(id INTEGER REFERENCES opening_guard_parent DEFERRABLE INITIALLY DEFERRED);
      CREATE TRIGGER reject_opening_cache AFTER INSERT ON ingest_rule_evidence BEGIN INSERT INTO opening_guard_child VALUES(999); END`);
    else g.db.exec(`CREATE TRIGGER reject_opening_cache BEFORE INSERT ON ingest_rule_evidence
      BEGIN SELECT RAISE(ABORT,'forced_opening_cache_failure'); END`);
    await opening(g, 6, { boards: { 1: entities(1, 2, CARD.dragon), 2: entities(2, animalKey === 'fox' ? 7 : 2, CARD.dragon) }, drain: false });
    await assert.rejects(g.runtime.website.drainIngestRoomEvents(), commitFailure ? /FOREIGN KEY/ : /forced_opening_cache_failure/);
    assert.deepEqual(g.room(), before); assert.deepEqual(cache(g), beforeCache);
    g.db.exec('DROP TRIGGER reject_opening_cache'); await g.runtime.website.drainIngestRoomEvents();
    if (animalKey === 'fox') assert.equal(penalties(g).length, 1); else assert.equal(reports(g).length, 1);
  });

test('real HTTP opening evidence and reviews stay private across judge, owner, participant and outsider API/SSE', async t => {
  const g = await fixture(t, 'fox'); await recruit(g, 6);
  const frames = await opening(g, 6, { boards: { 2: entities(2, 7) } });
  assert.match(JSON.stringify(await g.readSnapshot(markers(g).at(-1).value.snapshotId)), /PRIVATE_OPENING_FOX/);
  await invalidate(g, frames, row => row.kind === 'board_snapshot');
  const review = reviews(g).find(row => row.requirement === 'maximum_six_minions'); assert.ok(review?.canKeep);
  const response = await fetch(`${g.websiteOrigin}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'OpeningOutsider#9000', role: 'player' }) });
  assert.equal(response.status, 201); const outsider = await response.json(), readers = [];
  const payload = { reviewId: review.id, digest: review.digest, decision: 'keep', note: '裁判核对私密开战场面' };
  for (const actor of [g.judge, g.actors[0], g.actors[2], outsider]) {
    const view = await roomView(g, actor); privateAbsent(view);
    const next = await sse(t, g, actor); privateAbsent(await next()); readers.push(next);
    if (actor === g.judge) assert.ok(view.current.ingestRuleReviews.some(row => row.id === review.id));
    else { assert.equal(view.current.ingestRuleReviews, undefined); await action(g, actor, 'review_ingest_rule', payload, 403); }
  }
  await action(g, g.judge, 'review_ingest_rule', { ...payload, unknownAuthority: true }, 400);
  await action(g, g.judge, 'review_ingest_rule', payload);
  for (const next of readers) privateAbsent(await next()); assert.equal(penalties(g).length, 1);
});
