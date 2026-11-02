import test from 'node:test';
import assert from 'node:assert/strict';
import { runtimeSkillEffect } from '../../lib/skills.mjs';
import { evaluateHawkArmor, evaluateHawkChoices } from '../../lib/ingest-hawk-proof.mjs';
import { hawkExecutionSatisfied } from '../../lib/ingest-hawk-ledger.mjs';
import { hawkFixture, hawkSnapshot, applyHawk, hawkReview, reviewHawk } from './hawk-fixtures.mjs';

const picks = count => Array.from({ length: count }, (_, index) => ({ choiceId: index + 1, round: Math.min(index + 1, 3) }));
const penalties = g => (g.room().current.formalExecutionPenalties ?? []).filter(item => item.active);

test('atomic initial armor determines only strictly higher actual subjects without another skill use or invented receipt', () => {
  const g = hawkFixture(), originalId = g.requestId;
  applyHawk(g, { armor: [10, 20, 10, 0, 0, 0, 0, 0], ended: false });
  assert.equal(g.request().status, 'approved'); assert.equal(g.request().id, originalId);
  assert.equal(g.room().current.skills.filter(item => item.playerId === g.ids[0]).length, 1);
  assert.deepEqual(runtimeSkillEffect(g.room(), g.request()).targetIds, [g.ids[1]]);
  assert.equal(g.request().collaboration.completedAt, null); assert.deepEqual(g.request().collaboration.acknowledgedPlayerIds, []);
  assert.equal(hawkExecutionSatisfied(g.room(), g.request()), false);
});

for (const count of [0, 1, 2]) test(`${count} real choices require own complete window, then satisfy with no penalty`, () => {
  const g = hawkFixture(); applyHawk(g, { picks: picks(count), ended: false });
  assert.equal(hawkExecutionSatisfied(g.room(), g.request()), false);
  assert.equal(g.room().current.formalExecutionEvidence?.length ?? 0, 0);
  applyHawk(g, { picks: picks(count) }); assert.equal(hawkExecutionSatisfied(g.room(), g.request()), true);
  assert.equal(penalties(g).length, 0); assert.equal(g.request().collaboration.completedAt, null);
});

test('third reliable choice immediately penalizes, fourth in another round and replay/restart never duplicate -3', () => {
  const g = hawkFixture(); applyHawk(g, { picks: picks(3), ended: false });
  assert.equal(penalties(g).length, 1); assert.equal(penalties(g)[0].delta, -3);
  assert.equal(hawkExecutionSatisfied(g.room(), g.request()), false);
  const fourth = [...picks(3), { choiceId: 4, round: 4 }];
  applyHawk(g, { picks: fourth, rounds: 4, ended: false });
  applyHawk(g, { picks: fourth, rounds: 4, ended: false });
  assert.equal(penalties(g).length, 1); assert.equal(hawkReview(g), undefined);
  const serialized = g.engine.serialize(); g.engine.rooms = structuredClone(serialized.rooms);
  applyHawk(g, { picks: fourth, rounds: 4 }); assert.equal(penalties(g).length, 1);
  assert.equal(hawkExecutionSatisfied(g.room(), g.request()), true);
});

test('offered, partial, unknown, non-active and empty chosen values cannot falsely penalize or prove zero', () => {
  for (const value of [{ kind: 'selection_snapshot' }, { quality: 'chosen_packet_partial' }, { selected: [] },
    { origin: { kind: 'unknown' } }, { origin: { kind: 'trinket' } }]) {
    const g = hawkFixture(); applyHawk(g, { picks: picks(3).map(pick => ({ ...pick, value })) });
    assert.equal(penalties(g).length, 0);
    if (value.origin?.kind !== 'trinket') assert.equal(hawkExecutionSatisfied(g.room(), g.request()), false);
  }
});

test('initial is not original armor, incomplete or stitched source observations never bind targets', () => {
  for (const mode of ['initial', 'missing', 'stitch', 'duplicate', 'range']) {
    const g = hawkFixture();
    const snapshot = hawkSnapshot(g, { mutate: sources => sources.forEach(source => {
      const rows = source.summary.rounds[1].players;
      if (mode === 'missing') delete rows[8];
      else for (const [id, player] of Object.entries(rows)) for (const row of player.observations) {
        if (mode === 'initial') row.value.boundary = 'initial';
        if (mode === 'stitch') row.evidence.eventId += id;
        if (mode === 'duplicate') { row.value.playerId = 1; player.playerId = 1; }
        if (mode === 'range') row.value.armor = 101;
      }
    }) });
    assert.equal(evaluateHawkArmor(g.room(), snapshot).state, 'pending_evidence');
    g.engine.applyIngestHawkEvidence(g.id, snapshot);
    assert.deepEqual(runtimeSkillEffect(g.room(), g.request()).targetIds, []);
  }
});

test('same choice revisions deduplicate; corrected source and gap cannot leave a stale automatic -3', () => {
  const g = hawkFixture(); applyHawk(g, { picks: picks(3), ended: false });
  const corrected = [...picks(3), { choiceId: 3, round: 3, value: { origin: { kind: 'trinket' } } }];
  applyHawk(g, { picks: corrected, ended: false });
  assert.equal(penalties(g).length, 0); assert.ok(hawkReview(g));
  assert.throws(() => reviewHawk(g, 'use_current'), /可靠/);
  applyHawk(g, { picks: corrected }); reviewHawk(g, 'use_current');
  assert.equal(hawkExecutionSatisfied(g.room(), g.request()), true); assert.equal(penalties(g).length, 0);
  applyHawk(g, { picks: picks(3) }); assert.equal(penalties(g).length, 0, 'human satisfied fact owns its exact scope');
});

test('armor correction immediately removes automatic targets and penalty; review creates fresh recipients', () => {
  const g = hawkFixture(); applyHawk(g, { picks: picks(3) });
  g.request().collaboration.acknowledgedPlayerIds = [g.ids[1]]; g.request().collaboration.completedAt = 'actual-old-receipt';
  applyHawk(g, { armor: [10, 0, 20, 0, 0, 0, 0, 0], picks: picks(3) });
  assert.deepEqual(runtimeSkillEffect(g.room(), g.request()).targetIds, []); assert.equal(penalties(g).length, 0);
  assert.ok(hawkReview(g, 'armor'));
  reviewHawk(g, 'use_current', 'armor');
  assert.deepEqual(runtimeSkillEffect(g.room(), g.request()).targetIds, [g.ids[2]]);
  assert.equal(g.request().collaboration.completedAt, null); assert.deepEqual(g.request().collaboration.acknowledgedPlayerIds, []);
});

test('source-local empty observations need continuous private selection coverage', () => {
  for (const mode of ['gap', 'missing_section', 'wrong_owner', 'interval']) {
    const g = hawkFixture();
    const snapshot = hawkSnapshot(g, { mutate: sources => {
      const source = sources[1], round = source.summary.rounds[2];
      if (mode === 'gap') round.continuity.push({ ...structuredClone(round.players[2].observations[0]), value: { reason: 'coverage_gap', appliesFromSeq: 1, appliesThroughSeq: 100 } });
      if (mode === 'missing_section') delete round.selections;
      if (mode === 'wrong_owner') source.summary.context.localRole = 'spectator';
      if (mode === 'interval') round.players[2].observations[0].sourceContext = { ...source.summary.context, intervalId: 'changed' };
    } });
    const coverage = evaluateHawkChoices(g.room(), snapshot, g.ids[1], 1);
    assert.equal(coverage.closed, false, mode);
  }
});

test('authenticated per-capture aliases close only their own actual game-ended boundary', () => {
  for (const wrongBoundary of [false, true]) {
    const g = hawkFixture();
    const snapshot = hawkSnapshot(g, { mutate: (sources, context) => {
      context.players.forEach((player, index) => { player.fullBattleTag = `HawkAlias${index + 1}#1000`; });
      context.sourceGameUuids = Object.fromEntries(sources.map(source => [source.sourceId, `agent-${source.sourceId}`]));
      for (const source of sources) {
        source.summary.identities = Object.fromEntries(context.players.map((player, index) =>
          [index + 1, { playerId: index + 1, fullBattleTag: player.fullBattleTag }]));
        source.summary.context.gameUuid = context.sourceGameUuids[source.sourceId];
        for (const round of Object.values(source.summary.rounds)) for (const row of round.boundaries)
          row.value.gameUuid = wrongBoundary ? 'unrelated-game' : source.summary.context.gameUuid;
      }
    } });
    const coverage = evaluateHawkChoices(g.room(), snapshot, g.ids[1], 1);
    assert.equal(coverage.closed, !wrongBoundary);
    g.engine.applyIngestHawkEvidence(g.id, snapshot);
    assert.equal(hawkExecutionSatisfied(g.room(), g.request()), !wrongBoundary);
  }
});

test('private capability is not forgeable over public actions and failed scope leaves whole room unchanged', () => {
  const g = hawkFixture(), before = g.engine.serialize();
  assert.throws(() => g.act(g.judge, 'apply_ingest_hawk_armor', { requestId: g.requestId, operation: 'register', evidenceDigest: 'a'.repeat(64) }), error => error.status === 403);
  assert.deepEqual(g.engine.serialize(), before);
  const snapshot = hawkSnapshot(g, { mutate: (_sources, context) => { context.attemptId = 'wrong'; } });
  assert.throws(() => g.engine.applyIngestHawkEvidence(g.id, snapshot), error => error.status === 409);
  assert.deepEqual(g.engine.serialize(), before);
});
