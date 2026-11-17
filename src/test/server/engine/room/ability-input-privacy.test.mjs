import test from 'node:test';
import assert from 'node:assert/strict';
import { projectAbilityInputs } from '#server/engine/rules/adapters/ability-input-projection.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { instanceIdFor } from '#server/engine/rules/kernel/grants.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { publicRoom } from '#server/engine/room/public-room.mjs';
import { loadAnimal } from '#server/engine/rules/animal-registry.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { room as fixtureRoom, sessions } from '#test/server/engine/room/support/fixture.mjs';
import { buildRoom, setStored, stored } from '#test/server/support/room-builder.mjs';

const interactions = { targeting: 'notDirected', immunity: 'none', reflection: 'none',
  armor: 'none', copy: 'allowed', symbiosis: 'window' };
const definitions = [
  { key: 'elephant', interactions, registrations: [
    { id: 'ballot', visibility: 'public' }, { id: 'secret', visibility: 'owner_private' }, { id: 'audit' },
  ] },
  { key: 'deer', interactions, registrations: [{ id: 'secret', visibility: 'owner_private' }] },
];
const scope = { roomId: 'privacy', roomRound: 2, attemptId: null, gameUuid: null };
const context = () => buildRoom({ id: scope.roomId, game: 2, players: ['A', 'B'], god: { id: 'J' },
  draft: { picks: { A: 'elephant', B: 'deer' }, godAnimalKey: 'elephant' }, binding: { boundPlayerId: 'B', effectStartRound: 1 } });
const input = (registrationId, patch = {}) => ({ id: registrationId,
  instanceId: instanceIdFor('native', 'A', 'elephant'), useId: null, animalKey: 'elephant', registrationId,
  scope, participant: { id: 'B', kind: 'player' }, basis: { privateCoordinate: 'judge only' },
  payload: { vote: true }, actor: { role: 'judge', id: 'J', name: 'Judge', token: 'must-not-leak' },
  recordedAt: '2026-11-13T00:00:00Z', supersedesId: null, secretExtra: 'must-not-leak', ...patch });
const ids = rows => rows.map(row => row.id);

test('registered input privacy is default-private, definition-owned and source-owner scoped, never God-host scoped', () => {
  const room = context();
  stored(room).facts.abilityInputs = ['ballot', 'secret', 'audit', 'unknown'].map(id => input(id));
  stored(room).facts.abilityInputs.push(input('secret', { id: 'god-secret',
    instanceId: instanceIdFor('symbiosis', 'J', 'elephant') }));
  stored(room).facts.abilityInputs.push(input('ballot', { id: 'stale', scope: { ...scope, roomRound: 1 } }));
  const before = structuredClone(room), options = createRuleSet(definitions);
  assert.deepEqual(ids(projectAbilityInputs(room, stored(room).live, {}, options)), ['ballot']);
  assert.deepEqual(ids(projectAbilityInputs(room, stored(room).live, { playerId: 'A' }, options)), ['ballot', 'secret']);
  assert.deepEqual(ids(projectAbilityInputs(room, stored(room).live, { playerId: 'B' }, options)), ['ballot']);
  const judge = projectAbilityInputs(room, stored(room).live, { isJudge: true }, options);
  assert.deepEqual(ids(judge), ['ballot', 'secret', 'audit', 'god-secret']);
  const publicRows = projectAbilityInputs(room, stored(room).live, {}, options);
  assert.equal(publicRows[0].basis, undefined);
  assert.equal(publicRows[0].actor.token, undefined);
  assert.equal(publicRows[0].secretExtra, undefined);
  assert.deepEqual(publicRows[0].payload, { vote: true });
  publicRows[0].payload.vote = false;
  assert.deepEqual(room, before);
});

test('locked animal choices are visible only to their actual owner and judges, and become public in a confirmed archive', () => {
  const room = setStored(setStored(fixtureRoom(), 'game', 2), 'god', { id: 'J', name: 'Judge' });
  stored(room).draft.picks = { A: 'elephant', B: 'deer' };
  stored(room).draft.godAnimalKey = 'elephant';
  stored(room).decisions.godBinding = { playerId: 'B', gameRound: 1 };
  stored(room).draft.abilitySelections = {
    A: { ownerId: 'A', animalKey: 'elephant', actorType: 'player', options: ['deer'],
      chosenAnimalKey: 'deer', status: 'confirmed', history: [] },
    J: { ownerId: 'J', animalKey: 'elephant', actorType: 'god', options: ['deer'],
      chosenAnimalKey: 'deer', status: 'pending', history: [] },
  };
  const chooser = { ...loadAnimal('elephant'), selection: { count: 1, excludeSelf: true, ignoreBans: true } };
  const ruleSet = createRuleSet([chooser, loadAnimal('deer')], { facts: FACT_DEFINITIONS });
  const engine = new RoomEngine({ sessions: sessions(), rooms: { room } }, { ruleSet });
  const before = engine.serialize();
  const choices = token => engine.getRoom('room', token).current.abilitySelections;
  assert.deepEqual(Object.keys(choices('observer')), []);
  assert.deepEqual(Object.keys(choices('player-A')), ['A']);
  assert.deepEqual(Object.keys(choices('player-B')), []);
  assert.deepEqual(Object.keys(choices('judge')), ['A', 'J']);
  assert.deepEqual(engine.serialize(), before);
  const archivedState = engine.serialize(), saved = archivedState.rooms.room;
  setStored(saved, 'games', [{ ...structuredClone(stored(saved).live), number: 2, confirmedAt: '2026-11-13T00:00:00Z' }]);
  engine.restore(archivedState);
  assert.deepEqual(Object.keys(engine.getRoom('room', 'observer').rounds[0].abilitySelections), ['A', 'J']);
  const revealedState = engine.serialize(); setStored(revealedState.rooms.room, 'phase', 'settlement');
  engine.restore(revealedState);
  assert.deepEqual(Object.keys(engine.getRoom('room', 'observer').current.abilitySelections), ['A', 'J']);
});

function selectedForm(form, phase, { god = false } = {}) {
  const chooser = { ...loadAnimal('elephant'), selection: { count: 4, excludeSelf: true, ignoreBans: true } };
  const forms = ['bear', 'deer', 'koi', 'turtle'];
  const ruleSet = createRuleSet([chooser, ...forms.map(loadAnimal)], { facts: FACT_DEFINITIONS });
  const value = fixtureRoom({ phase }), ownerId = god ? 'J' : 'A';
  stored(value).draft.picks = god ? { A: 'bear' } : { A: 'elephant' };
  if (god) {
    setStored(value, 'god', { id: 'J', name: 'Judge' });
    stored(value).draft.godAnimalKey = 'elephant';
    stored(value).decisions.godBinding = { playerId: 'A', gameRound: 1 };
  }
  stored(value).draft.abilitySelections = { [ownerId]: { animalKey: 'elephant', actorType: god ? 'god' : 'player',
    options: forms, chosenAnimalKey: form, status: 'confirmed', history: [] } };
  const engine = new RoomEngine({ sessions: sessions(), rooms: { room: value } }, { ruleSet });
  const preparation = view => phase === 'pregame' ? view.current.preparation : view.current.postgamePreparation;
  return { engine, ruleSet, ownerId, preparation, observer: () => engine.getRoom('room', 'observer'),
    owner: () => engine.getRoom('room', 'player-A'), judge: () => engine.getRoom('room', 'judge') };
}

test('private forms have identical preparation views for observers and non-owners, without changing owner/judge/revealed views', () => {
  for (const [phase, forms] of [['pregame', ['bear', 'deer']], ['postgame', ['bear', 'koi']]]) {
    const [left, right] = forms.map(form => selectedForm(form, phase));
    for (const token of ['observer', 'player-B']) {
      const views = [left, right].map(f => f.engine.getRoom('room', token));
      assert.deepEqual(left.preparation(views[0]), right.preparation(views[1]), `${phase}/${token}`);
      assert.deepEqual(views[0].current.abilitySelections, {});
      assert.equal(views[0].current.skillStates.A.status, 'private');
      assert.deepEqual(left.preparation(views[0]).participants.find(row => row.id === 'A'),
        { id: 'A', name: 'A', kind: 'player', status: 'private', required: null });
      assert.equal(left.preparation(views[0]).ready, null);
    }
    assert.notDeepEqual(left.preparation(left.owner()), right.preparation(right.owner()));
    assert.notDeepEqual(left.preparation(left.judge()), right.preparation(right.judge()));
    const before = right.engine.serialize();
    right.observer();
    assert.deepEqual(right.engine.serialize(), before);
    const settled = right.engine.serialize(); setStored(settled.rooms.room, 'phase', 'settlement'); right.engine.restore(settled);
    const revealed = publicRoom(right.engine.getPrivateRoom('room'), { role: 'observer' }, right.ruleSet);
    assert.equal(revealed.current.abilitySelections.A.chosenAnimalKey, forms[1]);
    assert.notEqual(revealed.current.postgamePreparation.participants.find(row => row.id === 'A').status, 'private');
  }
});

test('God host cannot learn the private God form from preparation checks or aggregate readiness', () => {
  const views = ['bear', 'turtle'].map(form => {
    const f = selectedForm(form, 'postgame', { god: true });
    const raw = f.engine.getPrivateRoom('room');
    const hasCheck = form === 'turtle';
    stored(raw).live.postgamePreparation = { ...stored(raw).live.postgamePreparation,
      armorChecks: hasCheck ? [{ participantId: 'J', playerId: 'A', kind: 'god', status: 'waiting',
        skillRequestId: 'god-private-armor', armor: 17 }] : [], armorReady: !hasCheck,
      combatChecks: hasCheck ? [{ participantId: 'J', playerId: 'A', kind: 'god', status: 'pending',
        skillRequestId: 'god-private-combat', animalKey: 'turtle' }] : [], combatReady: !hasCheck,
      settlementPendingCount: hasCheck ? 19 : 8, settlementReady: false };
    return { host: publicRoom(raw, { role: 'player', playerId: 'A' }, f.ruleSet),
      judge: publicRoom(raw, { role: 'judge' }, f.ruleSet) };
  });
  assert.deepEqual(views[0].host.current.postgamePreparation, views[1].host.current.postgamePreparation);
  assert.deepEqual(views[0].host.current.abilitySelections, {});
  assert.equal(views[1].host.current.postgamePreparation.participants.find(row => row.id === 'J').status, 'private');
  assert.deepEqual(views[1].host.current.postgamePreparation.armorChecks, []);
  assert.deepEqual(views[1].host.current.postgamePreparation.combatChecks, []);
  assert.equal(views[1].judge.current.postgamePreparation.armorChecks[0].armor, 17);
  assert.equal(views[1].judge.current.abilitySelections.J.chosenAnimalKey, 'turtle');
});
