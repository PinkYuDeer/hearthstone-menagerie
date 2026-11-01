import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateIngestOpeningRule } from '../../lib/ingest-opening-rules.mjs';
import { openingFixture, openingSnapshot, openingMinion, testOpeningCatalog } from './opening-fixtures.mjs';
const evaluate = (g, observations = [{}], getVerifiedCardCatalog = () => testOpeningCatalog()) => evaluateIngestOpeningRule({ room: g.room(),
  snapshot: openingSnapshot(g, observations), requestId: g.requestId, gameRound: 6, getVerifiedCardCatalog });

test('fox genuine recruit origin produces a narrow actual binding action; combat origin cannot backdate notification', () => {
  const g = openingFixture(); let result = evaluate(g);
  assert.equal(result.binding.proven, true); assert.equal(result.actions[0].targetId, g.ids[1]);
  for (const observation of [{ pairPhase: 'combat' }, { pairValue: { source: 'last_battle', pairingScope: 'observed_battle_result' } },
    { pairValue: { pairingScope: undefined } }, { pairValue: { ghost: true } }, { pairValue: { players: [{ playerId: 1, health: 30 }, { playerId: 2, health: 0 }] } }]) {
    result = evaluate(g, [observation]); assert.equal(result.binding.proven, false); assert.deepEqual(result.actions, []);
  }
});

test('peacock complete boards use a verified exact-build registry and count dual/ALL once', () => {
  const g = openingFixture({ animalKey: 'peacock' });
  const result = evaluate(g, [{ value: { friendlyBoard: [openingMinion(1, 1, 'DUAL'), openingMinion(2, 1, 'ALL')] } }]);
  assert.equal(result.verdict.state, 'satisfied'); assert.equal(result.coverage.selfCount, 2); assert.equal(result.coverage.opponentCount, 2);
  assert.equal(result.catalogDependencies[0].build, '255790'); assert.ok(Object.isFrozen(result));
});

test('peacock neutral and unknown are distinct, including complete empty boards without any catalog', () => {
  const g = openingFixture({ animalKey: 'peacock' }); g.request().payload.tribes = ['中立'];
  let result = evaluate(g, [{ value: { friendlyBoard: [openingMinion(1, 1, 'NEUTRAL'), openingMinion(2, 1, 'ALL')] } }]);
  assert.equal(result.coverage.selfCount, 1);
  result = evaluate(g, [{ count: 0, opponentCount: 0, build: null }], () => null);
  assert.equal(result.verdict.state, 'violated'); assert.equal(result.coverage.selfCount, 0);
  result = evaluate(g, [{ value: { friendlyBoard: null } }]); assert.equal(result.verdict.state, 'pending_evidence');
});

test('server recomputes Core dynamic primary semantics even when uploaded catalog was build_mismatch', () => {
  const g = openingFixture({ animalKey: 'peacock' });
  for (const [race, expected] of [['BEAST', 0], ['DRAGON', 1], ['BLANK', 0], ['INVALID', 0], ['ALL', 1]]) {
    const result = evaluate(g, [{ value: { friendlyBoard: [openingMinion(1, 1, 'DUAL', { race, raceSource: 'log_primary_tag',
      gameBuild: '255790', catalogBuild: '254477', catalogVersionStatus: 'build_mismatch' })] } }]);
    assert.equal(result.coverage.selfCount, expected, race);
  }
  for (const race of ['24', 'UNKNOWN', null]) {
    const result = evaluate(g, [{ value: { friendlyBoard: [openingMinion(1, 1, 'DUAL', { race, raceSource: 'log_primary_tag' })] } }]);
    assert.equal(result.verdict.state, 'pending_evidence');
  }
});

test('unknown build/card/catalog, malformed entities, wrong owner and incomplete boards never become zero', () => {
  const g = openingFixture({ animalKey: 'peacock' });
  const cases = [{ build: null }, { value: { friendlyBoardComplete: false } }, { value: { friendlyBoard: [openingMinion(1, 1, 'MISSING')] } },
    { value: { friendlyBoard: [openingMinion(1, 2)] } }, { value: { friendlyBoard: [openingMinion(1, 1), openingMinion(1, 1)] } }];
  for (const observation of cases) assert.equal(evaluate(g, [observation]).verdict.state, 'pending_evidence');
  assert.equal(evaluate(g, [{}], () => null).verdict.state, 'pending_evidence');
  assert.equal(evaluate(g, [{}], () => ({ ...testOpeningCatalog(), build: '254477' })).verdict.state, 'pending_evidence');
});

test('contradictory real primary pairs and complete counts conflict independently of upload order', () => {
  const g = openingFixture({ animalKey: 'peacock' });
  assert.equal(evaluate(g, [{}, { local: 0, opponent: 2, sourceId: 's-other' }]).verdict.state, 'conflict');
  const a = evaluate(g, [{}, { local: 1, opponent: 0, opponentCount: 1 }]);
  const b = evaluate(g, [{ local: 1, opponent: 0, opponentCount: 1 }, {}]);
  assert.equal(a.verdict.state, 'conflict'); assert.equal(b.verdict.state, 'conflict');
});
