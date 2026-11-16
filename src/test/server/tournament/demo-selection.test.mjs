import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { submittedUse, setDeclarations } from '#test/server/support/declaration-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { DemoController } from '#server/tournament/demo.mjs';
import { effectiveRole } from '#server/tournament/demo-rules.mjs';
import { demoAnimalInputPlan, demoBoardNeeded, demoCoverageMetrics } from '#server/tournament/demo-facts.mjs';

const choice = (status, chosenAnimalKey = null) => ({ animalKey: 'chameleon', status,
  options: ['pufferfish', 'rabbit', 'lion'], chosenAnimalKey });
function roomFor(actorType, record) {
  const ownerId = actorType === 'god' ? 'god' : 'p1';
  return { meta: { phase: 'pregame', gameNumber: 1 }, players: [{ id: 'p1' }, { id: 'p2' }], roster: { god: { id: 'god' } },
    current: { records: { decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: { ...createDraftRecords(),
      picks: { p1: actorType === 'god' ? 'turtle' : 'chameleon', p2: 'bear' },
      godAnimalKey: actorType === 'god' ? 'chameleon' : null, abilitySelections: record ? { [ownerId]: record } : {} } },
      god: actorType === 'god' ? { boundPlayerId: 'p1' } : {} } };
}
const selectionDriver = { internal: room => room, botToken: (_room, id) => `token-${id}`,
  frozen: () => false, choose: options => options[0] };

test('selection plans propose as owner and confirm as judge, without drawing or mutating candidates', () => {
  for (const [actorType, record, command, token] of [
    ['player', null, 'prepare_animal_choice', 'token-p1'],
    ['player', choice('drawn'), 'choose_animal_form', 'token-p1'],
    ['player', choice('pending', 'rabbit'), 'confirm_animal_form', 'judge'],
    ['god', null, 'prepare_animal_choice', 'judge'],
    ['god', choice('drawn'), 'confirm_animal_form', 'judge'],
  ]) {
    const room = roomFor(actorType, record), before = structuredClone(room);
    const plan = DemoController.prototype.selectionPlan.call(selectionDriver, room, 'judge');
    assert.equal(plan.payload.type, command, `${actorType}:${record?.status}`);
    assert.equal(plan.token, token);
    if (command !== 'prepare_animal_choice') assert.equal(plan.payload.animalKey, record.chosenAnimalKey ?? record.options[0]);
    assert.deepEqual(room, before);
  }
  for (const actorType of ['player', 'god']) {
    assert.equal(DemoController.prototype.selectionPlan.call(selectionDriver,
      roomFor(actorType, choice('confirmed', 'rabbit')), 'judge'), null);
  }
  const playing = roomFor('player', null); playing.meta.phase = 'playing';
  assert.equal(DemoController.prototype.selectionPlan.call(selectionDriver, playing, 'judge'), null);
});

test('declaration and fact plans read the confirmed ability but preserve the selected source identity', () => {
  for (const actorType of ['player', 'god']) {
    const room = roomFor(actorType, choice('confirmed', 'rabbit'));
    const source = { actorType, ownerId: actorType === 'god' ? 'god' : 'p1', playerId: 'p1',
      animalKey: 'chameleon', token: 'owner' };
    const driver = { internal: room => room, sources: () => [source],
      payloads: (_room, _source, animalKey) => { assert.equal(animalKey, 'rabbit'); return [{ gameRound: 1, effectiveRound: 2 }]; },
      declaration: (_room, _source, animalKey) => { assert.equal(animalKey, 'chameleon'); return true; },
      planned: (_room, _source, animalKey) => ({ animalKey }) };
    assert.deepEqual(DemoController.prototype.skillPlans.call(driver, room, 'judge'), [{ animalKey: 'rabbit' }]);
    assert.equal(effectiveRole(room, source), 'rabbit');
    const physical = roomFor(actorType, choice('confirmed', 'pufferfish'));
    assert.equal(demoBoardNeeded(physical), true, `${actorType} resolved fact dependencies`);
    const native = structuredClone(physical);
    if (actorType === 'god') native.current.records.draft.godAnimalKey = 'pufferfish';
    else native.current.records.draft.picks.p1 = 'pufferfish';
    assert.deepEqual(demoCoverageMetrics(physical, 'p1'), demoCoverageMetrics(native, 'p1'));
  }
});


test('owner-only selection passes pending confirmations to find another owner without inventing judge authority', () => {
  const room = roomFor('player', choice('pending', 'rabbit'));
  room.current.records.draft.picks.p2 = 'chameleon';
  assert.deepEqual(DemoController.prototype.selectionPlan.call(selectionDriver, room, null), {
    token: 'token-p2', playerId: 'p2', animalKey: 'chameleon',
    payload: { type: 'prepare_animal_choice', ownerId: 'p2' },
  });
});

test('isolated decision plans read registration schemas and obligation observations through ordinary input commands', () => {
  const room = roomFor('player', null); room.meta.phase = 'playing'; room.current.records.draft.picks.p1 = 'koala';
  setDeclarations(room, { uses: [submittedUse({ id: 'sleep-use', playerId: 'p1', animalKey: 'koala', payload: { gameRound: 4 } })], reviews: [{ id: 'sleep-use', status: 'approved' }] });
  room.current.obligations = { announcement: { state: 'open', kind: 'decide',
    instanceId: 'native:p1:koala', useId: 'sleep-use', content: { gameRound: 4,
      boundary: { observedRound: 3, boundary: 'before_combat_3s' }, reason: 'awaitingAnnouncement' } } };
  const before = structuredClone(room);
  const plan = demoAnimalInputPlan(room, 'judge');
  assert.deepEqual(plan.payload, { type: 'record_animal_input', instanceId: 'native:p1:koala',
    useId: 'sleep-use', registrationId: 'released', payload: { confirmed: true, subjectAlive: true,
      observedRound: 3, boundary: 'before_combat_3s' } });
  assert.deepEqual(room, before, 'planning never records an input');
  assert.equal(demoAnimalInputPlan(room, null), null, 'owner bots cannot fabricate judge observations');
  room.current.obligations.announcement.state = 'completed';
  assert.equal(demoAnimalInputPlan(room, 'judge'), null);
});


test('isolated ability-input fact needs resolve their registered participant basis, not a per-animal voter list', () => {
  const room = roomFor('player', null); room.meta.phase = 'postgame'; room.current.records.draft.picks.p1 = 'dung-beetle';
  setDeclarations(room, { uses: [submittedUse({ id: 'beetle-use', playerId: 'p1', animalKey: 'dung-beetle', payload: { tavernTier: 3 } })], reviews: [{ id: 'beetle-use', status: 'approved' }] });
  room.current.obligations = { vote: { state: 'open', kind: 'fact',
    instanceId: 'beetle-use:need.ability.input:encoded-query', content: { query: { kind: 'ability.input', op: 'get',
      key: { registrationId: 'ballot', voterKind: 'player', voterId: 'p2' } } } } };
  const before = structuredClone(room);
  const plan = demoAnimalInputPlan(room, 'judge', { choose: values => values.at(-1) });
  assert.deepEqual(plan.payload, { type: 'record_animal_input', instanceId: 'native:p1:dung-beetle',
    useId: 'beetle-use', registrationId: 'ballot', participant: { kind: 'player', id: 'p2' }, payload: { vote: false } });
  assert.deepEqual(room, before);
  assert.equal(demoAnimalInputPlan(room, null), null);
});
