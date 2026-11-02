import test from 'node:test';
import assert from 'node:assert/strict';
import { openingFixture, openingSnapshot, testOpeningCatalog } from './opening-fixtures.mjs';
import { tavernFixture, tavernSnapshot } from './tavern-upgrade-fixtures.mjs';
import { pangolinFixture, pangolinSnapshot } from './pangolin-fixtures.mjs';
import { evaluateIngestOpeningRule } from '../../lib/ingest-opening-rules.mjs';
import { evaluateIngestTavernUpgrade } from '../../lib/ingest-tavern-upgrade-rule.mjs';
import { evaluateIngestPangolin } from '../../lib/ingest-pangolin-rule.mjs';

function scenario(animal, defect = null) {
  const opening = ['fox', 'peacock'].includes(animal), tavern = ['cat', 'rabbit'].includes(animal);
  const g = opening ? openingFixture({ animalKey: animal }) : tavern ? tavernFixture({ animalKey: animal }) : pangolinFixture();
  const callback = (sources, context) => {
    context.players = context.players.map(player => ({ ...player, fullBattleTag: player.name }));
    context.sourceGameUuids = Object.fromEntries(sources.map(source => [source.sourceId, `agent-${source.sourceId}`]));
    for (const source of sources) {
      source.summary.context.gameUuid = context.sourceGameUuids[source.sourceId];
      source.summary.identities = Object.fromEntries(context.players.map((player, index) => [index + 1,
        { playerId: index + 1, fullBattleTag: player.fullBattleTag }]));
      if (defect === 'unregistered_alias') delete context.sourceGameUuids[source.sourceId];
      if (defect === 'foreign_game') source.summary.context.gameUuid = 'another-unrelated-match';
      if (defect === 'missing_game') source.summary.context.gameUuid = null;
      if (defect === 'incomplete_roster') delete source.summary.identities[8];
      if (defect === 'foreign_roster') source.summary.identities[8].fullBattleTag = 'DifferentLobby#9999';
      if (defect === 'wrong_account') source.accountId = 'different-paired-account';
      if (defect === 'spectator') source.summary.context.localRole = 'spectator';
      if (defect === 'wrong_owner') source.summary.context.perspectiveOwner = source.summary.context.localPlayerId % 8 + 1;
      if (defect === 'outside_watermark') source.summary.throughSeq = 0;
    }
    if (defect === 'other_attempt') context.attemptId = 'another-attempt';
    if (defect === 'other_room') context.roomId = 'another-room';
    if (defect === 'future_revision') context.revision = g.room().revision + 1;
    if (defect === 'different_roster_digest') context.players[7].id = 'different-website-seat';
  };
  const playerId = g.ids[animal === 'pangolin' ? 2 : 0], gameRound = animal === 'pangolin' ? 1 : 6;
  const snapshot = opening ? openingSnapshot(g, [{ count: 2, opponentCount: animal === 'fox' ? 7 : 2 }], callback)
    : tavern ? tavernSnapshot(g, [{ local: 0, upgraded: true }], callback)
      : pangolinSnapshot(g, [{ local: 2, opponent: 4, count: 1 }], callback);
  const result = opening ? evaluateIngestOpeningRule({ room: g.room(), snapshot, requestId: g.requestId, gameRound,
    getVerifiedCardCatalog: () => testOpeningCatalog() })
    : (tavern ? evaluateIngestTavernUpgrade : evaluateIngestPangolin)({ room: g.room(), snapshot,
      requestId: g.requestId, playerId, gameRound });
  return { result, snapshot };
}

for (const animal of ['cat', 'rabbit', 'fox', 'pangolin', 'peacock']) {
  test(`C07 ${animal} accepts the exact complete-roster authenticated source alias in a sealed snapshot`, () => {
    const { result, snapshot } = scenario(animal);
    assert(snapshot.sources.some(source => source.rounds.some(round => Object.values(round.sections).some(rows => rows.length))));
    if (animal === 'fox') assert.equal(result.binding.proven, true);
    else assert(['satisfied', 'violated'].includes(result.verdict.state), JSON.stringify(result.verdict));
    if (animal === 'peacock') {
      assert.equal(result.verdict.state, 'satisfied');
      assert.equal(result.coverage.selfCount, 2);
      assert.equal(result.coverage.opponentCount, 2);
    } else assert(result.actions.length > 0);
  });
  for (const defect of ['unregistered_alias', 'foreign_game', 'missing_game', 'incomplete_roster', 'foreign_roster',
    'wrong_account', 'spectator', 'wrong_owner', 'outside_watermark', 'other_attempt', 'other_room',
    'future_revision', 'different_roster_digest'])
    test(`C07 ${animal} ${defect} cannot acquire an alias execution or score`, () => {
      const { result } = scenario(animal, defect);
      assert(!['satisfied', 'violated'].includes(result.verdict.state), JSON.stringify(result.verdict));
      assert.equal(result.binding?.proven ?? false, false);
      assert.deepEqual(result.actions, []);
    });
}
