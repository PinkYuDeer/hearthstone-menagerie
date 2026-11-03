import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateIngestTavernUpgrade } from '../../lib/ingest-tavern-upgrade-rule.mjs';
import { tavernFixture, tavernSnapshot } from './tavern-upgrade-fixtures.mjs';
import { animalHttpFixture } from '../helpers/animal-http-fixture.mjs';
import { runtimeSkillEffect } from '../../lib/skills.mjs';

const evaluate = (g, snapshot, playerId = g.ids[1]) => evaluateIngestTavernUpgrade({
  room: g.room(), snapshot, requestId: g.requestId, playerId, gameRound: 6 });
function singleView(g, { toTier = 3, start = true, end = true, gap = false, protection = false,
  otherRound = false, otherInterval = false, conflict = false } = {}) {
  return tavernSnapshot(g, [{}], sources => {
    const source = sources[0], round = source.summary.rounds[6], own = round.players[1].observations;
    const begin = structuredClone(own[0]), close = structuredClone(own[1]);
    begin.value.playerId = 2; close.value.playerId = 2; close.value.tavernTier = toTier;
    if (otherInterval) close.sourceContext.intervalId = 'foreign-interval';
    if (otherRound) close.observedRound = 7;
    round.players[2] = { playerId: 2, observations: [...(start ? [begin] : []), ...(end && !protection ? [close] : [])] };
    if (protection && end) {
      const record = structuredClone(round.combatOpenings[0]);
      record.value = { trigger: 'combat_setup_complete', quality: 'complete', localPlayerId: 1,
        players: [{ playerId: 2, tavernTier: toTier }] };
      round.protections.push(record);
    }
    if (conflict) {
      const alternate = structuredClone(close); alternate.value.tavernTier = toTier + 1;
      round.players[2].observations.push(alternate);
    }
    if (gap) {
      const record = structuredClone(close); record.seq = 2;
      record.value = { kind: 'coverage_gap', reason: 'missed_source_bytes', appliesFromSeq: 1, appliesThroughSeq: 3 };
      round.continuity.push(record);
    }
  });
}

for (const animalKey of ['cat', 'rabbit']) test(`${animalKey} judges another player's public tier increase from one complete authenticated window`, () => {
  const g = tavernFixture({ animalKey }), output = evaluate(g, singleView(g, { toTier: 4 }));
  assert.equal(output.verdict.state, animalKey === 'cat' ? 'violated' : 'satisfied');
  assert.equal(output.verdict.reason, 'public_tavern_tier_increased');
  assert.equal(output.coverage.closed, true); assert.equal(output.coverage.upgraded, true);
  assert.equal(output.coverage.fromTier, 3); assert.equal(output.coverage.toTier, 4);
  assert.equal(output.actions.at(-1).details.windowClosed, true);
});

test('single-view unchanged public tiers complete cat without another participant private activity section', () => {
  const g = tavernFixture();
  for (const protection of [false, true]) {
    const output = evaluate(g, singleView(g, { protection }));
    assert.equal(output.verdict.state, 'satisfied'); assert.equal(output.coverage.closed, true);
    assert.equal(output.coverage.upgraded, false); assert.equal(output.assessment, null);
  }
});

test('single-view rabbit unchanged tiers identify missing private inability facts instead of missing tavern tiers', () => {
  const g = tavernFixture({ animalKey: 'rabbit' }), output = evaluate(g, singleView(g));
  assert.equal(output.verdict.state, 'pending_evidence');
  assert.equal(output.verdict.reason, 'frozen_upgrade_capacity_unproven');
  assert.deepEqual(output.verdict.evidence.missing, ['affordability:frozen_boundary']);
  assert.equal(output.coverage.closed, true); assert.deepEqual(output.actions, []);
});

for (const options of [{ start: false }, { end: false }, { gap: true }, { otherRound: true }, { otherInterval: true }])
  test(`public tiers never fabricate the missing complete window: ${JSON.stringify(options)}`, () => {
    const g = tavernFixture(), output = evaluate(g, singleView(g, options));
    assert.equal(output.verdict.state, 'pending_evidence'); assert.deepEqual(output.actions, []);
  });

test('contradictory or decreasing public tiers stay in conflict without a penalty action', () => {
  const g = tavernFixture();
  for (const options of [{ toTier: 2 }, { conflict: true }]) {
    const output = evaluate(g, singleView(g, options));
    assert.equal(output.verdict.state, 'conflict');
    assert.ok(!output.actions.some(action => action.type === 'record_formal_execution_evidence'));
  }
});

test('public tavern evidence follows odd reflection and still excludes the bear', () => {
  const g = tavernFixture({ reflect: 1 });
  assert.equal(evaluate(g, singleView(g, { toTier: 4 })).verdict.state, 'satisfied');
  assert.equal(evaluate(g, singleView(g), g.ids[3]).verdict.state, 'not_applicable');
});

for (const animalKey of ['cat', 'rabbit']) test(`real HTTP one active ${animalKey} source completes all public target tiers`, async t => {
  const g = await animalHttpFixture(t, { gameRound: 1, tavernAnimal: animalKey });
  const source = g.sources[0], tiers = g.ids.map((_, index) => ({ playerId: index + 1, tavernTier: 2, health: 30, armor: 0 }));
  await g.send(source, [
    { kind: 'round_changed', gameRound: 6, phase: 'recruit', payload: { round: 6 } },
    { kind: 'player_snapshot', gameRound: 6, phase: 'recruit', payload: { boundary: 'round_start', players: tiers } },
  ]);
  await g.runtime.website.drainIngestRoomEvents();
  const request = g.room().current.skills.find(item => item.playerId === g.ids[0] && item.payload?.effectiveRound === 6);
  const records = () => (g.room().current.formalExecutionEvidence ?? []).filter(item => item.requestId === request.id);
  assert.equal(records().length, 0);
  const upgraded = animalKey === 'rabbit';
  await g.send(source, [
    ...(upgraded ? [{ kind: 'tavern_upgraded', gameRound: 6, phase: 'recruit', payload: {
      playerId: 1, action: 'upgrade_tavern', fromTier: 2, toTier: 3, evidence: 'persistent_tier_tag' } }] : []),
    { kind: 'player_snapshot', gameRound: 6, phase: 'combat', payload: { boundary: 'round_start',
      players: tiers.map(player => ({ ...player, tavernTier: upgraded ? 3 : 2 })) } },
    { kind: 'combat_start_protection', gameRound: 6, phase: 'combat', payload: {
      trigger: 'combat_setup_complete', quality: 'observed_setup_boundary',
      players: tiers.map(player => ({ ...player, tavernTier: upgraded ? 3 : 2, damageCap: 15, immune: false, iceBlock: false })) } },
  ]);
  await g.runtime.website.drainIngestRoomEvents();
  const targets = runtimeSkillEffect(g.room(), request).targetIds;
  assert.equal(records().length, targets.length);
  assert.ok(records().every(item => item.verdict === 'satisfied' && item.details.windowClosed));
  assert.equal(g.room().current.skills.find(item => item.id === request.id).executionConfirmed, true);
  assert.equal((g.room().current.formalExecutionPenalties ?? []).filter(item => item.active).length, 0);
});
