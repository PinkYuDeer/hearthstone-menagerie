import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { room, setup, command, physicalFact, ids, at } from '#test/server/engine/room/support/fixture.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';

// Genuine input records, processed by the default real RULE_SET derivation and
// the page projection. No injected projector or fabricated score output.
function privateGod(animal, phase) {
  const input = room({ phase }); setStored(input, 'god', { id: 'GOD', name: 'Judge' });
  stored(input).draft.godAnimalKey = animal; stored(input).draft.godChosenAt = at;
  stored(input).decisions.godBinding = { playerId: 'A', gameRound: 8, alivePlayerIds: ids, actor: 'J', at };
  stored(input).facts.physicalPlacements = [...ids];
  for (const [index, id] of ids.entries()) {
    physicalFact(input, 'placement.final', { playerId: id }, { rank: index + 1 }, `rank-${id}`);
    if (index) physicalFact(input, 'eliminationRound', { playerId: id }, { gameRound: 20 - index }, `death-${id}`);
  }
  physicalFact(input, 'game.terminal', { kind: 'rules' }, { gameRound: 19 });
  stored(input).decisions.scoreAdjustments = { B: 7 }; stored(input).decisions.scoreNotes = { B: 'private adjudication' };
  stored(input).facts.achievementClaims = [{ playerId: 'A', coinCap: 101 }, { playerId: 'B', coinCap: 77 }];
  stored(input).draft.picks.B = 'deer';
  stored(input).records.declarations = { ...createDeclarationRecords(), uses: [submittedUse({ id: 'private-deer', playerId: 'B', animalKey: 'deer', kind: 'use', payload: { targetId: 'A' } })] };
  stored(input).decisions.declarationReviews = [{ id: 'private-deer', status: 'approved', reviewAuthority: 'human', approvedAt: at, resolvedAt: at }];
  if (animal === 'skunk') stored(input).declarations.uses.push(submittedUse({ id: 'private-god', actorType: 'god', ownerId: 'GOD', playerId: 'A', animalKey: animal, kind: 'use', submittedPhase: 'pre', payload: { targetId: 'B' } }));
  stored(input).decisions.declarationReviews.push({ id: 'private-god', status: 'approved', reviewAuthority: 'human', approvedAt: at, resolvedAt: at });
  return input;
}
const viewers = ['judge', 'player-A', 'player-C', null];
/** Every number a page shows, so a coin-cap measurement cannot hide under another field name. */
const numbers = value => value && typeof value === 'object' ? Object.values(value).flatMap(numbers)
  : typeof value === 'number' ? [value] : [];
for (const phase of ['pregame', 'playing', 'postgame']) for (const animal of ['skunk', 'panda'])
  test(`privacy ${animal}/${phase}: all nonjudge pages hide current scores, God identity and private notes; judge retains them`, () => {
    const f = setup([command()], {}, privateGod(animal, phase));
    const state = f.engine.serialize(), privateRoom = f.engine.roomState('room');
    assert.equal(stored(privateRoom).live.skillResults.length, 8, 'the real score output exists before redaction');
    assert.ok(stored(privateRoom).live.skillTrace.length > 0, 'the real rule trace is not a missing-value fixture');
    assert.equal(stored(privateRoom).live.godResult.borrowedAnimalKey, animal);
    for (const token of viewers) {
      const page = f.engine.getRoomPage('room', token), text = JSON.stringify(page);
      if (token === 'judge') {
        assert.equal(page.display.symbiosis.animalKey, animal);
        assert.equal(page.display.symbiosis.boundPlayerId, 'A');
      } else {
        assert.deepEqual(page.display.scores, []);
        assert.equal(page.display.symbiosis.animalKey, null);
        assert.equal(page.display.symbiosis.boundPlayerId, null);
        assert.equal(text.includes(`"${animal}"`), false, `${token} cannot name the God animal`);
        assert.equal(text.includes('private adjudication'), false);
        assert.equal(numbers(page).includes(77), false, 'another player\'s coin cap stays private');
      }
    }
    assert.equal(f.calls.length, 0, 'queries never derive'); assert.deepEqual(f.engine.serialize(), state);
  });
for (const phase of ['settlement', 'finished']) for (const animal of ['skunk', 'panda'])
  test(`privacy ${animal}/${phase}: revealed scores and frozen archive are the same for every viewer; coin caps remain private`, () => {
    const f = setup([command()], {}, privateGod(animal, 'settlement'));
    const saved = f.engine.checkpoint(), current = structuredClone(stored(saved.rooms.room).live);
    setStored(saved.rooms.room, 'phase', phase);
    setStored(saved.rooms.room, 'games', [{ number: 1, records: structuredClone(stored(saved.rooms.room).records), confirmedAt: at,
      rankings: [...ids], results: structuredClone(current.skillResults), skillTrace: structuredClone(current.skillTrace),
      god: structuredClone(stored(saved.rooms.room).binding), godResult: structuredClone(current.godResult),
      pufferfishEndedRound: 13 }]);
    const archive = structuredClone(stored(saved.rooms.room).games);
    // A finished room persists only its records on the current game; drop every projected field.
    const live = stored(saved.rooms.room).live;
    if (phase === 'finished') for (const key of Object.keys(live)) if (live[key] !== stored(saved.rooms.room).records) delete live[key];
    f.engine.restore(saved); f.calls.length = 0;
    const before = f.engine.serialize(), judge = f.engine.getRoomPage('room', 'judge');
    const shown = page => phase === 'finished' ? page.display.history[0].scores : page.display.scores;
    assert.deepEqual(shown(judge).map(row => row.participantId).sort(), [...ids, 'GOD'].sort());
    for (const token of viewers) {
      const page = f.engine.getRoomPage('room', token);
      assert.deepEqual(shown(page), shown(judge));
      assert.equal(page.display.symbiosis.animalKey, animal);
      if (token !== 'judge') assert.equal(numbers(page).includes(77), false, 'another player\'s coin cap stays private');
      if (!token || token === 'player-C') assert.equal(numbers(page).includes(101), false);
    }
    assert.deepEqual(f.engine.serialize(), before); assert.deepEqual(stored(before.rooms.room).games, archive);
    assert.equal(f.calls.length, 0);
  });
test('God panda review and God rooster check details stay private to the judge page', () => {
  for (const animal of ['panda', 'rooster']) {
    const f = setup([command()], {}, privateGod(animal, 'postgame')), state = f.engine.serialize();
    const aboutGod = page => page.registrations.filter(row => row.subject.participant?.id === 'GOD' || row.subject.useId === 'private-god'
      || row.subject.animalKey === animal);
    const judge = f.engine.getRoomPage('room', 'judge');
    assert.equal(judge.display.symbiosis.animalKey, animal);
    if (animal === 'rooster') assert.ok(aboutGod(judge).length > 0, 'real God rooster postgame check exists');
    for (const token of ['player-A', 'player-C', null]) {
      const page = f.engine.getRoomPage('room', token);
      assert.deepEqual(aboutGod(page), []);
      assert.equal(JSON.stringify(page).includes(`"${animal}"`), false);
    }
    assert.deepEqual(f.engine.serialize(), state); assert.equal(f.calls.length, 0);
  }
});
