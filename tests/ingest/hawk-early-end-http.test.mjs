import test from 'node:test';
import assert from 'node:assert/strict';
import { hawkHttpFixture as fixture, hawkPenalties, finishHawk } from '../helpers/hawk-http-fixture.mjs';
import { hawkExecutionSatisfied } from '../../lib/ingest-hawk-ledger.mjs';

for (const mode of ['god', 'god-parrot']) test(`H05 ${mode} actual game ends before round nine without binding, armor demands or fabricated decisions`, async t => {
  const g = await fixture(t, { mode, godThrough: 7 });
  assert.equal(g.room().current.god.boundPlayerId, null);
  assert.equal(hawkExecutionSatisfied(g.room(), g.hawkUse()), false);
  const history = await finishHawk(g, { throughRound: 7 });
  assert.equal(hawkPenalties(g).length, 0); assert.equal(history.formalExecutionEvidence?.length ?? 0, 0);
  const use = history.skills.find(item => item.id === g.hawkUse().id);
  assert.equal(use.actorType, 'god'); assert.equal(use.payload.initialArmorByPlayer, undefined);
  assert.equal(use.collaboration?.completedAt ?? null, null);
  assert.equal(history.ingestHawkLedger.evaluations.find(item => item.requestId === use.id).verdict.state, 'not_applicable');
  assert.ok(history.results.every(item => item.penaltyScore === 0));
});
