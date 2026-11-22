import test from 'node:test';
import assert from 'node:assert/strict';
import { at } from '#server/engine/rules/shared/windows.mjs';
import { roomFacts } from '#test/server/support/opponent-facts.mjs';
import { extractionScenario } from '#test/server/support/extraction.mjs';
import { query, apply } from '#test/server/support/ingest-cases/ingest-facts.mjs';

const setup = () => extractionScenario('deer-playing');

test('R1.5 自动对位：无需专用声明 → 招募预告与真实开场分别进入共享事实池', () => {
  const s = setup();
  apply(s, { captures: [{ actual: false }] });
  let facts = roomFacts(s);
  assert.equal(facts.get('opponent.next', query(s)).value.opponentId, s.id(3));
  assert.equal(facts.get('opponent.actual', query(s)).state, 'unknown');
  apply(s);
  facts = roomFacts(s);
  for (const kind of ['opponent.next', 'opponent.actual']) {
    const row = facts.get(kind, query(s));
    assert.equal(row.state, 'known');
    assert.equal(row.value.corpse, false);
    assert.equal(row.value.opponentId, s.id(3));
    assert.equal(facts.observe(kind, at(4), { playerId: s.id(0) }).value.length, 1);
    assert.ok(row.refs.every(ref => ref.evidenceRefs[0].eventId));
    for (const requestId of ['native', 'copy', 'symbiosis'])
      assert.deepEqual(facts.restrict([kind], { requestId }).get(kind, { ...query(s), requestId }), row);
  }
  assert.equal(facts.get('opponent.next', { id: 'not-a-physical-coordinate' }).state, 'unknown');
});

test('R1.5 自动事实来源：缺尸体证明、中断、错账号或观战 → 保留缺证；确证死亡 → 尸体', () => {
  for (const capture of [{ health: null }, { interrupted: true }, { accountId: 'wrong-facts-account' },
    { sourceContext: { localRole: 'spectator' } }, { payloadRound: 5 }, { payloadRound: 'invalid' }]) {
    const s = setup(); apply(s, { captures: [capture] });
    for (const kind of ['opponent.next', 'opponent.actual'])
      assert.equal(roomFacts(s).get(kind, query(s)).state, 'unknown');
  }
  const s = setup(); apply(s, { captures: [{ health: 0 }] });
  assert.equal(roomFacts(s).get('opponent.actual', query(s)).value.corpse, true);
});

test('R1.5 时间点：招募预告取最新；后续战果缺尸体字段不能抹掉已证实开场，异对位须冲突', () => {
  const s = setup();
  apply(s, { captures: [{ latestOpponent: 2, result: true }] });
  let facts = roomFacts(s);
  assert.equal(facts.get('opponent.next', query(s)).value.opponentId, s.id(2));
  assert.equal(facts.get('opponent.actual', query(s)).value.opponentId, s.id(3));
  apply(s, { captures: [{ result: true, resultOpponent: 2 }] });
  facts = roomFacts(s);
  assert.equal(facts.get('opponent.actual', query(s)).state, 'conflict');
});

test('R1.5 真实伴侣身份质量：已绑定本地或人工身份的战斗开场 → 仍可提供实际对位', () => {
  for (const openingQuality of ['log_local_binding', 'manual_identity_binding']) {
    const s = setup(); apply(s, { captures: [{ openingQuality }] });
    assert.equal(roomFacts(s).get('opponent.actual', query(s)).state, 'known');
  }
});
