import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceReducer, SOURCE_REDUCER_VERSION } from '../../services/ingest/source-reducer.mjs';
import { createRuleSnapshot, RULE_SNAPSHOT_EXTRACTION_REVISION } from '../../services/ingest/rule-snapshot.mjs';
import { context, event, outcome, settledEvents, settlement, snapshot, source, sourceContext } from './settlement-proof-fixtures.mjs';

const rows = value => value.sources[0].rounds.flatMap(round => round.sections.outcomes);

test('outcomes retain the exact original event kind, explicit timing and Core nested mapped members without raw identities', () => {
  const events = settledEvents();
  Object.assign(events[0].payload, { kind: 'uploaded_fake_kind', hand: ['PRIVATE_HAND'], name: 'PRIVATE_NAME',
    accountHi: 'PRIVATE_ACCOUNT', unknown: 'PRIVATE_UNKNOWN', eliminationEvidence: { heroEntityId: 17, transitionRound: 5,
      transitionLine: 100, healthBefore: 30, healthAfter: -3, transitionTag: 'DAMAGE', confirmationRound: 6,
      confirmationLine: 200, confirmationBoundary: 'next_recruitment_boundary' } });
  const value = snapshot([source(events)]), result = rows(value);
  assert.equal(SOURCE_REDUCER_VERSION, 'source-v2-11'); assert.equal(RULE_SNAPSHOT_EXTRACTION_REVISION, 5);
  assert.equal(result.length, 2); assert.deepEqual(result.map(row => row.playerId), ['p7', 'p8']);
  assert.equal(result[0].value.kind, 'player_outcome'); assert.equal(result[0].value.eliminationRound, 5);
  assert.equal(result[0].value.eliminationEvidence.transitionRound, 5);
  assert.deepEqual(result[0].value.settlement.players.map(player => player.playerId), ['p7', 'p8']);
  assert.deepEqual(result[0].missing, []);
  assert.doesNotMatch(JSON.stringify(value), /PRIVATE_|uploaded_fake_kind|"accountHi"|"hand"/);
});

test('a public primary source may attest any bound outcome but owner-private, wrong-account and spectator sources cannot', () => {
  const valid = snapshot([source(settledEvents())]); assert.equal(rows(valid).length, 2);
  const privateEvents = settledEvents().map(value => ({ ...value, visibility: 'owner_private',
    evidence: { ...value.evidence, ownerPlayerId: 1 } }));
  assert.equal(rows(snapshot([source(privateEvents)])).length, 0);
  const wrong = source(settledEvents()); wrong.accountId = 'wrong';
  assert.equal(rows(snapshot([wrong])).length, 0);
  const spectator = source([event(1, 'role_changed', 6, { after: 'spectator' }), ...settledEvents(2)]);
  assert.equal(rows(snapshot([spectator])).length, 0);
});

test('the occurrence joins only the same source, seq, player and event rather than a nearby latest player', () => {
  const raw = source([outcome(1, 7, { finalPlacement: 7 }), ...settledEvents(2)]);
  const data = structuredClone({ sourceId: raw.sourceId, accountId: raw.accountId, summary: raw.summary });
  const round = data.summary.rounds[6], target = round.players[7].observations.find(row => row.seq === 2);
  target.value.eliminationRound = 4;
  const value = createRuleSnapshot({ context, sources: [data] }), result = rows(value);
  assert.equal(result.find(row => row.seq === 1).value.eliminationRound, 5);
  assert.equal(result.find(row => row.seq === 2).value.eliminationRound, 4);
  target.evidence.eventId = 'wrong-event';
  assert.ok(rows(createRuleSnapshot({ context, sources: [data] })).find(row => row.seq === 2).missing.includes('observation:event_mismatch'));
  round.players[7].observations = round.players[7].observations.filter(row => row.seq !== 2);
  assert.ok(rows(createRuleSnapshot({ context, sources: [data] })).find(row => row.seq === 2).missing.includes('observation:missing'));
});

test('nested settlement values are bounded and unbound members or unknown proof structures remain incomplete', () => {
  for (const [change, marker] of [
    [value => { value.players[0].playerId = 99; }, 'playerId:unbound'],
    [value => { value.players[0].privateName = 'PRIVATE_NESTED_NAME'; }, 'unknown_fields'],
    [value => { value.players = null; }, 'settlement.players:invalid'],
    [value => { value.players.push(...Array.from({ length: 7 }, () => ({ ...value.players[0] }))); }, 'settlement.players:invalid'],
    [value => { value.observationRound = 101; }, 'settlement.observationRound:invalid'],
    [value => { value.players[0].rank = 1; }, 'rank:invalid'],
  ]) {
    const core = settlement(); change(core);
    const fixed = snapshot([source([outcome(1, 7, { finalPlacement: 8, settlement: core })])]), [record] = rows(fixed);
    assert.ok(record.missing.some(reason => reason.includes(marker)), marker);
    assert.doesNotMatch(JSON.stringify(fixed), /PRIVATE_NESTED_NAME|privateName/);
  }
});

test('outcome quality, missing explicit death timing and observed leaderboards never turn into invented timing or final proof', () => {
  const noTiming = outcome(1, 7); delete noTiming.payload.eliminationRound;
  const partial = outcome(2, 8, { quality: 'coverage_gap' });
  const observed = outcome(3, 6, { placementStatus: 'observed_leaderboard', terminalEvidence: 'observed_terminal_outcome' });
  const fixed = snapshot([source([noTiming, partial, observed])]), records = rows(fixed);
  assert.equal(records.length, 2); assert.equal(Object.hasOwn(records.find(row => row.seq === 1).value, 'eliminationRound'), false);
  assert.ok(records.find(row => row.seq === 2).missing.includes('quality:incomplete'));
  assert.equal(records.some(row => row.playerId === 'p6'), false);
});

test('batching and source checkpoint restoration preserve the exact outcomes and their original immutable source-v2-11 summary', () => {
  const values = settledEvents(), whole = source(values), first = createSourceReducer({ captureId: 's1', sourceContext: sourceContext(1) });
  first.applyBatch(values.slice(0, 1)); const saved = first.snapshot();
  const restored = createSourceReducer({ captureId: 's1', sourceContext: sourceContext(1), snapshot: saved });
  restored.applyBatch(values.slice(1));
  const summary = restored.getSummary(), combined = { sourceId: 's1', accountId: 'a1', summary: { captureId: summary.captureId,
    throughSeq: summary.throughSeq, identities: summary.identities, rounds: summary.rounds } };
  assert.deepEqual(snapshot([combined]), snapshot([whole]));
  assert.equal(saved.reducerVersion, undefined, 'the producer snapshot schema is not changed by the new private extraction');
});
