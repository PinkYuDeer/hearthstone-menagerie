import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { settlementHttpFixture, finalOutcomes, prepare, confirm } from './helpers/settlement-http-fixture.mjs';

const operationId = () => randomUUID();
const claim = (g, extra = {}) => ({ type: 'health_loss', subjectId: g.ids[0], targetId: g.ids[1],
  gameRound: 8, value: 7, occurrence: 1, note: '原始实际扣血七点', ...extra });
const facts = g => g.room().current.settlementFacts ?? [];
const submit = (g, fact, actor = g.actors[0], id = operationId(), expected = 200) =>
  g.action(actor, 'submit_settlement_fact', { fact, operationId: id }, expected);
const change = (g, kind, row, payload = {}, actor = g.actors[0], expected = 200) =>
  g.action(actor, `${kind}_settlement_fact`, { factId: row.id, version: row.version, operationId: operationId(), ...payload }, expected);
async function view(g, actor) {
  const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}`, {
    headers: actor ? { authorization: `Bearer ${actor.token}` } : {},
  });
  assert.equal(response.status, 200);
  return (await response.json()).room;
}
async function outsider(g) {
  const response = await fetch(g.websiteOrigin + '/api/session', { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'FactsOutside#9650', role: 'player' }) });
  assert.equal(response.status, 201); return response.json();
}
async function postgame(g) {
  await finalOutcomes(g); await g.action(g.judge, 'finish_game');
  if (g.room().phase === 'settlement') await g.action(g.judge, 'back_to_results');
  assert.equal(g.room().phase, 'postgame');
}
const domain = g => structuredClone(Object.fromEntries(['skills', 'skillResults', 'skillTrace', 'combatEvents',
  'combatReports', 'battleReports', 'damageReports', 'adjustments'].map(key => [key, g.room().current[key]])));

test('real HTTP: structured facts validate input, identity, private drafts and operation idempotence', async t => {
  const g = await settlementHttpFixture(t, { roles: Array(8).fill('elephant') });
  const external = await outsider(g);
  await submit(g, claim(g), g.actors[0], operationId(), 409);
  await postgame(g);
  const before = domain(g), id = operationId(), input = claim(g), submittedRevision = g.room().revision;
  await submit(g, input, g.actors[0], id);
  const first = structuredClone(facts(g)[0]);
  assert.equal(first.submitter.playerId, g.ids[0]); assert.equal(first.submitter.name, g.actors[0].name);
  assert.equal(first.status, 'pending'); assert.equal(first.version, 1); assert.equal(first.history.length, 1);
  assert.deepEqual(first.fact, input);
  const successfulRevision = g.room().revision;
  await g.action(g.actors[0], 'submit_settlement_fact', { fact: input, operationId: id, revision: submittedRevision });
  assert.equal(g.room().revision, successfulRevision, 'a lost-response retry with its original room revision stays a no-op');
  await submit(g, input, g.actors[0], id);
  assert.equal(g.room().revision, successfulRevision, 'a replay must not advance the room revision');
  assert.deepEqual(facts(g), [first], 'same operation must not create another revision');
  await submit(g, claim(g, { value: 9 }), g.actors[0], id, 409);
  await submit(g, input, g.actors[1], id, 409);
  await submit(g, input, g.actors[0], operationId(), 409);
  await submit(g, input, g.judge, operationId(), 403);
  await submit(g, input, external, operationId(), 403);
  await g.action(g.actors[0], 'submit_settlement_fact', { fact: input, operationId: operationId(),
    submitter: { playerId: g.ids[1] } }, 400);
  for (const invalid of [
    { type: 'damage' }, { subjectId: 'outside' }, { targetId: 'outside' }, { targetId: g.ids[0] },
    { value: -1 }, { value: 1.5 }, { value: 1000 }, { gameRound: 0 }, { gameRound: 101 },
    { occurrence: 0 }, { occurrence: 1.5 }, { score: 99 }, { note: '\u0000' },
    { type: 'kill', targetId: null, value: 1 }, { type: 'kill', value: 2 }, { type: 'kill', value: 1, occurrence: 2 },
  ]) await submit(g, claim(g, invalid), g.actors[0], operationId(), 400);
  for (const actor of [g.actors[1], external, null]) {
    const projected = await view(g, actor);
    assert.deepEqual(projected.current.settlementFacts, []);
    assert.equal(projected.current.settlementFactOperations, undefined);
    assert.ok(!JSON.stringify(projected).includes(input.note));
  }
  for (const actor of [g.judge, g.actors[0]]) {
    const projected = await view(g, actor);
    assert.equal(projected.current.settlementFacts[0].visibility, 'full');
    assert.equal(projected.current.settlementFacts[0].history.length, 1);
    assert.equal(projected.current.settlementFactOperations, undefined);
  }
  await change(g, 'revise', first, { fact: claim(g, { value: 12 }) }, g.actors[1], 403);
  await change(g, 'review', first, { approved: true, note: '越权核对' }, g.actors[0], 403);
  assert.deepEqual(domain(g), before, 'facts never directly alter domain scoring arrays');
});

test('real HTTP: correction, review, withdrawal, prepare guard, restart and archive preserve raw values and audit', async t => {
  const g = await settlementHttpFixture(t, { roles: Array(8).fill('elephant') });
  const external = await outsider(g); await postgame(g);
  await submit(g, claim(g));
  await submit(g, claim(g, { type: 'armor_loss', value: 3, note: '原始实际扣甲三点' }));
  await submit(g, claim(g, { type: 'kill', value: 1, note: '真实击杀一次' }));
  assert.equal(facts(g).length, 3);
  await prepare(g); // Pending facts must permit the settlement preview.
  const before = domain(g);
  await g.action(g.judge, 'confirm_settlement', {}, 409);
  await g.action(g.judge, 'add_overtime', {}, 409);
  let row = facts(g)[0];
  const initial = structuredClone(row), reviewOperation = operationId();
  const review = { factId: row.id, version: row.version, operationId: reviewOperation, approved: true,
    fact: claim(g, { value: 8, note: '裁判核对八点' }), note: '核对原始回放' };
  await g.action(g.judge, 'review_settlement_fact', review);
  row = facts(g)[0]; assert.equal(row.version, 2); assert.equal(row.status, 'approved');
  await g.action(g.judge, 'review_settlement_fact', review);
  assert.equal(facts(g)[0].version, 2, 'review retry must not append history');
  for (const actor of [g.actors[1], external, null]) {
    const projected = (await view(g, actor)).current.settlementFacts;
    assert.equal(projected.length, 1); assert.equal(projected[0].fact.value, 8);
    assert.equal(projected[0].history, undefined);
    assert.ok(!JSON.stringify(projected).includes(initial.fact.note), 'old private value must remain private');
  }
  await change(g, 'revise', initial, { fact: claim(g, { value: 11 }) }, g.actors[0], 409);
  await change(g, 'revise', row, { fact: claim(g, { value: 11, note: '更正为十一点' }) });
  row = facts(g)[0]; assert.equal(row.status, 'pending'); assert.equal(row.version, 3); assert.equal(row.review, undefined);
  assert.deepEqual((await view(g, external)).current.settlementFacts, []);
  await change(g, 'review', row, { approved: false, note: '需要补齐原始证据' }, g.judge);
  row = facts(g)[0]; assert.equal(row.status, 'rejected'); assert.equal(row.version, 4);
  await change(g, 'revise', row, { fact: claim(g, { value: 10, note: '最终确认十点' }) });
  await change(g, 'review', facts(g)[0], { approved: true, note: '原始回放核实为十点' }, g.judge);
  await change(g, 'withdraw', facts(g)[1], { note: '扣甲记录不准确，撤回' });
  await change(g, 'revise', facts(g)[1], { fact: claim(g, { type: 'armor_loss', value: 4 }) }, g.actors[0], 409);
  await change(g, 'review', facts(g)[2], { approved: true, note: '核对击杀真实成立' }, g.judge);
  assert.deepEqual(domain(g), before, 'review/correction must never directly award skill points');
  const saved = structuredClone(facts(g)), savedOperations = structuredClone(g.room().current.settlementFactOperations);
  await g.restart();
  assert.deepEqual(facts(g), saved); assert.deepEqual(g.room().current.settlementFactOperations, savedOperations);
  await g.action(g.judge, 'review_settlement_fact', review);
  assert.deepEqual(facts(g), saved, 'an earlier completed operation stays a no-op after restart and later revisions');
  const archive = await confirm(g);
  assert.deepEqual(archive.settlementFacts, saved);
  assert.deepEqual(archive.settlementFactOperations, savedOperations);
  const finalRevision = g.room().revision;
  await g.action(g.judge, 'review_settlement_fact', { ...review, revision: 0 });
  assert.equal(g.room().revision, finalRevision, 'a completed operation can replay after final confirmation');
  for (const actor of [g.judge, g.actors[0], g.actors[1], external, null]) {
    const archived = (await view(g, actor)).rounds[0];
    assert.equal(archived.settlementFactOperations, undefined);
    const full = actor === g.judge || actor === g.actors[0];
    assert.equal(archived.settlementFacts.length, full ? 3 : 2);
    if (full) {
      const history = archived.settlementFacts[0].history;
      assert.deepEqual(history.map(item => item.fact.value), [7, 8, 11, 11, 10, 10]);
      assert.deepEqual(history.map(item => item.status), ['pending', 'approved', 'pending', 'rejected', 'pending', 'approved']);
    } else {
      assert.ok(archived.settlementFacts.every(item => !item.history && item.status === 'approved'));
      assert.ok(!JSON.stringify(archived.settlementFacts).includes('原始实际扣血七点'));
    }
  }
  await g.restart(); assert.deepEqual(g.room().rounds[0].settlementFacts, saved);
});

test('real HTTP: failed database commit rolls facts and operation receipts back, then exact retry succeeds once', async t => {
  const g = await settlementHttpFixture(t, { roles: Array(8).fill('elephant') });
  await postgame(g);
  const original = structuredClone(g.room()), stored = g.db.prepare('SELECT state FROM rooms WHERE id=?').get(g.roomId).state;
  const id = operationId(), input = claim(g);
  g.db.exec("CREATE TRIGGER reject_fact_update BEFORE UPDATE ON rooms BEGIN SELECT RAISE(ABORT,'fact_test_commit_failure'); END");
  await submit(g, input, g.actors[0], id, 500);
  assert.deepEqual(g.room(), original);
  assert.equal(g.db.prepare('SELECT state FROM rooms WHERE id=?').get(g.roomId).state, stored);
  g.db.exec('DROP TRIGGER reject_fact_update');
  await submit(g, input, g.actors[0], id); await submit(g, input, g.actors[0], id);
  assert.equal(facts(g).length, 1); assert.equal(g.room().current.settlementFactOperations.length, 1);
  await g.restart(); assert.equal(facts(g).length, 1); assert.equal(facts(g)[0].fact.value, 7);
});
