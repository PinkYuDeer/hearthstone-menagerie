import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateIngestSettlementProof } from '../../lib/ingest-settlement-proof.mjs';
import { acceptedFacts, acceptedRecord, event, outcome, rehash, room, settledEvents, settlement, snapshot, source } from './settlement-proof-fixtures.mjs';

const run = (snap, facts = acceptedFacts(), value = room()) => evaluateIngestSettlementProof({ room: value, snapshot: snap, acceptedFacts: facts });
const reason = (result, kind, value) => result[kind].some(issue => issue.reason === value);

test('a complete Core changed-member permutation proves its exact two-player order and accepted old/new chain', () => {
  const fixed = snapshot([source(settledEvents())]), result = run(fixed);
  assert.equal(result.conflicts.length, 0); assert.equal(result.pending.length, 0); assert.equal(result.settledOrders.length, 1);
  const [group] = result.settledOrders;
  assert.deepEqual(group.players, [
    { playerId: 'p7', rank: 8, previousRank: 7, eliminationRound: 5 },
    { playerId: 'p8', rank: 7, previousRank: 8, eliminationRound: 5 }]);
  assert.deepEqual(group.evidenceRefs.map(ref => ref.eventId), ['s1:1', 's1:2']);
  assert.equal(group.players.some(player => player.playerId === 'p6'), false, 'panda outside this changed group has no proven comparison');
  const accepted = acceptedFacts(); accepted.placements.p7.value = 8; accepted.placements.p8.value = 7;
  assert.equal(run(fixed, accepted).settledOrders.length, 1, 'already applied permutation remains replayable');
  assert.deepEqual(run(fixed), result, 're-evaluation is pure and stable');
});

test('one actual member frame remains pending until the same fixed snapshot contains every changed member', () => {
  const first = run(snapshot([source(settledEvents().slice(0, 1))]));
  assert.equal(first.settledOrders.length, 0); assert.ok(reason(first, 'pending', 'settlement_group_witnesses_incomplete'));
  const full = snapshot([source(settledEvents())]);
  assert.equal(run(full).settledOrders.length, 1);
});

test('accepted third ranks, wrong death rounds, unaccepted facts and wrong scopes cannot admit a correction', () => {
  const fixed = snapshot([source(settledEvents())]);
  for (const [mutate, expectedKind, expected] of [
    [facts => { facts.placements.p7.value = 6; }, 'conflicts', 'settlement_accepted_rank_chain_conflict'],
    [facts => { facts.eliminations.p7.value = 4; }, 'conflicts', 'settlement_elimination_conflict'],
    [facts => { delete facts.eliminations.p7; }, 'pending', 'settlement_accepted_facts_missing'],
    [facts => { facts.placements.p7.status = 'conflict'; }, 'conflicts', 'settlement_accepted_facts_missing'],
    [facts => { facts.placements.p7.scope.attemptId = 'old-attempt'; }, 'pending', 'settlement_accepted_facts_missing'],
  ]) {
    const facts = acceptedFacts(); mutate(facts); const result = run(fixed, facts);
    assert.equal(result.settledOrders.length, 0); assert.ok(reason(result, expectedKind, expected), expected);
  }
});

test('complete evidence retains human ownership without manufacturing permission to change it', () => {
  const facts = acceptedFacts(); facts.placements.p7.authority = 'human';
  const result = run(snapshot([source(settledEvents())]), facts);
  assert.deepEqual(result.settledOrders[0].manualPlayerIds, ['p7']);
  assert.equal(facts.placements.p7.value, 7); assert.equal(facts.placements.p7.authority, 'human');
});

test('new-rank terminal corroboration follows an admitted correction while true source conflicts and evidence removal remain unresolved', () => {
  const fixed = snapshot([source([...settledEvents(), outcome(3, 7, { finalPlacement: 8 }), outcome(4, 8, { finalPlacement: 7 })])]);
  const result = run(fixed); assert.equal(result.conflicts.length, 0); assert.equal(result.settledOrders.length, 1);
  assert.equal(result.verifiedOutcomes.length, 2);
  assert.ok(result.verifiedOutcomes.every(row => row.evidenceRefs.length >= 3));
  for (const dispute of [{ reason: 'source_conflict' }, { reason: 'evidence_removed' }, { value: { reason: 'source_conflict' } }]) {
    const facts = acceptedFacts(); facts.placements.p7.dispute = dispute;
    const conflicting = run(fixed, facts); assert.equal(conflicting.settledOrders.length, 0);
    assert.ok(reason(conflicting, 'conflicts', dispute.reason === 'evidence_removed'
      ? 'settlement_accepted_facts_missing' : 'settlement_source_conflict_unresolved'));
  }
});

test('invalid cross-death-round swaps, duplicate ranks, living members, unknown terminal proof and missing explicit death timing remain unresolved', () => {
  for (const change of [
    values => { values[0].payload.settlement.players[0].eliminationRound = 4; values[0].payload.eliminationRound = 4; },
    values => { values[0].payload.settlement.players[0].rank = 7; },
    values => { values[0].payload.eliminated = false; },
    values => { values[0].payload.playState = 'PLAYING'; values[0].payload.evidence = ['observed']; },
    values => { delete values[0].payload.eliminationRound; },
    values => { values[0].payload.quality = 'unknown'; },
  ]) {
    const values = structuredClone(settledEvents()); change(values); const result = run(snapshot([source(values)]));
    assert.equal(result.settledOrders.length, 0);
    assert.ok(result.pending.length + result.conflicts.length > 0);
  }
});

test('the same source/id cannot hide different complete structures or combine a partial structure from another source', () => {
  const values = structuredClone(settledEvents()); values[1].payload.settlement.players.reverse();
  assert.equal(run(snapshot([source(values)])).settledOrders.length, 1, 'member array order has no semantic significance');
  values[1].payload.settlement = { ...values[1].payload.settlement, observationRound: 7 };
  assert.ok(reason(run(snapshot([source(values)])), 'conflicts', 'settlement_group_structure_conflict'));
  const one = settledEvents();
  const split = run(snapshot([source(one.slice(0, 1)), source([{ ...one[1], seq: 1 }], 's2', 2)]));
  assert.equal(split.settledOrders.length, 0); assert.equal(split.pending.length, 2);
});

test('distinct sources with contradictory complete permutations remain conflict in every arrival order', () => {
  const forward = source(settledEvents());
  const reverse = source(settledEvents(1, settlement({ id: 'other', players: [
    { playerId: 7, rank: 7, previousRank: 8, eliminationRound: 5 },
    { playerId: 8, rank: 8, previousRank: 7, eliminationRound: 5 }] })), 's2', 2);
  const a = run(snapshot([forward, reverse])), b = run(snapshot([reverse, forward]));
  assert.equal(a.settledOrders.length, 0); assert.ok(reason(a, 'conflicts', 'settlement_sources_conflict')); assert.deepEqual(a, b);
});

test('same-source old/new permutations form a real seq chain and the latest proven member order survives', () => {
  const second = settlement({ id: 'second', observationRound: 7, players: [
    { playerId: 7, rank: 7, previousRank: 8, eliminationRound: 5 },
    { playerId: 8, rank: 8, previousRank: 7, eliminationRound: 5 }] });
  const fixed = snapshot([source([...settledEvents(), ...settledEvents(3, second)])]), result = run(fixed);
  assert.equal(result.conflicts.length, 0); assert.equal(result.settledOrders.length, 1);
  assert.equal(result.settledOrders[0].id, 'second'); assert.equal(result.supersededRefs[0].id, 'core-settlement-1');
});

test('a complete equivalent old transition from another source is superseded only through the actually witnessed source chain', () => {
  const second = settlement({ id: 'second', observationRound: 7, players: [
    { playerId: 7, rank: 7, previousRank: 8, eliminationRound: 5 },
    { playerId: 8, rank: 8, previousRank: 7, eliminationRound: 5 }] });
  const a = source([...settledEvents(), ...settledEvents(3, second)]);
  const b = source(settledEvents(1, settlement({ id: 'other-source-old-transition' })), 's2', 2);
  const result = run(snapshot([a, b]));
  assert.equal(result.conflicts.length, 0); assert.equal(result.settledOrders.length, 1); assert.equal(result.settledOrders[0].id, 'second');
  assert.equal(result.supersededRefs.filter(ref => ref.reason === 'settlement_group_superseded').length, 2);
  assert.deepEqual(result, run(snapshot([b, a])));
  const unproven = source(settledEvents(1, second));
  assert.ok(reason(run(snapshot([unproven, b])), 'conflicts', 'settlement_sources_conflict'), 'the opposite source result alone has no witnessed old-to-new chain');
});

test('a source conflict is resolved only by exact all-candidate coverage through complete current or proven superseded groups', () => {
  const second = settlement({ id: 'second', observationRound: 7, players: [
    { playerId: 7, rank: 7, previousRank: 8, eliminationRound: 5 },
    { playerId: 8, rank: 8, previousRank: 7, eliminationRound: 5 }] });
  const fixed = snapshot([source([...settledEvents(), ...settledEvents(3, second)]),
    source(settledEvents(1, settlement({ id: 'old-other-source' })), 's2', 2)]);
  const facts = acceptedFacts(); facts.placements.p7.value = 8; facts.placements.p8.value = 7;
  for (const id of ['p7', 'p8']) facts.placements[id].dispute = { cursor: 90, eventId: 'conflict:90', sealId: 'seal-conflict', value: {
    reason: 'source_conflict', candidates: [{ value: id === 'p7' ? 7 : 8, sourceIds: ['s1'] }, { value: id === 'p7' ? 8 : 7, sourceIds: ['s2'] }] } };
  const result = run(fixed, facts); assert.equal(result.conflicts.length, 0); assert.equal(result.settledOrders.length, 1);
  assert.equal(result.resolvedDisputes.length, 2);
  assert.deepEqual(result.resolvedDisputes.map(row => row.newRank).sort(), [7, 8]);
  assert.ok(result.resolvedDisputes.every(row => row.cursor === 90 && row.eventId === 'conflict:90' && /^[a-f0-9]{64}$/.test(row.disputeDigest)));
  const changed = structuredClone(facts); changed.placements.p7.dispute.cursor++;
  assert.notEqual(run(fixed, changed).resolvedDisputes.find(row => row.playerId === 'p7').disputeDigest,
    result.resolvedDisputes.find(row => row.playerId === 'p7').disputeDigest);
  for (const modify of [
    value => value.placements.p7.dispute.value.candidates[0].sourceIds.push('unknown-source'),
    value => { value.placements.p7.dispute.value.candidates[0].value = 6; },
    value => { value.placements.p7.dispute.value.reason = 'evidence_removed'; },
  ]) {
    const bad = structuredClone(facts); modify(bad); const rejected = run(fixed, bad);
    assert.equal(rejected.settledOrders.length, 0); assert.equal(rejected.resolvedDisputes.length, 0); assert.ok(rejected.conflicts.length > 0);
  }
  const missingChain = snapshot([source(settledEvents(1, second)), source(settledEvents(), 's2', 2)]);
  assert.equal(run(missingChain, facts).resolvedDisputes.length, 0);
});

test('repeated equal permutations in one recruitment round remain distinct observed steps rather than superseding a later step backwards', () => {
  const reverse = settlement({ id: 'second-same-round', players: [
    { playerId: 7, rank: 7, previousRank: 8, eliminationRound: 5 },
    { playerId: 8, rank: 8, previousRank: 7, eliminationRound: 5 }] });
  const third = settlement({ id: 'third-same-round' });
  const result = run(snapshot([source([...settledEvents(), ...settledEvents(3, reverse), ...settledEvents(5, third)])]));
  assert.equal(result.conflicts.length, 0); assert.equal(result.settledOrders.length, 1);
  assert.equal(result.settledOrders[0].id, 'third-same-round'); assert.equal(result.supersededRefs.length, 2);
});

test('coverage gaps inside the death-to-settlement window and retrospective gaps block the complete group', () => {
  for (const gap of [event(1, 'coverage_gap', 5, { reason: 'missed_source_bytes' }),
    event(4, 'coverage_gap', 0, { reason: 'retrospective', appliesFromSeq: 1, appliesThroughSeq: 3 })]) {
    const events = gap.seq === 1 ? [gap, ...settledEvents(2)] : [outcome(1, 6, {}, { gameRound: 5 }), ...settledEvents(2), gap];
    const fixed = snapshot([source(events)]);
    // Existing extractor currently preserves retrospective applies* only in
    // fixed summary fixtures; the regular explicit in-window gap is real.
    const changed = structuredClone(fixed);
    if (gap.seq === 4) Object.assign(changed.sources[0].rounds.find(round => round.round === 0).sections.continuity[0].value,
      { appliesFromSeq: 1, appliesThroughSeq: 3 });
    const result = run(rehash(changed)); assert.equal(result.settledOrders.length, 0);
    assert.ok(reason(result, 'pending', 'settlement_continuity_incomplete'));
  }
});

test('ordinary outcomes require independent terminal proof and matching accepted physical rank and explicit death round', () => {
  const fixed = snapshot([source([outcome(1, 1), outcome(2, 7)])]), result = run(fixed);
  assert.equal(result.verifiedOutcomes.length, 2); assert.equal(result.pending.length, 0); assert.equal(result.conflicts.length, 0);
  const facts = acceptedFacts(); facts.placements.p7.value = 6;
  assert.ok(reason(run(fixed, facts), 'conflicts', 'outcome_accepted_rank_conflict'));
  const loss = snapshot([source([outcome(1, 7, { placementStatus: 'leaderboard_with_terminal_playstate' })])]);
  assert.equal(run(loss).verifiedOutcomes.length, 1, 'explicit terminal playstate remains an independent result proof');
});

test('a proved earlier old value is superseded but independent current disagreement cannot be erased by a settlement', () => {
  const old = outcome(1, 7, {}, { gameRound: 5 });
  const result = run(snapshot([source([old, ...settledEvents(2)])]));
  assert.equal(result.conflicts.length, 0); assert.equal(result.settledOrders.length, 1);
  assert.ok(reason(result, 'supersededRefs', 'outcome_precedes_settlement'));
  const late = source([outcome(1, 7, { finalPlacement: 6 }, { gameRound: 6 })], 's2', 2);
  const disputed = run(snapshot([source(settledEvents()), late]));
  assert.equal(disputed.settledOrders.length, 0); assert.ok(reason(disputed, 'conflicts', 'outcome_accepted_rank_conflict'));
  const lateOld = run(snapshot([source([...settledEvents(), outcome(3, 7)])]));
  assert.equal(lateOld.settledOrders.length, 0); assert.ok(reason(lateOld, 'conflicts', 'outcome_accepted_rank_conflict'));
  const corroboratedThenDisputed = run(snapshot([source([...settledEvents(), outcome(3, 7, { finalPlacement: 8 }), outcome(4, 7)])]));
  assert.equal(corroboratedThenDisputed.settledOrders.length, 0); assert.equal(corroboratedThenDisputed.verifiedOutcomes.length, 0);
});

test('complete atomic accepted initial boards are returned as one proof and partial boards remain pending', () => {
  const facts = acceptedFacts(); facts.roundStartBoards[3] = acceptedRecord({ gameRound: 3, phase: 'recruit', boundary: 'round_start',
    players: room().players.map((player, i) => ({ playerId: player.id, place: i + 1, health: i === 7 ? -1 : 30 })) });
  const fixed = snapshot([source([outcome(1, 1)])]), result = run(fixed, facts);
  assert.equal(result.roundStartBoards.length, 1); assert.equal(result.roundStartBoards[0].players[7].health, -1);
  facts.roundStartBoards[3].value.players.pop(); const incomplete = run(fixed, facts);
  assert.equal(incomplete.roundStartBoards.length, 0); assert.ok(reason(incomplete, 'pending', 'round_start_board_unaccepted'));
});

test('old snapshots without outcomes stay fixed and pending while invalid scopes and corrupt digest fail closed', () => {
  const fixed = snapshot([source(settledEvents())]), old = structuredClone(fixed);
  for (const source of old.sources) for (const round of source.rounds) delete round.sections.outcomes;
  const legacy = rehash(old), before = JSON.stringify(legacy), result = run(legacy);
  assert.equal(result.settledOrders.length, 0); assert.ok(reason(result, 'pending', 'outcomes_section_missing'));
  assert.equal(JSON.stringify(legacy), before);
  for (const mutate of [value => { value.current.companionAttemptId = 'old'; }, value => { value.formalCompanion.gameUuid = 'other'; }]) {
    const value = room(); mutate(value); assert.ok(reason(run(fixed, acceptedFacts(), value), 'conflicts', 'settlement_scope_mismatch'));
  }
  const corrupt = structuredClone(fixed); corrupt.sources[0].throughSeq++;
  assert.ok(reason(run(corrupt), 'conflicts', 'settlement_snapshot_invalid'));
});
