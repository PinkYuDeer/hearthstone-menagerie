import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { preparationWork } from '#server/engine/rules/kernel/preparation-work.mjs';
import { derive } from '#server/engine/rules/kernel/derive.mjs';
import { prepareAnimalRuntime } from '#server/engine/rules/kernel/activation-runtime.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { projectPreparation } from '#server/engine/rules/kernel/preparation.mjs';
import { canAdvance } from '#server/engine/rules/kernel/lifecycle.mjs';
import { validateDeclaration } from '#server/engine/rules/kernel/declarations.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';

const animals = [
  { key: 'elephant', status: 'released', selection: { count: 1, excludeSelf: true, ignoreBans: true } },
  { key: 'deer', status: 'released', interactions: { symbiosis: 'window' } },
];
const room = () => ({ id: 'selection-gate', meta: { phase: 'pregame', gameNumber: 2 },
  players: [{ id: 'A', name: 'Owner' }, { id: 'B', name: 'Other' }], roster: { god: { id: 'J', name: 'Judge' } },
  current: { records: { decisions: createDecisionRecords(),  draft: { ...createDraftRecords(), picks: { A: 'elephant', B: 'deer' }, godAnimalKey: 'deer' }, declarations: createDeclarationRecords(),
    facts: createFactRecords(), receipts: createReceiptRecords(), observations: createObservationRecords() },
    god: {} } });

test('an unconfirmed ability choice is a non-waivable start gate and reveals no candidate identities in preparation', () => {
  const input = room(), rules = createRuleSet(animals, { facts: FACT_DEFINITIONS });
  const state = { obligationState: {} };
  const prepare = () => {
    const derived = derive(rules, input), runtime = prepareAnimalRuntime({ ...derived, constraints: rules.constraints });
    Object.assign(state, derived, { activations: runtime.activations });
    return preparationWork(input, state, { animals });
  };
  state.preparationInputs = prepare();
  assert.deepEqual(state.preparationInputs.selections, [{ ownerId: 'A', actorType: 'player', confirmed: false }]);
  const progress = projectPreparation(input, state, 'pre');
  assert.equal(progress.ready, false);
  assert.equal(progress.participants.find(row => row.id === 'A').status, 'pending');
  assert.equal(JSON.stringify(progress).includes('elephant'), false);
  const blocked = canAdvance(input, state, 'pregame', 'playing', { skipPregamePlayerIds: [] });
  assert.equal(blocked.ok, false);
  assert.ok(blocked.blockers.some(row => row.code === 'ability_selection'));
  input.current.records.draft.abilitySelections = { A: { animalKey: 'elephant', options: ['deer'],
    chosenAnimalKey: 'deer', status: 'pending' } };
  state.preparationInputs = prepare();
  assert.equal(canAdvance(input, state, 'pregame', 'playing').ok, false);
  input.current.records.draft.abilitySelections.A.status = 'confirmed';
  state.preparationInputs = prepare();
  assert.equal(canAdvance(input, state, 'pregame', 'playing').ok, true);
  assert.equal(projectPreparation(input, state, 'pre').ready, true);
  assert.equal(preparationWork(input, state, { animals: [] }).selections.length, 0,
    'explicitly absent definitions are never filled from the global registry');
});

test('explicit grant declaration availability is shared by validation and preparation, not inferred from missing uses', () => {
  const available = ({ origin, fromRound }) => origin !== 'symbiosis' || fromRound <= 7;
  const definition = { key: 'deer', status: 'released', archetype: 'declaredScore', params: {},
    interactions: { copy: 'allowed' }, declare: { stages: ['pre'], charges: 1, acceptance: 'auto', available,
      targets: { count: 0 }, crossGame: {}, schema: { type: 'object', properties: {}, additionalProperties: false } } };
  const input = room();
  input.current.records.draft.picks = { A: 'deer', B: 'deer' };
  input.meta.gameNumber = 1;
  input.current.records.draft.godAnimalKey = 'deer';
  input.current.god = { boundPlayerId: null };
  const instance = { instanceId: 'symbiosis:J:deer', animalKey: 'deer', definition,
    origin: 'symbiosis', owner: 'J', subject: null, state: 'pendingBinding', grantWindow: { from: 9, until: 100 } };
  const rules = createRuleSet([definition], { facts: FACT_DEFINITIONS });
  const prepare = () => {
    const derived = derive(rules, input), instances = [instance];
    const runtime = prepareAnimalRuntime({ ...derived, instances, constraints: rules.constraints });
    return preparationWork(input, { ...derived, instances, activations: runtime.activations }, rules);
  };
  assert.equal(prepare().declarations.length, 0);
  assert.throws(() => validateDeclaration(rules, input, { actorType: 'god', ownerId: 'J', animalKey: 'deer', payload: {} }),
    { code: 'unavailable_declaration', status: 409 });
  instance.grantWindow.from = 1;
  input.current.god.effectStartRound = 1;
  input.current.god.boundPlayerId = 'A';
  instance.subject = 'A';
  instance.state = 'active';
  assert.equal(prepare().declarations.length, 1);
  const checked = validateDeclaration(rules, input,
    { actorType: 'god', ownerId: 'J', animalKey: 'deer', payload: {} });
  assert.equal(checked.animalKey, 'deer');
  assert.equal(checked.effectiveFromRound, 1, 'validation uses the same explicit grant window as preparation');
  definition.records = { preparation: () => false };
  delete definition.declare.available;
  assert.equal(prepare().declarations.length, 1,
    'the older timing-only reader cannot waive an unsubmitted declaration');
});

test('声明抑制只读实际时钟与同scope当前回合，payload不能伪造过去时机，共生保持独立', () => {
  const definition = { key: 'deer', status: 'released', archetype: 'declaredScore', params: {},
    interactions: { copy: 'allowed' }, declare: { stages: ['during'], charges: 1, acceptance: 'auto',
      targets: { count: 0 }, crossGame: {}, schema: { type: 'object', properties: { gameRound: { type: 'integer' } }, additionalProperties: false } } };
  const input = room(), set = createRuleSet([definition]); input.meta.phase = 'playing'; input.current.records.draft.picks.A = 'deer';
  input.current.god.boundPlayerId = 'A';
  const scope = { roomId: input.id, roomRound: 2, attemptId: null, gameUuid: null };
  const suppression = { scope, windows: [{ scope, targetId: 'A', gameRound: 4 }] };
  const declare = { playerId: 'A', payload: { gameRound: 1 } };
  assert.throws(() => validateDeclaration(set, input, declare,
    { suppression, clock: { state: 'known', value: { gameRound: 4, phase: 'combat' } } }), { code: 'ABILITY_SUPPRESSED', status: 409 });
  assert.throws(() => validateDeclaration(set, input, declare,
    { suppression, clock: { state: 'unknown' } }), { code: 'suppression_clock_unresolved', status: 409 });
  assert.doesNotThrow(() => validateDeclaration(set, input, declare,
    { suppression, clock: { state: 'known', value: { gameRound: 5, phase: 'combat' } } }));
  assert.doesNotThrow(() => validateDeclaration(set, input, { actorType: 'god', ownerId: 'J', payload: {} },
    { suppression, clock: { state: 'unknown' } }));
  assert.doesNotThrow(() => validateDeclaration(set, input, declare,
    { suppression: { ...suppression, scope: { ...scope, roomRound: 1 } }, clock: { state: 'unknown' } }));
});

test('动物validate只获得同所有者/实际能力/kind的已用输入，中断仍占次数、更正排除自身且不可变', () => {
  let inspected;
  const definition = { key: 'deer', status: 'released', archetype: 'declaredScore', params: {},
    interactions: { copy: 'allowed' }, declare: { stages: ['pre'], charges: 3, acceptance: 'auto',
      targets: { count: 0 }, crossGame: {}, schema: { type: 'object', properties: {}, additionalProperties: false },
      validate(_payload, context) { inspected = context; } } };
  const input = room(), set = createRuleSet([definition]); input.current.records.draft.picks = { A: 'deer', B: 'deer' };
  const original = { id: 'own', playerId: 'A', ownerId: 'A', actorType: 'player', animalKey: 'deer', kind: 'use', payload: {}, revision: 0, withdrawal: { active: false } };
  input.current.records.declarations.uses = [original, { ...original, id: 'other-owner', playerId: 'B', ownerId: 'B' },
    { ...original, id: 'interrupted', withdrawal: { active: true } }, { ...original, id: 'retired' }, { ...original, id: 'different-kind', kind: 'copy' }];
  input.current.records.decisions.declarationReviews = [{ id: 'own', status: 'approved', reviewAuthority: 'human' }, { id: 'other-owner', status: 'approved', reviewAuthority: 'human' },
    { id: 'interrupted', status: 'rejected', interruption: { consumesCharge: true } },
    { id: 'retired', status: 'rejected' }, { id: 'different-kind', status: 'approved', reviewAuthority: 'human' }];
  const clock = { state: 'known', value: { gameRound: 6, phase: 'combat' } };
  validateDeclaration(set, input, { ...original, payload: {} }, { excludeUseId: 'own', clock });
  assert.deepEqual(inspected.ownedUses.map(use => use.id), ['interrupted']);
  assert.equal(inspected.clock, clock);
  assert.equal(Object.isFrozen(inspected.ownedUses[0].payload), true);
  assert.throws(() => inspected.ownedUses.push(original), TypeError);
  definition.declare.charges = 1;
  const limited = createRuleSet([definition]);
  assert.throws(() => validateDeclaration(limited, input, { playerId: 'A', payload: {} }), { status: 409 });
  input.current.records.declarations.uses = [{ ...original, withdrawal: { active: true } }];
  input.current.records.decisions.declarationReviews = [{ id: original.id, status: 'rejected' }];
  assert.throws(() => validateDeclaration(limited, input, { playerId: 'A', payload: {} },
    { suppression: { interruptions: [{ useId: original.id }] } }), { status: 409 });
});
