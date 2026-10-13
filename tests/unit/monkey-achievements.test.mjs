import test from 'node:test';
import assert from 'node:assert/strict';
import { GAMEPLAY_ACHIEVEMENTS, gameplayAchievements } from '../../lib/gameplay-achievements.mjs';
import { calcSettlement } from '../../lib/skills.mjs';

const stamp = '2026-10-13T08:00:00.000Z';
const monkeyName = '猴子选手#1234';
const historicalJudge = '猴子裁判#5678';
const achievement = (hit, name = monkeyName, earnedAt = stamp) => ({
  name, id: hit ? 'great_sage_monkey' : 'stone_monkey', title: hit ? '齐天大圣' : '山中石猴', earnedAt,
});

// Immutable snapshots of the full-ranking skill, including zero-score misses.
function rankingFixture({ mode = 'native', outcome = 'all' } = {}) {
  const god = mode.startsWith('god'), copied = mode.endsWith('parrot');
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: i ? `陪练${i}#1234` : monkeyName }));
  const predictions = players.map((player, i) => ({ playerId: player.id,
    rank: outcome === 'none' ? (i + 1) % 8 + 1 : outcome === 'mixed' && i < 2 ? 2 - i : i + 1 }));
  const trace = predictions.map(prediction => ({
    playerId: 'p1', sourceId: 'p1', requestId: 'monkey', roleId: 14,
    label: `${god ? '上帝共生 · ' : ''}猴子·火眼金睛：竞猜 ${players.find(player => player.id === prediction.playerId).name} 为第 ${prediction.rank} 名，${prediction.rank === players.findIndex(player => player.id === prediction.playerId) + 1 ? '猜中 +1' : '未猜中'}`,
    delta: prediction.rank === players.findIndex(player => player.id === prediction.playerId) + 1 ? 1 : 0,
    ...(god ? { actorType: 'god', ownerId: 'god-seat' } : {}),
  }));
  const round = { number: 2, confirmedAt: stamp,
    picks: Object.fromEntries(players.map((player, i) => [player.id, i ? 20 : god ? 20 : copied ? 7 : 14])),
    skills: [{ id: 'monkey', playerId: 'p1', roleId: copied ? 7 : 14, kind: 'use', status: 'approved', payload: { predictions } }],
    results: players.map((player, i) => ({ playerId: player.id, rank: i + 1, trace: i ? [] : trace })),
    skillTrace: trace,
  };
  if (god) Object.assign(round, { god: { borrowedRoleId: copied ? 7 : 14, boundPlayerId: 'p1' },
    godResult: { playerId: 'god-seat', borrowedRoleId: copied ? 7 : 14, boundPlayerId: 'p1', judgeName: historicalJudge } });
  return { players, rounds: [round], god: { id: 'god-seat', name: '后来裁判#9999' }, judgeName: '后来裁判#9999' };
}

// Exercise the production calculator for the historical champion/last-place skill.
function legacyFixture({ outcome = 'all', status = 'approved', ineffective = false, reflected = false } = {}) {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: i ? `陪练${i}#1234` : monkeyName }));
  const picks = Object.fromEntries(players.map((player, i) => [player.id, i ? 20 : 14]));
  const skills = [{ id: 'legacy-monkey', playerId: 'p1', roleId: 14, kind: 'use', status,
    payload: { winnerId: outcome === 'none' ? 'p2' : 'p1', lastId: outcome === 'all' ? 'p8' : 'p3' },
    ...(ineffective ? { effectStatus: 'ineffective', ineffectiveReason: '猴子本局未生效' } : {}),
  }];
  if (reflected) {
    picks.p2 = 12;
    skills.push({ id: 'skunk', playerId: 'p2', roleId: 12, kind: 'use', status: 'approved', payload: { targetId: 'p1' } });
  }
  const room = { players, rounds: [], phase: 'postgame', roundNumber: 2, workflowVersion: 2,
    current: { picks, skills, rankings: players.map(player => player.id), adjustments: {}, combatEvents: [] } };
  const { results, trace } = calcSettlement(room);
  room.rounds.push({ number: 2, confirmedAt: stamp, picks, skills, results, skillTrace: trace });
  return room;
}

test('both monkey milestones have public names and distinct unlocking conditions', () => {
  assert.equal(GAMEPLAY_ACHIEVEMENTS.great_sage_monkey.title, '齐天大圣');
  assert.match(GAMEPLAY_ACHIEVEMENTS.great_sage_monkey.description, /全部猜中/);
  assert.equal(GAMEPLAY_ACHIEVEMENTS.stone_monkey.title, '山中石猴');
  assert.match(GAMEPLAY_ACHIEVEMENTS.stone_monkey.description, /均未猜中/);
});

for (const mode of ['native', 'parrot', 'god', 'god-parrot']) {
  for (const outcome of ['all', 'none']) test(`${mode} earns the ${outcome}-correct milestone from one complete ranking request`, () => {
    const room = rankingFixture({ mode, outcome }), before = structuredClone(room);
    assert.deepEqual(gameplayAchievements(room), [achievement(outcome === 'all', mode.startsWith('god') ? historicalJudge : monkeyName)]);
    assert.deepEqual(room, before, 'achievement detection never changes a settlement');
  });
  test(`${mode} mixed outcomes earn neither milestone`, () => {
    assert.deepEqual(gameplayAchievements(rankingFixture({ mode, outcome: 'mixed' })), []);
  });
}

test('reflection, immunity, turtle adjustments and judge corrections cannot change guessing outcomes', () => {
  for (const delta of [-1, 0, 0.5]) {
    const room = rankingFixture();
    for (const entry of room.rounds[0].skillTrace) {
      Object.assign(entry, { delta, originalDelta: 1 });
      entry.label += '（反弹 1 次：原变化 +1 改为 -1）（巨型免疫）（乌龟将额外加分减半）';
    }
    Object.assign(room.rounds[0].results[0], { adjustment: 100, finalScore: 100 });
    assert.deepEqual(gameplayAchievements(room), [achievement(true)]);
  }
  const missed = rankingFixture({ outcome: 'none' });
  Object.assign(missed.rounds[0].results[0], { adjustment: 100, finalScore: 100 });
  assert.deepEqual(gameplayAchievements(missed), [achievement(false)]);
});

test('historical two-person predictions use real outcomes even when correct scores are reflected', () => {
  assert.deepEqual(gameplayAchievements(legacyFixture()), [achievement(true)]);
  assert.deepEqual(gameplayAchievements(legacyFixture({ outcome: 'none' })), [achievement(false)]);
  assert.deepEqual(gameplayAchievements(legacyFixture({ outcome: 'mixed' })), []);
  const reflected = legacyFixture({ reflected: true });
  assert.equal(reflected.rounds[0].results[0].skillScore, -3);
  assert.deepEqual(gameplayAchievements(reflected), [achievement(true)]);
});

test('pending, rejected and ineffective requests cannot earn the all-wrong achievement', () => {
  for (const options of [{ status: 'pending' }, { status: 'rejected' }, { ineffective: true }]) {
    assert.deepEqual(gameplayAchievements(legacyFixture({ outcome: 'none', ...options })), []);
  }
  const empty = rankingFixture({ outcome: 'none' });
  empty.rounds[0].skillTrace.length = 0;
  assert.deepEqual(gameplayAchievements(empty), []);
});

test('incomplete, duplicate, mixed-format and cross-request guess traces do not combine into a milestone', () => {
  const mutations = [
    trace => trace.pop(),
    trace => trace.push(structuredClone(trace[0])),
    trace => { trace[7].label = trace[0].label; },
    trace => { trace[7].label = '猴子·投注速八 陪练#1234：未猜中'; },
    trace => { trace[7].requestId = 'another-request'; },
    trace => { trace[7].actorType = 'god'; },
    trace => { trace[7].sourceId = 'p2'; },
    trace => { trace[7].roleId = 7; },
  ];
  for (const mutate of mutations) {
    const room = rankingFixture({ outcome: 'none' }); mutate(room.rounds[0].skillTrace);
    assert.deepEqual(gameplayAchievements(room), []);
  }
  const legacy = legacyFixture({ outcome: 'none' });
  legacy.rounds[0].skillTrace[1].label = legacy.rounds[0].skillTrace[0].label;
  assert.deepEqual(gameplayAchievements(legacy), []);
});

test('fallback shared traces and misleading player names preserve the same outcome', () => {
  const room = rankingFixture();
  for (const entry of room.rounds[0].skillTrace) entry.label = entry.label.replace('竞猜 ', '竞猜 未猜中，猜中 +1：');
  for (const result of room.rounds[0].results) delete result.trace;
  assert.deepEqual(gameplayAchievements(room), [achievement(true)]);
  const legacy = legacyFixture();
  legacy.rounds[0].skillTrace[0].label = '猴子·投注吃鸡 未猜中：未猜中#1234：猜中';
  assert.deepEqual(gameplayAchievements(legacy), [achievement(true)]);
});

test('God needs the actual archived binding and owner; unknown historical judges never fall back to the present judge', () => {
  for (const mutate of [
    round => { delete round.godResult.judgeName; },
    round => { round.godResult.boundPlayerId = 'p2'; },
    round => { round.godResult.playerId = 'different-owner'; },
    round => { round.godResult.borrowedRoleId = 20; },
    round => { delete round.godResult; },
  ]) {
    const room = rankingFixture({ mode: 'god' }); mutate(room.rounds[0]);
    assert.deepEqual(gameplayAchievements(room), []);
  }
  const unrelated = rankingFixture(); unrelated.rounds[0].picks.p1 = 20;
  assert.deepEqual(gameplayAchievements(unrelated), []);
});

test('only confirmed normal games with complete final ranks earn monkey achievements', () => {
  for (const mutate of [
    room => { room.rounds[0].confirmedAt = null; },
    room => { room.demo = {}; },
    room => { room.tutorial = true; },
    room => { room.rounds[0].results.pop(); },
    room => { room.rounds[0].results[7].rank = 7; },
  ]) {
    const room = rankingFixture(); mutate(room);
    assert.deepEqual(gameplayAchievements(room), []);
  }
});

test('both milestones remain independent and repeat rounds keep the first unlock time', () => {
  const room = rankingFixture(), later = rankingFixture(), missed = rankingFixture({ outcome: 'none' });
  later.rounds[0].confirmedAt = '2026-10-14T08:00:00.000Z';
  missed.rounds[0].confirmedAt = '2026-10-15T08:00:00.000Z';
  room.rounds = [missed.rounds[0], later.rounds[0], room.rounds[0]];
  assert.deepEqual(gameplayAchievements(room), [achievement(true), achievement(false, monkeyName, missed.rounds[0].confirmedAt)]);
});
