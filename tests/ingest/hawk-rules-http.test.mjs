import test from 'node:test';
import assert from 'node:assert/strict';
import { hawkHttpFixture as fixture, sendHawkPicks, hawkPenalties, hawkRecords, finishHawk, invalidateHawkFrames } from '../helpers/hawk-http-fixture.mjs';
import { cache, finalOutcomes, prepare, confirm } from '../helpers/settlement-http-fixture.mjs';
import { runtimeSkillEffect } from '../../lib/skills.mjs';
import { hawkExecutionSatisfied } from '../../lib/ingest-hawk-ledger.mjs';

for (const count of [0, 1, 2, 3]) test(`H02 real eight-source HTTP ${count} active gifts closes once and archives the actual score`, async t => {
  const g = await fixture(t);
  assert.deepEqual(runtimeSkillEffect(g.room(), g.hawkUse()).targetIds, [g.ids[g.target]]);
  await g.through(3);
  if (count) await sendHawkPicks(g, 3, Array.from({ length: count }, (_, index) => ({ choiceId: index + 1 })));
  assert.equal(hawkPenalties(g).length, count > 2 ? 1 : 0);
  assert.equal(hawkExecutionSatisfied(g.room(), g.hawkUse()), false);
  const id = g.hawkUse().id, history = await finishHawk(g);
  const actual = history.results.find(item => item.playerId === g.ids[g.target]);
  assert.deepEqual([actual.baseScore, actual.skillScore, actual.penaltyScore, actual.finalScore], [5, 0, count > 2 ? -3 : 0, count > 2 ? 2 : 5]);
  assert.equal(history.skills.filter(item => item.id === id).length, 1);
  assert.equal(history.formalExecutionEvidence.filter(item => item.requestId === id).length, 1);
  assert.equal(history.formalExecutionEvidence.find(item => item.requestId === id).details.windowClosed, true);
  assert.equal(history.skills.find(item => item.id === id).collaboration.completedAt, null);
});

for (const mode of ['parrot', 'god', 'god-parrot']) test(`H05 real eight-source ${mode} hawk has its own activation, actual range and archived -3`, async t => {
  const g = await fixture(t, { mode });
  const fromRound = mode.startsWith('god') ? 9 : 1;
  if (mode.startsWith('god')) {
    await sendHawkPicks(g, 8, [{ choiceId: 101 }, { choiceId: 102 }, { choiceId: 103 }]);
    assert.equal(hawkPenalties(g).length, 0, 'first-game God restriction cannot count round eight');
  }
  await g.through(fromRound);
  await sendHawkPicks(g, fromRound, [{ choiceId: 1 }, { choiceId: 2 }, { choiceId: 3 }]);
  assert.equal(hawkPenalties(g).length, 1); assert.equal(hawkRecords(g)[0].details.effectFromRound, fromRound);
  await g.through(fromRound + 1);
  const frames = await sendHawkPicks(g, fromRound + 1, [{ choiceId: 4 }]);
  await g.replay(frames); await g.restart(); await g.drain();
  assert.equal(hawkPenalties(g).length, 1); assert.equal(g.hawkReviews().length, 0);
  const history = await finishHawk(g), use = g.hawkUse();
  assert.equal(history.skills.find(row => row.id === use.id).actorType === 'god', mode.startsWith('god'));
  assert.equal(history.results.find(row => row.playerId === g.ids[g.target]).penaltyScore, -3);
  assert.equal(history.formalExecutionEvidence.filter(row => row.requestId === use.id).length, 1);
  for (const copy of history.skills.filter(row => row.kind === 'copy')) assert.equal(history.formalExecutionEvidence.some(row => row.requestId === copy.id), false);
});

test('H04 actual HTTP initial armor correction removes restriction and penalty immediately, then notifies new recipients without old receipts', async t => {
  const g = await fixture(t); await sendHawkPicks(g, 1, [{ choiceId: 1 }, { choiceId: 2 }, { choiceId: 3 }]);
  await g.acknowledge(); assert.equal(hawkPenalties(g).length, 1);
  await invalidateHawkFrames(g, g.armorFrames);
  assert.deepEqual(runtimeSkillEffect(g.room(), g.hawkUse()).targetIds, []); assert.equal(hawkPenalties(g).length, 0);
  const newArmor = [...g.armor]; newArmor[g.target] = 0; newArmor[4] = 20;
  await g.playRound(1, { armor: newArmor });
  const armorReview = g.hawkReviews('armor')[0]; assert.ok(armorReview);
  await g.reviewHawk(armorReview, 'use_current');
  assert.deepEqual(runtimeSkillEffect(g.room(), g.hawkUse()).targetIds, [g.ids[4]]);
  assert.deepEqual(g.hawkUse().collaboration.acknowledgedPlayerIds, []); assert.equal(g.hawkUse().collaboration.completedAt, null);
  for (const row of g.hawkReviews('execution')) await g.reviewHawk(row, 'withdraw');
  const history = await finishHawk(g);
  assert.equal(history.formalExecutionPenalties.some(row => row.active), false);
  assert.equal(history.results.find(row => row.playerId === g.ids[g.target]).penaltyScore, 0);
});

test('H04 actual choice correction suspends old penalty, current-digest judge takeover survives replay and restart', async t => {
  const g = await fixture(t); await sendHawkPicks(g, 1, [{ choiceId: 1 }, { choiceId: 2 }, { choiceId: 3 }]);
  await sendHawkPicks(g, 1, [{ choiceId: 3, value: { origin: { kind: 'trinket' } } }]);
  assert.equal(hawkPenalties(g).length, 0); const earlier = structuredClone(g.hawkReviews('execution')[0]);
  await g.through(12); await finalOutcomes(g); const row = g.hawkReviews('execution')[0];
  assert.notEqual(row.digest, earlier.digest);
  await g.reviewHawk(earlier, 'use_current', 409);
  await g.reviewHawk(row, 'use_current', 400, g.judge, { selected: ['injected'] });
  await g.reviewHawk(row, 'use_current'); assert.equal(hawkPenalties(g).length, 0);
  await g.restart(); await sendHawkPicks(g, 12, [{ choiceId: 3 }]);
  assert.equal(hawkPenalties(g).length, 0);
  await g.acknowledge(); await prepare(g); const history = await confirm(g);
  const record = history.formalExecutionEvidence.find(item => item.requestId === g.hawkUse().id);
  assert.equal(record.source, 'judge'); assert.equal(record.verdict, 'satisfied');
  assert.equal(history.results.find(item => item.playerId === g.ids[g.target]).penaltyScore, 0);
});

for (const commitFailure of [false, true]) test(`X01 Hawk real ${commitFailure ? 'COMMIT' : 'INSERT'} failure rolls facts, penalty, cache and cursor back before retry`, async t => {
  const g = await fixture(t), before = structuredClone(g.room()), beforeCache = cache(g);
  if (commitFailure) g.db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE hawk_guard_parent(id INTEGER PRIMARY KEY);
    CREATE TABLE hawk_guard_child(id INTEGER REFERENCES hawk_guard_parent DEFERRABLE INITIALLY DEFERRED);
    CREATE TRIGGER reject_hawk_cache AFTER INSERT ON ingest_rule_evidence BEGIN INSERT INTO hawk_guard_child VALUES(999); END`);
  else g.db.exec(`CREATE TRIGGER reject_hawk_cache BEFORE INSERT ON ingest_rule_evidence
    BEGIN SELECT RAISE(ABORT,'forced_hawk_cache_failure'); END`);
  await sendHawkPicks(g, 1, [{ choiceId: 1 }, { choiceId: 2 }, { choiceId: 3 }], { drain: false });
  await assert.rejects(g.drain(), commitFailure ? /FOREIGN KEY/ : /forced_hawk_cache_failure/);
  assert.deepEqual(g.room(), before); assert.deepEqual(cache(g), beforeCache);
  g.db.exec('DROP TRIGGER reject_hawk_cache'); await g.drain(); assert.equal(hawkPenalties(g).length, 1);
  const history = await finishHawk(g); assert.equal(history.results.find(item => item.playerId === g.ids[g.target]).penaltyScore, -3);
});

test('H05 real reflected Hawk penalizes the actual subject without fabricating completion benefits', async t => {
  const g = await fixture(t, { roles: ['苍鹰', '臭鼬', '小猫', '兔子', '狐狸', '狮子', '猫头鹰', '蝮蛇'],
    declarations: ids => [{ index: 1, payload: { targetId: ids[3] } }] });
  assert.deepEqual(runtimeSkillEffect(g.room(), g.hawkUse()).targetIds, [g.ids[0]]);
  await sendHawkPicks(g, 1, [{ choiceId: 1, owner: 0 }, { choiceId: 2, owner: 0 }, { choiceId: 3, owner: 0 }]);
  assert.equal(hawkPenalties(g)[0].playerId, g.ids[0]);
  const history = await finishHawk(g);
  assert.equal(history.results.find(item => item.playerId === g.ids[0]).penaltyScore, -3);
  assert.equal(history.results.find(item => item.playerId === g.ids[1]).skillScore, 0);
});

test('H05 real reflected Hawk grants the existing non-score half point only after actual restriction closure', async t => {
  const g = await fixture(t, { roles: ['苍鹰', '臭鼬', '小猫', '兔子', '狐狸', '狮子', '猫头鹰', '蝮蛇'],
    declarations: ids => [{ index: 1, payload: { targetId: ids[3] } }] });
  assert.equal(g.hawkUse().executionConfirmed, false);
  const history = await finishHawk(g);
  assert.equal(history.results.find(item => item.playerId === g.ids[1]).skillScore, 0.5);
  assert.equal(history.skills.find(item => item.id === g.hawkUse().id).collaboration.completedAt, null);
});

test('H03 offered, partial and unknown active choices stay pending until genuine source-local correction closes the window', async t => {
  const g = await fixture(t);
  await sendHawkPicks(g, 1, [
    { choiceId: 1, kind: 'selection_snapshot', value: { quality: 'disclosed_candidates' } },
    { choiceId: 2, value: { quality: 'chosen_packet_partial' } },
    { choiceId: 3, value: { origin: { kind: 'unknown' } } },
  ]);
  await g.through(12); await finalOutcomes(g);
  assert.equal(hawkPenalties(g).length, 0); assert.equal(hawkExecutionSatisfied(g.room(), g.hawkUse()), false);
  await g.action(g.judge, 'finish_game', {}, 409);
  await sendHawkPicks(g, 12, [1, 2, 3].map(choiceId => ({ choiceId, value: { origin: { kind: 'trinket' } } })));
  assert.equal(hawkPenalties(g).length, 0); assert.equal(hawkExecutionSatisfied(g.room(), g.hawkUse()), true);
  await g.acknowledge(); await prepare(g); const history = await confirm(g);
  assert.equal(history.results.find(item => item.playerId === g.ids[g.target]).penaltyScore, 0);
});

test('X02 four real API/SSE viewers never receive Hawk snapshots, private chosen values or source dependencies', async t => {
  const g = await fixture(t);
  await sendHawkPicks(g, 1, [{ choiceId: 1 }, { choiceId: 2 }, { choiceId: 3 }]);
  const outsiderResponse = await fetch(`${g.websiteOrigin}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'HawkTrueOutsider#2026', role: 'judge' }) });
  assert.equal(outsiderResponse.status, 201); const outsider = await outsiderResponse.json();
  const safe = view => {
    assert.equal(view.current.ingestHawkLedger, undefined);
    assert.doesNotMatch(JSON.stringify(view), /PRIVATE_HAWK_SELECTED_|"(?:sourceWatermarks|sourceContext|privateObservations|privateCandidates)":/);
    for (const skill of view.current.skills) assert.equal(Object.keys(skill).some(key => key.startsWith('ingestHawk')), false);
  };
  for (const actor of [g.judge, g.actors[g.owner], g.actors[1], outsider]) {
    const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}`, { headers: { authorization: `Bearer ${actor.token}` } });
    assert.equal(response.status, 200); safe((await response.json()).room);
    const controller = new AbortController();
    try {
      const stream = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}/events?token=${actor.token}`, { signal: controller.signal });
      assert.equal(stream.status, 200); const reader = stream.body.getReader(), decoder = new TextDecoder(); let buffered = '';
      while (!buffered.includes('\n\n')) { const part = await reader.read(); assert.equal(part.done, false); buffered += decoder.decode(part.value, { stream: true }); }
      const data = buffered.split('\n').find(line => line.startsWith('data: ')); assert.ok(data); safe(JSON.parse(data.slice(6)).room);
      await reader.cancel();
    } finally { controller.abort(); }
  }
  await g.reviewHawk({ id: 'forged-hawk-review', digest: 'a'.repeat(64) }, 'keep', 403, outsider);
});
