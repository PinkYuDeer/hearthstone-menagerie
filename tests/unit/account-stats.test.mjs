import test from 'node:test';
import assert from 'node:assert/strict';
import { accountAnimals, accountPlayerRounds, accountStats } from '../../lib/account-stats.mjs';
import { GOD_ROLE_ID } from '../../lib/skills.mjs';

const ownName = '小鹿#5210';
const otherName = '其他选手#1234';
function result(playerId, rank, finalScore, extra = {}) {
  return { playerId, rank, baseScore: finalScore, skillScore: 0, adjustment: 0, finalScore, trace: [], ...extra };
}
function round(number, scores, extra = {}) {
  return {
    number, confirmedAt: `2026-10-12T12:${String(number).padStart(2, '0')}:00Z`,
    picks: { p1: 21, p2: 22 },
    results: [result('p1', scores[0] >= scores[1] ? 1 : 2, scores[0]), result('p2', scores[0] >= scores[1] ? 2 : 1, scores[1])],
    ...extra,
  };
}
function room(extra = {}) {
  return {
    id: 'room1', joinCode: 'ABC234', title: '动物园大乱斗', phase: 'finished',
    createdAt: '2026-10-12T12:00:00Z', roundNumber: 2,
    players: [{ id: 'p1', name: ownName, number: 1, sessionToken: 'secret-player-token' }, { id: 'p2', name: otherName, number: 2 }],
    god: { id: 'god', name: '上帝#1234' }, judges: [{ id: 'j1', name: '上帝#1234' }], judgeName: '上帝#1234',
    totals: { p1: 123456, p2: 123456, god: 0 },
    rounds: [round(1, [9, 7]), round(2, [5, 6])],
    current: { picks: { p1: 12, p2: 25 }, skills: [{ payload: { targetId: 'private-target' } }], skillResults: [] },
    ...extra,
  };
}
const engineFor = (...rooms) => ({ rooms: Object.fromEntries(rooms.map(item => [item.id, item])) });

test('archived auxiliary participation stays in account history after leaving without inventing player or God scores', () => {
  const history=room({players:[{id:'p2',name:otherName}]});
  history.rounds[0].referees=[{id:'gone-helper',name:ownName,role:'auxiliary'}];
  const engine=engineFor(history);
  const stats=accountStats(engine,ownName,{score:'all'});
  assert.equal(stats.matches.length,1);
  assert.equal(stats.matches[0].role,'judge');
  assert.equal(stats.matches[0].totalScore,0);
  assert.deepEqual(stats.matches[0].details,[]);
  assert.equal(stats.roleSummaries.player.rounds,0);
  assert.equal(stats.roleSummaries.god.rounds,0);
  assert.deepEqual(accountStats(engine,ownName,{score:'scored'}).matches,[]);
  assert.equal(accountPlayerRounds(engine,ownName),0);
});
const skillImpact = (samples = 0, unknownSamples = 0) => ({
  samples, unknownSamples, opponentSamples: 0,
  selfPositiveSamples: 0, opponentNegativeSamples: 0,
  averageSelfPositiveWhenScoring: null, averageOpponentNegativeWhenPenalizing: null,
  averageSelfPositive: samples ? 0 : null, averageSelfNegative: samples ? 0 : null,
  averageSelfNet: samples ? 0 : null,
  averageReceivedPositive: samples ? 0 : null, averageReceivedNegative: samples ? 0 : null,
  averageReceivedNet: samples ? 0 : null,
  averageOpponentPositive: samples ? 0 : null, averageOpponentNegative: samples ? 0 : null,
  averageOpponentNet: samples ? 0 : null,
  averageOpponentPerPersonPositive: null, averageOpponentPerPersonNegative: null, averageOpponentPerPersonNet: null,
  averageOpponentCount: samples ? 0 : null,
});
const emptyRoleSummary = () => ({
  tournaments: 0, rounds: 0, wins: 0, placementSamples: 0, topFour: 0, totalScore: 0, averageScore: 0,
  averageRank: null, highestScore: null, lowestScore: null,
  baseScore: 0, skillScore: 0, winRate: null, topFourRate: null, skillImpact: skillImpact(),
});

test('referee prerequisite counts only confirmed player games across real tournaments', () => {
  const first = room({ id: 'first', phase: 'playing', rounds: [
    round(1, [0, 7]), round(2, [-2, 6]), round(3, [9, 7], { confirmedAt: null }),
  ] });
  const second = room({ id: 'second', rounds: [round(1, [9, 7])], roundNumber: 1 });
  const engine = engineFor(first, second);
  assert.equal(accountPlayerRounds(engine, ownName), 3);
  assert.equal(accountPlayerRounds(engine, '不存在#5678'), 0);
  assert.equal(accountPlayerRounds(engine, ''), 0);
  assert.equal(accountPlayerRounds({}, ownName), 0);
  assert.equal(accountPlayerRounds(null, ownName), 0);
  assert.equal(accountPlayerRounds(engine, '小鹿'), 0, 'a nickname alone is not the account identity');
});

test('referee prerequisite excludes God, auxiliary judges, tutorials, and nonfinite results', () => {
  const god = room({ id: 'god-only' });
  god.players[0].name = otherName;
  god.god.name = ownName;
  god.rounds.forEach(item => { item.godResult = result('god', 1, 15, { kind: 'god', judgeName: ownName }); });
  const judge = room({ id: 'judge-only', judges: [{ name: ownName }], judgeName: ownName });
  judge.players[0].name = otherName;
  const invalid = room({ id: 'invalid', rounds: [round(1, [Infinity, 7]), round(2, [NaN, 7])] });
  const misplacedGod = room({ id: 'misplaced-god', rounds: [
    round(1, [9, 7], { results: [result('p1', 1, 9, { kind: 'god' })] }),
    round(2, [9, 7], { picks: { p1: GOD_ROLE_ID } }),
  ] });
  assert.equal(accountPlayerRounds(engineFor(god, judge, invalid, misplacedGod), ownName), 0);
  assert.equal(accountPlayerRounds({ ...engineFor(room()), tutorialExamples: true }, ownName), 0);
  assert.equal(accountPlayerRounds({ ...engineFor(room()), tutorialExamples: false }, ownName), 0);
  assert.equal(accountPlayerRounds(engineFor(room({ demo: { mode: 'player' } })), ownName), 0);
});

test('referee prerequisite deduplicates round archives and duplicate seats for the same account', () => {
  const match = room({ rounds: [round(1, [9, 7]), round(1, [9, 7]), round(2, [5, 6])] });
  match.players[1].name = ownName;
  const before = structuredClone(match);
  assert.equal(accountPlayerRounds(engineFor(match), ` ${ownName} `), 2);
  assert.deepEqual(match, before, 'counting cannot change saved tournament data');
  match.players[0].name = 'Cafe\u0301#1234';
  match.players[1].name = 'Café#1234';
  assert.equal(accountPlayerRounds(engineFor(match), 'Café#1234'), 2);
});

test('referee prerequisite includes legacy finished current only once and excludes live previews', () => {
  const legacy = room({ rounds: [round(1, [9, 7])], current: { results: [result('p1', 1, 11)] } });
  assert.equal(accountPlayerRounds(engineFor(legacy), ownName), 2);
  legacy.rounds.push(round(2, [5, 6]));
  assert.equal(accountPlayerRounds(engineFor(legacy), ownName), 2);
  legacy.rounds.pop();
  legacy.phase = 'settlement';
  assert.equal(accountPlayerRounds(engineFor(legacy), ownName), 1);
  legacy.phase = 'finished';
  legacy.current = { skillResults: [result('p1', 1, 11)] };
  const engine = { ...engineFor(legacy), results: () => [result('p1', 1, 11)] };
  assert.equal(accountPlayerRounds(engine, ownName), 2);
  engine.results = () => { throw new Error('未完成的旧房间'); };
  assert.equal(accountPlayerRounds(engine, ownName), 1);
});

test('account with no participation returns a complete empty state', () => {
  const empty = { summary: { tournaments: 0, rounds: 0, wins: 0, totalScore: 0, averageScore: 0 }, roleSummaries: { player: emptyRoleSummary(), god: emptyRoleSummary() }, animals: [], matches: [] };
  assert.deepEqual(accountStats(engineFor(room()), '不存在#5678'), empty);
  assert.deepEqual(accountStats(engineFor(room()), ''), empty);
  assert.deepEqual(accountStats({}, ownName), empty);
});

test('confirmed per-player history aggregates rounds, animal use, and personal score details', () => {
  const first = round(1, [9, 7], {
    picks: { p1: { roleId: 21 }, p2: 22 },
    results: [result('p1', 1, 10, { baseScore: 9, skillScore: 2, adjustment: -1, trace: [
      { playerId: 'p1', roleId: 21, label: '刺猬·反甲', delta: 2, effectRound: 10, requestId: 'private-request', payload: { token: 'secret' } },
      { playerId: 'p2', roleId: 12, label: '另一人的反弹', delta: 5 },
    ] }), result('p2', 2, 7)],
  });
  const second = round(2, [4, 6], { picks: { p1: 23, p2: 22 } });
  const stats = accountStats(engineFor(room({ rounds: [first, second] })), ownName);
  assert.deepEqual(stats.summary, { tournaments: 1, rounds: 2, wins: 1, totalScore: 14, averageScore: 7 });
  assert.deepEqual(stats.animals, [
    { roleId: 21, name: '刺猬', uses: 1, wins: 1, totalScore: 10, averageScore: 10 },
    { roleId: 23, name: '猫头鹰', uses: 1, wins: 0, totalScore: 4, averageScore: 4 },
  ]);
  assert.deepEqual(stats.matches[0].details[0], {
    round: 1, roleId: 21, animal: '刺猬', rank: 1, baseScore: 9, skillScore: 2, adjustment: -1, finalScore: 10,
    skillDetails: [{ roleId: 21, label: '刺猬·反甲', delta: 2, effectRound: 10 }],
  });
  assert.deepEqual(stats.matches[0].animals, [{ roleId: 21, name: '刺猬' }, { roleId: 23, name: '猫头鹰' }]);
});

test('live settlement previews, unconfirmed archives, picks, and session credentials never appear', () => {
  const live = room({ phase: 'settlement', rounds: [round(1, [9, 7]), round(2, [999, 1], { confirmedAt: null })] });
  live.current = { picks: { p1: 12 }, skills: [{ summary: 'secret-skill', payload: { targetId: 'secret-target' } }], results: [result('p1', 1, 999)], godResult: { finalScore: 999 }, privateToken: 'secret-current-token' };
  const stats = accountStats(engineFor(live), ownName);
  assert.equal(stats.summary.rounds, 1);
  assert.equal(stats.summary.totalScore, 9);
  const output = JSON.stringify(stats);
  for (const secret of ['secret-player-token', 'secret-skill', 'secret-target', 'secret-current-token', '999', otherName]) assert.equal(output.includes(secret), false, secret);
});

test('finished current settlement is counted only when its round has not been archived', () => {
  const current = { picks: { p1: 24 }, results: [result('p1', 1, 11), result('p2', 2, 7)] };
  const legacy = room({ rounds: [round(1, [9, 7])], current });
  assert.equal(accountStats(engineFor(legacy), ownName).summary.totalScore, 20);
  assert.equal(accountStats(engineFor(legacy), ownName).matches[0].details[1].animal, '雄鸡');
  legacy.rounds.push(round(2, [5, 6]));
  assert.equal(accountStats(engineFor(legacy), ownName).summary.totalScore, 14);
  assert.equal(accountStats(engineFor(legacy), ownName).summary.rounds, 2);
});

test('legacy finished room uses engine result calculation rather than obsolete skill-result totals', () => {
  const legacy = room({ rounds: [], roundNumber: 1, current: { picks: { p1: 21 }, skillResults: [result('p1', 1, 999)] } });
  const engine = { ...engineFor(legacy), results: selected => { assert.equal(selected, legacy); return [result('p1', 1, 10)]; } };
  assert.equal(accountStats(engine, ownName).summary.totalScore, 10);
  engine.results = () => { throw new Error('未完成的旧房间'); };
  assert.equal(accountStats(engine, ownName).summary.rounds, 0);
});

test('zero and negative settled scores remain valid, but nonfinite results are excluded', () => {
  const match = room({ rounds: [round(1, [0, 7]), round(2, [-2.5, 6]), round(3, [Infinity, 2]), round(4, [NaN, 2])] });
  const stats = accountStats(engineFor(match), ownName);
  assert.equal(stats.summary.rounds, 2);
  assert.equal(stats.summary.totalScore, -2.5);
  assert.equal(stats.summary.averageScore, -1.25);
  assert.equal(stats.animals[0].uses, 2);
});

test('role summaries split mixed identities and include only confirmed finite scores and their score components', () => {
  const match = room({ god: { id: 'god', name: ownName }, rounds: [
    round(1, [12, 4], {
      results: [result('p1', 1, 12, { baseScore: 9, skillScore: 4, adjustment: -1 }), result('p2', 3, 4)],
      godResult: result('god', 3, -4, { judgeName: ownName, boundPlayerId: 'p2', baseScore: 2, skillScore: -5, adjustment: -1 }),
    }),
    round(2, [0, 10], {
      results: [result('p1', 4, 0, { baseScore: 5, skillScore: -4, adjustment: -1 }), result('p2', 1, 10)],
      godResult: result('god', 1, 10, { judgeName: ownName, boundPlayerId: 'p2', baseScore: 7, skillScore: 1, adjustment: 2 }),
    }),
    round(3, [-6, 7], {
      results: [result('p1', undefined, -6, { baseScore: -2, skillScore: -3, adjustment: -1 }), result('p2', undefined, 7)],
      godResult: result('god', undefined, 0, { judgeName: ownName, boundPlayerId: 'p2', baseScore: -3, skillScore: 4, adjustment: -1 }),
    }),
    round(4, [999, 7], { confirmedAt: null, godResult: result('god', 1, 999, { judgeName: ownName }) }),
    round(5, [Infinity, 7], { godResult: result('god', 1, NaN, { judgeName: ownName }) }),
  ], roundNumber: 5 });
  const helper = room({ id: 'helper', players: [{ id: 'p2', name: otherName }], judges: [{ name: ownName }], rounds: [] });
  const before = structuredClone(match);
  const stats = accountStats(engineFor(match, helper), ownName);
  assert.deepEqual(stats.roleSummaries, {
    player: {
      tournaments: 1, rounds: 3, wins: 1, placementSamples: 2, topFour: 2, totalScore: 6, averageScore: 2,
      averageRank: 2.5, highestScore: 12, lowestScore: -6,
      baseScore: 12, skillScore: -6, winRate: 50, topFourRate: 100, skillImpact: skillImpact(0, 3),
    },
    god: {
      tournaments: 1, rounds: 3, wins: 1, placementSamples: 2, topFour: 2, totalScore: 6, averageScore: 2,
      averageRank: 2, highestScore: 10, lowestScore: -4,
      baseScore: 6, skillScore: 0, winRate: 50, topFourRate: 100, skillImpact: skillImpact(0, 3),
    },
  });
  assert.deepEqual(stats.summary, { tournaments: 2, rounds: 6, wins: 2, totalScore: 12, averageScore: 2 });
  assert.deepEqual(match, before, 'calculating role metrics cannot normalize or rewrite archived results');
});

test('rank metrics use only integer places one through eight while keeping all finite score history', () => {
  const ranks = [1, 3, 8, undefined, null, 0, -1, 9, 1.5, '2', Infinity, NaN];
  const scores = [0, -2.5, -8, -1, 1, 2, 3, 4, 5, 6, 7, 8];
  for (const kind of ['player', 'god']) {
    const match = room({
      players: [{ id: 'p1', name: kind === 'player' ? ownName : otherName }],
      god: { id: 'god', name: kind === 'god' ? ownName : otherName },
      rounds: ranks.map((rank, index) => round(index + 1, [scores[index], 1], {
        results: [result('p1', rank, scores[index])],
        ...(kind === 'god' ? { godResult: result('god', rank, scores[index], { judgeName: ownName, boundPlayerId: 'p1' }) } : {}),
      })),
      roundNumber: ranks.length,
    });
    const stats = accountStats(engineFor(match), ownName);
    assert.deepEqual(stats.roleSummaries[kind], {
      tournaments: 1, rounds: 12, wins: 1, placementSamples: 3, topFour: 2, totalScore: 24.5, averageScore: 2.04,
      averageRank: 4, highestScore: 8, lowestScore: -8,
      baseScore: 24.5, skillScore: 0, winRate: 33.33, topFourRate: 66.67, skillImpact: skillImpact(0, 12),
    }, kind);
    assert.deepEqual(stats.roleSummaries[kind === 'player' ? 'god' : 'player'], emptyRoleSummary(), kind);
  }
});

test('top-four rate includes fourth place and excludes fifth place for each role', () => {
  const match = room({ god: { id: 'god', name: ownName }, rounds: [
    round(1, [0, 7], { results: [result('p1', 4, 0)], godResult: result('god', 5, 0, { judgeName: ownName }) }),
    round(2, [-2.5, 6], { results: [result('p1', 5, -2.5)], godResult: result('god', 4, -2.5, { judgeName: ownName }) }),
  ] });
  const stats = accountStats(engineFor(match), ownName);
  for (const kind of ['player', 'god']) {
    assert.deepEqual(stats.roleSummaries[kind], {
      tournaments: 1, rounds: 2, wins: 0, placementSamples: 2, topFour: 1, totalScore: -2.5, averageScore: -1.25,
      averageRank: 4.5, highestScore: 0, lowestScore: -2.5,
      baseScore: -2.5, skillScore: 0, winRate: 0, topFourRate: 50, skillImpact: skillImpact(0, 2),
    }, kind);
  }
});

test('scored roles with no valid ranks retain zero and negative extrema and have no rank metrics', () => {
  const match = room({ rounds: [
    round(1, [0, 7], { results: [result('p1', undefined, 0, { baseScore: undefined, skillScore: undefined, adjustment: undefined })] }),
    round(2, [-2.5, 6], { results: [result('p1', 9, -2.5, { baseScore: undefined, skillScore: undefined, adjustment: undefined })] }),
  ] });
  assert.deepEqual(accountStats(engineFor(match), ownName).roleSummaries.player, {
    tournaments: 1, rounds: 2, wins: 0, placementSamples: 0, topFour: 0, totalScore: -2.5, averageScore: -1.25,
    averageRank: null, highestScore: 0, lowestScore: -2.5,
    baseScore: 0, skillScore: 0, winRate: null, topFourRate: null, skillImpact: skillImpact(0, 2),
  });
});

test('ranking follows total, highest game, then complete reverse-round history and preserves exact ties', () => {
  const cases = [
    { scores: [[8, 7], [0, 2]], place: 2, tied: false },
    { scores: [[10, 6], [0, 4]], place: 1, tied: false },
    { scores: [[8, 2], [2, 8], [4, 4]], place: 2, tied: false },
    { scores: [[8, 8], [2, 2], [4, 4]], place: 1, tied: true },
  ];
  for (const { scores, place, tied } of cases) {
    const match = room({ rounds: scores.map((values, index) => round(index + 1, values)), roundNumber: scores.length });
    const record = accountStats(engineFor(match), ownName).matches[0];
    assert.equal(record.place, place, JSON.stringify(scores));
    assert.equal(record.tied, tied, JSON.stringify(scores));
  }
});

test('personal records preserve several lower-place ties, including God, without using draw numbers', () => {
  const histories = { champion: [12, 0], a: [5, 5], b: [5, 5], c: [4, 3], d: [2, 2], lowA: [-2, -1], lowB: [-2, -1], last: [-3, -3] };
  const match = room({
    players: Object.keys(histories).map((id, index) => ({ id, name: id + '#1234', number: 8 - index })),
    rounds: [0, 1].map(index => ({
      number: index + 1, confirmedAt: `2026-10-12T12:0${index}:00Z`,
      results: Object.entries(histories).map(([id, scores], playerIndex) => result(id, playerIndex + 1, scores[index])),
      godResult: result('god', 4, [4, 3][index], { kind: 'god', judgeName: '上帝#1234' }),
    })),
  });
  const engine = engineFor(match), before = structuredClone(match);
  const places = match.players.map(player => {
    const record = accountStats(engine, player.name).matches[0];
    return [record.place, record.tied];
  });
  assert.deepEqual(places, [[1, false], [2, true], [2, true], [4, true], [6, false], [7, true], [7, true], [9, false]]);
  const god = accountStats(engine, '上帝#1234').matches[0];
  assert.equal(god.place, 4);
  assert.equal(god.tied, true);
  assert.deepEqual(match, before, 'displayed ties do not alter single-game ranks or scores');
});

test('same battle tag uses stable player IDs across rounds after a judge changes the roster name', () => {
  const match = room();
  match.players[0].name = '更正姓名#5210';
  const stats = accountStats(engineFor(match), '更正姓名#5210');
  assert.equal(stats.summary.totalScore, 14);
  assert.equal(accountStats(engineFor(match), ownName).summary.tournaments, 0);
  assert.equal(accountStats(engineFor(match), '更正姓名').summary.tournaments, 0, 'a nickname is not an account ID');
});

test('canonically equivalent NFC/NFD battle tags preserve player statistics without altering archived names', () => {
  const nfc = 'Café#1234', nfd = 'Cafe\u0301#1234';
  const match = room();
  match.players[0].name = nfd;
  const before = structuredClone(match);
  const stats = accountStats(engineFor(match), nfc);
  assert.equal(stats.summary.totalScore, 14);
  assert.equal(stats.summary.rounds, 2);
  assert.deepEqual(stats, accountStats(engineFor(match), nfd));
  assert.equal(accountStats(engineFor(match), 'Cafe#1234').summary.tournaments, 0, 'normalization does not remove accents');
  assert.deepEqual(match, before);
});

test('NFC/NFD God identities match both current seats and archived round attribution', () => {
  const nfc = 'Café#1234', nfd = 'Cafe\u0301#1234';
  const match = room();
  match.god.name = nfd;
  match.rounds[0].godResult = result('god', 1, 12, { kind: 'god', judgeName: nfd, borrowedRoleId: 12 });
  match.rounds[1].godResult = result('god', 2, 6, { kind: 'god', judgeName: nfc, borrowedRoleId: 5 });
  const stats = accountStats(engineFor(match), nfc);
  assert.equal(stats.matches[0].role, 'god');
  assert.equal(stats.summary.totalScore, 18);
  assert.equal(stats.summary.rounds, 2);
  assert.equal(stats.matches[0].place, 1);
  assert.deepEqual(stats, accountStats(engineFor(match), nfd));
  const currentOnly = room({ god: { id: 'god', name: nfd }, rounds: [] });
  assert.equal(accountStats(engineFor(currentOnly), nfc).matches[0].role, 'god');
});

test('NFC/NFD auxiliary and creator judge names retain participation without inheriting God scores', () => {
  const nfc = 'Café#1234', nfd = 'Cafe\u0301#1234';
  const helper = room({ judges: [{ id: 'helper', name: nfd }] });
  const creator = room({ id: 'creator', judges: [], judgeName: nfd });
  const stats = accountStats(engineFor(helper, creator), nfc);
  assert.equal(stats.summary.tournaments, 2);
  assert.equal(stats.summary.rounds, 0);
  assert.ok(stats.matches.every(match => match.role === 'judge'));
  assert.deepEqual(stats, accountStats(engineFor(helper, creator), nfd));
});

test('God uses archived judge attribution and borrowed animals, including only its own score trace', () => {
  const match = room();
  match.rounds[0].godResult = result('god', 1, 12, {
    kind: 'god', roleId: GOD_ROLE_ID, judgeName: ownName, borrowedRoleId: 12, boundPlayerId: 'p2',
    trace: [{ playerId: 'p2', roleId: 12, label: '共生者积分变化', delta: 2 }, { playerId: 'p1', roleId: 21, label: '别人的变化', delta: 1 }],
  });
  match.rounds[1].godResult = result('god', 2, 6, { kind: 'god', judgeName: '新裁判#1234', borrowedRoleId: 5 });
  match.players[0].name = '其他账号#5678';
  match.god.name = '新裁判#1234';
  const oldStats = accountStats(engineFor(match), ownName);
  assert.equal(oldStats.matches[0].role, 'god');
  assert.equal(oldStats.summary.totalScore, 12);
  assert.equal(oldStats.summary.rounds, 1);
  assert.equal(oldStats.matches[0].place, null, 'a partial transferred-seat history has no individual final place');
  assert.equal(oldStats.matches[0].tied, false);
  assert.equal(oldStats.animals[0].name, '臭鼬');
  assert.deepEqual(oldStats.matches[0].details[0].skillDetails, [{ roleId: 12, label: '共生者积分变化', delta: 2 }]);
  assert.equal(accountStats(engineFor(match), '新裁判#1234').summary.totalScore, 6);
});

test('transferred God metrics belong to each archived judge and never to auxiliary judges', () => {
  const oldName = ownName, newName = '新上帝#5678', helperName = '辅助裁判#4321';
  const match = room({
    players: [{ id: 'p1', name: otherName }],
    god: { id: 'god', name: newName },
    judges: [{ name: oldName }, { name: newName }, { name: helperName }],
    judgeName: helperName,
    rounds: [
      round(1, [10, 1], { godResult: result('god', 3, -4, { judgeName: oldName, baseScore: 2, skillScore: -5, adjustment: -1 }) }),
      round(2, [10, 1], { godResult: result('god', 8, 0, { judgeName: newName, baseScore: 1, skillScore: -1 }) }),
      round(3, [10, 1], { godResult: result('god', undefined, 6, { judgeName: oldName, baseScore: 4, skillScore: 1, adjustment: 1 }) }),
      round(4, [10, 1], { confirmedAt: null, godResult: result('god', 1, 999, { judgeName: oldName }) }),
      round(5, [10, 1], { godResult: result('god', 1, Infinity, { judgeName: newName }) }),
    ], roundNumber: 5,
  });
  const engine = engineFor(match);
  const oldStats = accountStats(engine, oldName), newStats = accountStats(engine, newName);
  assert.deepEqual(oldStats.roleSummaries.god, {
    tournaments: 1, rounds: 2, wins: 0, placementSamples: 1, topFour: 1, totalScore: 2, averageScore: 1,
    averageRank: 3, highestScore: 6, lowestScore: -4,
    baseScore: 6, skillScore: -4, winRate: 0, topFourRate: 100, skillImpact: skillImpact(0, 2),
  });
  assert.deepEqual(newStats.roleSummaries.god, {
    tournaments: 1, rounds: 1, wins: 0, placementSamples: 1, topFour: 0, totalScore: 0, averageScore: 0,
    averageRank: 8, highestScore: 0, lowestScore: 0,
    baseScore: 1, skillScore: -1, winRate: 0, topFourRate: 0, skillImpact: skillImpact(0, 1),
  });
  assert.equal(oldStats.matches[0].place, null, 'single-round rank metrics do not invent a final transferred-seat place');
  assert.equal(newStats.matches[0].place, null);
  const helper = accountStats(engine, helperName);
  assert.equal(helper.summary.tournaments, 1);
  assert.deepEqual(helper.roleSummaries, { player: emptyRoleSummary(), god: emptyRoleSummary() });
  assert.deepEqual(helper.matches[0].details, []);
});

test('auxiliary judge participation has no God/player score or animal uses', () => {
  const match = room({ judges: [{ name: '上帝#1234' }, { name: ownName }] });
  match.players[0].name = '另一账号#8888';
  const stats = accountStats(engineFor(match), ownName);
  assert.deepEqual(stats.summary, { tournaments: 1, rounds: 0, wins: 0, totalScore: 0, averageScore: 0 });
  assert.deepEqual(stats.animals, []);
  assert.equal(stats.matches[0].role, 'judge');
  assert.equal(stats.matches[0].place, null);
  assert.equal(stats.matches[0].tied, false);
  assert.deepEqual(stats.matches[0].details, []);
});

test('history sorts newest first and returned values cannot mutate engine records', () => {
  const first = room({ id: 'old', createdAt: '2026-09-01T12:00:00Z' });
  const second = room({ id: 'new', createdAt: '2026-10-12T12:00:00Z' });
  const before = structuredClone(first);
  const engine = engineFor(first, second);
  const stats = accountStats(engine, ownName);
  assert.deepEqual(stats.matches.map(match => match.roomId), ['new', 'old']);
  assert.equal(stats.summary.tournaments, 2);
  assert.equal(stats.summary.rounds, 4);
  stats.matches[1].details[0].finalScore = 999;
  stats.matches[1].animals[0].name = '更改返回值';
  assert.deepEqual(first, before);
});

test('statistics can omit animal aggregates while preserving the complete match history', () => {
  const engine = engineFor(room());
  const full = accountStats(engine, ownName);
  const overview = accountStats(engine, ownName, { includeAnimals: false });
  assert.deepEqual(overview, { summary: full.summary, roleSummaries: full.roleSummaries, matches: full.matches });
  assert.equal(Object.hasOwn(overview, 'animals'), false);
  assert.deepEqual(accountStats(engine, '', { includeAnimals: false }), {
    summary: { tournaments: 0, rounds: 0, wins: 0, totalScore: 0, averageScore: 0 }, roleSummaries: { player: emptyRoleSummary(), god: emptyRoleSummary() }, matches: [],
  });
});

test('animal history groups only matching confirmed rounds and totals within each tournament', () => {
  const older = room({ id: 'old', createdAt: '2026-09-01T12:00:00Z', rounds: [round(1, [9, 7])] });
  const newer = room({ id: 'new', rounds: [
    round(1, [4, 7], { picks: { p1: 23, p2: 22 } }),
    round(2, [0, 7]),
    round(3, [-2.5, 6]),
  ], roundNumber: 3 });
  const before = structuredClone(newer);
  const { animals } = accountAnimals(engineFor(older, newer), ownName);
  assert.deepEqual(animals.map(({ roleId, uses, wins, totalScore, averageScore }) => ({ roleId, uses, wins, totalScore, averageScore })), [
    { roleId: 21, uses: 3, wins: 1, totalScore: 6.5, averageScore: 2.17 },
    { roleId: 23, uses: 1, wins: 0, totalScore: 4, averageScore: 4 },
  ]);
  const matches = animals[0].matches;
  assert.deepEqual(matches.map(match => match.roomId), ['new', 'old']);
  assert.equal(matches[0].title, newer.title);
  assert.equal(matches[0].joinCode, newer.joinCode);
  assert.equal(matches[0].role, 'player');
  assert.equal(matches[0].status, 'finished');
  assert.equal(matches[0].rounds, 2);
  assert.equal(matches[0].totalScore, -2.5);
  assert.deepEqual(matches[0].details.map(detail => detail.round), [2, 3]);
  assert.deepEqual(matches[0].animals, [{ roleId: 21, name: '刺猬' }]);
  assert.deepEqual(animals[1].matches[0].details.map(detail => detail.round), [1]);
  animals[0].matches[0].details[0].finalScore = 999;
  assert.deepEqual(newer, before);
});

test('animal history excludes unconfirmed and other-account data and retains attributed God history', () => {
  const match = room({ phase: 'playing', rounds: [round(1, [9, 7]), round(2, [999, 1], { confirmedAt: null })] });
  match.rounds[0].godResult = result('god', 2, 6, { kind: 'god', judgeName: '上帝#1234', borrowedRoleId: 12 });
  const own = accountAnimals(engineFor(match), ownName);
  assert.equal(own.animals[0].uses, 1);
  assert.equal(own.animals[0].totalScore, 9);
  for (const secret of ['secret-player-token', 'private-target', otherName, '999']) assert.equal(JSON.stringify(own).includes(secret), false, secret);
  assert.deepEqual(accountAnimals(engineFor(match), '不存在#5678'), { animals: [] });
  const god = accountAnimals(engineFor(match), '上帝#1234');
  assert.equal(god.animals[0].roleId, 12);
  assert.equal(god.animals[0].totalScore, 6);
  assert.equal(god.animals[0].matches[0].role, 'god');
  assert.equal(god.animals[0].matches[0].details.length, 1);
  assert.deepEqual(accountAnimals({}, ownName), { animals: [] });
});
