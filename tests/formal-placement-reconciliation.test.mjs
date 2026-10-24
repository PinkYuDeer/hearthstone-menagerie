import test from 'node:test';
import assert from 'node:assert/strict';
import { planFormalPlacementReconciliation, planSettledEliminationReconciliation } from '../lib/formal-placement-reconciliation.mjs';
import { TournamentEngine } from '../lib/tournament.mjs';

const ids = Array.from({ length: 8 }, (_, i) => `p${i + 1}`);
const terminal = (values = ids) => values.map((playerId, index) => ({ playerId, rank: index + 1, gameRound: 12 }));
const automatic = (rankings, roundNumber = 1) => rankings.flatMap((playerId, index) => playerId ? [{ playerId, rank: index + 1, roundNumber, source: 'companion' }] : []);
const plan = extra => planFormalPlacementReconciliation({ rankings: Array(8).fill(null), automaticPlacements: [], terminalPlacements: terminal(), roundNumber: 1, ...extra });

test('settled eliminations only permute same-round automatic deaths and leave living places unknown', () => {
  const rankings = [null, null, null, null, null, 'p4', 'p6', 'p7'];
  const placements = [{ playerId: 'p4', rank: 7, previousRank: 6, gameRound: 11 }, { playerId: 'p6', rank: 6, previousRank: 7, gameRound: 11 }];
  const input = { rankings, placements, automaticPlacements: automatic(rankings), roundNumber: 1 };
  const result = planSettledEliminationReconciliation(input);
  assert.equal(result.ok, true); assert.deepEqual(result.rankings, [null, null, null, null, null, 'p6', 'p4', 'p7']);
  assert.deepEqual(result.actions.map(p => p.rank), [7, 6, 7, 6]);
  for (const changed of [{ automaticPlacements: [] }, { roundNumber: 2 },
    { placements: placements.map((p, i) => ({ ...p, gameRound: 11 + i })) },
    { placements: placements.map(p => ({ ...p, rank: 1 })) },
    { rankings: [null, null, null, null, 'p4', null, 'p6', 'p7'] }]) {
    const rejected = planSettledEliminationReconciliation({ ...input, ...changed });
    assert.equal(rejected.ok, false); assert.deepEqual(rejected.actions, []);
  }
});

test('earlier automatic positions are corrected as an immutable complete plan', () => {
  const rankings = [null, null, null, null, null, null, 'p2', 'p3'], provenance = automatic(rankings), before = structuredClone({ rankings, provenance });
  const result = plan({ rankings, automaticPlacements: provenance });
  assert.equal(result.ok, true); assert.deepEqual(result.rankings, ids); assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.actions.slice(0, 2), [{ type: 'rank', rank: 7, playerId: null }, { type: 'rank', rank: 8, playerId: null }]);
  assert.deepEqual(result.actions.slice(-8).map(a => a.rank), [8, 7, 6, 5, 4, 3, 2, 1]);
  assert.equal(result.automaticPlacements.length, 8); assert.deepEqual({ rankings, provenance }, before);
});

test('manual, edited automatic, foreign-player and old-round conflicts return no executable partial actions', () => {
  const rankings = [null, null, null, null, null, null, 'p2', 'p3'];
  for (const automaticPlacements of [[], automatic(rankings, 2), automatic(rankings).map(p => ({ ...p, source: 'manual' })),
    [{ playerId: 'p2', rank: 6, roundNumber: 1, source: 'companion' }]]) {
    const result = plan({ rankings, automaticPlacements }); assert.equal(result.ok, false); assert.deepEqual(result.actions, []);
    assert.deepEqual(result.rankings, rankings); assert.ok(result.conflicts.length);
  }
  assert.equal(plan({ rankings: [null, null, null, null, null, null, null, 'foreign'] }).ok, false);
  assert.equal(plan({ rankings: [null, null, null, null, null, null, null, 'foreign'],
    automaticPlacements: [{ playerId: 'foreign', rank: 8, roundNumber: 1, source: 'companion' }] }).ok, false);
});

test('unchanged manual placements remain valid and do not become automatic provenance', () => {
  const rankings = [null, 'p2', null, null, null, null, null, null], result = plan({ rankings });
  assert.equal(result.ok, true); assert.equal(result.actions.some(a => a.rank === 2), false);
  assert.equal(result.automaticPlacements.some(p => p.playerId === 'p2'), false);
  const repeated = plan({ rankings: ids, automaticPlacements: result.automaticPlacements });
  assert.equal(repeated.ok, true); assert.deepEqual(repeated.actions, []);
});

test('only the exact engine inferred winner can be changed without an explicit automatic write', () => {
  const rankings = [...ids], swapped = ['p2', 'p1', ...ids.slice(2)];
  const provenance = automatic(rankings).filter(p => p.rank !== 1);
  assert.equal(plan({ rankings, automaticPlacements: provenance, terminalPlacements: terminal(swapped) }).ok, false);
  const result = plan({ rankings, automaticPlacements: provenance, terminalPlacements: terminal(swapped), autoWinnerId: 'p1' });
  assert.equal(result.ok, true); assert.deepEqual(result.actions[0], { type: 'rank', rank: 1, playerId: null });
  assert.equal(plan({ rankings, automaticPlacements: provenance, terminalPlacements: terminal(swapped), autoWinnerId: 'p8' }).ok, false);
});

test('invalid or incomplete terminal proofs never generate writes', () => {
  for (const terminalPlacements of [terminal().slice(0, 7), terminal().map(p => ({ ...p, rank: 1 })), terminal().map(p => ({ ...p, playerId: 'p1' })),
    terminal().map(p => ({ ...p, rank: 9 })), null]) {
    const result = plan({ terminalPlacements }); assert.equal(result.ok, false); assert.deepEqual(result.actions, []);
  }
  assert.equal(plan({ roundNumber: 0 }).ok, false); assert.equal(plan({ rankings: [] }).ok, false);
  assert.equal(plan({ rankings: ['p1', 'p1', null, null, null, null, null, null] }).ok, false);
});

test('the generated plan executes through real rank validators including inferred winner and cyclic swaps', () => {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '更正裁判', role: 'judge' }), id = engine.createRoom(judge.token, { title: '名次更正测试' }).id;
  for (let i = 0; i < 8; i++) { const actor = engine.createSession({ name: `更正选手${i + 1}`, role: 'player' });
    engine.action(id, actor.token, { type: 'join', seat: i + 1, revision: engine.getPrivateRoom(id).revision }); }
  const actualIds = engine.getPrivateRoom(id).players.map(p => p.id);
  engine.getPrivateRoom(id).phase = 'playing';
  for (let index = 7; index >= 1; index--) engine.applyCompanionAction(id, { type: 'rank', playerId: actualIds[index], rank: index + 1 });
  assert.equal(engine.getPrivateRoom(id).current.autoWinnerId, actualIds[0]);
  const rankings = [...engine.getPrivateRoom(id).current.rankings], target = [actualIds[1], actualIds[2], actualIds[0], ...actualIds.slice(3)];
  const result = planFormalPlacementReconciliation({ rankings, automaticPlacements: automatic(rankings).filter(p => p.rank !== 1),
    terminalPlacements: terminal(target), roundNumber: 1, autoWinnerId: actualIds[0] });
  assert.equal(result.ok, true);
  for (const action of result.actions) engine.applyCompanionAction(id, action);
  assert.deepEqual(engine.getPrivateRoom(id).current.rankings, target);
  const revision = engine.getPrivateRoom(id).revision;
  const retry = planFormalPlacementReconciliation({ rankings: target, automaticPlacements: result.automaticPlacements,
    terminalPlacements: terminal(target), roundNumber: 1 });
  assert.deepEqual(retry.actions, []); assert.equal(engine.getPrivateRoom(id).revision, revision);
});
