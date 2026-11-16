import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveGrants, animalForUse, instanceIdFor,
  KERNEL_PARAMS, GRANT_PRIORITY, RULE_SET, deriveScores } from '#server/engine/rules/index.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { animalDefinitionFor, isGrantProvider } from '#server/engine/rules/shared/animal-identity.mjs';

// Pure grant-adapter input tests use persisted choices and decisions directly (§N.1.3).
const choice = (key, fields = {}) => ({ ownerId: fields.ownerId ?? fields.playerId, actorType: 'player',
  kind: 'use', payload: {}, revision: 0, submittedAt: '2026-11-03T12:00:00.000Z', submittedPhase: 'pre',
  origin: 'human', withdrawal: { active: false }, animalKey: key, ...fields });
const room = () => ({ players: [{ id: 'A' }, { id: 'B' }], roster: { god: { id: 'G' } }, meta: { gameNumber: 1 },
  current: { records: { decisions: createDecisionRecords(),  draft: { ...createDraftRecords(), picks: { A: 'parrot', B: 'bear' }, godAnimalKey: 'parrot' }, declarations: createDeclarationRecords() },
    god: { boundPlayerId: null } } });

test('grant provider comes from the supplied grants capability and preserves the original selected identity', () => {
  const provider = { ...RULE_SET.animals.find(row => row.key === 'parrot'), key: 'cat' };
  const donor = RULE_SET.animals.find(row => row.key === 'deer');
  const animals = [provider, donor];
  const input = room(); input.current.records.draft.picks = { A: 'cat', B: 'deer' }; input.current.god = {}; input.current.records.draft.godAnimalKey = null;
  input.current.records.declarations.uses = [
    choice('cat', { id: 'generic-copy', playerId: 'A', kind: 'copy', payload: { copiedAnimalKey: 'deer' } })
  ];
  input.current.records.decisions.declarationReviews = [{ id: 'generic-copy', status: 'approved', reviewAuthority: 'human' }];
  assert.equal(isGrantProvider('cat', { animals }), true);
  assert.equal(isGrantProvider('cat', { animals: [donor] }), false);
  assert.equal(animalDefinitionFor('cat', { animals: [donor] }), undefined);
  assert.equal(animalForUse(input, choice('cat', { playerId: 'A', kind: 'use' }), { animals }), 'deer');
  const grant = deriveGrants(input, { animals }).find(row => row.origin === 'copy');
  assert.equal(grant.animalKey, 'deer');
  assert.equal(grant.selectedAnimalKey, 'cat');
  assert.equal(grant.sourceUseId, 'generic-copy');
  assert.equal(deriveGrants(input, { animals: [donor] }).some(row => row.origin === 'copy'), false);
  const missing = deriveGrants(input, { animals: [donor] }).find(row => row.animalKey === 'cat');
  assert.equal(missing.state, 'active'); // Retain an unloaded identity for unmigrated diagnostics, not a production fallback.
  const unrelated = { ...provider, copyProvider: undefined };
  assert.equal(isGrantProvider('cat', { animals: [unrelated] }), false);
  const invented = { ...provider, key: 'paper-mimic' }, inventedDonor = { ...donor, key: 'paper-recipient' };
  const synthetic = room(); synthetic.current.records.draft.picks = { A: invented.key, B: inventedDonor.key }; synthetic.current.god = {}; synthetic.current.records.draft.godAnimalKey = null;
  synthetic.current.records.declarations.uses = [
    choice(invented.key, { id: 'invented-copy', playerId: 'A', kind: 'copy', payload: { copiedAnimalKey: inventedDonor.key } })
  ];
  synthetic.current.records.decisions.declarationReviews = [{ id: 'invented-copy', status: 'approved', reviewAuthority: 'human' }];
  assert.equal(animalForUse(synthetic, choice(invented.key, { playerId: 'A', kind: 'use' }),
    { animals: [invented, inventedDonor] }), inventedDonor.key);
  assert.equal(deriveGrants(synthetic, { animals: [invented, inventedDonor] }).find(row => row.origin === 'copy').animalKey,
    inventedDonor.key);
});

test('copy prohibition comes from donor interactions rather than a copied animal name', () => {
  const provider = RULE_SET.animals.find(row => row.key === 'parrot');
  const donor = { ...RULE_SET.animals.find(row => row.key === 'deer'), interactions: {
    ...RULE_SET.animals.find(row => row.key === 'deer').interactions, copy: 'forbidden' } };
  const input = room(); input.current.records.draft.picks.B = 'deer'; input.current.god = {}; input.current.records.draft.godAnimalKey = null;
  input.current.records.declarations.uses = [
    choice('parrot', { id: 'forbidden-copy', playerId: 'A', kind: 'copy', payload: { copiedAnimalKey: 'deer' } })
  ];
  input.current.records.decisions.declarationReviews = [{ id: 'forbidden-copy', status: 'approved', reviewAuthority: 'human' }];
  assert.throws(() => animalForUse(input, choice('parrot', { playerId: 'A', kind: 'use' }), { animals: [provider, donor] }), RangeError);
  assert.throws(() => deriveGrants(input, { animals: [provider, donor] }), RangeError);
});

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
  input.current.records.declarations.uses = [
    choice('parrot', { id: 'copy', playerId: 'A', kind: 'copy', payload: { copiedAnimalKey: 'bear' } })
  ];
  input.current.records.decisions.declarationReviews = [{ id: 'copy', status: 'approved', reviewAuthority: 'human' }];
  const active = deriveGrants(input).find(item => item.origin === 'copy');
  assert.equal(active.instanceId, instanceIdFor('copy', 'A', 'bear'));
  assert.equal(active.state, 'active');
  assert.equal(animalForUse(input, choice('parrot', { playerId: 'A', kind: 'use' })), 'bear');
  input.current.records.decisions.declarationReviews[0].status = 'rejected';
  assert.equal(deriveGrants(input).find(item => item.origin === 'copy').state, 'revoked');
  assert.equal(animalForUse(input, choice('parrot', { playerId: 'A', kind: 'use',
    withdrawal: { active: true }, payload: { copiedAnimalKey: 'bear' } })), 'bear');
});

test('god §5.1: parrot borrowed and bear copied → symbiosis window and owner retained', () => {
  const input = room(); input.current.god.boundPlayerId = 'B';
  input.current.records.declarations.uses = [
    choice('parrot', { id: 'god-copy', actorType: 'god', ownerId: 'G', playerId: 'B', kind: 'copy', payload: { copiedAnimalKey: 'bear' } })
  ];
  input.current.records.decisions.declarationReviews = [{ id: 'god-copy', status: 'approved', reviewAuthority: 'human' }];
  const instance = deriveGrants(input).find(item => item.origin === 'symbiosis' && item.animalKey === 'bear');
  assert.equal(instance.owner, 'G'); assert.equal(instance.subject, 'B');
  assert.equal(instance.grantWindow.from, KERNEL_PARAMS.symbiosisFirstRound);
  input.meta.gameNumber = 2;
  assert.equal(deriveGrants(input).find(item => item.instanceId === instance.instanceId).grantWindow.from, 1);
});

test('parrot §5.1: pending copy → use cannot invent a copied ability', () => {
  const input = room();
  assert.throws(() => animalForUse(input, choice('parrot', { playerId: 'A', kind: 'use' })), RangeError);
  assert.equal(deriveGrants(input).some(item => item.origin === 'copy'), false);
});

test('parrot §5.1: prior rejected or later duplicate copy → only first current approval grants an ability', () => {
  const input = room();
  input.current.records.declarations.uses = [
    choice('parrot', { id: 'withdrawn', playerId: 'A', kind: 'copy', payload: { copiedAnimalKey: 'deer' } }),
    choice('parrot', { id: 'current', playerId: 'A', kind: 'copy', payload: { copiedAnimalKey: 'bear' } }),
    choice('parrot', { id: 'later', playerId: 'A', kind: 'copy', payload: { copiedAnimalKey: 'mouse' } })
  ];
  input.current.records.decisions.declarationReviews = [{ id: 'withdrawn', status: 'rejected' }, { id: 'current', status: 'approved', reviewAuthority: 'human' }, { id: 'later', status: 'approved', reviewAuthority: 'human' }];
  const copies = deriveGrants(input).filter(instance => instance.origin === 'copy');
  assert.equal(copies.find(instance => instance.animalKey === 'bear').state, 'active');
  assert.equal(copies.find(instance => instance.animalKey === 'bear').sourceUseId, 'current');
  assert.equal(copies.find(instance => instance.animalKey === 'deer').state, 'revoked');
  assert.equal(copies.find(instance => instance.animalKey === 'mouse').state, 'revoked');
  input.current.records.declarations.uses[1].withdrawal = { active: true };
  assert.equal(deriveGrants(input).filter(instance => instance.origin === 'copy').every(instance => instance.state === 'revoked'), true);
});

test('skunk D2: God copy approved before native copy → grants retain native, copy, symbiosis priority', () => {
  const input = room();
  input.current.records.draft.picks.B = 'skunk';
  input.current.god.boundPlayerId = 'B';
  input.current.records.declarations.uses = [
    choice('parrot', { id: 'god-first', actorType: 'god', ownerId: 'G', playerId: 'B', kind: 'copy', payload: { copiedAnimalKey: 'skunk' } }),
    choice('parrot', { id: 'native-later', playerId: 'A', kind: 'copy', payload: { copiedAnimalKey: 'skunk' } })
  ];
  input.current.records.decisions.declarationReviews = [{ id: 'god-first', status: 'approved', reviewAuthority: 'human' }, { id: 'native-later', status: 'approved', reviewAuthority: 'human' }];
  const layers = deriveGrants(input).filter(instance => instance.animalKey === 'skunk');
  assert.deepEqual(layers.map(instance => instance.origin), ['native', 'copy', 'symbiosis']);
  assert.deepEqual(layers.map(instance => instance.priority), Object.values(GRANT_PRIORITY));
  assert.deepEqual(layers.map(instance => [instance.owner, instance.subject]), [['B', 'B'], ['A', 'A'], ['G', 'B']]);
  input.current.god.boundPlayerId = null;
  assert.equal(deriveGrants(input).find(instance => instance.sourceUseId === 'god-first').state, 'pendingBinding');
});
