import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { room, setup, command, physicalFact, ids, at } from '#test/server/engine/room/support/fixture.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';

// Genuine input records, processed by the default real RULE_SET derivation and
// public-room boundary. No injected projector or fabricated score output.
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
const viewers = [['judge', true], ['player-A', false], ['player-C', false], [null, false]];
function assertScoresHidden(dto) {
  assert.deepEqual(dto.current.skillResults, []); assert.deepEqual(dto.current.skillTrace, []);
  assert.equal(dto.current.godResult, null); assert.deepEqual(dto.current.adjustments, {});
  assert.deepEqual(dto.current.notes, {});
  // Stage 04 supplies the safe boolean after redacting the God identity;
  // the actual terminal is after entry, so this fixture requires binding.
  assert.deepEqual(Object.keys(dto.current.god).sort(), ['bindingNotRequired', 'bindingStatus', 'effectStartRound']);
  assert.equal(dto.current.god.bindingNotRequired, false);
  assert.equal(dto.current.god.bindingStatus, 'bound');
  if (Object.hasOwn(dto.current, 'results')) assert.deepEqual(dto.current.results, []);
}
for (const phase of ['pregame', 'playing', 'postgame']) for (const animal of ['skunk', 'panda'])
  test(`privacy ${animal}/${phase}: all nonjudge views hide current scores, God identity and secret trace; judge retains results`, () => {
    const f = setup([command()], {}, privateGod(animal, phase));
    const state = f.engine.serialize(), privateRoom = f.engine.roomState('room');
    assert.equal(stored(privateRoom).live.skillResults.length, 8, 'the real score output exists before redaction');
    assert.ok(stored(privateRoom).live.skillTrace.length > 0, 'the real rule trace is not a missing-value fixture');
    assert.equal(stored(privateRoom).live.godResult.borrowedAnimalKey, animal);
    for (const [token, judge] of viewers) {
      const dto = f.engine.getRoom('room', token);
      if (judge) {
        assert.deepEqual(dto.current.skillResults, stored(privateRoom).live.skillResults);
        assert.deepEqual(dto.current.skillTrace, stored(privateRoom).live.skillTrace);
        assert.equal(dto.current.godResult.borrowedAnimalKey, animal);
        assert.equal(dto.current.god.borrowedAnimalKey, animal);
      } else {
        assertScoresHidden(dto);
        const use = dto.current.skills.find(row => row.id === 'private-god');
        if (use) { assert.equal(use.animalKey, undefined); assert.equal(use.playerId, undefined); assert.equal(use.payload, undefined); }
        const prep = dto.current.postgamePreparation;
        assert.equal(prep.pandaReviewCount, undefined); assert.equal(prep.pandaReviews, undefined);
        // Legacy visibility keeps safe God participant progress; only private
        // panda reviews and another participant's check details are redacted.
        assert.equal(prep.combatChecks.some(row => row.kind === 'god' || row.actorType === 'god'), false);
        assert.equal(prep.armorChecks.some(row => row.kind === 'god' || row.actorType === 'god'), false);
      }
      const expectedReports = token === 'judge' ? stored(privateRoom).facts.achievementClaims
        : token === 'player-A' ? [stored(privateRoom).facts.achievementClaims[0]] : [];
      // Source: visibility.mjs projectAchievementReports adds the public marker.
      assert.deepEqual(dto.current.achievementReports, expectedReports.map(report => ({ ...report, visibility: 'full' })));
    }
    assert.equal(f.calls.length, 0, 'queries never derive'); assert.deepEqual(f.engine.serialize(), state);
  });
for (const phase of ['settlement', 'finished']) for (const animal of ['skunk', 'panda'])
  test(`privacy ${animal}/${phase}: revealed scores and frozen archive stay public; coin caps remain private`, () => {
    const f = setup([command()], {}, privateGod(animal, 'settlement'));
    const saved = f.engine.checkpoint(), current = structuredClone(stored(saved.rooms.room).live);
    const claims = structuredClone(stored(saved.rooms.room).facts.achievementClaims);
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
    const before = f.engine.serialize();
    for (const [token] of viewers) {
      const dto = f.engine.getRoom('room', token);
      assert.deepEqual(dto.current.skillResults, current.skillResults);
      assert.deepEqual(dto.current.skillTrace, current.skillTrace);
      assert.equal(dto.current.godResult.borrowedAnimalKey, animal);
      assert.deepEqual(dto.rounds[0].results, current.skillResults);
      assert.deepEqual(dto.rounds[0].godResult, current.godResult);
      const expectedReports = token === 'judge' ? claims : token === 'player-A' ? [claims[0]] : [];
      assert.deepEqual(dto.rounds[0].achievementReports, expectedReports.map(report => ({ ...report, visibility: 'full' })));
    }
    assert.deepEqual(f.engine.serialize(), before); assert.deepEqual(stored(before.rooms.room).games, archive);
    assert.equal(f.calls.length, 0);
  });
test('God panda review and God rooster check details stay private while safe participant progress keeps the legacy shape', () => {
  for (const animal of ['panda', 'rooster']) {
    const input = privateGod(animal, 'postgame');
    const f = setup([command()], {}, input), state = f.engine.serialize();
    const full = f.engine.getRoom('room', 'judge').current.postgamePreparation;
    if (animal === 'panda') assert.ok(full.pandaReviewCount > 0, 'real God panda review exists');
    else assert.ok(full.armorChecks.length > 0, 'real God rooster terminal armor work exists');
    for (const token of ['player-A', 'player-C', null]) {
      const post = f.engine.getRoom('room', token).current.postgamePreparation;
      assert.equal(post.pandaReviewCount, undefined); assert.equal(post.pandaReviews, undefined);
      assert.deepEqual(post.combatWaitingIds, post.combatChecks.filter(row => row.status === 'waiting').map(row => row.skillRequestId));
      assert.equal(post.combatPendingCount, post.combatChecks.filter(row => row.status === 'pending').length);
      assert.equal(post.requiredCount, post.participants.filter(row => row.required).length);
      assert.equal(post.pendingCount, post.participants.filter(row => row.required && row.status === 'pending').length);
      // Source: old postgamePreparation retains the global blocker count;
      // viewer filtering removes private check details, not this progress value.
      assert.equal(post.settlementPendingCount, full.settlementPendingCount);
      assert.equal(post.settlementReady, full.settlementReady);
      // Source: legacy visibility.mjs recomputes armorReady from this viewer's
      // filtered checks, independently of the judge's complete check list.
      assert.equal(post.armorReady, post.armorChecks.every(row => row.status === 'approved'));
    }
    assert.deepEqual(f.engine.serialize(), state); assert.equal(f.calls.length, 0);
  }
});
