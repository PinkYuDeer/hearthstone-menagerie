import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts, at } from '#server/engine/rules/index.mjs';
import { sourceScenario } from '#test/server/support/room.mjs';

// R1.5 persisted-input adapter boundary: old declarations are inputs to migration,
// not physical observations. Public actions below exercise the replacement path.
for (const kind of ['armor.initial', 'eliminationRound', 'tavern.affordability'])
  test(`R1.5 legacy animal declarations cannot supply physical ${kind}`, () => {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index}` }));
  const initialArmorByPlayer = Object.fromEntries(players.map(({ id }) => [id, 2]));
  for (const status of ['approved', 'pending', 'withdrawn']) {
    const room = { id: 'source-boundary', meta: { gameNumber: 2 }, players,
      current: { records: { decisions: { ...createDecisionRecords(), declarationReviews: [{ id: 'armor', status }, { id: 'death', status, abilityRef: { playerId: 'p1', ownerId: 'p1', actorType: 'player', animalKey: 'elephant' } }, { id: 'capacity', status, evidenceRevision: 1, judgeUpdates: [{ kind: 'rabbit_unable_to_upgrade', playerId: 'p2', gameRound: 4, evidenceRevision: 1 }] }] }, declarations: createDeclarationRecords(), draft: { ...createDraftRecords({ rulesVersion: '1013' }), picks: { p0: 'goshawk', p1: 'elephant', p2: 'rabbit' } } , facts: createFactRecords()}, skills: [
        { id: 'armor', payload: { initialArmorByPlayer } },
        { id: 'death', payload: { gameRound: 4 } },
        { id: 'capacity', collaboration: { verifiedCannotUpgradePlayerIds: ['p2'] },
          replies: [{ playerId: 'p2', evidenceRevision: 1, attachments: ['proof'] }] },
      ] } };
    room.current.records.declarations.uses = [submittedUse({ id: 'armor', playerId: 'p0', animalKey: 'goshawk' }),
      submittedUse({ id: 'capacity', playerId: 'p2', animalKey: 'rabbit', payload: { effectiveRound: 4 } })];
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
    const facts = createRoomFacts(s.privateRoom()), expected = facts.get(item.kind, item.key);
    for (const requestId of ['native-use', 'copied-use', 'symbiosis-use']) {
      const shared = facts.restrict([item.kind], { requestId });
      assert.deepEqual(shared.get(item.kind, { ...item.key, requestId }), expected);
      for (const method of ['list', 'observe'])
        assert.deepEqual(shared[method](item.kind, undefined, { ...item.key, requestId }).value, [expected.value]);
      assert.throws(() => shared.get(item.kind, { ...item.key, compatibility: true }), RangeError);
    }
    s.act('revise_rule_fact', { factId: row.id, version: 1, key: item.nextKey, value: item.nextValue,
      note: '更正测试观察', operationId: `source-boundary-revise-${index}` });
    assert.equal(createRoomFacts(s.privateRoom()).get(item.kind, item.nextKey).state, 'known');
    if (index > 0) {
      assert.equal(createRoomFacts(s.privateRoom()).get(item.kind, item.key).reason, 'manual_coordinates_corrected');
      assert.equal(createRoomFacts(s.privateRoom()).observe(item.kind, undefined, item.key).items.length, 0);
    }
    s.act('withdraw_rule_fact', { factId: row.id, version: 2, note: '撤回测试观察',
      operationId: `source-boundary-withdraw-${index}` });
    assert.equal(createRoomFacts(s.privateRoom()).get(item.kind, item.key).state, 'unknown');
    assert.equal(createRoomFacts(s.privateRoom()).get(item.kind, item.nextKey).state, 'unknown');
  }
});

test('R1.5 physical elimination reference cannot depend on the requesting ability', () => {
  const room = { id: 'death-reference', players: [{ id: 'p' }], current: { records: { decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: createDraftRecords() , facts: { ...createFactRecords(), eliminationRounds: { p: 4 } }}} };
  const facts = createRoomFacts(room), expected = facts.get('eliminationRound', { playerId: 'p' });
  for (const requestId of ['native-use', 'copied-use', 'symbiosis-use'])
    assert.deepEqual(facts.get('eliminationRound', { playerId: 'p', requestId }), expected);
  assert.deepEqual(facts.observe('eliminationRound', undefined, { playerId: 'p' }).items, [expected]);
});
