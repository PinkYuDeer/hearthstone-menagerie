import test from 'node:test';
import assert from 'node:assert/strict';
import { submittedUse, setDeclarations } from '#test/server/support/declaration-fixtures.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { instanceIdFor } from '#server/engine/rules/kernel/grants.mjs';
import { roomRecords } from '#server/engine/rules/adapters/room-records.mjs';
import { createAnimalContext } from '#server/engine/rules/kernel/context.mjs';
import { room, sessions, ids, at, physicalFact } from '#test/server/engine/room/support/fixture.mjs';

// This fake definition exercises the production registered-input command. No
// shipped animal, ballot arithmetic, UI, or rule-loader discovery is involved.
function fixture({ invalidUse = false } = {}) {
  const observedContexts = [];
  const registration = { id: 'ballot', kind: 'fact-record', actors: ['audience', 'judge'], phases: ['settlement'],
    command: 'record_animal_input', visibility: 'public',
    schema: { type: 'object', required: ['vote'], additionalProperties: false, properties: { vote: { type: 'boolean' } } },
    authorize(_data, context) {
      observedContexts.push(context);
      const allowed = context.participant?.kind === 'player' && context.room.current.rankings.slice(0, 4).includes(context.participant.id)
        || context.participant?.kind === 'god' && context.participant.id === 'G';
      return allowed && (context.actor.role === 'judge'
        || context.actor.role === 'player' && context.participant.kind === 'player'
          && context.actor.playerId === context.participant.id);
    },
    basis: context => ({ voters: [...context.room.current.rankings.slice(0, 4).sort().map(id => ({ kind: 'player', id })),
      { kind: 'god', id: 'G' }] }),
  };
  const definition = { key: 'cat', archetype: 'declaredScore', status: 'released', uses: [], params: {},
    declare: { stages: ['pre'], charges: 1, schema: { type: 'object', properties: {}, additionalProperties: false } },
    interactions: { targeting: 'notDirected', immunity: 'none', reflection: 'none', armor: 'none', copy: 'allowed', symbiosis: 'window' },
    registrations: [registration, { ...registration, id: 'private', visibility: 'judge' }],
    emit: () => ({ effects: [], needs: [] }) };
  const ruleSet = createRuleSet([definition], { facts: FACT_DEFINITIONS });
  const input = room({ phase: 'settlement' });
  input.god = { id: 'G', name: 'Judge' };
  input.plannedRounds = 1;
  input.current.records.draft.picks = { A: 'cat' };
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
    revision: engine.getPrivateRoom('room').revision, ...payload, ...fields });
  return { engine, action, payload, instanceId, registration, observedContexts, ruleSet };
}

test('registered animal input: real player authority, schema and immutable callback context guard an append-only correction', () => {
  const f = fixture();
  const first = f.action({ operationId: 'input-operation-0001' });
  const saved = f.engine.getPrivateRoom('room').current.records.facts.abilityInputs;
  assert.equal(saved.length, 1);
  assert.equal(saved[0].payload.vote, true);
  assert.deepEqual(saved[0].actor, { role: 'player', id: 'A', playerId: 'A', name: 'A' });
  const revision = f.engine.getPrivateRoom('room').revision;
  f.action({ operationId: 'input-operation-0001', revision: revision - 1 });
  assert.equal(f.engine.getPrivateRoom('room').revision, revision);
  assert.equal(f.engine.getPrivateRoom('room').current.records.facts.abilityInputs.length, 1);
  assert.equal((first.current?.abilityInputs ?? first.abilityInputs ?? []).length, 1);
  assert.equal((first.current?.abilityInputs ?? first.abilityInputs)[0].payload.vote, true);
  f.action({ payload: { vote: false }, operationId: 'input-operation-0002' }, 'judge');
  const corrected = f.engine.getPrivateRoom('room').current.records.facts.abilityInputs;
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
  assert.equal(context.room.players[0].sessionToken, undefined);
  assert.throws(() => { context.actor.role = 'judge'; }, TypeError);
  const before = f.engine.serialize();
  assert.throws(() => f.action({ participant: { kind: 'player', id: 'B' } }), { status: 403 });
  assert.throws(() => f.action({ participant: { kind: 'god', id: 'G' } }), { status: 403 });
  assert.throws(() => f.action({ payload: { vote: 'yes' } }), { status: 400 });
  assert.throws(() => f.action({ animalKey: 'cat', actor: { role: 'judge' } }), { status: 400 });
  assert.deepEqual(f.engine.serialize(), before);
});

test('registered animal input: invalid active source fails; qualified inputs survive real settlement archive and private projection', () => {
  const invalid = fixture({ invalidUse: true });
  assert.throws(() => invalid.action(), { status: 409 });
  const f = fixture();
  assert.throws(() => f.action({ instanceId: 'native:other:cat' }), { status: 409 });
  f.action({ registrationId: 'private' }, 'judge');
  const snapshot = f.engine.serialize();
  assert.equal(f.engine.getRoom('room', 'observer').current.abilityInputs?.length ?? 0, 0);
  assert.deepEqual(f.engine.serialize(), snapshot);
  f.engine.action('room', 'judge', { type: 'confirm_settlement', revision: f.engine.getPrivateRoom('room').revision });
  const finished = f.engine.getPrivateRoom('room');
  assert.equal(finished.phase, 'finished');
  assert.equal(finished.rounds[0].records.facts.abilityInputs.length, 1);
  assert.deepEqual(finished.rounds[0].records.facts.abilityInputs[0].payload, { vote: true });
  assert.equal(f.engine.getRoom('room', 'observer').rounds[0].abilityInputs?.length ?? 0, 0);
});

test('registered animal input decisions retain audit and exact use-instance filtering without altering their source record', () => {
  const f = fixture();
  f.action();
  const snapshot = f.engine.getPrivateRoom('room'), before = structuredClone(snapshot);
  const records = roomRecords(snapshot), row = records.decisions.find(row => row.kind === 'abilityInput');
  assert.equal(row.useId, 'input-use');
  assert.equal(row.instanceId, f.instanceId);
  const input = deriveScores(f.ruleSet, snapshot);
  const instance = input.instances.find(row => row.instanceId === f.instanceId);
  const context = createAnimalContext({ definition: instance.definition,
    activation: { instance, use: { useId: 'input-use' }, window: instance.grantWindow }, facts: input.facts,
    instances: input.instances, records, scoreInputs: input.scoreInputs });
  assert.equal(context.decisions.filter(row => row.kind === 'abilityInput').length, 1);
  const other = createAnimalContext({ definition: instance.definition,
    activation: { instance: { ...instance, instanceId: 'native:other:cat' }, use: { useId: 'input-use' }, window: instance.grantWindow },
    facts: input.facts, instances: input.instances, records, scoreInputs: input.scoreInputs });
  assert.equal(other.decisions.filter(row => row.kind === 'abilityInput').length, 0);
  row.payload.vote = false;
  assert.deepEqual(snapshot, before);
});
