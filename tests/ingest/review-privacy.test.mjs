import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { projectRoom } from '../../lib/visibility.mjs';

function fixture(phase) {
  const engine = new TournamentEngine({});
  const judge = engine.createSession({ name: '复核隐私裁判', role: 'judge' });
  const room = engine.rooms[engine.createRoom(judge.token, { title: '复核隐私' }).id];
  room.phase = phase;
  room.players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, name: `选手${i}`, seat: i + 1 }));
  room.current.picks = Object.fromEntries(room.players.map(player => [player.id, 1]));
  const review = { id: 'review-one', digest: 'judge-only-digest', status: 'pending', playerId: 'p0',
    opponentId: 'p1', gameRound: 4, reason: 'conflict', provenanceKey: 'INTERNAL-REVIEW-PROVENANCE',
    raw: 'INTERNAL-REVIEW-RAW' };
  room.current.ingestCombatReviews = [review]; room.current.ingestBattleReviews = [review];
  room.current.ingestRuleReviews = [{ ...review, canKeep: false, requirement: 'do_not_play_minion' }];
  room.rounds = [{ ...structuredClone(room.current), confirmedAt: 'confirmed', number: 1 }];
  const formal = { enabled: true, version: 2, roomRound: 1, gameUuid: 'public-game',
    gameClock: { gameRound: 4, phase: 'combat', evidenceFactId: 'INTERNAL-CLOCK-FACT' },
    gameClockBinding: { token: 'INTERNAL-CLOCK-BINDING' }, gameClockRevision: 7,
    // These mid-game review cases have already passed every viewer's own pick.
    rosterStatus: { gameRound: 4, players: [{ playerId: 'p0', heroCardId: 'BG20_HERO_201', health: 23, armor: 2,
      tavernTier: 4, evidenceRefs: ['INTERNAL-ROSTER-REF'], sourceId: 'INTERNAL-ROSTER-SOURCE' },
    ...room.players.slice(1).map(player => ({ playerId: player.id, heroCardId: 'BG20_HERO_201' }))] },
    battles: { '4:p0': { gameRound: 4, playerId: 'p0', opponentPlayerId: 'p1', result: 'loss', damage: 10,
      evidenceRefs: ['INTERNAL-BATTLE-REF'] } },
    ingest: { eventId: 'INTERNAL-EVENT', sealId: 'INTERNAL-SEAL', cursor: 44 },
    actualBattles: { raw: 'INTERNAL-ACTUAL-REF' }, battleRegistrations: { raw: 'INTERNAL-BATTLE-REG' },
    combatRegistrations: { raw: 'INTERNAL-COMBAT-REG' }, reviews: [{ value: 'INTERNAL-SOURCE-REVIEW' }],
    leaderboards: { raw: 'INTERNAL-BOARD' }, unrecognizedFutureField: 'INTERNAL-FUTURE' };
  room.formalCompanion = formal; room.rounds[0].formalCompanion = structuredClone(formal);
  return room;
}

for (const phase of ['playing', 'settlement', 'finished']) {
  test(`${phase}: ingest reviews remain judge-only for owner, opponent, unrelated player and observer, including confirmed history`, () => {
    const room = fixture(phase), before = structuredClone(room);
    for (const viewer of [{ playerId: 'p0' }, { playerId: 'p1' }, { playerId: 'p7' }, {}]) {
      const projected = projectRoom(room, viewer);
      assert.equal(projected.current.ingestCombatReviews, undefined);
      assert.equal(projected.current.ingestBattleReviews, undefined);
      assert.equal(projected.current.ingestRuleReviews, undefined);
      assert.equal(projected.rounds[0].ingestCombatReviews, undefined);
      assert.equal(projected.rounds[0].ingestBattleReviews, undefined);
      assert.equal(projected.rounds[0].ingestRuleReviews, undefined);
      assert.doesNotMatch(JSON.stringify(projected), /judge-only-digest|INTERNAL-/);
      assert.equal(projected.formalCompanion.rosterStatus.players[0].health, 23);
      assert.equal(projected.formalCompanion.battles['4:p0'].result, 'loss');
      assert.deepEqual(projected.formalCompanion.gameClock, { gameRound: 4, phase: 'combat' });
    }
    assert.deepEqual(room, before);
  });
}

test('judge receives actionable review digests without raw source, audit or provenance records', () => {
  const room = fixture('settlement'), projected = projectRoom(room, { isJudge: true });
  for (const section of [projected.current, projected.rounds[0]]) {
    assert.equal(section.ingestCombatReviews[0].digest, 'judge-only-digest');
    assert.equal(section.ingestBattleReviews[0].id, 'review-one');
    assert.equal(section.ingestRuleReviews[0].canKeep, false);
  }
  assert.doesNotMatch(JSON.stringify(projected), /INTERNAL-/);
  assert.equal(projected.formalCompanion.enabled, true);
  assert.equal(projected.formalCompanion.ingest, undefined);
  assert.equal(projected.formalCompanion.actualBattles, undefined);
  assert.equal(projected.formalCompanion.combatRegistrations, undefined);
});
