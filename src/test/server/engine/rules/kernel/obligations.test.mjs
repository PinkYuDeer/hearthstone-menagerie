import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { defineObligation, obligationKey, reconcileObligations, recordObligationReceipt,
  verifiedStoredObligation, needObligations, deriveRecordObligations, productionRuleSet } from '#server/engine/rules/index.mjs';
import { linkDeclarations } from '#server/engine/rules/kernel/declaration-inputs.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { sourceScenario } from '#test/server/support/room.mjs';
import { buildRoom, stored } from '#test/server/support/room-builder.mjs';

// Architecture §7 pure-kernel contract: authored wanted work and authenticated
// receipt inputs deliberately isolate reconciliation from transport and rooms.
const wanted = (content = { targetId: 'p', gameRound: 11 }, extra = {}) => defineObligation({
  useId: 'use', kind: 'confirmExecution', audience: ['judge'], receiptRole: 'judge',
  blocks: ['playing->settlement', 'settlement->committed'], content, ...extra,
});
const complete = (map, row = Object.values(map)[0], extra = {}) => recordObligationReceipt(map, {
  id: 'receipt', key: row.key, digest: row.digest, generation: row.generation,
  kind: row.kind, actorId: 'judge-id', actorRole: 'judge', at: 'recorded-time', ...extra,
});

test('§7 new work → opens; same semantics → keeps real receipts without mutating inputs', () => {
  const row = wanted(), source = reconcileObligations([row]), before = structuredClone(source);
  const done = complete(source), again = reconcileObligations([row], done);
  assert.equal(source[row.key].state, 'open'); assert.deepEqual(source, before);
  assert.equal(again[row.key].state, 'completed'); assert.equal(again[row.key].generation, 1);
  assert.deepEqual(again[row.key].receipts, done[row.key].receipts);
  assert.deepEqual(complete(again), again);
});

test('§7 changed target/window/reflection/evidence revision → supersedes, clears receipts and preserves history', () => {
  const row = wanted(), done = complete(reconcileObligations([row]));
  for (const content of [{ targetId: 'other', gameRound: 11 }, { targetId: 'p', gameRound: 12 },
    { targetId: 'p', gameRound: 11, reflectionLayers: ['new'] }, { targetId: 'p', gameRound: 11, evidenceRevision: 2 }]) {
    const changed = wanted(content), map = reconcileObligations([changed], done), current = map[row.key];
    assert.equal(current.key, row.key); assert.notEqual(current.digest, row.digest);
    assert.equal(current.state, 'open'); assert.equal(current.generation, 2);
    assert.deepEqual(current.receipts, []); assert.equal(current.history[0].state, 'superseded');
    assert.equal(current.history[0].receipts.length, 1);
    assert.throws(() => complete(map, done[row.key]), /stale/);
  }
});

for (const completed of [false, true]) test(`§7 withdrawn ${completed ? 'completed' : 'open'} work → retained once, cannot revive an old receipt`, () => {
  const row = wanted(), first = reconcileObligations([row]), old = completed ? complete(first) : first;
  const retired = reconcileObligations([], old), replayed = reconcileObligations([], retired);
  assert.equal(retired[row.key].state, 'withdrawn'); assert.equal(retired[row.key].history.length, 1);
  assert.deepEqual(replayed, retired);
  const reopened = reconcileObligations([row], replayed);
  assert.equal(reopened[row.key].generation, 2); assert.equal(reopened[row.key].state, 'open');
  assert.deepEqual(reopened[row.key].receipts, []);
  assert.throws(() => complete(reopened, old[row.key]), /stale/);
});

test('§7 changed then restored content → new generation, no automatic transfer of old completion', () => {
  const row = wanted(), old = complete(reconcileObligations([row]));
  const changed = reconcileObligations([wanted({ targetId: 'other' })], old);
  const restored = reconcileObligations([row], changed);
  assert.equal(restored[row.key].generation, 3); assert.equal(restored[row.key].state, 'open');
  assert.equal(restored[row.key].history.length, 2);
});

test('§7 audience order and agreeing provenance → stable identity; distinct audience/type → separate work', () => {
  const a = wanted({ targetId: 'p' }, { audience: ['b', 'a'] });
  const b = wanted({ targetId: 'p' }, { audience: ['a', 'b'] });
  assert.equal(a.key, b.key); assert.equal(a.digest, b.digest);
  assert.notEqual(a.key, wanted({ targetId: 'p' }, { audience: ['a'] }).key);
  assert.notEqual(a.key, wanted({ targetId: 'p' }, { kind: 'evidence' }).key);
  const needs = refs => needObligations([{ key: 'fact', audience: ['judge'], blocks: ['settlement->committed'],
    query: { kind: 'lion.board' }, state: 'unknown', reason: 'missing', refs }])[0];
  assert.equal(needs([]).digest, needs([{ recordId: 'another-source' }]).digest);
});

test('§7 judge execution, player acknowledgement and evidence → independent receipts with current authority', () => {
  const execution = wanted(), acknowledgement = wanted({}, { kind: 'acknowledge', audience: ['p'], receiptRole: 'audience' }),
    evidence = wanted({ evidenceRevision: 1 }, { kind: 'evidence', audience: ['p'], receiptRole: null });
  const map = reconcileObligations([execution, acknowledgement, evidence]);
  assert.throws(() => complete(map, map[execution.key], { actorRole: 'player' }), TypeError);
  assert.throws(() => complete(map, map[acknowledgement.key], { actorId: 'other', actorRole: 'player' }), TypeError);
  const done = complete(map, map[acknowledgement.key], { actorId: 'p', actorRole: 'player' });
  assert.equal(done[acknowledgement.key].state, 'completed'); assert.equal(done[execution.key].state, 'open');
  assert.throws(() => complete(map, map[evidence.key]), TypeError);
  assert.throws(() => complete(done, done[acknowledgement.key], { actorId: 'p', actorRole: 'player', at: 'changed' }), /replay/);
});

test('§7 mechanical conclusion → derived completion without forged receipts, reopens when proof disappears', () => {
  const row = wanted({}, { receiptRole: null, resolved: true, resolution: { refs: ['qualified-fact'] } });
  const map = reconcileObligations([row]);
  assert.equal(map[row.key].state, 'completed'); assert.deepEqual(map[row.key].receipts, []);
  const missing = wanted({}, { receiptRole: null });
  const reopened = reconcileObligations([missing], map);
  assert.equal(reopened[row.key].state, 'open'); assert.equal(reopened[row.key].generation, 1);
});

test('§7 audience work with several recipients → every recipient must actually acknowledge', () => {
  const row = wanted({}, { kind: 'acknowledge', audience: ['p', 'q'], receiptRole: 'audience' });
  const first = complete(reconcileObligations([row]), undefined, { actorId: 'p', actorRole: 'player' });
  assert.equal(first[row.key].state, 'open');
  const both = complete(first, first[row.key], { id: 'second', actorId: 'q', actorRole: 'player' });
  assert.equal(both[row.key].state, 'completed');
});

// This pure owner fixture authors canonical S/J; identity is queried by the real linker.
function recordInput(use, review = null) {
  const room = buildRoom({ declarations: { uses: [use], diceRolls: [] },
    decisions: { declarationReviews: review ? [review] : [] } });
  const records = stored(room).records;
  return { room, records, links: linkDeclarations(room, [], { animals: productionRuleSet().animals }), needs: [], animals: productionRuleSet().animals };
}

test('§7 pending declaration → review blocker; actual approval → completed; revised content → fresh work', () => {
  const declaration = { id: 'use', animalKey: 'lion', playerId: 'p', ownerId: 'p', actorType: 'player', kind: 'use',
    revision: 0, payload: { gameRound: 10 }, submittedPhase: 'during', withdrawal: { active: false } };
  const derive = (use, review = null) => deriveRecordObligations(recordInput(use, review));
  const first = derive(declaration), map = reconcileObligations(first);
  assert.equal(map[first[0].key].state, 'open');
  assert.ok(first[0].blocks.includes('playing->settlement'));
  const approved = derive(declaration, { id: 'use', status: 'approved', reviewAuthority: 'human', resolvedAt: 'reviewed' });
  const done = reconcileObligations(approved, map);
  assert.equal(done[first[0].key].state, 'completed');
  assert.equal(done[first[0].key].generation, 1); assert.deepEqual(done[first[0].key].receipts, []);
  const revised = reconcileObligations(derive({ ...declaration, revision: 1, payload: { gameRound: 11 } }), done);
  assert.equal(revised[first[0].key].generation, 2); assert.equal(revised[first[0].key].state, 'open');
  assert.deepEqual(derive({ ...declaration, withdrawal: { active: true } }), []);
});

// 2026-11-08 约定（K3）：合法赛前声明经服务端校验后自动接受，声明审核由系统
// 自动通过（deriveRecordObligations 收到 system/approved 决定），不再是待审阻塞。
for (const source of ['native', 'god']) test(`§7 real ${source} pregame declaration is auto-approved → declaration review resolved, not pending`, () => {
  const s = sourceScenario('goshawk', source);
  s.act(source === 'god' ? 'request_god_skill' : 'request_skill', { payload: {} },
    source === 'god' ? s.judge : s.players[0]);
  const view = s.stored(), room = view.room;
  const obligations = deriveRecordObligations({ room, records: view.records,
    links: linkDeclarations(room, [], { animals: productionRuleSet().animals }), needs: [], animals: productionRuleSet().animals });
  const request = declarationUses(room).findLast(row => source === 'god' ? row.actorType === 'god' : row.playerId === s.id(0));
  assert.equal(declarationReview(room, request).status, 'approved');
  const review = obligations.find(row => row.kind === 'review' && row.useId === request.id);
  assert.ok(review); assert.equal(review.resolved, true);
  assert.ok(review.blocks.includes('pregame->playing'));
  assert.equal(review.blocks.includes('playing->settlement'), false);
});

test('§7 persisted pre/post stage codes and native definition stage → correct game exit', () => {
  const declaration = { id: 'post', animalKey: 'weasel', playerId: 'p', ownerId: 'p', actorType: 'player', kind: 'use',
    revision: 0, payload: { targetId: 'other' }, withdrawal: { active: false } };
  for (const phase of ['post', undefined]) {
    const [review] = deriveRecordObligations(recordInput({ ...declaration, submittedPhase: phase }));
    assert.ok(review.blocks.includes('postgame->settlement'));
    assert.equal(review.blocks.includes('playing->settlement'), false);
  }
});

test('§7 malformed identities, conflicting wanted rows or forged digest → reject instead of merging', () => {
  assert.throws(() => obligationKey({ useId: 'use', kind: 'unsupported', audience: ['p'] }), TypeError);
  assert.throws(() => wanted({}, { resolved: true }), TypeError);
  for (const content of [{ amount: NaN }, { nested: new Map() }, { code: () => true }])
    assert.throws(() => wanted(content), TypeError);
  const row = wanted();
  assert.throws(() => reconcileObligations([row, wanted({ different: true })]), /Conflicting/);
  assert.throws(() => reconcileObligations([{ ...row, content: { forged: true } }]), /digest/);
});

test('§7 stored history definition tampering → frozen rows are revalidated, never trusted by digest alone', () => {
  const row = wanted();
  // A stored obligation history row is persisted as a deeply frozen object. A
  // tampered digest or content must fail the one-time validation instead of
  // being accepted just because the object looks immutable and carries a digest.
  for (const tampered of [immutable({ ...row, digest: 'f'.repeat(64) }),
    immutable({ ...row, content: { targetId: 'other', gameRound: 11 } }),
    immutable({ ...row, key: 'tampered-key' })])
    assert.throws(() => reconcileObligations([tampered]), /digest/);
  const stored = immutable({ ...row });
  const replay = verifiedStoredObligation(stored);
  assert.equal(replay.digest, row.digest); assert.equal(replay.resolved, false); assert.equal(replay.resolution, null);
  assert.deepEqual(verifiedStoredObligation(stored), replay);
  assert.throws(() => verifiedStoredObligation(immutable({ ...row, digest: '0'.repeat(64) })), /digest/);
});
