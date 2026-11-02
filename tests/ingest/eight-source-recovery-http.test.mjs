import test from 'node:test';
import assert from 'node:assert/strict';
import { dogHttpFixture } from '../helpers/dog-http-fixture.mjs';

test('E4 eight-source game tolerates one interrupted spectator interval and real self-perspective recovery through domain score and history', async t => {
  const g = await dogHttpFixture(t);
  await g.playDogRound(1, { positive: true });
  const source = g.sources[7];
  const interval = await g.send(source, [
    { kind: 'session_interrupted', gameRound: 1, phase: 'combat', payload: { reason: 'connection_lost' } },
    { kind: 'role_changed', gameRound: 2, phase: 'recruit', payload: { before: 'player', after: 'spectator' } },
    { kind: 'perspective_changed', gameRound: 2, phase: 'recruit', payload: { before: 8, after: 1 } },
  ]);
  await g.drain();
  await g.playDogRound(2, { positive: false, sources: g.sources.slice(0, 7) });
  assert.equal(g.effectiveReports().length, 1, 'the foreign spectator interval creates no extra survival reward');
  const reportId = g.effectiveReports()[0].id;
  const resumed = await g.send(source, [
    { kind: 'role_changed', gameRound: 3, phase: 'recruit', payload: { before: 'spectator', after: 'player' } },
    { kind: 'perspective_changed', gameRound: 3, phase: 'recruit', payload: { before: 1, after: 8 } },
  ]);
  await g.playDogRound(3, { positive: false });
  await g.replay([interval, resumed, ...g.combatFrames]);
  await g.restart();
  await g.terminal({ round: 3 });
  assert.equal(g.effectiveReports().length, 1, JSON.stringify({ reports: g.reports().map(row => ({ id: row.id, status: row.status })), reviews: g.reviews().map(row => row.reason),
    dog: g.room().current.ingestCombatLedger.proof.dog.rounds.filter(row => row.playerId === g.ids[0])
      .map(row => ({ gameRound: row.gameRound, classification: row.classification, missing: row.missing, conflicts: row.conflicts })) }));
  assert.equal(g.effectiveReports()[0].id, reportId);
  const own = g.room().current.ingestCombatLedger.evaluations.find(row => row.requestId === g.dogUse().id && row.metric === 'survival');
  assert.equal(own.verdict.state, 'satisfied');
  const history = await g.finalize({ expected: { 0: 1 } });
  assert.equal(history.results.find(row => row.playerId === g.ids[0]).finalScore, 10);
  assert.equal(history.battleReports.filter(row => row.skillRequestId === g.dogUse()?.id).length, 1);
});
