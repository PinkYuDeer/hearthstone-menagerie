import test from 'node:test';
import assert from 'node:assert/strict';
import { animalStats } from '../../lib/animal-stats.mjs';
import { ANIMAL_ROLE_COUNT, GOD_ROLE_ID, activatePassiveSkills, applySkill, calcSettlement, validateSkillRequest } from '../../lib/skills.mjs';

const metric = (bans = 0, selections = 0, scoreSamples = 0, averageScore = scoreSamples ? 0 : null, outcomes = {}) => {
  const rounds = outcomes.rounds ?? (bans || selections ? 1 : 0);
  const banRounds = outcomes.banRounds ?? rounds;
  const selectedRounds = outcomes.selectedRounds ?? (selections ? rounds : 0);
  return {
    rounds, banRounds, selectedRounds, bans, selections,
    selectionRate: rounds ? Math.round(selectedRounds / rounds * 10000) / 100 : null,
    banRate: banRounds ? Math.round(bans / banRounds * 10000) / 100 : null,
    placementSamples: 0, averagePlacement: null, wins: 0, winRate: null, topFour: 0, topFourRate: null,
    placementDistribution: Array(8).fill(0), totalScoreSamples: selections, averageFinalScore: null,
    scoreSamples, unknownScoreSamples: 0, opponentSamples: 0, averageScore,
    averageSelfDelta: averageScore, averageSelfPositive: scoreSamples ? 0 : null, averageSelfNegative: scoreSamples ? 0 : null,
    averageOpponentCount: scoreSamples ? 0 : null, averageOpponentDelta: null, averageOpponentPositive: null, averageOpponentNegative: null,
    ...outcomes,
  };
};
const result = (playerId, finalScore, extra = {}) => ({ playerId, roleId: 26, finalScore, trace: [], ...extra });
const round = (number, extra = {}) => ({
  number, rulesVersion: '1013', confirmedAt: '2026-10-13T12:00:00Z',
  bans: { p1: [3, 4], p2: [5, 6] }, picks: { p1: 26, p2: 27 },
  results: [result('p1', 7), result('p2', 4, { roleId: 27 })], ...extra,
});
const room = (extra = {}) => ({
  id: 'real', phase: 'finished', roundNumber: 1,
  players: [{ id: 'p1', sessionToken: 'private-player' }, { id: 'p2' }], god: { id: 'god' },
  rounds: [round(1)], current: {}, ...extra,
});
const engineFor = (...rooms) => ({ rooms: Object.fromEntries(rooms.map(item => [item.id, item])) });

test('statistics count unique bans per confirmed round and native selections by explicit version', () => {
  const saved = room({ roundNumber: 3, rounds: [
    round(1, { rulesVersion: '1012', bans: { p1: [26, 26], p2: [26] }, picks: { p1: 27, p2: 27 } }),
    round(2, { bans: { p1: [26, 4], p2: [26, 6] }, picks: { p1: { roleId: 26 }, p2: 26 }, results: [result('p1', 0), result('p2', -2.5)] }),
    round(3, { rulesVersion: null, ruleVersion: 1013, results: [result('p1', 9), result('p2', 4, { roleId: 27 })] }),
  ] });
  const before = structuredClone(saved);
  assert.deepEqual(animalStats(engineFor(saved), 26), {
    roleId: 26, versions: [
      { version: '1012', ...metric(1) },
      { version: '1013', ...metric(1, 3, 3, 0, { rounds: 2, averageFinalScore: 2.17 }) },
    ], unversioned: metric(),
  });
  assert.deepEqual(saved, before);
});

test('missing versions stay unversioned regardless of the confirmation date', () => {
  const saved = room({ roundNumber: 3, rounds: [
    round(1, { rulesVersion: undefined, confirmedAt: '2026-10-14T00:00:00Z' }),
    round(2, { rulesVersion: '', bans: { p1: [26] }, results: [result('p1', 3)] }),
    round(3, { rulesVersion: false, results: [result('p1', -1)] }),
  ] });
  assert.deepEqual(animalStats(engineFor(saved), 26), { roleId: 26, versions: [], unversioned: metric(1, 3, 3, 0, { rounds: 3, averageFinalScore: 3 }) });
});

test('unconfirmed archives, live settlement previews, demo rooms and demo engines are excluded', () => {
  const live = room({ phase: 'settlement', rounds: [round(1, { confirmedAt: null })], current: round(1) });
  const demo = room({ id: 'demo', demo: { mode: 'player' } });
  const stats = { roleId: 26, versions: [], unversioned: metric() };
  assert.deepEqual(animalStats(engineFor(live, demo), 26), stats);
  assert.deepEqual(animalStats({ ...engineFor(room()), tutorialExamples: true }, 26), stats);
  assert.deepEqual(animalStats({ ...engineFor(room()), tutorialExamples: false }, 26), stats);
});

test('God borrowing and copied skills never add native selections or score samples', () => {
  const saved = room({ rounds: [round(1, {
    picks: { p1: 7, p2: 26, god: 26, spectator: 26 },
    results: [result('p1', 100, { roleId: 7, copiedRoleId: 26 }), result('p2', 5),
      result('god', 200, { kind: 'god', borrowedRoleId: 26 }), result('spectator', 999)],
    godResult: result('god', 200, { roleId: GOD_ROLE_ID, borrowedRoleId: 26 }),
  })] });
  assert.deepEqual(animalStats(engineFor(saved), 26).versions, [{ version: '1013', ...metric(0, 1, 1, 0, { averageFinalScore: 5 }) }]);
  saved.rounds[0].picks.p1 = 26;
  saved.rounds[0].results[0].kind = 'god';
  assert.deepEqual(animalStats(engineFor(saved), 26).versions, [{ version: '1013', ...metric(0, 1, 1, 0, { averageFinalScore: 5 }) }]);
});

test('nonfinite skill deltas never contribute skill samples while final scores remain independent', () => {
  for (const score of [Infinity, -Infinity, NaN, '7', null]) {
    const saved = room({ rounds: [round(1, { results: [result('p1', 999, { trace: [{ sourceId: 'p1', playerId: 'p1', delta: score }] })] })] });
    assert.deepEqual(animalStats(engineFor(saved), 26).versions, [{ version: '1013', ...metric(0, 1, 0, null, { averageFinalScore: 999 }), unknownScoreSamples: 1 }]);
  }
  assert.deepEqual(animalStats(engineFor(room()), 3).versions, [{ version: '1013', ...metric(1) }]);
});

test('confirmed legacy current is counted once, including engine calculation fallback', () => {
  const saved = room({ roundNumber: 2, current: round(2, { results: undefined, skillResults: [result('p1', 999)] }) });
  const engine = { ...engineFor(saved), results: () => [result('p1', 11)] };
  assert.deepEqual(animalStats(engine, 26).versions, [{ version: '1013', ...metric(0, 2, 2, 0, { rounds: 2, averageFinalScore: 9 }) }]);
  saved.rounds.push(round(2));
  assert.deepEqual(animalStats(engine, 26).versions, [{ version: '1013', ...metric(0, 2, 2, 0, { rounds: 2, averageFinalScore: 7 }) }]);
  saved.rounds.push(round(2));
  assert.deepEqual(animalStats(engine, 26).versions, [{ version: '1013', ...metric(0, 2, 2, 0, { rounds: 2, averageFinalScore: 7 }) }]);
  saved.rounds.pop(); saved.rounds.pop();
  engine.results = () => { throw new Error('incomplete'); };
  assert.deepEqual(animalStats(engine, 26).versions, [{ version: '1013', ...metric(0, 1, 1, 0, { averageFinalScore: 7 }) }]);
});

test('legacy result roles can restore missing picks without exposing private room data', () => {
  const saved = room({ rounds: [round(1, { rulesVersion: undefined, picks: undefined })] });
  const value = animalStats(engineFor(saved), 26);
  assert.deepEqual(value, { roleId: 26, versions: [], unversioned: metric(0, 1, 1, 0, { averageFinalScore: 7 }) });
  assert.equal(JSON.stringify(value).includes('private-player'), false);
});

test('invalid animals are rejected and empty engines return complete zero statistics', () => {
  for (const id of [0, -1, ANIMAL_ROLE_COUNT + 1, 'no-animal']) assert.throws(() => animalStats({}, id), RangeError);
  assert.deepEqual(animalStats(null, 26), { roleId: 26, versions: [], unversioned: metric() });
});

test('round-based appearance and ban rates stay distinct from individual outcome samples', () => {
  const saved = room({ roundNumber: 4, rounds: [
    round(1, { bans: {}, picks: { p1: 26, p2: 26 }, results: [
      result('p1', 99, { rank: 8, trace: undefined }), result('p2', -3, { rank: 1, trace: undefined }),
    ] }),
    round(2, { bans: { p1: [3] }, results: [result('p1', 10, { rank: 4 }), result('p2', 20, { rank: 3, roleId: 27 })] }),
    round(3, { bans: { p1: [26, 26], p2: [26] }, picks: { p1: 27, p2: 27 } }),
    round(4, { bans: { p1: [0, ANIMAL_ROLE_COUNT + 1, 'unknown'] }, picks: { p1: 27, p2: 27 } }),
  ] });
  assert.deepEqual(animalStats(engineFor(saved), 26).versions, [{ version: '1013', ...metric(1, 3, 1, 0, {
    rounds: 4, banRounds: 2, selectedRounds: 2, selectionRate: 50, banRate: 50,
    placementSamples: 3, averagePlacement: 4.33, wins: 1, winRate: 33.33, topFour: 2, topFourRate: 66.67,
    placementDistribution: [1, 0, 0, 1, 0, 0, 0, 1], totalScoreSamples: 3, averageFinalScore: 35.33,
    unknownScoreSamples: 2,
  }) }]);
});

test('missing and invalid outcome values do not become zero-score or placement samples', () => {
  const saved = room({ roundNumber: 6, rounds: [
    round(1, { bans: {}, results: [result('p1', null, { rank: null })] }),
    round(2, { bans: {}, results: [result('p1', '9', { rank: '1' })] }),
    round(3, { bans: {}, results: [result('p1', Infinity, { rank: 0 })] }),
    round(4, { bans: {}, results: [result('p1', NaN, { rank: 9 })] }),
    round(5, { bans: {}, results: [result('p1', -Infinity, { rank: 1.5 })] }),
    round(6, { bans: {}, results: [] }),
  ] });
  const stats = animalStats(engineFor(saved), 26).versions[0];
  assert.equal(stats.rounds, 6);
  assert.equal(stats.selections, 6);
  assert.equal(stats.selectionRate, 100);
  assert.equal(stats.banRounds, 0);
  assert.equal(stats.banRate, null);
  assert.equal(stats.placementSamples, 0);
  assert.equal(stats.averagePlacement, null);
  assert.equal(stats.winRate, null);
  assert.equal(stats.topFourRate, null);
  assert.deepEqual(stats.placementDistribution, Array(8).fill(0));
  assert.equal(stats.totalScoreSamples, 0);
  assert.equal(stats.averageFinalScore, null);
  saved.rounds.push(round(7, { bans: {}, results: [result('p1', 0, { rank: 8 })] }));
  const withZero = animalStats(engineFor(saved), 26).versions[0];
  assert.equal(withZero.totalScoreSamples, 1);
  assert.equal(withZero.averageFinalScore, 0);
  assert.equal(withZero.placementSamples, 1);
  assert.equal(withZero.averagePlacement, 8);
  assert.equal(withZero.winRate, 0);
  assert.equal(withZero.topFourRate, 0);
});

function skillGame(picks) {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `玩家${index + 1}` }));
  const saved = { id: 'computed', workflowVersion: 2, phase: 'pregame', roundNumber: 2, rounds: [], players, baseScores: [9, 7, 6, 5, 4, 3, 2, 1], current: {
    rulesVersion: '1013', picks: Object.fromEntries(players.map(player => [player.id, picks[player.id] ?? 1])),
    rankings: players.map(player => player.id), skills: [], combatEvents: [], adjustments: {}, eliminationRounds: {},
  } };
  const approve = (playerId, payload = {}, metadata = {}) => {
    const input = { playerId, payload, ...metadata };
    const skill = { ...input, ...validateSkillRequest(saved, input), id: `s${saved.current.skills.length}`, status: 'approved' };
    saved.current.skills.push(skill); applySkill(saved, skill); return skill;
  };
  const settle = () => {
    const { results, trace } = calcSettlement(saved);
    saved.rounds = [{ ...structuredClone(saved.current), number: 2, confirmedAt: '2026-10-14T00:00:00Z', results, skillTrace: trace }];
    return engineFor(saved);
  };
  return { saved, approve, settle };
}

test('legacy placements are recovered only from complete unique participant rankings', () => {
  const g = skillGame({ p3: 26 });
  const engine = g.settle();
  const archived = g.saved.rounds[0];
  delete archived.results[2].rank;
  assert.equal(animalStats(engine, 26).versions[0].averagePlacement, 3);
  for (const invalidRankings of [
    ['p1', 'p2', 'p3'],
    ['p1', 'p2', 'p3', 'p3', 'p5', 'p6', 'p7', 'p8'],
    ['p1', 'p2', 'p3', 'outsider', 'p5', 'p6', 'p7', 'p8'],
  ]) {
    archived.rankings = invalidRankings;
    assert.equal(animalStats(engine, 26).versions[0].placementSamples, 0);
    assert.equal(animalStats(engine, 26).versions[0].averagePlacement, null);
  }
});

test('real monkey skill entries measure its own +8, excluding base score and judge adjustment', () => {
  const g = skillGame({ p1: 14 });
  g.approve('p1', { predictions: g.saved.players.map((player, index) => ({ playerId: player.id, rank: index + 1 })) });
  g.saved.current.adjustments.p1 = -3;
  const stats = animalStats(g.settle(), 14).versions[0];
  assert.equal(stats.averageSelfDelta, 8);
  assert.equal(stats.averageSelfPositive, 8);
  assert.equal(stats.averageSelfNegative, 0);
  assert.equal(stats.averageOpponentCount, 0);
  assert.equal(stats.averageOpponentDelta, null);
  assert.equal(stats.totalScoreSamples, 1);
  assert.equal(stats.averageFinalScore, 14, 'total score includes placement, skill and judge adjustment');
  assert.equal(stats.placementSamples, 1);
  assert.equal(stats.averagePlacement, 1);
  assert.equal(stats.wins, 1);
  assert.equal(stats.topFourRate, 100);
});

test('real duck final averaging and skunk reward retain their separate animal origins', () => {
  const g = skillGame({ p1: 19, p3: 12 });
  g.approve('p1', { targetId: 'p2' });
  g.approve('p3', { targetId: 'p1' });
  const engine = g.settle();
  const duck = animalStats(engine, 19).versions[0];
  const skunk = animalStats(engine, 12).versions[0];
  assert.equal(duck.averageSelfDelta, -1);
  assert.equal(duck.averageOpponentCount, 1);
  assert.equal(duck.averageOpponentDelta, 1);
  assert.equal(skunk.averageSelfDelta, 0.5);
  assert.equal(skunk.averageOpponentCount, 0);
});

test('real theft reversal belongs to the skunk and is counted separately from the original animal', () => {
  const g = skillGame({ p1: 6, p3: 12 });
  g.saved.phase = 'postgame'; g.approve('p1', { targetId: 'p2' });
  g.saved.phase = 'pregame'; g.approve('p3', { targetId: 'p2' });
  const engine = g.settle();
  const thief = animalStats(engine, 6).versions[0], skunk = animalStats(engine, 12).versions[0];
  assert.equal(thief.averageSelfDelta, 1);
  assert.equal(thief.averageOpponentDelta, -1);
  assert.equal(skunk.averageSelfDelta, 0.5);
  assert.equal(skunk.averageOpponentDelta, 2);
  assert.equal(skunk.averageOpponentCount, 1);
});

test('real native turtle score protection is its own change, while the original theft remains attributed', () => {
  const g = skillGame({ p1: 6, p2: 5 });
  g.saved.phase = 'postgame'; g.approve('p1', { targetId: 'p2' });
  g.saved.phase = 'playing'; activatePassiveSkills(g.saved);
  const engine = g.settle();
  assert.equal(animalStats(engine, 6).versions[0].averageOpponentDelta, -1);
  assert.equal(animalStats(engine, 5).versions[0].averageSelfDelta, 1);
});

test('real dog killable-survival facts measure its +2 instead of final standing score', () => {
  const g = skillGame({ p1: 27 });
  g.saved.phase = 'playing';
  activatePassiveSkills(g.saved);
  g.saved.current.combatEvents = [
    { killerId: 'p2', victimId: 'p1', gameRound: 10, lethal: false, killable: true },
    { killerId: 'p3', victimId: 'p1', gameRound: 11, lethal: false, killable: true },
  ];
  const stats = animalStats(g.settle(), 27).versions[0];
  assert.equal(stats.averageSelfDelta, 2);
  assert.equal(stats.averageSelfPositive, 2);
  assert.equal(stats.averageOpponentCount, 0);
});

test('missing old traces and incomplete reflection metadata remain unknown', () => {
  const old = room({ rounds: [round(1, { results: [result('p1', 10, { trace: undefined })] })] });
  assert.equal(animalStats(engineFor(old), 26).versions[0].unknownScoreSamples, 1);
  old.rounds[0].results[0].trace = [{ sourceId: 'p1', playerId: 'p1', delta: -2, reflected: true }];
  assert.equal(animalStats(engineFor(old), 26).versions[0].unknownScoreSamples, 1);
  assert.equal(animalStats(engineFor(old), 26).versions[0].averageSelfDelta, null);
});

test('multiple instances and a global ledger avoid duplicate samples, preserve signs, and count net-zero opponents', () => {
  const ledger = [
    { requestId: 'a', sourceId: 'p1', playerId: 'p1', roleId: 23, delta: 1 },
    { requestId: 'a', sourceId: 'p1', playerId: 'p2', roleId: 23, delta: 1 },
    { requestId: 'a', sourceId: 'p1', playerId: 'p2', roleId: 23, delta: -1 },
    { requestId: 'b', sourceId: 'p2', playerId: 'p2', roleId: 23, delta: -2 },
  ];
  const saved = room({ rounds: [round(1, { picks: { p1: 23, p2: 23 }, skillTrace: ledger,
    results: [result('p1', 100, { trace: ledger }), result('p2', 200, { trace: ledger })] })] });
  const stats = animalStats(engineFor(saved), 23).versions[0];
  assert.equal(stats.scoreSamples, 2);
  assert.equal(stats.averageSelfDelta, -0.5);
  assert.equal(stats.averageSelfPositive, 0.5);
  assert.equal(stats.averageSelfNegative, -1);
  assert.equal(stats.averageOpponentCount, 0.5);
  assert.equal(stats.averageOpponentDelta, 0);
  assert.equal(stats.averageOpponentPositive, 1);
  assert.equal(stats.averageOpponentNegative, -1);
});

test('copied scoring attributes to native parrot, while God contributions are excluded', () => {
  const saved = room({ rounds: [round(1, { picks: { p1: 7, p2: 14 }, skillTrace: [
    { sourceId: 'p1', playerId: 'p1', roleId: 14, delta: 8 },
    { sourceId: 'p1', playerId: 'p1', roleId: 14, delta: 8, actorType: 'god' },
  ] })] });
  assert.equal(animalStats(engineFor(saved), 7).versions[0].averageSelfDelta, 8);
  assert.equal(animalStats(engineFor(saved), 14).versions[0].averageSelfDelta, 0);
});
