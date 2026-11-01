import test from 'node:test';
import assert from 'node:assert/strict';
import { animalHttpFixture } from '../helpers/animal-http-fixture.mjs';
import { decodeRuleSnapshotManifest } from '../../services/ingest/rule-snapshot-storage.mjs';
import { roleForSkill, runtimeSkillEffect } from '../../lib/skills.mjs';

const PRIVATE_CARD = 'PRIVATE_RULE_BOARD_CARD_20261101';
const manifestPath = url => /^\/internal\/v2\/rule-snapshots\/rules-[a-f0-9]{64}\/manifest$/.test(new URL(url).pathname);
const chunkDigest = url => new URL(url).pathname.match(/^\/internal\/v2\/rule-snapshot-chunks\/([a-f0-9]{64})$/)?.[1];
const board = (localPlayerId = 2, opponentPlayerId = 1) => ({ kind: 'board_snapshot', gameRound: 1,
  phase: 'combat', visibility: 'owner_private', evidence: { ownerPlayerId: localPlayerId },
  payload: { trigger: 'combat_setup_complete', quality: 'complete', localPlayerId, opponentPlayerId,
    friendlyBoardComplete: true, opponentBoardComplete: true,
    friendlyBoard: [{ entityId: 91001, cardId: PRIVATE_CARD, cardType: 'MINION', zone: 'PLAY',
      controller: localPlayerId, definitionComplete: true, attack: 2, health: 3 }], opponentBoard: [] } });
const markers = g => g.runtime.ingest.store.readRoomEvents({ limit: 1000 }).filter(row => row.type === 'rule_snapshot');
const cache = g => ({
  cursor: g.db.prepare('SELECT cursor FROM ingest_room_event_consumers').get()?.cursor ?? 0,
  applications: g.db.prepare('SELECT COUNT(*) AS n FROM ingest_room_event_applications').get().n,
  snapshots: g.db.prepare('SELECT COUNT(*) AS n FROM ingest_rule_evidence').get().n,
  chunks: g.db.prepare('SELECT COUNT(*) AS n FROM ingest_rule_evidence_chunks').get().n,
  heads: g.db.prepare('SELECT * FROM ingest_rule_evidence_heads ORDER BY room_id').all(),
});
const head = g => g.db.prepare(`SELECT e.* FROM ingest_rule_evidence_heads h
  JOIN ingest_rule_evidence e ON e.snapshot_id=h.snapshot_id WHERE h.room_id=?`).get(g.roomId);
const cachedSnapshot = (g, snapshotId = head(g).snapshot_id) => decodeRuleSnapshotManifest(
  g.db.prepare('SELECT payload_json FROM ingest_rule_evidence WHERE snapshot_id=?').get(snapshotId).payload_json,
  digest => g.db.prepare('SELECT payload_json FROM ingest_rule_evidence_chunks WHERE digest=?').get(digest)?.payload_json);
const savedChunkDigests = g => new Set(g.db.prepare('SELECT digest FROM ingest_rule_evidence_chunks').all().map(row => row.digest));
const referencedChunks = g => {
  const manifest = JSON.parse(head(g).payload_json);
  return new Set([...manifest.sources.flatMap(source => source.roundChunks), ...manifest.missingChunks, ...manifest.conflictChunks]);
};
function largeSelections(source, gameRound) {
  const localPlayerId = source.i + 1;
  // Schema-bounded synthetic cards exercise transport volume without real
  // game data. Each owner/round remains an independently reusable small chunk.
  return Array.from({ length: 2 }, (_, choice) => ({ kind: 'selection_snapshot', gameRound,
    phase: 'recruit', visibility: 'owner_private', evidence: { ownerPlayerId: localPlayerId },
    payload: { choiceId: `transport-${gameRound}-${source.i}-${choice}`, category: 'discover',
      quality: 'complete', localPlayerId, candidates: Array.from({ length: 128 }, (_, candidate) => {
        const entityId = gameRound * 100000 + source.i * 10000 + choice * 1000 + candidate;
        return { entityId, cardId: `SYNTHETIC_TRANSPORT_${'C'.repeat(210)}`, cardType: 'MINION',
          zone: 'SETASIDE', controller: localPlayerId, definitionComplete: true,
          effects: Array.from({ length: 6 }, (_, effect) => ({ kind: `synthetic_effect_${'E'.repeat(48)}`,
            cardId: `EFFECT_${'F'.repeat(140)}`, entityId: entityId + effect, sourceEntityId: entityId })) };
      }) } }));
}
const evidence = g => (g.room().current.formalExecutionEvidence ?? []).filter(row => row.playerId === g.ids[1] && row.gameRound === 1);
const pangolinRequest = g => g.room().current.skills.find(row => row.status === 'approved' && roleForSkill(g.room(), row) === 15);
const pendingReviews = g => (g.room().current.ingestRuleReviews ?? []).filter(row => row.status === 'pending');
async function roomView(g, token) {
  const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(response.status, 200); return (await response.json()).room;
}
async function action(g, actor, type, payload = {}, status = 200) {
  const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}/actions`, { method: 'POST',
    headers: { authorization: `Bearer ${actor.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ type, ...payload, revision: g.room().revision }) });
  const result = await response.json(); assert.equal(response.status, status, JSON.stringify(result)); return result;
}
async function baseline(t, options = {}) {
  const g = await animalHttpFixture(t, { pangolin: true, gameRound: 1, ...options });
  await g.runtime.website.drainIngestRoomEvents();
  assert.equal(evidence(g).length, 0);
  assert.ok(cache(g).snapshots > 0);
  return g;
}
async function sse(t, g, token) {
  const controller = new AbortController(); t.after(() => controller.abort());
  const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}/events?token=${token}`, { signal: controller.signal });
  assert.equal(response.status, 200);
  const reader = response.body.getReader(), decoder = new TextDecoder(); let buffered = '';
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
function privatePayloadAbsent(value) {
  assert.doesNotMatch(JSON.stringify(value), /PRIVATE_RULE_BOARD_CARD|sourceWatermarks|payload_json|rosterDigest|friendlyBoard|opponentBoard|snapshotId/);
  assert.equal(value.formalCompanion?.actualBattles, undefined);
  assert.equal(value.formalCompanion?.ingest, undefined);
}

test('run-v2 private opening evidence reaches only the separate website cache; opaque events, API and SSE contain no board payload', async t => {
  const g = await baseline(t), next = await sse(t, g, g.judge.token); await next();
  const prior = cache(g), frame = await g.send(g.sources[1], [board()]);
  const marker = markers(g).at(-1), fixed = g.runtime.ingest.store.getRuleSnapshot(marker.value.snapshotId);
  assert.match(JSON.stringify(fixed), /PRIVATE_RULE_BOARD_CARD/);
  assert.deepEqual(Object.keys(marker.value).sort(), ['digest', 'snapshotId']); assert.deepEqual(marker.evidence, []);
  assert.doesNotMatch(JSON.stringify(g.runtime.ingest.store.readRoomEvents({ limit: 1000 })), /PRIVATE_RULE_BOARD_CARD|friendlyBoard|opponentBoard|sourceWatermarks/);
  await g.runtime.website.drainIngestRoomEvents();
  assert.equal(head(g).snapshot_id, marker.value.snapshotId); assert.equal(cache(g).snapshots, prior.snapshots + 1);
  assert.deepEqual(cachedSnapshot(g), fixed);
  assert.equal(evidence(g)[0].verdict, 'violation'); assert.equal(evidence(g)[0].details.observedCount, 1);
  assert.ok(g.room().current.formalExecutionPenalties.some(row => row.playerId === g.ids[1] && row.active && row.delta === -3));
  privatePayloadAbsent(await next());
  for (const token of [g.judge.token, g.actors[1].token, g.actors[7].token]) {
    const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200); privatePayloadAbsent((await response.json()).room);
  }
  const saved = cache(g), originalEvidence = structuredClone(evidence(g));
  const originalPenalties = structuredClone(g.room().current.formalExecutionPenalties);
  await g.restart();
  assert.deepEqual(await g.readSnapshot(marker.value.snapshotId), fixed);
  assert.deepEqual(cachedSnapshot(g, marker.value.snapshotId), fixed);
  await g.request(g.sources[1], frame); await g.runtime.website.drainIngestRoomEvents();
  assert.deepEqual(cache(g), saved); assert.deepEqual(evidence(g), originalEvidence);
  assert.deepEqual(g.room().current.formalExecutionPenalties, originalPenalties);
});

test('eight real source pairs prove both pangolin opening rounds, close execution work and deduct exactly three in the final score', async t => {
  const g = await baseline(t), requestId = pangolinRequest(g).id;
  const receipts = structuredClone(pangolinRequest(g).collaboration), frames = [];
  assert.equal(receipts.completedAt, null, 'actual notification acknowledgements must not fabricate execution completions');
  assert.deepEqual(receipts.completedPlayerIds, []);
  const targets = runtimeSkillEffect(g.room(), pangolinRequest(g)).targetIds;
  assert.deepEqual(new Set(targets), new Set(g.ids.filter((_, i) => i !== 0 && i !== 4)), 'the owner and the immune bear are not targets');
  for (const gameRound of [1, 2]) {
    for (const source of g.sources) {
      const local = source.i + 1, opponent = (source.i ^ 1) + 1;
      const minions = player => gameRound === 1 && player === 2 ? [{ entityId: 91000 + player,
        cardId: PRIVATE_CARD, cardType: 'MINION', zone: 'PLAY', controller: player,
        definitionComplete: true, attack: 2, health: 3 }] : [];
      const opening = board(local, opponent); opening.gameRound = gameRound;
      opening.payload.friendlyBoard = minions(local); opening.payload.opponentBoard = minions(opponent);
      frames.push({ source, body: await g.send(source, [
        ...(gameRound === 2 ? [{ kind: 'round_changed', gameRound, phase: 'recruit', payload: { round: gameRound } }] : []), opening,
      ]) });
    }
    await g.runtime.website.drainIngestRoomEvents();
    const records = g.room().current.formalExecutionEvidence.filter(row => row.requestId === requestId);
    assert.equal(records.length, targets.length * gameRound);
    assert.equal(g.room().formalCompanion.registrations.filter(row => row.key.startsWith('pangolin:')).length, records.length);
    assert.deepEqual(pangolinRequest(g).collaboration, receipts, 'private game facts cannot create participant receipts');
  }
  const records = structuredClone(g.room().current.formalExecutionEvidence.filter(row => row.requestId === requestId));
  assert.equal(records.length, 12);
  const judgeView = await roomView(g, g.judge.token), ownerView = await roomView(g, g.actors[1].token);
  assert.equal(judgeView.formalCompanion.registrations.filter(row => row.key.startsWith('pangolin:')).length, 12);
  assert.equal(ownerView.formalCompanion.registrations.filter(row => row.key.startsWith('pangolin:')).length, 2);
  for (const playerId of targets) assert.deepEqual(records.filter(row => row.playerId === playerId)
    .map(row => [row.gameRound, row.verdict, row.details.observedCount]),
  [[1, playerId === g.ids[1] ? 'violation' : 'satisfied', playerId === g.ids[1] ? 1 : 0], [2, 'satisfied', 0]]);
  assert.equal(pangolinRequest(g).executionStatus, 'violation'); assert.equal(pendingReviews(g).length, 0);
  const penalties = structuredClone(g.room().current.formalExecutionPenalties);
  assert.equal(penalties.filter(row => row.active).length, 1); assert.equal(penalties[0].delta, -3);
  for (const { source, body } of frames) await g.request(source, body);
  await g.runtime.website.drainIngestRoomEvents();
  assert.deepEqual(g.room().current.formalExecutionEvidence.filter(row => row.requestId === requestId), records);
  assert.deepEqual(g.room().current.formalExecutionPenalties, penalties);
  for (const source of g.sources) await g.send(source, [{ kind: 'player_outcome', gameRound: 3, phase: 'complete',
    payload: { playerId: source.i + 1, finalPlacement: source.i + 1, placementStatus: 'final',
      terminalEvidence: 'observed_terminal_outcome', ...(source.i ? { eliminated: true, eliminationRound: 3 } : {}) } }]);
  await g.runtime.website.drainIngestRoomEvents();
  assert.deepEqual(g.room().current.rankings, g.ids);
  g.engine.calculateSkills(g.room());
  const score = g.engine.results(g.room()).find(row => row.playerId === g.ids[1]);
  assert.equal(score.penaltyScore, -3); assert.equal(score.finalScore, score.baseScore + score.skillScore - 3);
  await action(g, g.judge, 'finish_game');
  assert.ok(['postgame', 'settlement'].includes(g.room().phase), 'the real completion gate must accept mechanically proven execution');
  assert.deepEqual(pangolinRequest(g).collaboration, receipts);
});

for (const decision of ['keep', 'withdraw']) test(`real HTTP late owner correction suppresses a penalty and judge ${decision} persists privately across restart and replay`, async t => {
  const g = await baseline(t), source = g.sources[1];
  const outsiderResponse = await fetch(`${g.websiteOrigin}/api/session`, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'RuleOutsider#9000', role: 'player' }) });
  assert.equal(outsiderResponse.status, 201); const outsider = await outsiderResponse.json();
  const originalFrame = await g.send(source, [board()]);
  const old = markers(g).at(-1), immutable = await g.readSnapshot(old.value.snapshotId), boardSeq = source.seq;
  await g.runtime.website.drainIngestRoomEvents();
  assert.equal(evidence(g)[0].verdict, 'violation'); assert.equal(g.room().current.formalExecutionPenalties.filter(row => row.active).length, 1);
  const correction = await g.send(source, [{ kind: 'session_context', phase: 'recruit', gameRound: 1,
    payload: { perspectiveOwner: null, appliesFromSeq: boardSeq, appliesThroughSeq: boardSeq } }]);
  await g.runtime.website.drainIngestRoomEvents();
  assert.equal(evidence(g)[0].verdict, 'conflict'); assert.equal(evidence(g)[0].previousConclusion.verdict, 'violation');
  assert.equal(g.room().current.formalExecutionPenalties.filter(row => row.active).length, 0);
  const review = structuredClone(pendingReviews(g).find(row => row.playerId === g.ids[1])); assert.ok(review?.canKeep);
  const judgeView = await roomView(g, g.judge.token); privatePayloadAbsent(judgeView);
  assert.ok(judgeView.current.ingestRuleReviews.some(row => row.id === review.id && row.canKeep));
  for (const actor of [g.actors[1], g.actors[7], outsider]) {
    const view = await roomView(g, actor.token); privatePayloadAbsent(view); assert.equal(view.current.ingestRuleReviews, undefined);
    const next = await sse(t, g, actor.token), initial = await next();
    privatePayloadAbsent(initial); assert.equal(initial.current.ingestRuleReviews, undefined);
    await action(g, actor, 'review_ingest_rule', { reviewId: review.id, digest: review.digest, decision,
      note: 'Only the real judge can review this evidence' }, 403);
  }
  await g.restart();
  assert.deepEqual(pendingReviews(g).find(row => row.id === review.id), review);
  assert.deepEqual(await g.readSnapshot(old.value.snapshotId), immutable);
  await action(g, g.judge, 'review_ingest_rule', { reviewId: review.id, digest: review.digest, decision,
    note: 'Judge checked the original complete opening and the late ownership correction' });
  assert.equal(pendingReviews(g).length, 0); assert.equal(evidence(g)[0].source, 'judge');
  assert.equal(evidence(g)[0].verdict, decision === 'keep' ? 'violation' : 'withdrawn');
  assert.equal(g.room().current.formalExecutionPenalties.filter(row => row.active).length, decision === 'keep' ? 1 : 0);
  const savedEvidence = structuredClone(evidence(g)), savedPenalties = structuredClone(g.room().current.formalExecutionPenalties);
  const savedReviews = structuredClone(g.room().current.ingestRuleReviews), savedCache = cache(g);
  await g.restart();
  await g.request(source, originalFrame); await g.request(source, correction); await g.runtime.website.drainIngestRoomEvents();
  assert.deepEqual(evidence(g), savedEvidence); assert.deepEqual(g.room().current.formalExecutionPenalties, savedPenalties);
  assert.deepEqual(g.room().current.ingestRuleReviews, savedReviews); assert.deepEqual(cache(g), savedCache);
  assert.deepEqual(await g.readSnapshot(old.value.snapshotId), immutable);
});

for (const commitFailure of [false, true]) test(`real HTTP private snapshot ${commitFailure ? 'COMMIT' : 'insert'} failure rolls room, cursor, applications, payload and head back together`, async t => {
  const g = await baseline(t), beforeRoom = structuredClone(g.room()), beforeCache = cache(g);
  const next = await sse(t, g, g.judge.token); await next(); const pendingSse = next();
  if (commitFailure) g.db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE private_guard_parent(id INTEGER PRIMARY KEY);
    CREATE TABLE private_guard_child(id INTEGER REFERENCES private_guard_parent DEFERRABLE INITIALLY DEFERRED);
    CREATE TRIGGER reject_private_cache AFTER INSERT ON ingest_rule_evidence BEGIN INSERT INTO private_guard_child VALUES(999); END`);
  else g.db.exec(`CREATE TRIGGER reject_private_cache BEFORE INSERT ON ingest_rule_evidence
    BEGIN SELECT RAISE(ABORT,'forced_private_cache_failure'); END`);
  await g.send(g.sources[1], [board()]);
  await assert.rejects(g.runtime.website.drainIngestRoomEvents(), commitFailure ? /FOREIGN KEY/ : /forced_private_cache_failure/);
  assert.deepEqual(g.room(), beforeRoom); assert.deepEqual(cache(g), beforeCache);
  assert.equal(await Promise.race([pendingSse, new Promise(resolve => setTimeout(() => resolve(null), 100))]), null);
  g.db.exec('DROP TRIGGER reject_private_cache');
  await g.runtime.website.drainIngestRoomEvents();
  assert.equal(evidence(g)[0].verdict, 'violation');
  assert.equal(cache(g).snapshots, beforeCache.snapshots + 1); assert.ok(cache(g).cursor > beforeCache.cursor);
  privatePayloadAbsent(await pendingSse);
});

test('an unavailable fixed-id manifest GET fails before website mutation and the next HTTP drain retries that exact notification', async t => {
  let blocked = false, denied = 0;
  const g = await baseline(t, { ingestFetch: async (url, options) => {
    if (blocked && manifestPath(url)) { denied++; return new Response('', { status: 503 }); }
    return fetch(url, options);
  } });
  const before = cache(g), beforeRoom = structuredClone(g.room()); blocked = true;
  await g.send(g.sources[1], [board()]); const marker = markers(g).at(-1);
  await assert.rejects(g.runtime.website.drainIngestRoomEvents(), /ingest_rule_snapshot_503/);
  assert.ok(denied > 0); assert.deepEqual(cache(g), before); assert.deepEqual(g.room(), beforeRoom);
  blocked = false; await g.runtime.website.drainIngestRoomEvents();
  assert.equal(head(g).snapshot_id, marker.value.snapshotId); assert.equal(evidence(g)[0].verdict, 'violation');
});

test('real HTTP transports more than sixteen MiB in reusable chunks; missing-chunk and SQL failures leave no partial state', { timeout: 60_000 }, async t => {
  let blockChunks = false;
  const reads = [];
  const g = await baseline(t, { ingestFetch: async (url, options) => {
    const path = new URL(url).pathname, digest = chunkDigest(url);
    if (blockChunks && digest) {
      reads.push({ path, digest, status: 503 }); return new Response('', { status: 503 });
    }
    const response = await fetch(url, options);
    if (path.startsWith('/internal/v2/rule-')) reads.push({ path, digest, status: response.status,
      bytes: Number(response.headers.get('content-length')) });
    return response;
  } });
  const downloadedOnlyMissing = (offset, known) => {
    const expected = [...referencedChunks(g)].filter(digest => !known.has(digest)).sort();
    const downloaded = reads.slice(offset).filter(row => row.digest).map(row => row.digest).sort();
    assert.ok(expected.length > 0); assert.deepEqual(downloaded, expected, 'each missing chunk is fetched once; cached chunks are never downloaded');
    for (const row of reads.slice(offset)) {
      assert.equal(row.status, 200); assert.ok(row.bytes > 0 && row.bytes < 16 * 1024 * 1024);
      assert.ok(row.digest || manifestPath(`${g.ingestOrigin}${row.path}`), 'website cache must never fetch the complete snapshot endpoint');
    }
  };
  for (let gameRound = 1; gameRound <= 5; gameRound++) {
    const known = savedChunkDigests(g), offset = reads.length;
    for (const source of g.sources) {
      const frame = await g.send(source, [{ kind: 'round_changed', gameRound, phase: 'recruit', payload: { round: gameRound } },
        ...largeSelections(source, gameRound)]);
      assert.ok(Buffer.byteLength(JSON.stringify(frame)) < 512 * 1024, 'every real authenticated input frame stays below 512 KiB');
    }
    await g.runtime.website.drainIngestRoomEvents(); downloadedOnlyMissing(offset, known);
  }
  const oldId = head(g).snapshot_id, immutable = await g.readSnapshot(oldId), bytes = Buffer.byteLength(JSON.stringify(immutable));
  assert.ok(bytes > 16 * 1024 * 1024, `complete snapshot must exceed the former limit, got ${bytes}`);
  assert.deepEqual(cachedSnapshot(g, oldId), immutable);
  t.diagnostic(`Complete synthetic snapshot: ${bytes} bytes across ${referencedChunks(g).size} bounded chunks`);
  const beforeCache = cache(g), beforeRoom = structuredClone(g.room()), known = savedChunkDigests(g);
  blockChunks = true;
  await g.send(g.sources[0], [{ kind: 'round_changed', gameRound: 6, phase: 'recruit', payload: { round: 6 } }]);
  const marker = markers(g).at(-1), deniedFrom = reads.length;
  await assert.rejects(g.runtime.website.drainIngestRoomEvents(), /ingest_rule_snapshot_503/);
  assert.ok(reads.slice(deniedFrom).some(row => row.digest && row.status === 503));
  assert.deepEqual(cache(g), beforeCache); assert.deepEqual(g.room(), beforeRoom);
  blockChunks = false; const retryFrom = reads.length;
  await g.runtime.website.drainIngestRoomEvents(); downloadedOnlyMissing(retryFrom, known);
  assert.equal(head(g).snapshot_id, marker.value.snapshotId); assert.notEqual(head(g).snapshot_id, oldId);
  assert.deepEqual(cachedSnapshot(g, oldId), immutable); assert.deepEqual(await g.readSnapshot(oldId), immutable);
  const beforeFailure = cache(g), roomBeforeFailure = structuredClone(g.room());
  g.db.exec(`CREATE TRIGGER reject_large_private_cache BEFORE INSERT ON ingest_rule_evidence
    BEGIN SELECT RAISE(ABORT,'forced_large_private_cache_failure'); END`);
  await g.send(g.sources[1], [{ kind: 'round_changed', gameRound: 6, phase: 'recruit', payload: { round: 6 } }]);
  await assert.rejects(g.runtime.website.drainIngestRoomEvents(), /forced_large_private_cache_failure/);
  assert.deepEqual(cache(g), beforeFailure, 'newly fetched chunks must roll back with the failed private snapshot insert');
  assert.deepEqual(g.room(), roomBeforeFailure);
  g.db.exec('DROP TRIGGER reject_large_private_cache'); await g.runtime.website.drainIngestRoomEvents();
  const saved = cache(g); await g.restart();
  assert.deepEqual(cache(g), saved); assert.deepEqual(cachedSnapshot(g, oldId), immutable);
  assert.deepEqual(await g.readSnapshot(oldId), immutable);
});

test('one HTTP batch applies only its final corrected snapshot and never transiently penalizes superseded private facts', async t => {
  const g = await baseline(t), before = cache(g), source = g.sources[1];
  await g.send(source, [board()]); const old = markers(g).at(-1), immutable = g.runtime.ingest.store.getRuleSnapshot(old.value.snapshotId);
  const boardSeq = source.seq;
  await g.send(source, [{ kind: 'session_context', phase: 'recruit', gameRound: 1,
    payload: { perspectiveOwner: null, appliesFromSeq: boardSeq, appliesThroughSeq: boardSeq } }]);
  const corrected = markers(g).at(-1); assert.notEqual(corrected.value.snapshotId, old.value.snapshotId);
  await g.runtime.website.drainIngestRoomEvents();
  assert.equal(head(g).snapshot_id, corrected.value.snapshotId); assert.equal(cache(g).snapshots, before.snapshots + 1);
  assert.equal(evidence(g).length, 0); assert.equal((g.room().current.formalExecutionPenalties ?? []).filter(row => row.active).length, 0);
  assert.equal(g.db.prepare('SELECT snapshot_id FROM ingest_rule_evidence WHERE snapshot_id=?').get(old.value.snapshotId), undefined);
  assert.deepEqual(await g.readSnapshot(old.value.snapshotId), immutable);
});

for (const change of ['identity', 'attempt']) test(`scope is rechecked inside the website transaction after a slow fixed-id manifest GET and a concurrent ${change} change`, async t => {
  let pause = false, entered, release;
  const waiting = new Promise(resolve => { entered = resolve; }), unlocked = new Promise(resolve => { release = resolve; });
  t.after(() => release());
  const g = await baseline(t, { ingestFetch: async (url, options) => {
    if (pause && manifestPath(url)) { entered(); await unlocked; }
    return fetch(url, options);
  } });
  const before = cache(g); await g.send(g.sources[1], [board()]); pause = true;
  const drain = g.runtime.website.drainIngestRoomEvents(); await waiting;
  if (change === 'identity') {
    const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}/actions`, { method: 'POST',
      headers: { authorization: `Bearer ${g.judge.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'rename', playerId: g.ids[1], name: 'ChangedIdentity#9000', revision: g.room().revision }) });
    assert.equal(response.status, 200, await response.text());
  } else {
    // The independently queued room lifecycle may replace an attempt while
    // the remote read waits. Use the real restart action through HTTP.
    const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}/actions`, { method: 'POST',
      headers: { authorization: `Bearer ${g.judge.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'restart_beta_game', revision: g.room().revision }) });
    assert.equal(response.status, 200, await response.text());
  }
  release(); await drain;
  assert.equal(evidence(g).length, 0); assert.equal(cache(g).snapshots, before.snapshots);
  assert.equal(g.room().current.formalExecutionPenalties?.some(row => row.active) ?? false, false);
});
