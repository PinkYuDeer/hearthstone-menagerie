import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HISTORICAL_RULES_TIMELINE, historicalRulesAt, classifyHistoricalRoom, classifyHistoricalState,
} from '../../lib/migrations/historical-rules-versions.mjs';

const round = (number, confirmedAt, extra = {}) => ({
  number, confirmedAt, picks: { p1: 19 }, bans: { p1: [3, 7] },
  results: [{ playerId: 'p1', roleId: 19, rank: 2, finalScore: 4.5, trace: [{ delta: -1.5 }] }],
  skillTrace: [{ sourceId: 'p1', playerId: 'p1', delta: -1.5 }], ...extra,
});
const room = (rounds, extra = {}) => ({
  id: 'historical-fixture', createdAt: '2026-09-30T13:24:31.105Z',
  phase: 'finished', roundNumber: rounds.at(-1)?.number ?? 1, rounds, current: {},
  totals: { p1: 100 }, winnerIds: ['p1'], ...extra,
});
const withoutAssignments = value => {
  const copy = structuredClone(value);
  for (const item of [...copy.rounds, copy.current]) {
    delete item.rulesVersion;
    delete item.rulesVersionAssignment;
  }
  return copy;
};

test('rules boundaries include the exact instant and respect explicit timezone offsets', () => {
  for (const [index, boundary] of HISTORICAL_RULES_TIMELINE.entries()) {
    const at = Date.parse(boundary.effectiveAt);
    assert.equal(historicalRulesAt(boundary.effectiveAt)?.version, boundary.version);
    assert.equal(historicalRulesAt(new Date(at).toISOString())?.version, boundary.version);
    assert.equal(historicalRulesAt(new Date(at - 1).toISOString())?.version ?? null,
      HISTORICAL_RULES_TIMELINE[index - 1]?.version ?? null);
  }
  assert.equal(historicalRulesAt('2026-10-12T16:01:38.730Z').version, '1012', 'local October 13 midnight precedes the 1013 application');
  assert.equal(historicalRulesAt('2026-10-13T00:01:38.730+08:00').version, '1012');
  assert.equal(historicalRulesAt('2026-10-12T19:21:02.194Z').version, '1012');
  assert.equal(historicalRulesAt('2026-10-12T19:21:02.195Z').version, '1013');
});

test('ambiguous, absent, invalid and prehistory timestamps remain unresolved', () => {
  for (const input of [undefined, null, 0, '', 'not-a-date', '2026-10-13', '2026-10-13T03:21:02', '2026-10-13T99:21:02Z', '2026-09-26T15:59:59.999Z']) {
    assert.equal(historicalRulesAt(input), null, String(input));
  }
});

test('each confirmed round uses its own time and changes only version metadata', () => {
  const original = room([
    round(1, '2026-10-06T17:08:32.397Z'),
    round(2, '2026-10-07T14:24:05.030Z'),
    round(3, '2026-10-11T12:00:59.092Z'),
    round(4, '2026-10-12T16:01:38.730Z'),
    round(5, '2026-10-12T19:21:02.195Z'),
  ]);
  const before = structuredClone(original);
  const result = classifyHistoricalRoom(original);
  assert.equal(result.changed, true);
  assert.deepEqual(result.room.rounds.map(item => item.rulesVersion), ['0930', '1007', '1011', '1012', '1013']);
  assert.deepEqual(result.report.versions, { '0930': 1, '1007': 1, '1011': 1, '1012': 1, '1013': 1 });
  assert.equal(result.report.assignedRounds, 5);
  assert.deepEqual(withoutAssignments(result.room), original);
  assert.deepEqual(original, before, 'classification must not mutate the caller');
  assert.equal(result.room.rounds[3].rulesVersionAssignment.timestamp, '2026-10-12T16:01:38.730Z');
  assert.equal(result.room.rounds[3].rulesVersionAssignment.timezone, 'Asia/Shanghai');
});

test('explicit string and legacy numeric versions take precedence over historical inference', () => {
  const original = room([
    round(1, '2026-10-14T12:00:00Z', { rulesVersion: '0930' }),
    round(2, '2026-10-14T12:00:00Z', { ruleVersion: 1007 }),
    round(3, '2026-10-14T12:00:00Z', { rulesVersion: ' archived-special ' }),
  ], { phase: 'playing' });
  const result = classifyHistoricalRoom(original);
  assert.equal(result.changed, false);
  assert.equal(result.report.preservedRounds, 3);
  assert.equal(result.report.assignedRounds, 0);
  assert.deepEqual(result.room, original);
  assert.deepEqual(result.report.versions, { '0930': 1, '1007': 1, 'archived-special': 1 });
});

test('demo, unfinished and undated records do not become invented completed samples', () => {
  const demo = room([round(1, '2026-10-14T12:00:00Z')], { demo: { mode: 'judge' } });
  assert.deepEqual(classifyHistoricalRoom(demo).room, demo);
  assert.equal(classifyHistoricalRoom(demo).report.confirmedRounds, 0);
  const incomplete = room([
    round(1, null),
    round(2, '2026-10-14T12:00:00Z', { results: undefined }),
    round(3, '2026-10-14'),
    round(4, 'not-a-date'),
  ], { current: round(5, '2026-10-14T12:00:00Z'), phase: 'settlement' });
  const result = classifyHistoricalRoom(incomplete);
  assert.equal(result.changed, false);
  assert.equal(result.report.assignedRounds, 0);
  assert.equal(result.report.unresolvedRounds, 2);
  assert.deepEqual(result.room, incomplete);
  assert.equal(result.room.rounds.length, 4);
});

test('finished current mirrors the final archive exactly once and preserves existing attribution', () => {
  const original = room([round(1, '2026-10-11T12:00:59.092Z'), round(2, '2026-10-12T16:01:38.730Z')],
    { current: { picks: { p1: 19 }, skillResults: [{ finalScore: 777 }], notes: ['legacy mirror'] } });
  const first = classifyHistoricalRoom(original);
  assert.equal(first.room.current.rulesVersion, '1012');
  assert.deepEqual(first.room.current.rulesVersionAssignment, first.room.rounds[1].rulesVersionAssignment);
  assert.equal(first.report.currentMirrors, 1);
  assert.deepEqual(withoutAssignments(first.room), original);
  const second = classifyHistoricalRoom(first.room);
  assert.equal(second.changed, false);
  assert.equal(second.report.assignedRounds, 0);
  assert.equal(second.report.currentMirrors, 0);
  assert.deepEqual(second.room, first.room);
  original.current.rulesVersion = 'custom-version';
  assert.equal(classifyHistoricalRoom(original).room.current.rulesVersion, 'custom-version');
  original.phase = 'playing';
  delete original.current.rulesVersion;
  assert.equal(classifyHistoricalRoom(original).room.current.rulesVersion, undefined);
});

test('state classification leaves sessions and unrelated room fields unchanged', () => {
  const original = { version: 1, sessions: { opaque: { unrelated: true } }, rooms: {
    finished: room([round(1, '2026-10-14T12:00:00Z')]),
    disbanded: room([], { phase: 'disbanded', current: { rankings: { p1: 1 } } }),
  } };
  const result = classifyHistoricalState(original);
  assert.equal(result.changed, true);
  assert.deepEqual(result.state.sessions, original.sessions);
  assert.deepEqual(result.state.rooms.disbanded, original.rooms.disbanded);
  assert.equal(result.rooms.find(item => item.id === 'disbanded').assignedRounds, 0);
  assert.equal(original.rooms.finished.rounds[0].rulesVersion, undefined);
});
