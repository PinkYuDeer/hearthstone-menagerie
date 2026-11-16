import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { DemoController } from '#server/tournament/demo.mjs';

// Stage 09 task 5 (auto seed 26): a passive grant such as a God-borrowed rooster has no
// declaration, so its championship-armor report names the subject (and for the God the owner),
// the same shape the animal-source fixtures record; a request id of null was rejected.
const room = check => ({ id: 'room', phase: 'postgame', meta: { gameNumber: 2 }, players: [{ id: 'P5' }],
  current: { records: { decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: { ...createDraftRecords(), picks: { P5: 'elephant' }, godAnimalKey: 'rooster' } , facts: { ...createFactRecords(), eliminationRounds: {} }}, god: {},
    battleReports: [], combatEvents: [],
    postgamePreparation: { combatReady: true, armorChecks: [{ required: true, status: 'waiting',
      animalKey: 'rooster', gameRound: 18, ...check }] } } });

test('demo armor plan: passive God check → report by subject, God actor and owner, never a null request', () => {
  const plan = new DemoController(null, { random: () => 0 }).armorCheckPlan(room({ skillRequestId: null, participantId: 'god-1', playerId: 'P5', kind: 'god' }), 'judge');
  assert.equal(plan.token, 'judge');
  assert.deepEqual(plan.payload, { type: 'record_skill_battle', playerId: 'P5', actorType: 'god', ownerId: 'god-1',
    metric: 'armored_win', gameRound: 18, armor: 0 });
});

test('demo armor plan: declared check → report by its request', () => {
  const plan = new DemoController(null, { random: () => 0 }).armorCheckPlan(room({ skillRequestId: 'use-1', participantId: 'god-1', playerId: 'P5', kind: 'god' }), 'judge');
  assert.deepEqual(plan.payload, { type: 'record_skill_battle', skillRequestId: 'use-1', metric: 'armored_win', gameRound: 18, armor: 0 });
});
