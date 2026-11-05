import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveGrants, animalForUse, instanceIdFor, legacyIdFor,
  KERNEL_PARAMS, GRANT_PRIORITY, RULE_SET, deriveScores } from '#server/engine/rules/index.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';

// Pure grant-adapter input tests use persisted choices and decisions directly (§N.1.3).
const choice = (key, fields = {}) => ({ roleId: legacyIdFor(key), ...fields });
const room = () => ({ players: [{ id: 'A' }, { id: 'B' }], god: { id: 'G' }, roundNumber: 1,
  current: { picks: { A: legacyIdFor('parrot'), B: legacyIdFor('bear') },
    god: { borrowedRoleId: legacyIdFor('parrot'), boundPlayerId: null }, skills: [] } });

test('parrot grant-only choice with complete placements → no unmigrated score blocker', () => {
  const s = scenario().players().pick('A', 'parrot').rankings(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
  const d = deriveScores(RULE_SET, s.productRoom());
  assert.equal(d.diagnostics.some(row => row.kind === 'unmigratedAnimal'), false);
  assert.equal(d.settlement.state, 'ready');
  assert.equal(d.effects.some(row => row.source.animalKey === 'parrot' && row.kind === 'score'), false);
});

test('current ruleset grant callback → product derivation and scenario use the supplied definition', () => {
  let calls = 0;
  const ruleSet = { ...RULE_SET, animals: RULE_SET.animals.map(animal => animal.key === 'parrot'
    ? { ...animal, grants: () => { calls++; return []; } } : animal) };
  const s = scenario().players().pick('A', 'parrot').pick('B', 'bear');
  deriveScores(ruleSet, s.productRoom());
  assert.equal(calls, 1);
  s.build(ruleSet);
  assert.equal(calls, 2);
});

test('grants §5.1: choices exist without passive requests → native abilities exist', () => {
  const input = room(), before = structuredClone(input), instances = deriveGrants(input);
  assert.equal(instances.find(item => item.animalKey === 'bear').subject, 'B');
  assert.equal(instances.find(item => item.origin === 'symbiosis').state, 'pendingBinding');
  assert.deepEqual(input, before);
});

test('parrot §5.1: accepted copy then withdrawn copy → active grant becomes revoked', () => {
  const input = room();
  input.current.skills = [choice('parrot', { id: 'copy', playerId: 'A', kind: 'copy',
    status: 'approved', payload: { copiedRoleId: legacyIdFor('bear') } })];
  const active = deriveGrants(input).find(item => item.origin === 'copy');
  assert.equal(active.instanceId, instanceIdFor('copy', 'A', 'bear'));
  assert.equal(active.state, 'active');
  assert.equal(animalForUse(input, choice('parrot', { playerId: 'A', kind: 'use' })), 'bear');
  input.current.skills[0].status = 'rejected';
  assert.equal(deriveGrants(input).find(item => item.origin === 'copy').state, 'revoked');
  assert.equal(animalForUse(input, choice('parrot', { playerId: 'A', kind: 'use',
    status: 'rejected', payload: { copiedRoleId: legacyIdFor('bear') } })), 'bear');
});

test('god §5.1: parrot borrowed and bear copied → symbiosis window and owner retained', () => {
  const input = room(); input.current.god.boundPlayerId = 'B';
  input.current.skills = [choice('parrot', { id: 'god-copy', actorType: 'god', ownerId: 'G',
    playerId: 'B', kind: 'copy', status: 'approved', payload: { copiedRoleId: legacyIdFor('bear') } })];
  const instance = deriveGrants(input).find(item => item.origin === 'symbiosis' && item.animalKey === 'bear');
  assert.equal(instance.owner, 'G'); assert.equal(instance.subject, 'B');
  assert.equal(instance.grantWindow.from, KERNEL_PARAMS.symbiosisFirstRound);
  input.roundNumber = 2;
  assert.equal(deriveGrants(input).find(item => item.instanceId === instance.instanceId).grantWindow.from, 1);
});

test('parrot §5.1: pending copy → use cannot invent a copied ability', () => {
  const input = room();
  assert.throws(() => animalForUse(input, choice('parrot', { playerId: 'A', kind: 'use' })), RangeError);
  assert.equal(deriveGrants(input).some(item => item.origin === 'copy'), false);
});

test('parrot §5.1: prior rejected or later duplicate copy → only first current approval grants an ability', () => {
  const input = room();
  input.current.skills = [
    choice('parrot', { id: 'withdrawn', playerId: 'A', kind: 'copy', status: 'rejected', payload: { copiedRoleId: legacyIdFor('deer') } }),
    choice('parrot', { id: 'current', playerId: 'A', kind: 'copy', status: 'approved', payload: { copiedRoleId: legacyIdFor('bear') } }),
    choice('parrot', { id: 'later', playerId: 'A', kind: 'copy', status: 'approved', payload: { copiedRoleId: legacyIdFor('mouse') } }),
  ];
  const copies = deriveGrants(input).filter(instance => instance.origin === 'copy');
  assert.equal(copies.find(instance => instance.animalKey === 'bear').state, 'active');
  assert.equal(copies.find(instance => instance.animalKey === 'bear').sourceUseId, 'current');
  assert.equal(copies.find(instance => instance.animalKey === 'deer').state, 'revoked');
  assert.equal(copies.find(instance => instance.animalKey === 'mouse').state, 'revoked');
  input.current.skills[1].withdrawn = true;
  assert.equal(deriveGrants(input).filter(instance => instance.origin === 'copy').every(instance => instance.state === 'revoked'), true);
});

test('skunk D2: God copy approved before native copy → grants retain native, copy, symbiosis priority', () => {
  const input = room();
  input.current.picks.B = legacyIdFor('skunk');
  input.current.god.boundPlayerId = 'B';
  input.current.skills = [
    choice('parrot', { id: 'god-first', actorType: 'god', ownerId: 'G', playerId: 'B', kind: 'copy', status: 'approved',
      payload: { copiedRoleId: legacyIdFor('skunk') } }),
    choice('parrot', { id: 'native-later', playerId: 'A', kind: 'copy', status: 'approved', payload: { copiedRoleId: legacyIdFor('skunk') } }),
  ];
  const layers = deriveGrants(input).filter(instance => instance.animalKey === 'skunk');
  assert.deepEqual(layers.map(instance => instance.origin), ['native', 'copy', 'symbiosis']);
  assert.deepEqual(layers.map(instance => instance.priority), Object.values(GRANT_PRIORITY));
  assert.deepEqual(layers.map(instance => [instance.owner, instance.subject]), [['B', 'B'], ['A', 'A'], ['G', 'B']]);
  input.current.god.boundPlayerId = null;
  assert.equal(deriveGrants(input).find(instance => instance.sourceUseId === 'god-first').state, 'pendingBinding');
});
