import test from 'node:test';
import assert from 'node:assert/strict';
import { submittedUse, setDeclarations } from '#test/server/support/declaration-fixtures.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { derive, deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { prepareAnimalRuntime } from '#server/engine/rules/kernel/activation-runtime.mjs';
import { instanceIdFor } from '#server/engine/rules/kernel/grants.mjs';
import { room, sessions, ids, at, physicalFact } from '#test/server/engine/room/support/fixture.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';

// This fake definition exercises the production registered-input command. No
// shipped animal, ballot arithmetic, UI, or rule-loader discovery is involved.
function fixture({ invalidUse = false } = {}) {
  const observedContexts = [];
  const registration = { id: 'ballot', kind: 'fact-record', actors: ['audience', 'judge'], phases: ['settlement'],
    command: 'record_animal_input', visibility: 'public',
    schema: { type: 'object', required: ['vote'], additionalProperties: false, properties: { vote: { type: 'boolean' } } },
    participants: ({ room }) => [...stored(room).live.rankings.slice(0, 4).map(id => ({ participant: { kind: 'player', id } })),
      { participant: { kind: 'god', id: 'G' } }],
    authorize(context) {
      observedContexts.push(context);
      const allowed = context.participant?.kind === 'player' && stored(context.room).live.rankings.slice(0, 4).includes(context.participant.id)
        || context.participant?.kind === 'god' && context.participant.id === 'G';
      return allowed && (context.actor.role === 'judge'
        || context.actor.role === 'player' && context.participant.kind === 'player'
          && context.actor.playerId === context.participant.id);
    },
    basis: context => ({ voters: [...stored(context.room).live.rankings.slice(0, 4).sort().map(id => ({ kind: 'player', id })),
      { kind: 'god', id: 'G' }] }),
  };
  const definition = { key: 'cat', archetype: 'declaredScore', status: 'released', uses: [], params: {}, catalog: { skill: 'Ballot' },
    declare: { stages: ['pre'], charges: 1, schema: { type: 'object', properties: {}, additionalProperties: false } },
    interactions: { targeting: 'notDirected', immunity: 'none', reflection: 'none', armor: 'none', copy: 'allowed', symbiosis: 'window' },
    registrations: [registration, { ...registration, id: 'private', visibility: 'judge' }],
    emit: () => ({ effects: [], needs: [] }) };
  const ruleSet = createRuleSet([definition], { facts: FACT_DEFINITIONS });
  const input = room({ phase: 'settlement' });
  setStored(input, 'god', { id: 'G', name: 'Judge' });
  setStored(input, 'plannedGames', 1);
  stored(input).draft.picks = { A: 'cat' };
  setDeclarations(input, { uses: [submittedUse({ id: 'input-use', playerId: 'A', animalKey: 'cat', submittedPhase: 'pre' })], reviews: [{ id: 'input-use', status: invalidUse ? 'pending' : 'approved', ...(invalidUse ? {} : { reviewAuthority: 'human' }), approvedAt: at }] });
  for (const [index, playerId] of ids.entries()) physicalFact(input, 'placement.final', { playerId }, { rank: index + 1 }, `place:${playerId}`);
  physicalFact(input, 'game.terminal', { kind: 'rules' }, { gameRound: 20 }, 'terminal');
  let sequence = 0;
  const engine = new RoomEngine({ sessions: sessions(), rooms: { room: input } }, {
    ruleSet, derive: (_set, value) => deriveScores(ruleSet, value), now: () => at, id: () => `ability-input-${++sequence}`,
  });
  const instanceId = instanceIdFor('native', 'A', 'cat');
  const payload = { instanceId, useId: 'input-use', registrationId: 'ballot', participant: { kind: 'player', id: 'A' }, payload: { vote: true } };
  const action = (fields = {}, token = 'player-A') => engine.action('room', token, { type: 'record_animal_input',
    revision: engine.roomRevision('room'), ...payload, ...fields });
  return { engine, action, payload, instanceId, registration, observedContexts, ruleSet };
}

test('registered animal input: real player authority, schema and immutable callback context guard an append-only correction', () => {
  const f = fixture();
  f.action({ operationId: 'input-operation-0001' });
  const saved = stored(f.engine.getPrivateRoom('room')).facts.abilityInputs;
  assert.equal(saved.length, 1);
  assert.equal(saved[0].payload.vote, true);
  assert.deepEqual(saved[0].actor, { role: 'player', id: 'A', playerId: 'A', name: 'A' });
  const revision = stored(f.engine.getPrivateRoom('room')).revision;
  f.action({ operationId: 'input-operation-0001', revision: revision - 1 });
  assert.equal(stored(f.engine.getPrivateRoom('room')).revision, revision);
  assert.equal(stored(f.engine.getPrivateRoom('room')).facts.abilityInputs.length, 1);
  f.action({ payload: { vote: false }, operationId: 'input-operation-0002' }, 'judge');
  const corrected = stored(f.engine.getPrivateRoom('room')).facts.abilityInputs;
  assert.equal(corrected.length, 2);
  assert.equal(corrected[0].payload.vote, true);
  assert.equal(corrected[1].supersedesId, corrected[0].id);
  assert.equal(corrected[1].actor.role, 'judge');
  const context = f.observedContexts[0];
  assert.equal(Object.isFrozen(context), true);
  assert.equal(Object.isFrozen(context.room), true);
  assert.equal(context.engine, undefined);
  assert.equal(context.token, undefined);
  assert.equal(context.session?.token, undefined);
  assert.equal(stored(context.room).players[0].sessionToken, undefined);
  assert.throws(() => { context.actor.role = 'judge'; }, TypeError);
  const before = f.engine.serialize();
  assert.throws(() => f.action({ participant: { kind: 'player', id: 'B' } }), { status: 403 });
  assert.throws(() => f.action({ participant: { kind: 'god', id: 'G' } }), { status: 403 });
  assert.throws(() => f.action({ payload: { vote: 'yes' } }), { status: 400 });
  assert.throws(() => f.action({ animalKey: 'cat', actor: { role: 'judge' } }), { status: 400 });
  assert.deepEqual(f.engine.serialize(), before);
});

// Whether a page shows any recorded ballot answer.
const votesShown = page => page.registrations.some(row => row.values?.payload && Object.hasOwn(row.values.payload, 'vote'));

test('registered animal input: invalid active source fails; qualified inputs survive real settlement archive and private projection', () => {
  const invalid = fixture({ invalidUse: true });
  assert.throws(() => invalid.action(), { status: 409 });
  const f = fixture();
  assert.throws(() => f.action({ instanceId: 'native:other:cat' }), { status: 409 });
  f.action({ registrationId: 'private' }, 'judge');
  const snapshot = f.engine.serialize();
  assert.equal(votesShown(f.engine.getRoomPage('room', 'judge')), true);
  assert.equal(votesShown(f.engine.getRoomPage('room', 'observer')), false);
  assert.deepEqual(f.engine.serialize(), snapshot);
  f.engine.action('room', 'judge', { type: 'confirm_settlement', revision: f.engine.roomRevision('room') });
  const finished = f.engine.getPrivateRoom('room');
  assert.equal(stored(finished).phase, 'finished');
  assert.equal(stored(finished).games[0].records.facts.abilityInputs.length, 1);
  assert.deepEqual(stored(finished).games[0].records.facts.abilityInputs[0].payload, { vote: true });
  assert.equal(votesShown(f.engine.getRoomPage('room', 'observer')), false);
});

test('registered animal inputs retain original F audit, scope and basis beside their exact activation identity', () => {
  const f = fixture();
  f.action();
  const snapshot = f.engine.getPrivateRoom('room'), before = structuredClone(snapshot);
  const graph = derive(f.ruleSet, snapshot);
  const prepared = prepareAnimalRuntime({ ...graph, constraints: f.ruleSet.constraints });
  const activation = prepared.activations.find(row => row.instance.instanceId === f.instanceId);
  assert.ok(activation);
  assert.equal(activation.use.id, 'input-use');
  const context = prepared.contextFor(activation), row = context.records.facts.abilityInputs[0];
  assert.equal(row.useId, activation.use.id);
  assert.equal(row.instanceId, activation.instance.instanceId);
  assert.deepEqual(row, stored(before).facts.abilityInputs[0]);
  assert.deepEqual(row.scope, { roomId: 'room', roomRound: 1, attemptId: null, gameUuid: null });
  assert.deepEqual(row.basis, { voters: [...ids.slice(0, 4).map(id => ({ kind: 'player', id })), { kind: 'god', id: 'G' }] });
  assert.equal(row.supersedesId, null);
  assert.equal(row.recordedAt, at);
  assert.deepEqual(row.actor, { role: 'player', id: 'A', playerId: 'A', name: 'A' });
  assert.equal(Object.hasOwn(context, 'decisions'), false);
  assert.throws(() => { row.payload.vote = false; }, TypeError);
  // Selection is enforced at the real input command, never by a mirrored J list.
  assert.throws(() => f.action({ useId: 'another-use' }), { status: 409 });
  assert.throws(() => f.action({ instanceId: 'native:other:cat' }), { status: 409 });
  assert.deepEqual(snapshot, before);
  assert.deepEqual(f.engine.getPrivateRoom('room'), before);
});
