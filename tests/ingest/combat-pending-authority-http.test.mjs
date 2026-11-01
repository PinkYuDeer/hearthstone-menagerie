import test from 'node:test';
import assert from 'node:assert/strict';
import { combatHttpFixture as fixture, actualPayload, terminalCombat, strictCombatFinalize } from '../helpers/combat-http-fixture.mjs';
import { isEffectiveCombatRecord } from '../../lib/ingest-combat-state.mjs';

async function lateActual(g, { a = 0, b = 1, round = 4, outcome = 'tie', damage = 0 } = {}) {
  const frames = [];
  for (const index of [a, b]) frames.push(await g.send(g.sources[index], [{ kind: 'combat_result', gameRound: round, phase: 'combat',
    payload: actualPayload({ local: index, opponent: index === a ? b : a,
      outcome: index === a ? outcome : { win: 'loss', loss: 'win', tie: 'tie' }[outcome], damage }) }]));
  await g.drain(); return frames;
}
const cursor = g => g.db.prepare('SELECT cursor FROM ingest_room_event_consumers').get().cursor;

test('C-A12 a pending participant owl win cannot block later reliable actual loss or claim human ownership', async t => {
  const g = await fixture(t, { animal: 'owl' }); await g.through(3);
  await g.playRound(4, { omit: [0, 1] }); await g.through(12); await terminalCombat(g);
  await g.action(g.judge, 'finish_game'); assert.equal(g.room().phase, 'postgame');
  await g.action(g.actors[0], 'record_skill_battle', { skillRequestId: g.combatUse().id,
    gameRound: 4, opponentId: g.ids[1], outcome: 'win' });
  const pending = g.room().current.battleReports.at(-1); assert.equal(pending.status, 'pending');
  const before = cursor(g), frames = await lateActual(g, { outcome: 'loss', damage: 10 });
  assert(cursor(g) > before, 'a pending claim cannot stall the real ingest cursor');
  const reports = g.room().current.battleReports.filter(row => row.skillRequestId === g.combatUse().id && row.gameRound === 4);
  assert.equal(reports.find(row => row.id === pending.id).status, 'superseded');
  const actual = reports.find(row => row.status === 'approved' && isEffectiveCombatRecord(row)); assert(actual);
  assert.equal(actual.outcome, 'loss'); assert.equal(actual.ingestCombat.authority, 'ingest_auto');
  assert.equal(g.liveScore(0).skillScore, -0.5); assert.equal(g.liveScore(1).skillScore, -0.5);
  await g.restart(); await g.replay(frames);
  assert.equal(g.room().current.battleReports.find(row => row.id === pending.id).status, 'superseded');
  await strictCombatFinalize(g, { expected: { 0: -0.5, 1: -0.5 } });
});

test('C-A13 a pending participant spider no-trigger check cannot block automatic proof after the missing round arrives', async t => {
  const g = await fixture(t, { animal: 'spider' }); await g.through(3);
  await g.playRound(4, { omit: [6, 7] }); await g.through(12); await terminalCombat(g);
  await g.action(g.judge, 'finish_game'); assert.equal(g.room().phase, 'postgame');
  await g.action(g.actors[0], 'submit_postgame_combat_check', { skillRequestId: g.combatUse().id, noTrigger: true });
  const pending = g.room().current.postgameCombatChecks.at(-1); assert.equal(pending.status, 'pending');
  const before = cursor(g), frames = await lateActual(g, { a: 6, b: 7 });
  assert(cursor(g) > before, 'a pending postgame claim cannot stall the real ingest cursor');
  const checks = g.room().current.postgameCombatChecks.filter(row => row.skillRequestId === g.combatUse().id);
  assert.equal(checks.find(row => row.id === pending.id).status, 'superseded');
  const actual = checks.find(row => row.status === 'approved' && isEffectiveCombatRecord(row)); assert(actual);
  assert.equal(actual.noTrigger, true); assert.equal(actual.ingestCombat.authority, 'ingest_auto');
  await g.restart(); await g.replay(frames);
  assert.equal(g.room().current.postgameCombatChecks.find(row => row.id === pending.id).status, 'superseded');
  await strictCombatFinalize(g, { expected: { 0: 0 } });
});
