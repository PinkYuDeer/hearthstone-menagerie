import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { room, setup, command, physicalFact, ids, at } from '#test/server/engine/room/support/fixture.mjs';

// Genuine input records, processed by the default real RULE_SET derivation and
// public-room boundary. No injected projector or fabricated score output.
function privateGod(animal, phase) {
  const input = room({ phase }); input.roster.god = { id: 'GOD', name: 'Judge' };
  input.current.records.draft.godAnimalKey = animal; input.current.records.draft.godChosenAt = at;
  input.current.records.decisions.godBinding = { playerId: 'A', gameRound: 8, alivePlayerIds: ids, actor: 'J', at };
  input.current.records.facts.physicalPlacements = [...ids];
  for (const [index, id] of ids.entries()) {
    physicalFact(input, 'placement.final', { playerId: id }, { rank: index + 1 }, `rank-${id}`);
    if (index) physicalFact(input, 'eliminationRound', { playerId: id }, { gameRound: 20 - index }, `death-${id}`);
  }
  physicalFact(input, 'game.terminal', { kind: 'rules' }, { gameRound: 19 });
  input.current.records.decisions.scoreAdjustments = { B: 7 }; input.current.records.decisions.scoreNotes = { B: 'private adjudication' };
  input.current.records.facts.achievementClaims = [{ playerId: 'A', coinCap: 101 }, { playerId: 'B', coinCap: 77 }];
  input.current.records.draft.picks.B = 'deer';
  input.current.records.declarations = { ...createDeclarationRecords(), uses: [submittedUse({ id: 'private-deer', playerId: 'B', animalKey: 'deer', kind: 'use', payload: { targetId: 'A' } })] };
  input.current.records.decisions.declarationReviews = [{ id: 'private-deer', status: 'approved', reviewAuthority: 'human', approvedAt: at, resolvedAt: at }];
  if (animal === 'skunk') input.current.records.declarations.uses.push(submittedUse({ id: 'private-god', actorType: 'god', ownerId: 'GOD', playerId: 'A', animalKey: animal, kind: 'use', submittedPhase: 'pre', payload: { targetId: 'B' } }));
  input.current.records.decisions.declarationReviews.push({ id: 'private-god', status: 'approved', reviewAuthority: 'human', approvedAt: at, resolvedAt: at });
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
    assert.equal(privateRoom.current.skillResults.length, 8, 'the real score output exists before redaction');
    assert.ok(privateRoom.current.skillTrace.length > 0, 'the real rule trace is not a missing-value fixture');
    assert.equal(privateRoom.current.godResult.borrowedAnimalKey, animal);
    for (const [token, judge] of viewers) {
      const dto = f.engine.getRoom('room', token);
      if (judge) {
        assert.deepEqual(dto.current.skillResults, privateRoom.current.skillResults);
        assert.deepEqual(dto.current.skillTrace, privateRoom.current.skillTrace);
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
      const expectedReports = token === 'judge' ? privateRoom.current.records.facts.achievementClaims
        : token === 'player-A' ? [privateRoom.current.records.facts.achievementClaims[0]] : [];
      // Source: visibility.mjs projectAchievementReports adds the public marker.
      assert.deepEqual(dto.current.achievementReports, expectedReports.map(report => ({ ...report, visibility: 'full' })));
    }
    assert.equal(f.calls.length, 0, 'queries never derive'); assert.deepEqual(f.engine.serialize(), state);
  });
for (const phase of ['settlement', 'finished']) for (const animal of ['skunk', 'panda'])
  test(`privacy ${animal}/${phase}: revealed scores and frozen archive stay public; coin caps remain private`, () => {
    const f = setup([command()], {}, privateGod(animal, 'settlement'));
    const saved = f.engine.checkpoint(), current = saved.rooms.room.current;
    saved.rooms.room.meta.phase = phase;
    saved.rooms.room.games = [{ number: 1, records: structuredClone(current.records), confirmedAt: at,
      rankings: [...ids], results: structuredClone(current.skillResults), skillTrace: structuredClone(current.skillTrace),
      god: structuredClone(current.god), godResult: structuredClone(current.godResult),
      pufferfishEndedRound: 13 }];
    const archive = structuredClone(saved.rooms.room.games);
    if (phase === 'finished') saved.rooms.room.current = { records: current.records };
    f.engine.restore(saved); f.calls.length = 0;
    const before = f.engine.serialize();
    for (const [token] of viewers) {
      const dto = f.engine.getRoom('room', token);
      assert.deepEqual(dto.current.skillResults, current.skillResults);
      assert.deepEqual(dto.current.skillTrace, current.skillTrace);
      assert.equal(dto.current.godResult.borrowedAnimalKey, animal);
      assert.deepEqual(dto.rounds[0].results, current.skillResults);
      assert.deepEqual(dto.rounds[0].godResult, current.godResult);
      const expectedReports = token === 'judge' ? current.records.facts.achievementClaims
        : token === 'player-A' ? [current.records.facts.achievementClaims[0]] : [];
      assert.deepEqual(dto.rounds[0].achievementReports, expectedReports.map(report => ({ ...report, visibility: 'full' })));
    }
    assert.deepEqual(f.engine.serialize(), before); assert.deepEqual(before.rooms.room.games, archive);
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
