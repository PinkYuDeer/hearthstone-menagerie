import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomFacts, pufferfish, whole, from } from '#server/engine/rules/index.mjs';
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';

// Adapter contract fixtures exercise persisted source qualification; public writes are tested below.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const event = (id = 'death:A', gameRound = 10, victimId = 'A') => ({ id, killerId: 'B', victimId, gameRound, lethal: true });
function room(events = [event()]) {
  return { id: 'puffer-facts', roundNumber: 2, players: ids.map(id => ({ id })),
    current: { rankings: Array(8).fill(null), eliminationRounds: {}, combatEvents: events, combatReports: [] } };
}
function manual(value, row = value.current.combatEvents[0]) {
  Object.assign(row, { ingestPufferfishManualTrigger: true });
  Object.assign(value.current, { pufferfishEventId: row.id, pufferfishPlayerId: row.victimId,
    pufferfishEndedRound: row.gameRound, pufferfishPreRankings: [...ids], pufferfishPreviousRankings: Array(8).fill(null) });
  return value;
}
function atomic(value, row = value.current.combatEvents[0], alive = ids.filter(id => id !== row.victimId)) {
  row.ingestCombat = { state: 'active', authority: 'ingest_auto' };
  row.ingestPufferfish = { state: 'active', authority: 'ingest_auto',
    scopeKey: JSON.stringify({ roomId: value.id, roomRound: value.roundNumber, attemptId: null, gameUuid: null }) };
  row.ingestPufferfishTrigger = { gameRound: row.gameRound, evidenceDigest: 'atomic-current',
    players: ids.map((playerId, index) => ({ playerId, place: index + 1, health: alive.includes(playerId) ? 20 : 0 })),
    alivePlayerIds: [...alive], evidenceRefs: ['sealed-current-board'] };
  return value;
}
const read = (value, playerId = 'A') => createRoomFacts(value).get('puffer.input', { playerId });
const project = (value, window = whole()) => pufferfish.placement.apply({
  activations: [{ instance: { owner: 'A', subject: 'A', origin: 'native', animalKey: 'pufferfish', instanceId: 'native:A:pufferfish' }, source: {}, window }],
  placements: ids.map(playerId => ({ playerId, outcome: { state: 'unknown', value: null } })),
  contextFor: () => ({ facts: createRoomFacts(value) }), interactions: {
    targetProtection: () => ({ state: 'known', value: false }), reflectionLayers: () => ({ state: 'known', value: [] }) } });

test('puffer fact qualification: current public judge kill and order preserve physical identity without consuming derived casualties', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 1: 'bear', 2: 'skunk' } });
  g.declare(2, { targetId: g.ids[3] }); g.start();
  const eventId = g.combat(1, 0, 10);
  g.action(g.judge, 'record_pufferfish_order', { rankings: g.ids });
  const before = structuredClone(g.room()), input = read(g.room(), g.ids[0]);
  assert.equal(input.state, 'known'); assert.equal(input.value.events[0].id, eventId);
  assert.deepEqual(input.value.events[0].boundary.value.rankings, g.ids);
  assert.deepEqual(new Set(input.value.events[0].boundary.value.alivePlayerIds), new Set(g.ids.slice(1)));
  const casualty = input.value.eliminations.find(row => row.playerId === g.ids[4]).outcome;
  assert.equal(casualty.state, 'unknown'); assert.equal(input.value.terminal.state, 'unknown');
  assert.ok(input.refs.some(ref => ref.identity.eventId === eventId)); assert.deepEqual(g.room(), before);
});

test('puffer fact qualification: first manual order is bound to the actual event; a changed trigger cannot reuse a stale snapshot', () => {
  const value = manual(room()), before = structuredClone(value);
  assert.deepEqual(read(value).value.events[0].boundary.value.rankings, ids); assert.deepEqual(value, before);
  value.current.combatEvents.unshift(event('earlier:A', 8));
  const earlier = read(value); assert.equal(earlier.state, 'known');
  assert.equal(earlier.value.events[0].id, 'earlier:A'); assert.equal(earlier.value.events[0].boundary.value.rankings, null);
  assert.deepEqual(value.current.pufferfishPreRankings, ids);
});

test('puffer fact qualification: explicit manual elimination supersedes the contradictory true death instead of producing a blast', () => {
  const value = manual(room()); value.current.eliminationRounds.A = 12;
  const result = read(value); assert.equal(result.state, 'known'); assert.deepEqual(result.value.events, []);
  assert.equal(result.value.eliminations.find(row => row.playerId === 'A').outcome.value, 12);
  assert.equal(value.current.combatEvents[0].gameRound, 10);
});

test('puffer fact qualification: no true death, ordinary survival and self elimination have no trigger', () => {
  for (const events of [[], [{ ...event(), lethal: false }], [{ ...event(), killerId: 'A' }]]) {
    const result = read(room(events)); assert.equal(result.state, 'known'); assert.deepEqual(result.value.events, []);
  }
});

test('puffer fact qualification: pending and disputed real death retain source refs and cannot certify a trigger', () => {
  const value = room([]);
  value.current.combatReports.push({ ...event('report:A'), status: 'pending' });
  const pending = read(value); assert.equal(pending.state, 'known');
  assert.equal(pending.value.events[0].qualification.state, 'unknown');
  assert.equal(project(value).needs[0].state, 'unknown');
  assert.ok(pending.refs.some(ref => ref.identity.reportId === 'report:A'));
  value.current.combatReports[0].status = 'conflict';
  assert.equal(read(value).value.events[0].qualification.state, 'conflict');
  assert.equal(project(value).needs[0].state, 'conflict');
});

test('puffer fact qualification: two actual first-death killers conflict and both event identities survive permutation', () => {
  const value = manual(room([event('one'), { ...event('two'), killerId: 'C' }]));
  const first = read(value); assert.equal(first.state, 'known');
  assert.equal(project(value).needs[0].reason, 'puffer_death_attribution_conflict');
  assert.deepEqual(first.value.events.map(row => row.killerId), ['B', 'C']);
  assert.deepEqual(first.refs.map(ref => ref.identity.eventId).sort(), ['one', 'two']);
  value.current.combatEvents.reverse(); assert.deepEqual(read(value), first);
});

test('puffer fact qualification: source-local atomic board carries each trigger order and exact population', () => {
  const value = atomic(room()); const result = read(value);
  assert.equal(result.state, 'known'); assert.deepEqual(result.value.events[0].boundary.value.rankings, ids);
  assert.deepEqual(result.value.events[0].boundary.value.alivePlayerIds, ids.slice(1));
  assert.ok(result.refs[0].evidenceRefs.includes('sealed-current-board'));
  value.current.combatEvents[0].ingestPufferfish.scopeKey = 'wrong-attempt';
  assert.equal(read(value).value.events[0].boundary.state, 'unknown');
  assert.equal(project(value).needs[0].state, 'unknown'); assert.equal(value.current.combatEvents.length, 1);
});

test('puffer fact qualification: malformed or contradictory atomic population is a conflict; suspended boundary cannot reuse its old proof', () => {
  const value = atomic(room()), row = value.current.combatEvents[0];
  row.ingestPufferfishTrigger.alivePlayerIds.pop(); assert.equal(read(value).value.events[0].boundary.state, 'conflict');
  assert.equal(project(value).needs[0].state, 'conflict');
  atomic(value); row.ingestPufferfishTrigger.players[1].place = 1;
  assert.equal(read(value).value.events[0].boundary.state, 'conflict');
  atomic(value); row.ingestPufferfish.state = 'suspended'; assert.equal(read(value).value.events[0].boundary.state, 'unknown');
});

test('puffer fact qualification: agreeing current atomic sources merge once while distinct instantaneous orders conflict', () => {
  const value = room([event('one'), event('two')]);
  for (const row of value.current.combatEvents) atomic(value, row);
  const result = read(value); assert.equal(result.state, 'known'); assert.equal(result.value.events[0].id, 'one');
  assert.deepEqual(result.refs.map(ref => ref.identity.eventId).sort(), ['one', 'two']);
  assert.equal(result.value.events.length, 2); assert.equal(project(value).blasts.length, 1);
  const other = value.current.combatEvents[1].ingestPufferfishTrigger.players;
  [other[1].place, other[2].place] = [other[2].place, other[1].place];
  assert.equal(project(value).needs[0].reason, 'puffer_independent_boundaries_disagree');
});

test('puffer fact qualification: round-end living lists cannot order another independent death in the trigger round', () => {
  const value = manual(room([event(), event('death:D', 10, 'D')]));
  value.current.combatEvents[0].alivePlayerIds = ids.filter(id => !['A', 'D'].includes(id));
  assert.equal(project(value).needs[0].reason, 'puffer_same_round_population_unproven');
  atomic(value, value.current.combatEvents[0], ids.filter(id => id !== 'A'));
  const result = read(value); assert.equal(result.state, 'known');
  assert.ok(result.value.events[0].boundary.value.alivePlayerIds.includes('D'), 'a later same-round casualty was still exposed to the blast');
});

test('puffer fact qualification: previous real ranked-out player stays absent even without a scalar death time', () => {
  const value = manual(room()); value.current.pufferfishPreviousRankings[7] = 'H';
  const result = read(value); assert.equal(result.state, 'known');
  assert.ok(!result.value.events[0].boundary.value.alivePlayerIds.includes('H'));
  assert.equal(result.value.initialRankings[7], 'H');
});

test('puffer fact qualification: later manual copied death retains its real population with no fabricated second instantaneous order', () => {
  const value = manual(room([event('first', 8), event('second', 10, 'D')]));
  const second = read(value, 'D'); assert.equal(second.state, 'known');
  assert.equal(second.value.events[0].boundary.value.rankings, null); assert.ok(!second.value.events[0].boundary.value.alivePlayerIds.includes('A'));
  assert.ok(!second.value.events[0].boundary.value.alivePlayerIds.includes('D'));
});

test('puffer fact qualification: a current judge living list prevents resurrection; complete final ranks do not invent a trigger population', () => {
  const value = manual(room()); value.current.combatEvents[0].alivePlayerIds = ['B', 'C'];
  assert.deepEqual(read(value).value.events[0].boundary.value.alivePlayerIds, ['B', 'C']);
  value.current.eliminationRounds.C = 7;
  assert.equal(project(value).needs[0].reason, 'puffer_population_prior_death_conflict');
  delete value.current.combatEvents[0].alivePlayerIds; value.current.pufferfishPreviousRankings = [...ids];
  assert.equal(project(value).needs[0].reason, 'puffer_physical_population_unproven');
});

test('puffer fact qualification: a known death before delayed entry does not demand irrelevant explosion proof', () => {
  const value = room([event('early', 8)]); atomic(value); value.current.combatEvents[0].ingestPufferfish.scopeKey = 'old-proof';
  assert.equal(read(value).value.events[0].boundary.state, 'unknown');
  assert.equal(project(value).needs[0].state, 'unknown');
  const inactive = project(value, from(9));
  assert.equal(inactive.blasts.length, 0); assert.deepEqual(inactive.needs, []);
});

test('puffer fact qualification: blast-derived timings never become physical death or terminal; explicit correction stays physical', () => {
  const value = manual(room()); value.current.rankings = ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'A'];
  value.current.eliminationRounds = { B: 10 }; value.current.pufferfishAutomaticEliminations = { B: 10 };
  let result = read(value); assert.equal(result.value.eliminations.find(row => row.playerId === 'B').outcome.state, 'unknown');
  assert.equal(result.value.finalRankings[0], null); assert.equal(result.value.terminal.state, 'unknown');
  value.current.eliminationRounds.B = 12; result = read(value);
  assert.equal(result.value.eliminations.find(row => row.playerId === 'B').outcome.value, 12);
  assert.equal(result.value.finalRankings[0], 'B');
});

test('puffer fact qualification: source-active later deaths remain candidates until causal reduction, with independent boundary states', () => {
  const value = manual(room([event('first', 8), { ...event('ghost', 10, 'D'), killerId: 'E' }, event('real', 12, 'D')]));
  const before = structuredClone(value), result = read(value, 'D');
  assert.equal(result.state, 'known');
  assert.deepEqual(result.value.events.map(row => [row.id, row.gameRound]), [['ghost', 10], ['real', 12]]);
  assert.deepEqual(result.value.physicalEvents.map(row => row.id), ['first', 'ghost', 'real']);
  assert.deepEqual(result.value.events.map(row => row.refs[0].identity.eventId), ['ghost', 'real']);
  assert.deepEqual(value, before);
});
