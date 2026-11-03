import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateIngestTavernUpgrade } from '../../lib/ingest-tavern-upgrade-rule.mjs';
import { contentHash } from '../../services/ingest/store.mjs';
import { tavernFixture, tavernSnapshot } from './tavern-upgrade-fixtures.mjs';

const evaluate = (g, snapshot, playerId = g.ids[0], gameRound = 6) => evaluateIngestTavernUpgrade({
  room: g.room(), snapshot, requestId: g.requestId, playerId, gameRound });
const reseal = value => { const { digest: _digest, ...rest } = value; return { ...rest, digest: contentHash(rest) }; };

for (const animalKey of ['cat', 'rabbit']) test(`${animalKey} uses observed positive upgrades while the recruit window remains open`, () => {
  const g = tavernFixture({ animalKey }), output = evaluate(g, tavernSnapshot(g, [{ upgraded: true, close: false }]));
  assert.equal(output.animalKey, animalKey); assert.equal(output.verdict.state, animalKey === 'cat' ? 'violated' : 'satisfied');
  assert.equal(output.coverage.closed, false); assert.equal(output.coverage.upgraded, true);
  assert.equal(output.actions.at(-1).details.windowClosed, false); assert.ok(Object.isFrozen(output.actions));
});

test('cat complete unchanged tiers prove no upgrade, but no event or global closure alone proves nothing', () => {
  const g = tavernFixture(); assert.equal(evaluate(g, tavernSnapshot(g)).verdict.state, 'satisfied');
  for (const observation of [{ start: false }, { close: false }]) {
    const output = evaluate(g, tavernSnapshot(g, [observation])); assert.equal(output.verdict.state, 'pending_evidence'); assert.deepEqual(output.actions, []);
  }
  assert.equal(evaluate(g, tavernSnapshot(g, [{ toTier: 4 }])).verdict.state, 'violated');
});

test('rabbit closed no-upgrade requires a reliable frozen capacity rather than absence of an upgrade activity', () => {
  const g = tavernFixture({ animalKey: 'rabbit' });
  assert.equal(evaluate(g, tavernSnapshot(g)).verdict.state, 'pending_evidence');
  const affordable = evaluate(g, tavernSnapshot(g, [{ capacity: { canUpgrade: true } }]));
  assert.equal(affordable.verdict.state, 'violated'); assert.equal(affordable.assessment.shortfall, -1);
  const impossible = evaluate(g, tavernSnapshot(g, [{ capacity: { canUpgrade: false } }]));
  assert.equal(impossible.verdict.state, 'satisfied'); assert.equal(impossible.actions.at(-1).details.cannotUpgrade, true);
});

test('ordinary inability needs the server resource proof, and untrusted or inconsistent proofs stay pending', () => {
  const g = tavernFixture({ animalKey: 'rabbit' });
  for (const change of [d => { delete d.resourceProof; }, d => { d.resourceProof.validated = false; },
    d => { d.resourceProof.counts.handMinionCount = 1; }, d => { d.resourceProof.playerId = 8; },
    d => { d.resourceProof.missing = ['unknown_definition']; }, d => { d.shortfall = 1; }]) {
    const snapshot = tavernSnapshot(g, [{ capacity: { canUpgrade: false } }], sources => change(sources[0].summary.rounds[6].affordability[0].value));
    assert.equal(evaluate(g, snapshot).verdict.state, 'pending_evidence', change.toString());
  }
});

test('reliable can-upgrade arithmetic needs no hand proof and supports cost zero and resource surplus', () => {
  const g = tavernFixture({ animalKey: 'rabbit' });
  const snapshot = tavernSnapshot(g, [{ capacity: { canUpgrade: true, upgradeCost: 0, availableCoins: 0, shortfall: 0 } }], sources => {
    delete sources[0].summary.rounds[6].affordability[0].value.resourceProof;
  });
  assert.equal(evaluate(g, snapshot).verdict.state, 'violated');
});

test('maximum tier requires explicit observed cap and is independent of absent hand and upgrade button', () => {
  const g = tavernFixture({ animalKey: 'rabbit' });
  const snapshot = tavernSnapshot(g, [{ capacity: { maximum: true } }]);
  const output = evaluate(g, snapshot); assert.equal(output.verdict.state, 'satisfied'); assert.equal(output.assessment.atMaximumTier, true);
  for (const change of [d => { d.evidence = ['upgrade_button_missing']; }, d => { d.maximumTavernTier = null; },
    d => { d.tavernTier = 6; d.maximumTavernTier = 7; }]) {
    assert.equal(evaluate(g, tavernSnapshot(g, [{ capacity: { maximum: true } }], sources => change(sources[0].summary.rounds[6].affordability[0].value))).verdict.state,
      'pending_evidence');
  }
});

for (const [label, mutate] of [
  ['raw coverage gap', (round, source) => { const record = structuredClone(round.players[1].observations[0]);
    record.seq = 2; record.value = { kind: 'coverage_gap', reason: 'missed_source_bytes' }; round.continuity.push(record); source.summary.throughSeq = 5; }],
  ['spectator observation', round => { round.players[1].observations[0].sourceContext = { localRole: 'spectator' }; }],
  ['unknown tier', round => { round.players[1].observations[0].value.tavernTier = null; }],
]) test(`${label} prevents a false no-upgrade conclusion`, () => {
  const g = tavernFixture(); const snapshot = tavernSnapshot(g, [{}], sources => mutate(sources[0].summary.rounds[6], sources[0]));
  assert.equal(evaluate(g, snapshot).verdict.state, 'pending_evidence');
});

test('complete public tier boundaries prove no upgrade without a private activity section', () => {
  const g = tavernFixture(), snapshot = tavernSnapshot(g, [{}], sources => { delete sources[0].summary.rounds[6].activities; });
  assert.equal(evaluate(g, snapshot).verdict.state, 'satisfied');
});

test('wrong activity kinds, unsupported evidence and foreign account cannot prove a positive upgrade', () => {
  for (const change of [d => { d.kind = 'card_played'; }, d => { delete d.evidence; }, d => { d.toTier = d.fromTier; }]) {
    const g = tavernFixture(); const snapshot = tavernSnapshot(g, [{ upgraded: true, start: false, close: false }], sources => change(sources[0].summary.rounds[6].activities[0].value));
    assert.equal(evaluate(g, snapshot).verdict.state, 'pending_evidence');
  }
  const g = tavernFixture(); const original = tavernSnapshot(g, [{ upgraded: true, close: false }]);
  const source = structuredClone(original); source.sources[0].accountId = 'foreign';
  assert.equal(evaluate(g, reseal(source)).verdict.state, 'pending_evidence');
});

test('odd reflection changes each actual requirement, even reflection restores it, including the source', () => {
  for (const animalKey of ['cat', 'rabbit']) {
    const g = tavernFixture({ animalKey, reflect: 0 }), snapshot = tavernSnapshot(g, [{ upgraded: true }]);
    assert.equal(evaluate(g, snapshot).requirement, animalKey === 'cat' ? 'upgrade_tavern' : 'do_not_upgrade_tavern');
    g.room().current.skills.push({ id: 'second-reflection', playerId: g.ids[1], roleId: 12, status: 'approved', kind: 'use', payload: { targetId: g.ids[0] } });
    assert.equal(evaluate(g, snapshot).requirement, animalKey === 'cat' ? 'do_not_upgrade_tavern' : 'upgrade_tavern');
  }
});

test('bear immunity, copy declarations and unreached effect windows are not satisfied executions', () => {
  const g = tavernFixture(); const snapshot = tavernSnapshot(g, [{ local: 3 }]);
  assert.equal(evaluate(g, snapshot, g.ids[3]).verdict.state, 'not_applicable');
  assert.equal(evaluate(g, snapshot, g.ids[0], 5).verdict.state, 'not_applicable');
  g.request().kind = 'copy'; assert.equal(evaluate(g, snapshot).verdict.state, 'not_applicable');
});

test('parrot actual use resolves the same stable animal identity', () => {
  for (const animalKey of ['cat', 'rabbit']) {
    const g = tavernFixture({ animalKey }); const request = g.request();
    request.roleId = 7; request.kind = 'use'; request.payload.copiedRoleId = animalKey === 'cat' ? 8 : 9;
    g.room().current.picks[g.ids[0]] = 7;
    g.room().current.skills.unshift({ id: 'copy-declaration', playerId: g.ids[0], roleId: 7, kind: 'copy', status: 'approved',
      payload: { copiedRoleId: request.payload.copiedRoleId } });
    const output = evaluate(g, tavernSnapshot(g, [{ upgraded: true }]));
    assert.equal(output.animalKey, animalKey); assert.ok(['satisfied', 'violated'].includes(output.verdict.state));
  }
});

test('a prior real own terminal exempts only a later effect round and conflicts with a later actual window', () => {
  const g = tavernFixture(), snapshot = tavernSnapshot(g, [{ round: 5, close: false }], sources => {
    const source = sources[0], round = source.summary.rounds[5], record = round.players[1].observations[0];
    record.value.playState = 'LOST'; record.value.placementStatus = 'final'; record.value.health = 0;
  });
  const output = evaluate(g, snapshot); assert.equal(output.verdict.state, 'not_applicable');
  assert.equal(output.actions.at(-1).details.observedEndRound, 5);
});

test('unrelated source, score/UI bookkeeping and later-round events do not change the scoped digest', () => {
  const g = tavernFixture(); const base = tavernSnapshot(g), first = evaluate(g, base);
  (g.request().judgeUpdates ??= []).push({ note: '无关显示更新' }); g.request().executionStatus = 'display';
  const unrelated = tavernSnapshot(g, [{}, { local: 4, round: 8, upgraded: true }]);
  assert.equal(evaluate(g, unrelated).verdict.evidence.digest, first.verdict.evidence.digest);
});

test('God first-game timing, actual binding and later-game ability follow the same actual window', () => {
  const early = tavernFixture({ borrowed: true });
  assert.equal(evaluate(early, tavernSnapshot(early)).verdict.state, 'not_applicable');
  early.request().payload.gameRound = 8; early.request().payload.effectiveRound = 9;
  const snapshot = tavernSnapshot(early, [{ round: 9 }]);
  assert.equal(evaluate(early, snapshot, early.ids[0], 9).verdict.state, 'pending_evidence');
  Object.assign(early.room().current.god, { boundPlayerId: early.ids[0], effectStartRound: 9, boundAtGameRound: 9 });
  assert.equal(evaluate(early, snapshot, early.ids[0], 9).verdict.state, 'satisfied');
  const later = tavernFixture({ animalKey: 'rabbit', borrowed: true, roomRound: 2 });
  assert.equal(evaluate(later, tavernSnapshot(later, [{ upgraded: true }])).verdict.state, 'satisfied');
});

test('an observed terminal in the effect round itself never fabricates a completed recruit execution', () => {
  const g = tavernFixture();
  const snapshot = tavernSnapshot(g, [{ close: false }], sources => {
    Object.assign(sources[0].summary.rounds[6].players[1].observations[0].value, { playState: 'LOST', placementStatus: 'final', health: 0 });
  });
  assert.equal(evaluate(g, snapshot).verdict.state, 'pending_evidence');
});

test('trinket pending blocks an early estimate; the completed boundary wins and contradictory complete values conflict', () => {
  const g = tavernFixture({ animalKey: 'rabbit' });
  const build = ({ completed = false, conflict = false } = {}) => tavernSnapshot(g, [{ capacity: { canUpgrade: true } }], sources => {
    const source = sources[0], round = source.summary.rounds[6], initial = round.affordability[0];
    const resequence = (record, seq) => {
      record.seq = seq; record.evidence = { eventId: `s1:${seq}` };
      if (record.value.resourceProof) record.value.resourceProof.inputProof = { eventId: record.evidence.eventId };
      return record;
    };
    const selection = resequence(structuredClone(initial), 2);
    selection.value = { playerId: 1, kind: 'selection_started', choiceId: 'trinket-6', category: 'trinket', quality: 'server_confirmed' };
    round.selections = { trinket: [selection] }; resequence(initial, 3);
    let seq = 3;
    if (completed) {
      const pick = resequence(structuredClone(selection), ++seq); pick.value.kind = 'selection_picked'; pick.value.selected = 'chosen-trinket';
      round.selections.trinket.push(pick);
      const frozen = resequence(structuredClone(initial), ++seq);
      Object.assign(frozen.value, { trigger: 'trinket_selection_completed', canUpgrade: false, availableCoins: 1, shortfall: 6 });
      round.affordability.push(frozen);
      if (conflict) {
        const alternate = resequence(structuredClone(frozen), ++seq);
        Object.assign(alternate.value, { availableCoins: 2, shortfall: 5 }); round.affordability.push(alternate);
      }
    }
    resequence(round.players[1].observations[1], ++seq); resequence(round.combatOpenings[0], ++seq);
    round.lastSeq = seq; source.summary.throughSeq = seq;
  });
  assert.equal(evaluate(g, build()).verdict.state, 'pending_evidence');
  const complete = evaluate(g, build({ completed: true }));
  assert.equal(complete.verdict.state, 'satisfied'); assert.equal(complete.assessment.trigger, 'trinket_selection_completed');
  assert.equal(evaluate(g, build({ completed: true, conflict: true })).verdict.state, 'conflict');
});

test('resource changes outside a supported freeze trigger cannot rewrite the frozen evidence digest', () => {
  const g = tavernFixture({ animalKey: 'rabbit' });
  const original = tavernSnapshot(g, [{ capacity: { canUpgrade: true } }]);
  const changed = tavernSnapshot(g, [{ capacity: { canUpgrade: true } }], sources => {
    const source = sources[0], round = source.summary.rounds[6], later = structuredClone(round.affordability[0]);
    later.seq = 5; later.evidence = { eventId: 's1:5' };
    Object.assign(later.value, { trigger: 'intra_round_change', availableCoins: 100, shortfall: -93 });
    round.affordability.push(later); round.lastSeq = 5; source.summary.throughSeq = 5;
  });
  assert.equal(evaluate(g, original).verdict.evidence.digest, evaluate(g, changed).verdict.evidence.digest);
});

test('roundless and retrospective continuity gaps still invalidate the exact source sequence window', () => {
  for (const retrospective of [false, true]) {
    const g = tavernFixture();
    const snapshot = tavernSnapshot(g, [{}], sources => {
      const source = sources[0], record = structuredClone(source.summary.rounds[6].players[1].observations[0]);
      Object.assign(record, { seq: retrospective ? 5 : 2, observedRound: 0, phase: 'recruit',
        evidence: { eventId: retrospective ? 's1:5' : 's1:2' },
        value: { kind: 'coverage_gap', reason: 'lost_source_interval', ...(retrospective ? { appliesFromSeq: 1, appliesThroughSeq: 3 } : {}) } });
      source.summary.rounds[0] = { round: 0, firstSeq: record.seq, lastSeq: record.seq, continuity: [record] };
      source.summary.throughSeq = 5;
    });
    assert.equal(evaluate(g, snapshot).verdict.state, 'pending_evidence');
  }
});

test('explicit Core gap, reset and maximum conflicts block a seemingly complete capacity record', () => {
  for (const maximum of [false, true]) for (const marker of ['coverage_gap', 'round_start_unobserved', 'player_definition_incomplete',
    'spectator_perspective', 'maximum_tavern_tier_conflicting', 'round_resource_reset_pending', 'round_temporary_resource_reset_pending', 'estimate_out_of_range']) {
    const g = tavernFixture({ animalKey: 'rabbit' });
    const snapshot = tavernSnapshot(g, [{ capacity: { maximum, canUpgrade: false } }], sources => {
      sources[0].summary.rounds[6].affordability[0].value.evidence.push(marker);
    });
    assert.equal(evaluate(g, snapshot).verdict.state, 'pending_evidence', `${maximum}:${marker}`);
  }
});

test('malformed or conflicting end-boundary provenance never closes a provisional observed upgrade', () => {
  const g = tavernFixture();
  for (const change of [record => { record.value.quality = {}; }, record => { record.value.trigger = {}; }]) {
    const snapshot = tavernSnapshot(g, [{ upgraded: true }], sources => {
      const round = sources[0].summary.rounds[6]; round.players[1].observations = round.players[1].observations.slice(0, 1);
      change(round.combatOpenings[0]);
    });
    const output = evaluate(g, snapshot); assert.equal(output.verdict.state, 'violated'); assert.equal(output.coverage.closed, false);
  }
});
