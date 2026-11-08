import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts, legacyIdFor, at } from '#server/engine/rules/index.mjs';
import { sourceScenario } from '#test/server/support/room.mjs';
import { createTestEngine } from '#test/server/support/engine.mjs';

// R1.5 persisted-input adapter boundary: old declarations are inputs to migration,
// not physical observations. Public actions below exercise the replacement path.
for (const kind of ['armor.initial', 'eliminationRound', 'tavern.affordability'])
  test(`R1.5 legacy animal declarations cannot supply physical ${kind}`, () => {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index}` }));
  const initialArmorByPlayer = Object.fromEntries(players.map(({ id }) => [id, 2]));
  for (const status of ['approved', 'pending', 'withdrawn']) {
    const room = { id: 'source-boundary', roundNumber: 2, players,
      current: { rulesVersion: '1013', skills: [
        { id: 'armor', playerId: 'p0', roleId: legacyIdFor('goshawk'), status, payload: { initialArmorByPlayer } },
        { id: 'death', playerId: 'p1', roleId: legacyIdFor('elephant'), status, payload: { gameRound: 4 } },
        { id: 'capacity', playerId: 'p2', roleId: legacyIdFor('rabbit'), status, evidenceRevision: 1,
          payload: { effectiveRound: 4 }, collaboration: { verifiedCannotUpgradePlayerIds: ['p2'] },
          judgeUpdates: [{ kind: 'rabbit_unable_to_upgrade', playerId: 'p2', gameRound: 4, evidenceRevision: 1 }],
          replies: [{ playerId: 'p2', evidenceRevision: 1, attachments: ['proof'] }] },
      ] } };
    {
      const key = kind === 'armor.initial' ? {} : { playerId: kind === 'eliminationRound' ? 'p1' : 'p2', gameRound: 4 };
      const facts = createRoomFacts(room);
      assert.equal(facts.get(kind, key).state, 'unknown', `${kind}/${status}`);
      assert.ok(facts.observe(kind, at(4), key).items.every(row => row.state === 'unknown'));
    }
  }
});

test('R1.5 physical facts share coordinates across uses; moving a correction retires its previous coordinates', () => {
  const s = sourceScenario('deer', 'native');
  const initialArmorByPlayer = Object.fromEntries(s.room.players.map(({ id }) => [id, 0]));
  const cases = [
    { kind: 'armor.initial', key: {}, value: { initialArmorByPlayer }, nextKey: {},
      nextValue: { initialArmorByPlayer: { ...initialArmorByPlayer, [s.id(0)]: 3 } } },
    { kind: 'eliminationRound', key: { playerId: s.id(0) }, value: { gameRound: 4 },
      nextKey: { playerId: s.id(1) }, nextValue: { gameRound: 5 } },
    { kind: 'tavern.affordability', key: { playerId: s.id(0), gameRound: 4 },
      value: { canUpgrade: false, exceptionAccepted: true, shortfall: null },
      nextKey: { playerId: s.id(1), gameRound: 5 }, nextValue: { canUpgrade: true, exceptionAccepted: false, shortfall: 0 } },
  ];
  for (const [index, item] of cases.entries()) {
    s.act('record_rule_fact', { kind: item.kind, key: item.key, value: item.value,
      operationId: `source-boundary-record-${index}` });
    const row = s.room.current.ruleFacts.at(-1);
    const facts = createRoomFacts(s.room), expected = facts.get(item.kind, item.key);
    for (const requestId of ['native-use', 'copied-use', 'symbiosis-use']) {
      const shared = facts.restrict([item.kind], { requestId });
      assert.deepEqual(shared.get(item.kind, { ...item.key, requestId }), expected);
      for (const method of ['list', 'observe'])
        assert.deepEqual(shared[method](item.kind, undefined, { ...item.key, requestId }).value, [expected.value]);
      assert.throws(() => shared.get(item.kind, { ...item.key, compatibility: true }), RangeError);
    }
    s.act('revise_rule_fact', { factId: row.id, version: 1, key: item.nextKey, value: item.nextValue,
      note: '更正测试观察', operationId: `source-boundary-revise-${index}` });
    assert.equal(createRoomFacts(s.room).get(item.kind, item.nextKey).state, 'known');
    if (index > 0) {
      assert.equal(createRoomFacts(s.room).get(item.kind, item.key).reason, 'manual_coordinates_corrected');
      assert.equal(createRoomFacts(s.room).observe(item.kind, undefined, item.key).items.length, 0);
    }
    s.act('withdraw_rule_fact', { factId: row.id, version: 2, note: '撤回测试观察',
      operationId: `source-boundary-withdraw-${index}` });
    assert.equal(createRoomFacts(s.room).get(item.kind, item.key).state, 'unknown');
    assert.equal(createRoomFacts(s.room).get(item.kind, item.nextKey).state, 'unknown');
  }
});

test('R1.5 capacity storage: use identities do not duplicate a physical turn; withdrawal restores independent evidence', () => {
  const s = sourceScenario('deer', 'native'), input = structuredClone(s.room);
  const key = { playerId: s.id(0), gameRound: 4 };
  const assessment = { ...key, canUpgrade: false, atMaximumTier: true, acceptedCannotUpgrade: true,
    source: 'judge', status: 'approved' };
  input.current.formalUpgradeAssessments = ['first-use', 'second-use'].map(requestId => ({ ...assessment, requestId }));
  const engine = createTestEngine({ rooms: { [input.id]: input } });
  const get = () => engine.getRoom(input.id);
  const judge = engine.createSession({ name: input.judges[0].name, role: 'judge' });
  const act = command => engine.action(input.id, judge.token, { ...command, revision: get().revision });
  let facts = createRoomFacts(get());
  const observed = facts.get('tavern.affordability', key);
  for (const requestId of ['first-use', 'another-use'])
    assert.deepEqual(facts.get('tavern.affordability', { ...key, requestId }), observed);
  assert.deepEqual(facts.observe('tavern.affordability', at(4), key).items, [observed]);
  assert.equal(facts.observe('tavern.affordability', at(4), key).items.length, 1);
  assert.equal(facts.list('tavern.affordability', at(4), key).value[0].exceptionAccepted, true);
  act({ type: 'record_rule_fact', kind: 'tavern.affordability', key,
    value: { canUpgrade: true, exceptionAccepted: false, shortfall: 0 }, operationId: 'capacity-storage-record' });
  const row = get().current.ruleFacts.at(-1), nextKey = { playerId: s.id(1), gameRound: 5 };
  act({ type: 'revise_rule_fact', factId: row.id, version: 1, key: nextKey,
    value: { canUpgrade: true, exceptionAccepted: false, shortfall: 0 },
    note: '更正物理坐标', operationId: 'capacity-storage-revise' });
  facts = createRoomFacts(get());
  assert.equal(facts.get('tavern.affordability', key).reason, 'manual_coordinates_corrected');
  assert.equal(facts.observe('tavern.affordability', at(4), key).items.length, 0);
  act({ type: 'withdraw_rule_fact', factId: row.id, version: 2,
    note: '恢复独立物理来源', operationId: 'capacity-storage-withdraw' });
  facts = createRoomFacts(get());
  assert.equal(facts.get('tavern.affordability', key).value.exceptionAccepted, true);
  assert.equal(facts.observe('tavern.affordability', at(4), key).items.length, 1);
  assert.equal(facts.get('tavern.affordability', nextKey).state, 'unknown');
  const aggregate = { ...input, current: { ...input.current,
    formalUpgradeAssessments: [{ ...assessment, gameRound: undefined }] } };
  assert.equal(createRoomFacts(aggregate).get('tavern.affordability', { playerId: key.playerId }).state, 'unknown');
  assert.equal(createRoomFacts(aggregate).observe('tavern.affordability').items.length, 0);
});

test('R1.5 physical elimination reference cannot depend on the requesting ability', () => {
  const room = { id: 'death-reference', players: [{ id: 'p' }], current: { eliminationRounds: { p: 4 } } };
  const facts = createRoomFacts(room), expected = facts.get('eliminationRound', { playerId: 'p' });
  for (const requestId of ['native-use', 'copied-use', 'symbiosis-use'])
    assert.deepEqual(facts.get('eliminationRound', { playerId: 'p', requestId }), expected);
  assert.deepEqual(facts.observe('eliminationRound', undefined, { playerId: 'p' }).items, [expected]);
});
