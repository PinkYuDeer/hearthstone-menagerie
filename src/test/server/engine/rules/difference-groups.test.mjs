import test from 'node:test';
import assert from 'node:assert/strict';
import { changedFields, describeDifference, groupDifferences } from '#scripts/dev/rules/difference-groups.mjs';
import { legacyIdFor } from '#server/engine/rules/ruleset.mjs';

// Pure report DTOs test grouping only; these are not domain room fixtures.
const paths = changes => [...new Set(changes.map(row => row.path))].sort();

test('grouped notice DTOs: reversed request order → only the actual changed leaf', () => {
  const a = { requestId: 'one', roleId: legacyIdFor('fox'), awaitingTarget: false };
  const b = { requestId: 'two', roleId: legacyIdFor('rabbit'), receiptWindow: { gameRound: 2 } };
  assert.deepEqual(paths(changedFields([a, b], [{ ...b, receiptWindow: { gameRound: 3 } }, a])),
    ['$[].receiptWindow.gameRound']);
});

test('grouped collaboration DTOs: reversed player order → own completion timestamp remains aligned', () => {
  const a = { playerId: 'A', completedAt: '10:00' }, b = { playerId: 'B', completedAt: '10:01' };
  const left = [{ requestId: 'use', collaboration: { completions: [a, b] } }];
  const right = [{ requestId: 'use', collaboration: { completions: [{ ...b, completedAt: '10:02' }, a] } }];
  assert.deepEqual(paths(changedFields(left, right)), ['$[].collaboration.completions[].completedAt']);
});

test('grouped DTOs: duplicate identity → positional comparison retains both changed rows', () => {
  const left = [{ requestId: 'same', value: 1 }, { requestId: 'same', value: 2 }];
  const changes = changedFields(left, [{ ...left[0], value: 3 }, { ...left[1], value: 4 }]);
  assert.equal(changes.filter(row => row.path === '$[].value').length, 2);
  assert.ok(changes.some(row => row.path === '$.$alignment.duplicateIdentity'));
});

test('grouped preparation: direct participant and indirect count → both animals remain in the group', () => {
  const record = { kind: 'postgamePreparation', input: { current: { picks: { A: legacyIdFor('cat') } } } };
  const expected = { participants: [{ id: 'A', kind: 'player', status: 'waiting' }], settlementReady: true };
  const actual = { participants: [{ id: 'A', kind: 'player', status: 'approved' }], settlementReady: false };
  const grouping = describeDifference(record, { expected, actual }, 'obligations', {
    audit: { grouping: { needs: [{ animalKey: 'fox', kind: 'opponent.actual', op: 'get' }] } },
  });
  assert.deepEqual(grouping.animals, ['cat', 'fox']);
  assert.ok(grouping.changes.some(row => row.path === '$.settlementReady' && row.indirect && row.animals[0] === 'fox'));
});

test('grouped compound notice → all animals and leaf ownership survive; every input belongs to one group', () => {
  const expected = [{ requestId: 'fox', roleId: legacyIdFor('fox'), awaitingTarget: false },
    { requestId: 'rabbit', roleId: legacyIdFor('rabbit'), receiptWindow: { gameRound: 1 } }];
  const actual = [{ ...expected[1], receiptWindow: { gameRound: 2 } }, { ...expected[0], awaitingTarget: true }];
  const record = { kind: 'skillNotices', input: { current: { skills: [] } } };
  const grouping = describeDifference(record, { expected, actual }, 'obligations', {});
  assert.deepEqual(grouping.animals, ['fox', 'rabbit']);
  assert.deepEqual(grouping.changes, [{ animals: ['fox'], path: '$[].awaitingTarget' },
    { animals: ['rabbit'], path: '$[].receiptWindow.gameRound' }]);
  const groups = groupDifferences([1, 2, 3].map(id => ({ grouping, path: `${id}.json`, inputDigest: `${id}` })));
  assert.equal(groups.length, 1);
  assert.equal(groups[0].count, 3);
  assert.equal(new Set(groups.flatMap(row => row.members.map(member => member.path))).size, 3);
});

test('grouped gates: equal changed paths with different action/fact causes → distinct groups', () => {
  const comparison = { expected: { ok: true }, actual: { error: { category: 'evidence' } } };
  const make = action => describeDifference({ kind: 'transition', input: { room: {}, command: { type: action } } },
    comparison, 'obligations', { audit: { grouping: { needs: [{ animalKey: 'fox', kind: 'opponent.actual', op: 'read' }] } } });
  const groups = groupDifferences(['start_game', 'prepare_settlement'].map(action => ({
    path: action, inputDigest: action, grouping: make(action),
  })));
  assert.equal(groups.length, 2);
  assert.ok(groups.every(row => row.animals[0] === 'fox' && row.facts[0] === 'fox:opponent.actual:read'));
});
