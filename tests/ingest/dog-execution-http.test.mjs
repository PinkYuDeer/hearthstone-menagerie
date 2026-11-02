import test from 'node:test';
import assert from 'node:assert/strict';
import { dogHttpFixture } from '../helpers/dog-http-fixture.mjs';
import { cache } from '../helpers/settlement-http-fixture.mjs';
import { combatView, combatSse } from '../helpers/combat-http-fixture.mjs';

const ledger = g => structuredClone(g.room().current.ingestCombatLedger);
const cursor = g => g.db.prepare('SELECT cursor FROM ingest_room_event_consumers').get().cursor;
const pending = g => g.reviews().filter(row => row.recordType === 'battle');
const positive = async t => {
  const g = await dogHttpFixture(t); await g.playDogRound(1, { positive: true }); await g.terminal({ round: 1 });
  assert.equal(g.effectiveReports().length, 1); assert.equal(g.liveScore(0).skillScore, 1); return g;
};
const unknown = g => g.correctDog(1, { protectionPatch: payload => { payload.players[g.owner].immune = null; } });
const trueProtection = g => g.correctDog(1, { protectionPatch: payload => { payload.players[g.owner].immune = false; } });
const fields = g => ({ skillRequestId: g.dogUse().id, gameRound: 1, opponentId: g.ids[1],
  killable: true, survived: true, hasIceBlock: false });

test('D-X01 real split reverse eight-source replay and two service restarts preserve one dog ID and SQLite history', async t => {
  const g = await dogHttpFixture(t);
  const frames = await g.playDogRound(1, { positive: true, reverse: true, split: true }); await g.terminal({ round: 1 });
  const ids = g.effectiveReports().map(row => row.id), before = ledger(g), beforeCache = cache(g);
  assert.equal(ids.length, 1); await g.replay(frames);
  assert.deepEqual(ledger(g), before); assert.deepEqual(cache(g), beforeCache);
  for (let restart = 0; restart < 2; restart++) {
    await g.restart(); await g.replay(frames);
    assert.deepEqual(g.effectiveReports().map(row => row.id), ids);
    assert.deepEqual(ledger(g), before); assert.deepEqual(cache(g), beforeCache);
  }
  const history = await g.finalize({ expected: { 0: 1 } });
  await g.restart(); assert.deepEqual(g.room().rounds[0], history);
});

for (const failure of ['insert', 'commit']) test(`D-X02 ${failure} failure atomically rolls back dog report, proof, cache and cursor`, async t => {
  const g = await dogHttpFixture(t); const room = structuredClone(g.room()), beforeCache = cache(g);
  if (failure === 'insert') g.db.exec("CREATE TRIGGER dog_http_fail BEFORE INSERT ON ingest_room_event_applications BEGIN SELECT RAISE(ABORT,'dog application failure'); END");
  else g.db.exec('CREATE TABLE dog_http_parent(id INTEGER PRIMARY KEY); CREATE TABLE dog_http_child(id INTEGER REFERENCES dog_http_parent(id) DEFERRABLE INITIALLY DEFERRED); CREATE TRIGGER dog_http_fail AFTER INSERT ON ingest_room_event_applications BEGIN INSERT INTO dog_http_child VALUES(1); END');
  const frames = await g.playDogRound(1, { positive: true, drain: false }); await g.terminal({ round: 1, drain: false });
  await assert.rejects(g.drain(), failure === 'insert' ? /dog application failure/ : /FOREIGN KEY/);
  assert.deepEqual(g.room(), room); assert.deepEqual(cache(g), beforeCache);
  g.db.exec('DROP TRIGGER dog_http_fail'); await g.drain(); assert.equal(g.effectiveReports().length, 1);
  const committed = ledger(g), committedCache = cache(g); await g.restart(); await g.replay(frames);
  assert.deepEqual(ledger(g), committed); assert.deepEqual(cache(g), committedCache);
  await g.finalize({ expected: { 0: 1 } });
});

test('D-X03 idle invalid signature withdraws dog +1 without cursor drift, signed repair requires current digest and real review', async t => {
  const g = await positive(t); const oldId = g.effectiveReports()[0].id, beforeCursor = cursor(g);
  await g.publishCatalog({ invalid: true });
  assert.equal(cursor(g), beforeCursor); assert.equal(g.liveScore(0).skillScore, 0); assert.equal(g.effectiveReports().length, 0);
  assert.equal(g.reports().find(row => row.id === oldId).ingestCombat.state, 'suspended');
  const oldReview = structuredClone(pending(g)[0]); assert(oldReview); assert.equal(oldReview.canUseCurrent, false);
  await g.publishCatalog({ revision: 2 });
  assert.equal(cursor(g), beforeCursor); const current = pending(g)[0]; assert(current?.canUseCurrent);
  assert.notEqual(current.evidenceDigest, oldReview.evidenceDigest);
  const before = structuredClone(g.room()); await g.review(oldReview, 'use_current', g.judge, 409); assert.deepEqual(g.room(), before);
  await g.review(current, 'use_current', g.actors[0], 403); assert.deepEqual(g.room(), before);
  await g.review(current, 'use_current'); assert.equal(g.liveScore(0).skillScore, 1);
  assert.equal(g.effectiveReports()[0].ingestCombat.authority, 'human');
  await g.finalize({ expected: { 0: 1 } });
});

test('D-X04 signed catalog revision rollback never silently retains the prior dog +1', async t => {
  const g = await positive(t); await g.publishCatalog({ revision: 2 });
  const current = pending(g)[0]; assert(current?.canUseCurrent); await g.review(current, 'use_current');
  // A separate fresh room tests automatic authority, since an explicit adopted
  // human report intentionally survives future catalog changes.
  const h = await positive(t); await h.publishCatalog({ revision: 3 });
  assert.equal(h.effectiveReports().length, 0); assert(pending(h)[0]?.canUseCurrent);
  await h.publishCatalog({ revision: 2 });
  assert.equal(h.effectiveReports().length, 0); assert.equal(h.liveScore(0).skillScore, 0);
  assert.equal(pending(h)[0]?.canUseCurrent, false);
});

test('D-X05 an exact same-value judge dog action takes ownership without creating a second report', async t => {
  const g = await positive(t); const report = g.effectiveReports()[0];
  await g.action(g.judge, 'record_skill_battle', fields(g));
  assert.equal(g.reports().length, 1); assert.equal(g.effectiveReports()[0].id, report.id);
  assert.equal(g.effectiveReports()[0].ingestCombat.authority, 'human');
  await unknown(g); await g.restart(); await unknown(g);
  assert.equal(g.liveScore(0).skillScore, 1); assert.equal(pending(g).length, 0);
});

test('D-X06 different-opponent or invalid dog fields cannot claim an existing automatic report', async t => {
  const g = await positive(t), report = g.effectiveReports()[0];
  await g.action(g.judge, 'record_skill_battle', { ...fields(g), opponentId: g.ids[2] }, 409);
  await g.action(g.judge, 'record_skill_battle', { ...fields(g), survived: false }, 400);
  await g.action(g.judge, 'record_skill_battle', { ...fields(g), hasIceBlock: true }, 400);
  assert.equal(g.effectiveReports()[0].id, report.id); assert.equal(report.ingestCombat.authority, 'ingest_auto');
  await unknown(g); assert.equal(g.liveScore(0).skillScore, 0);
});

test('D-X07 explicit judge removal remains a dog tombstone through restored observations, frame replay and restart', async t => {
  const g = await positive(t), frames = [...g.combatFrames], report = g.effectiveReports()[0];
  await g.action(g.judge, 'remove_skill_battle', { reportId: report.id });
  await unknown(g); await trueProtection(g); await g.replay(frames); await g.restart(); await trueProtection(g);
  assert.equal(g.liveScore(0).skillScore, 0); assert.equal(g.effectiveReports().length, 0);
  assert.equal(g.reports().filter(row => row.status === 'approved').length, 0); assert.equal(pending(g).length, 0);
});

test('D-X08 an unapproved player dog claim is retained but never controls automatic evidence', async t => {
  const g = await dogHttpFixture(t); await g.action(g.actors[0], 'record_skill_battle', fields(g));
  const claim = g.reports()[0]; assert.equal(claim.status, 'pending');
  await g.playDogRound(1, { positive: true }); await g.terminal({ round: 1 });
  assert.equal(g.effectiveReports().length, 1); assert.equal(g.effectiveReports()[0].ingestCombat.authority, 'ingest_auto');
  assert.equal(g.reports().find(row => row.id === claim.id).status, 'superseded');
  await unknown(g); assert.equal(g.effectiveReports().length, 0); assert.equal(g.liveScore(0).skillScore, 0);
  assert.equal(g.reports().find(row => row.id === claim.id).status, 'superseded');
});

test('D-X09 judge, dog owner, other and spectator API/SSE reveal no private board, protection or catalog proof', async t => {
  const g = await positive(t); await unknown(g);
  const response = await fetch(`${g.websiteOrigin}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'DogSpectator#9100', role: 'player' }) });
  assert.equal(response.status, 201); const spectator = await response.json();
  for (const [index, actor] of [g.judge, g.actors[0], g.actors[2], spectator].entries())
    for (const view of [await combatView(g, actor), await combatSse(t, g, actor)]) {
      const serialized = JSON.stringify(view);
      assert.doesNotMatch(serialized, /"(?:ingestCombatLedger|privateDependencies|retainedPlan|currentPlan|appliedPlan|sourceWatermarks|sourceContext|evidenceRefs|scopeKey|ingestCombat|catalogDependencies|protectionSummary|opponentBoard|friendlyBoard)"/);
      assert.doesNotMatch(serialized, /DOG_T7|settlement-capture-/);
      if (index > 0) assert.doesNotMatch(serialized, /"ingestCombatReviews"/);
    }
});

test('D-X10 idle first signed catalog publication creates one dog report without a new upload or cursor drift', async t => {
  const g = await dogHttpFixture(t); await g.publishCatalog({ invalid: true });
  await g.playDogRound(1, { positive: true }); await g.terminal({ round: 1 });
  assert.equal(g.effectiveReports().length, 0); const beforeCursor = cursor(g), sourceSequences = g.sources.map(row => row.seq);
  await g.publishCatalog({ revision: 1 });
  assert.equal(cursor(g), beforeCursor); assert.deepEqual(g.sources.map(row => row.seq), sourceSequences);
  assert.equal(g.effectiveReports().length, 1); assert.equal(g.effectiveReports()[0].ingestCombat.authority, 'ingest_auto');
  assert.equal(pending(g).length, 0); await g.finalize({ expected: { 0: 1 } });
});

test('D-X11 two different missing protection observations invalidate the older review digest', async t => {
  const g = await positive(t); await unknown(g); const oldReview = structuredClone(pending(g)[0]); assert(oldReview);
  await g.correctDog(1, { protectionPatch: payload => { payload.players[0].immune = null; payload.players[0].armor = 1; } });
  const current = pending(g)[0]; assert(current); assert.notEqual(current.evidenceDigest, oldReview.evidenceDigest);
  assert.equal(g.liveScore(0).skillScore, 0); const before = structuredClone(g.room());
  await g.review(oldReview, 'keep', g.judge, 409); assert.deepEqual(g.room(), before);
});

test('D-X12 an independent opposite full board correction suspends score until a judge reviews the current board proof', async t => {
  const g = await positive(t);
  await g.correctDog(1, { sources: [g.sources[1]], boardPatch: payload => { payload.friendlyBoard[0].cardId = 'DOG_T6'; } });
  assert.equal(g.liveScore(0).skillScore, 0); assert.equal(g.effectiveReports().length, 0);
  const assessment = g.room().current.ingestCombatLedger.proof.dog.rounds.find(row => row.playerId === g.ids[0] && row.gameRound === 1);
  assert.equal(assessment.classification, 'conflict'); assert(assessment.conflicts.includes('dog_opponent_board_conflict'));
  assert.equal(pending(g)[0]?.canUseCurrent, false);
  await g.correctDog(1, { sources: [g.sources[1]], boardPatch: payload => { payload.friendlyBoard[0].cardId = 'DOG_T7'; } });
  const review = pending(g)[0]; assert(review?.canUseCurrent); await g.review(review, 'use_current');
  assert.equal(g.liveScore(0).skillScore, 1); await g.finalize({ expected: { 0: 1 } });
});

test('D-X13 an idle signature failure refreshes real settlement preview immediately and blocks confirmation', async t => {
  const g = await positive(t); await g.finalize({ expected: { 0: 1 }, confirm: false });
  assert.equal(g.room().phase, 'settlement'); assert.equal(g.score(0).skillScore, 1);
  await g.publishCatalog({ invalid: true });
  assert.equal(g.liveScore(0).skillScore, 0); assert.deepEqual(g.room().current.skillResults, [], 'pending proof clears stale settlement preview');
  await g.action(g.judge, 'confirm_settlement', {}, 409); assert.equal(g.room().rounds.length, 0);
  await g.publishCatalog({ revision: 2 }); const review = pending(g)[0]; assert(review?.canUseCurrent);
  await g.review(review, 'use_current'); assert.equal(g.score(0).skillScore, 1);
  await g.finalize({ expected: { 0: 1 } });
});
