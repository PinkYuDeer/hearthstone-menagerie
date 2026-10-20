import test from 'node:test';
import assert from 'node:assert/strict';
import { accountStats } from '../../lib/account-stats.mjs';
import { accountRoundSkillImpact } from '../../lib/skill-impact.mjs';
import { ANIMAL_ROLE_COUNT, GOD_ROLE_ID, activatePassiveSkills, applySkill, calcSettlement, validateSkillBattleReport, validateSkillRequest } from '../../lib/skills.mjs';
import { TournamentEngine } from '../../lib/tournament.mjs';

const ownName = '技能记录#1234';
const godName = '历史上帝#5678';
const impact = (samples = 0, unknownSamples = 0, extra = {}) => ({
  samples, unknownSamples, opponentSamples: 0,
  selfPositiveSamples: 0, opponentNegativeSamples: 0,
  averageSelfPositiveWhenScoring: null, averageOpponentNegativeWhenPenalizing: null,
  averageSelfPositive: samples ? 0 : null, averageSelfNegative: samples ? 0 : null,
  averageSelfNet: samples ? (extra.averageSelfPositive ?? 0) + (extra.averageSelfNegative ?? 0) : null,
  averageReceivedPositive: samples ? 0 : null, averageReceivedNegative: samples ? 0 : null,
  averageReceivedNet: samples ? (extra.averageReceivedPositive ?? 0) + (extra.averageReceivedNegative ?? 0) : null,
  averageOpponentPositive: samples ? 0 : null, averageOpponentNegative: samples ? 0 : null,
  averageOpponentNet: samples ? (extra.averageOpponentPositive ?? 0) + (extra.averageOpponentNegative ?? 0) : null,
  averageOpponentPerPersonPositive: null, averageOpponentPerPersonNegative: null, averageOpponentPerPersonNet: null,
  averageOpponentCount: samples ? 0 : null, ...extra,
});
const perPerson = (opponentSamples, positive, negative, net = positive + negative) => ({
  opponentSamples, averageOpponentPerPersonPositive: positive, averageOpponentPerPersonNegative: negative, averageOpponentPerPersonNet: net,
});
const whenScoring = (selfPositiveSamples, averageSelfPositiveWhenScoring) => ({ selfPositiveSamples, averageSelfPositiveWhenScoring });
const whenPenalizing = (opponentNegativeSamples, averageOpponentNegativeWhenPenalizing) => ({ opponentNegativeSamples, averageOpponentNegativeWhenPenalizing });
const result = (playerId, extra = {}) => ({ playerId, finalScore: 99, baseScore: 50, adjustment: 49, ...extra });
const savedRound = (number, extra = {}) => ({ number, confirmedAt: '2026-10-15T12:00:00Z',
  picks: { p1: 14, p2: 12, p3: 6 }, results: [result('p1'), result('p2'), result('p3')], ...extra });
const savedRoom = (rounds, extra = {}) => ({ id: 'room', phase: 'finished', roundNumber: rounds.length,
  players: [{ id: 'p1', name: ownName }, { id: 'p2', name: '他人#2345' }, { id: 'p3', name: '他人#3456' }],
  god: { id: 'god', name: godName }, rounds, ...extra });
const engineFor = room => ({ rooms: { [room.id]: room } });
const statsFor = (room, name = ownName, kind = 'player', options = {}) => accountStats(engineFor(room), name, options).roleSummaries[kind].skillImpact;

test('skill impacts average complete games, retain both signs, and count unique net-zero recipients', () => {
  const ledger = [
    { sourceId: 'p1', playerId: 'p1', delta: 4 }, { sourceId: 'p1', playerId: 'p1', delta: -2 },
    { sourceId: 'p2', playerId: 'p1', delta: 3 }, { sourceId: 'p3', playerId: 'p1', delta: -1 },
    { sourceId: 'p1', playerId: 'p2', delta: 2 }, { sourceId: 'p1', playerId: 'p2', delta: -2 },
    { sourceId: 'p1', playerId: 'p3', delta: -3 },
    { sourceId: 'p1', playerId: 'observer', delta: 999 },
  ];
  const room = savedRoom([
    savedRound(1, { skillTrace: ledger }), savedRound(2, { skillTrace: [] }), savedRound(3),
    savedRound(4, { skillTrace: ledger, results: [result('p1', { finalScore: Infinity })] }),
    savedRound(5, { confirmedAt: null, skillTrace: ledger }),
  ]);
  const before = structuredClone(room);
  const stats = accountStats(engineFor(room), ownName);
  assert.deepEqual(stats.roleSummaries.player.skillImpact, impact(2, 1, {
    averageSelfPositive: 2, averageSelfNegative: -1,
    ...whenScoring(1, 4), ...whenPenalizing(2, -2.5),
    averageReceivedPositive: 1.5, averageReceivedNegative: -0.5,
    averageOpponentPositive: 1, averageOpponentNegative: -2.5, averageOpponentCount: 1, ...perPerson(2, 1, -2.5),
  }));
  assert.equal(stats.roleSummaries.player.rounds, 3);
  assert.equal(Object.keys(stats.matches[0].details[0]).includes('skillImpact'), false);
  assert.equal(JSON.stringify(stats.roleSummaries).includes('p1'), false);
  assert.deepEqual(statsFor(room, ownName, 'player', { page: 99, pageSize: 1, role: 'god', score: 'scored' }), stats.roleSummaries.player.skillImpact);
  assert.deepEqual(room, before);
});

test('player and God net averages round original totals rather than adding rounded positive and negative averages', () => {
  for (const kind of ['player', 'god']) {
    const owner = { sourceId: 'p1', ...(kind === 'god' ? { actorType: 'god', ownerId: 'god' } : {}) };
    const ledger = [
      ...[6.5, -2.5].map(delta => ({ ...owner, playerId: 'p1', delta })),
      ...[6.5, -2.5].map(delta => ({ sourceId: 'p2', playerId: 'p1', delta })),
      ...[6.5, -2.5].map(delta => ({ ...owner, playerId: 'p3', delta })),
    ];
    const rounds = Array.from({ length: 7 }, (_, index) => savedRound(index + 1, {
      ...(index < 6 ? { skillTrace: index ? [] : ledger } : {}),
      ...(kind === 'god' ? {
        god: { borrowedRoleId: 19, boundPlayerId: 'p1' },
        godResult: result('god', { judgeName: godName, borrowedRoleId: 19, boundPlayerId: 'p1' }),
      } : {}),
    }));
    const actual = statsFor(savedRoom(rounds), kind === 'god' ? godName : ownName, kind);
    assert.deepEqual(actual, impact(6, 1, {
      averageSelfPositive: 1.08, averageSelfNegative: -0.42, averageSelfNet: 0.67,
      ...whenScoring(1, 6.5), ...whenPenalizing(1, -2.5),
      averageReceivedPositive: 1.08, averageReceivedNegative: -0.42, averageReceivedNet: 0.67,
      averageOpponentPositive: 1.08, averageOpponentNegative: -0.42, averageOpponentNet: 0.67,
      averageOpponentCount: 0.17, ...perPerson(1, 6.5, -2.5),
    }), kind);
  }
});

test('player and God opponent means weight affected person-rounds across games and include net-zero recipients', () => {
  for (const kind of ['player', 'god']) {
    const owner = { sourceId: 'p1', ...(kind === 'god' ? { actorType: 'god', ownerId: 'god' } : {}) };
    const ledgers = [
      [{ ...owner, playerId: 'p2', delta: 3.5 }, { ...owner, playerId: 'p2', delta: -3.5 }, { ...owner, playerId: 'p3', delta: 0 }],
      [{ ...owner, playerId: 'p2', delta: 3 }, { ...owner, playerId: 'p3', delta: -1.5 }],
      null,
    ];
    const rounds = ledgers.map((ledger, index) => savedRound(index + 1, {
      ...(ledger ? { skillTrace: ledger } : {}),
      ...(kind === 'god' ? {
        god: { borrowedRoleId: 19, boundPlayerId: 'p1' },
        godResult: result('god', { judgeName: godName, borrowedRoleId: 19, boundPlayerId: 'p1' }),
      } : {}),
    }));
    assert.deepEqual(statsFor(savedRoom(rounds), kind === 'god' ? godName : ownName, kind), impact(2, 1, {
      averageOpponentPositive: 3.25, averageOpponentNegative: -2.5, averageOpponentNet: 0.75,
      ...whenPenalizing(2, -2.5),
      averageOpponentCount: 1.5, ...perPerson(3, 2.17, -1.67, 0.5),
    }), kind);
  }
});

test('conditional means use scoring games and unique penalized person-games across complete player and God histories', () => {
  for (const kind of ['player', 'god']) {
    const owner = { sourceId: 'p1', ...(kind === 'god' ? { actorType: 'god', ownerId: 'god' } : {}) };
    const entry = (playerId, delta, extra = {}) => ({ ...owner, playerId, delta, ...extra });
    const ledgers = [
      [entry('p1', 6), entry('p1', 0.5), entry('p1', -9),
        entry('p2', -2), entry('p2', -1), entry('p2', 3), entry('p3', 4),
        entry('p4', 0, { immune: true, attemptedDelta: -8 })],
      [entry('p1', 1), entry('p2', -0.25), entry('p3', -1.75), entry('p3', -0.5), entry('p4', 1)],
      [entry('p1', -4), entry('p2', 0)],
      [],
      null,
    ];
    const rounds = ledgers.map((ledger, index) => savedRound(index + 1, {
      picks: { p1: 19, p2: 12, p3: 6, p4: 17 },
      results: ['p1', 'p2', 'p3', 'p4'].map(id => result(id)),
      ...(ledger ? { skillTrace: ledger } : {}),
      ...(kind === 'god' ? {
        god: { borrowedRoleId: 19, boundPlayerId: 'p1' },
        godResult: result('god', { judgeName: godName, borrowedRoleId: 19, boundPlayerId: 'p1' }),
      } : {}),
    }));
    const room = savedRoom(rounds);
    room.players.push({ id: 'p4', name: '他人#4567' });
    const rawFor = round => accountRoundSkillImpact(room, round,
      kind === 'god' ? round.godResult : round.results[0], kind === 'god');
    assert.deepEqual(rawFor(rounds[0]), {
      selfPositive: 6.5, selfNegative: -9, receivedPositive: 0, receivedNegative: 0,
      opponentPositive: 7, opponentNegative: -3, opponentCount: 2,
      selfPositiveCount: 1, opponentNegativeCount: 1,
    }, `${kind}: repeated penalties and net-zero totals count one opponent; immune and positive-only recipients do not`);
    assert.deepEqual(rawFor(rounds[1]), {
      selfPositive: 1, selfNegative: 0, receivedPositive: 0, receivedNegative: 0,
      opponentPositive: 1, opponentNegative: -2.5, opponentCount: 3,
      selfPositiveCount: 1, opponentNegativeCount: 2,
    }, `${kind}: the same recipient counts again in a different game`);
    assert.equal(rawFor(rounds[4]), null, `${kind}: an incomplete game supplies no raw zero counts`);
    assert.deepEqual(statsFor(room, kind === 'god' ? godName : ownName, kind), impact(4, 1, {
      averageSelfPositive: 1.88, averageSelfNegative: -3.25, averageSelfNet: -1.37,
      averageOpponentPositive: 2, averageOpponentNegative: -1.37, averageOpponentNet: 0.63,
      averageOpponentCount: 1.25, ...perPerson(5, 1.6, -1.1, 0.5),
      ...whenScoring(2, 3.75), ...whenPenalizing(3, -1.83),
    }), kind);
  }
});

test('conditional means round original cumulative scores only after counting qualifying samples', () => {
  for (const kind of ['player', 'god']) {
    const owner = { sourceId: 'p1', ...(kind === 'god' ? { actorType: 'god', ownerId: 'god' } : {}) };
    const rounds = [1.004, 1.014].map((delta, index) => savedRound(index + 1, {
      skillTrace: [{ ...owner, playerId: 'p1', delta }, { ...owner, playerId: 'p2', delta: -delta }],
      ...(kind === 'god' ? {
        god: { borrowedRoleId: 19, boundPlayerId: 'p1' },
        godResult: result('god', { judgeName: godName, borrowedRoleId: 19, boundPlayerId: 'p1' }),
      } : {}),
    }));
    const actual = statsFor(savedRoom(rounds), kind === 'god' ? godName : ownName, kind);
    assert.equal(actual.selfPositiveSamples, 2, kind);
    assert.equal(actual.averageSelfPositiveWhenScoring, 1.01, kind);
    assert.equal(actual.opponentNegativeSamples, 2, kind);
    assert.equal(actual.averageOpponentNegativeWhenPenalizing, -1.01, kind);
  }
});

test('no affected opponents gives null per-person means for complete zero-effect games and missing histories', () => {
  const known = savedRoom([savedRound(1, { skillTrace: [
    { sourceId: 'p1', playerId: 'p1', delta: 1 },
    { sourceId: 'p2', playerId: 'p1', delta: -1 },
    { sourceId: 'p1', playerId: 'p2', delta: 0 },
    { sourceId: 'p1', playerId: 'observer', delta: 2 },
  ] })]);
  assert.deepEqual(statsFor(known), impact(1, 0, { averageSelfPositive: 1, averageReceivedNegative: -1, ...whenScoring(1, 1) }));
  assert.deepEqual(statsFor(savedRoom([savedRound(1)])), impact(0, 1));
  assert.deepEqual(statsFor(savedRoom([])), impact());
});

test('recipient trace fallback counts global copies once and needs every recorded recipient', () => {
  const ledger = [{ requestId: 'a', sourceId: 'p1', playerId: 'p1', delta: 2 },
    { requestId: 'a', sourceId: 'p1', playerId: 'p2', delta: -2 }];
  const round = savedRound(1, { results: ['p1', 'p2', 'p3'].map(id => result(id, { trace: structuredClone(ledger) })) });
  const room = savedRoom([round]);
  assert.deepEqual(statsFor(room), impact(1, 0, { averageSelfPositive: 2, averageOpponentNegative: -2, averageOpponentCount: 1, ...perPerson(1, 0, -2), ...whenScoring(1, 2), ...whenPenalizing(1, -2) }));
  round.results[2].trace = undefined;
  assert.deepEqual(statsFor(room), impact(0, 1));
  round.results.pop();
  assert.deepEqual(statsFor(room), impact(0, 1), 'missing picked recipient cannot become a complete outbound history');
  round.skillTrace = ledger;
  assert.deepEqual(statsFor(room), impact(1, 0, { averageSelfPositive: 2, averageOpponentNegative: -2, averageOpponentCount: 1, ...perPerson(1, 0, -2), ...whenScoring(1, 2), ...whenPenalizing(1, -2) }), 'a complete global ledger takes precedence');
  delete round.skillTrace; delete round.picks;
  assert.deepEqual(statsFor(room), impact(0, 1), 'without round participants, an incomplete room roster fallback is still unknown');
});

test('incomplete old and corrupt score traces remain unknown rather than zero', () => {
  const cases = [
    savedRound(1),
    savedRound(1, { skillTrace: [], results: [result('p1', { skillScore: 3 })] }),
    savedRound(1, { skillTrace: [{ sourceId: 'p1', playerId: 'p1', delta: NaN }] }),
    savedRound(1, { skillTrace: [{ sourceId: 'p1', playerId: 'p1', delta: -2, reflected: true }] }),
    savedRound(1, { skillTrace: [{ sourceId: 'p2', playerId: 'p1', delta: 0, turtleAdjusted: true }] }),
  ];
  for (const round of cases) assert.deepEqual(statsFor(savedRoom([round])), impact(0, 1));
  assert.deepEqual(statsFor(savedRoom([savedRound(1, { skillTrace: [] })])), impact(1));
  assert.deepEqual(statsFor(savedRoom([])), impact());
});

function skillGame(picks, borrowedRoleId = null) {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: index ? `玩家${index + 1}#1234` : ownName }));
  const room = { id: 'computed', workflowVersion: 2, phase: 'pregame', roundNumber: 2, rounds: [], players,
    god: { id: 'god', name: godName }, baseScores: [9, 7, 6, 5, 4, 3, 2, 1], current: {
      rulesVersion: '1013', picks: Object.fromEntries(players.map(player => [player.id, picks[player.id] ?? 1])),
      rankings: players.map(player => player.id), skills: [], combatEvents: [], adjustments: {}, eliminationRounds: {},
      god: { borrowedRoleId, boundPlayerId: 'p1', effectStartRound: 1 },
    } };
  const approve = (playerId, payload = {}, metadata = {}) => {
    const input = { playerId, payload, ...metadata };
    const skill = { ...input, ...validateSkillRequest(room, input), id: `s${room.current.skills.length}`, status: 'approved' };
    room.current.skills.push(skill); applySkill(room, skill); return skill;
  };
  const settle = () => {
    const { results, trace } = calcSettlement(room);
    const host = results.find(item => item.playerId === 'p1');
    room.rounds = [{ ...structuredClone(room.current), number: 2, confirmedAt: '2026-10-15T00:00:00Z', results, skillTrace: trace,
      godResult: { ...structuredClone(host), kind: 'god', playerId: 'god', judgeName: godName,
        roleId: GOD_ROLE_ID, borrowedRoleId, boundPlayerId: 'p1' } }];
    return room;
  };
  return { room, approve, settle };
}

test('real player and borrowed Owl mixed scores count positive parts and deduplicate penalties without counting immunity or empty games', () => {
  for (const kind of ['player', 'god']) {
    const picks = { p1: kind === 'player' ? 23 : 2, p4: 11 };
    const borrowedRoleId = kind === 'god' ? 23 : null;
    const metadata = kind === 'god' ? { actorType: 'god', ownerId: 'god' } : {};
    const g = skillGame(picks, borrowedRoleId);
    const owl = g.approve('p1', { gameRound: 8 }, metadata);
    g.approve('p4');
    g.room.current.battleReports = [
      { gameRound: 5, opponentId: 'p4', outcome: 'loss' },
      { gameRound: 6, opponentId: 'p2', outcome: 'loss' },
      { gameRound: 7, opponentId: 'p2', outcome: 'loss' },
      { gameRound: 9, opponentId: 'p2', outcome: 'win' },
      { gameRound: 10, opponentId: 'p3', outcome: 'win' },
      { gameRound: 11, opponentId: 'p5', outcome: 'loss' },
    ].map((fact, index) => ({ id: `b${index}`, ...validateSkillBattleReport(g.room, owl, fact), status: 'approved' }));
    const room = g.settle();
    assert.ok(room.rounds[0].skillTrace.some(entry => entry.playerId === 'p4' && entry.immune && entry.delta === 0));

    const noScore = skillGame(picks, borrowedRoleId);
    noScore.approve('p1', { gameRound: 8 }, metadata);
    const zeroRound = noScore.settle().rounds[0];
    zeroRound.number = 3;
    assert.deepEqual(zeroRound.skillTrace, []);
    const incompleteRound = structuredClone(room.rounds[0]);
    incompleteRound.number = 4;
    delete incompleteRound.skillTrace;
    for (const item of [...incompleteRound.results, incompleteRound.godResult]) delete item.trace;
    room.rounds.push(zeroRound, incompleteRound);
    room.roundNumber = 4;
    assert.deepEqual(statsFor(room, kind === 'god' ? godName : ownName, kind), impact(2, 1, {
      averageSelfPositive: 0.5, averageSelfNegative: -0.75, averageSelfNet: -0.25,
      averageOpponentPositive: 0.5, averageOpponentNegative: -0.5, averageOpponentNet: 0,
      averageOpponentCount: 1, ...perPerson(2, 0.5, -0.5, 0),
      ...whenScoring(1, 1), ...whenPenalizing(1, -1),
    }), kind);
  }
});

test('real theft and reflection separate original skill, reversal, reward, and received effects', () => {
  const g = skillGame({ p1: 6, p3: 12 });
  g.room.phase = 'postgame'; g.approve('p1', { targetId: 'p2' });
  g.room.phase = 'pregame'; g.approve('p3', { targetId: 'p2' });
  const room = g.settle();
  assert.deepEqual(statsFor(room), impact(1, 0, { averageSelfPositive: 1, averageOpponentNegative: -1, averageOpponentCount: 1, ...perPerson(1, 0, -1), ...whenScoring(1, 1), ...whenPenalizing(1, -1) }));
  assert.deepEqual(statsFor(room, room.players[1].name), impact(1, 0, { averageReceivedPositive: 2, averageReceivedNegative: -1 }));
  assert.deepEqual(statsFor(room, room.players[2].name), impact(1, 0, { averageSelfPositive: 0.5, averageOpponentPositive: 2, averageOpponentCount: 1, ...perPerson(1, 2, 0), ...whenScoring(1, 0.5) }));
});

test('real Turtle protection belongs to Turtle while incoming original penalties remain received', () => {
  const g = skillGame({ p1: 6, p2: 5 });
  g.room.phase = 'postgame'; g.approve('p1', { targetId: 'p2' });
  g.room.phase = 'playing'; activatePassiveSkills(g.room);
  const room = g.settle();
  assert.deepEqual(statsFor(room, room.players[1].name), impact(1, 0, { averageSelfPositive: 1, averageReceivedNegative: -1, ...whenScoring(1, 1) }));
});

test('real layered reflection on Turtle attributes every reversal and its final protection', () => {
  const g = skillGame({ p1: 6, p2: 5, p3: 12, p4: 12 });
  g.room.phase = 'postgame'; g.approve('p1', { targetId: 'p2' });
  g.room.phase = 'pregame'; g.approve('p3', { targetId: 'p2' }); g.approve('p4', { targetId: 'p2' });
  g.room.phase = 'playing'; activatePassiveSkills(g.room);
  const room = g.settle();
  assert.deepEqual(statsFor(room, room.players[1].name), impact(1, 0, {
    averageSelfPositive: 1, averageReceivedPositive: 2, averageReceivedNegative: -3,
    ...whenScoring(1, 1),
  }));
  assert.equal(statsFor(room, room.players[2].name).averageOpponentPositive, 2);
  assert.equal(statsFor(room, room.players[3].name).averageOpponentNegative, -2);
});

test('real native and borrowed skills with the same source ID remain separate player and God origins', () => {
  const g = skillGame({ p1: 6 }, 14);
  g.room.phase = 'postgame';
  g.approve('p1', { targetId: 'p2' });
  g.room.phase = 'pregame';
  g.approve('p1', { predictions: g.room.players.map((player, index) => ({ playerId: player.id, rank: index + 1 })) }, { actorType: 'god', ownerId: 'god' });
  const room = g.settle();
  assert.deepEqual(statsFor(room), impact(1, 0, { averageSelfPositive: 1, averageReceivedPositive: 8, averageOpponentNegative: -1, averageOpponentCount: 1, ...perPerson(1, 0, -1), ...whenScoring(1, 1), ...whenPenalizing(1, -1) }));
  assert.deepEqual(statsFor(room, godName, 'god'), impact(1, 0, { averageSelfPositive: 8, averageReceivedPositive: 1, ...whenScoring(1, 8) }));
  assert.deepEqual(statsFor(room, room.players[1].name), impact(1, 0, { averageReceivedNegative: -1 }));
  assert.deepEqual(statsFor(room, room.players[2].name), impact(1));
});

test('real borrowed Turtle protection belongs to God and remains received by its host', () => {
  const g = skillGame({ p2: 6 }, 5);
  g.room.phase = 'postgame'; g.approve('p2', { targetId: 'p1' });
  g.room.phase = 'playing'; activatePassiveSkills(g.room);
  const room = g.settle();
  assert.deepEqual(statsFor(room), impact(1, 0, { averageReceivedPositive: 1, averageReceivedNegative: -1 }));
  assert.deepEqual(statsFor(room, godName, 'god'), impact(1, 0, { averageSelfPositive: 1, averageReceivedNegative: -1, ...whenScoring(1, 1) }));
});

test('real native and God reflection layers sharing one host retain separate signed effects', () => {
  const g = skillGame({ p1: 12, p3: 6 }, 12);
  g.room.phase = 'postgame'; g.approve('p3', { targetId: 'p2' });
  g.room.phase = 'pregame';
  g.approve('p1', { targetId: 'p2' });
  g.approve('p1', { targetId: 'p2' }, { actorType: 'god', ownerId: 'god' });
  const room = g.settle();
  assert.deepEqual(statsFor(room), impact(1, 0, {
    averageSelfPositive: 0.5, averageReceivedNegative: -0.5, averageOpponentPositive: 2, averageOpponentCount: 1, ...perPerson(1, 2, 0),
    ...whenScoring(1, 0.5),
  }));
  assert.deepEqual(statsFor(room, godName, 'god'), impact(1, 0, {
    averageSelfNegative: -0.5, averageReceivedPositive: 0.5, averageOpponentNegative: -2, averageOpponentCount: 1, ...perPerson(1, 0, -2),
    ...whenPenalizing(1, -2),
  }));
});

test('explicitly unbound God with complete history is a zero sample while absent legacy binding stays unknown', () => {
  const round = savedRound(1, { skillTrace: [],
    godResult: result('god', { judgeName: godName, borrowedRoleId: null, boundPlayerId: null }),
  });
  const room = savedRoom([round]);
  assert.deepEqual(statsFor(room, godName, 'god'), impact(1));
  delete round.godResult.boundPlayerId;
  assert.deepEqual(statsFor(room, godName, 'god'), impact(0, 1));
});

test('confirmed first-game Pufferfish ending before round nine gives an unbound borrowed God a known zero sample', () => {
  const roles = [26, 2, 4, 6, 8, 9, 10, 17], borrowedRole = 12;
  const engine = new TournamentEngine({}, { randomInt: max => max - 1, godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ name: godName, role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `选手${index + 1}`, role: 'player' }));
  let room = engine.createRoom(judge.token, { title: '首局提前结束', plannedRounds: 1 });
  const action = (actor, type, payload = {}) => (room = engine.action(room.id, actor.token, { type, ...payload, revision: room.revision }));
  actors.forEach((actor, index) => action(actor, 'join', { seat: index + 1 }));
  const ids = room.players.map(player => player.id);
  const all = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1);
  const banned = all.filter(role => !roles.includes(role) && role !== borrowedRole).slice(0, 8);
  action(judge, 'begin_ban');
  actors.forEach((actor, index) => action(actor, 'ban', { roles: [banned[index]] }));
  const available = all.filter(role => !banned.includes(role) && ![1, 14].includes(role));
  const desired = [...roles, ...available.filter(role => !roles.includes(role))];
  const stream = [8, 7, 6, 5, 4, 3, 2].map(max => max - 1);
  for (let index = available.length - 1; index > 0; index--) {
    const next = available.indexOf(desired[index]); stream.push(next);
    [available[index], available[next]] = [available[next], available[index]];
  }
  engine.randomInt = () => stream.shift();
  action(judge, 'advance'); action(judge, 'advance');
  assert.deepEqual(ids.map(id => room.current.picks[id]), roles);
  action(judge, 'choose_god_role', { roleId: borrowedRole });
  action(judge, 'request_god_skill', { payload: { targetId: ids[3] } });
  action(judge, 'resolve_skill', { requestId: room.current.skills.at(-1).id, approved: true });
  action(judge, 'start_game');
  action(judge, 'record_combat', { killerId: ids[1], victimId: ids[0], gameRound: 8, lethal: true });
  action(judge, 'record_pufferfish_order', { rankings: ids });
  action(judge, 'prepare_settlement');
  action(judge, 'confirm_settlement');
  const archived = engine.rooms[room.id].rounds[0];
  assert.equal(archived.godResult.borrowedRoleId, borrowedRole);
  assert.equal(archived.godResult.boundPlayerId, null);
  assert.equal(archived.pufferfishEndedRound, 8);
  assert.ok(archived.skills.some(skill => skill.actorType === 'god' && skill.status === 'approved'));
  assert.ok(archived.skillTrace.every(entry => entry.actorType !== 'god'));
  assert.deepEqual(statsFor(engine.rooms[room.id], judge.name, 'god'), impact(1));

  const unchanged = structuredClone(archived);
  delete archived.godResult.boundPlayerId; delete archived.god.boundPlayerId;
  assert.deepEqual(statsFor(engine.rooms[room.id], judge.name, 'god'), impact(0, 1), 'missing legacy fields remain unknown');
  Object.assign(archived, structuredClone(unchanged));
  delete archived.skillTrace;
  assert.deepEqual(statsFor(engine.rooms[room.id], judge.name, 'god'), impact(0, 1), 'borrowed unbound exception requires a complete global ledger');
  Object.assign(archived, structuredClone(unchanged));
  archived.combatEvents = []; archived.eliminationRounds = {};
  assert.deepEqual(statsFor(engine.rooms[room.id], judge.name, 'god'), impact(0, 1), 'an end-of-game timing record is required');
  Object.assign(archived, structuredClone(unchanged));
  archived.combatEvents.forEach(event => { event.gameRound = 9; });
  archived.eliminationRounds = Object.fromEntries(Object.keys(archived.eliminationRounds).map(id => [id, 9]));
  assert.deepEqual(statsFor(engine.rooms[room.id], judge.name, 'god'), impact(0, 1), 'a game reaching round nine cannot infer that God remained inactive');
  Object.assign(archived, structuredClone(unchanged));
  archived.number = 2;
  engine.rooms[room.id].roundNumber = 2;
  assert.deepEqual(statsFor(engine.rooms[room.id], judge.name, 'god'), impact(0, 1), 'later games cannot use the first-game exception');
});

test('God uses historical seat owner and bound recipient, including direct God recipient records', () => {
  const oldGod = '原上帝#1111', newGod = '新上帝#2222';
  const godRound = (number, judgeName, delta) => savedRound(number, {
    god: { borrowedRoleId: 14, boundPlayerId: 'p1' },
    godResult: result('god', { judgeName, borrowedRoleId: 14, boundPlayerId: 'p1' }),
    skillTrace: [
      { sourceId: 'p1', playerId: 'p1', actorType: 'god', ownerId: 'god', delta },
      { sourceId: 'p1', playerId: 'god', actorType: 'god', ownerId: 'god', delta: 0.5 },
      { sourceId: 'p2', playerId: 'p1', delta: -1 },
      { sourceId: 'p1', playerId: 'p2', actorType: 'god', ownerId: 'god', delta: -2 },
    ],
  });
  const room = savedRoom([godRound(1, oldGod, 4), godRound(2, newGod, 8)], { god: { id: 'god', name: newGod } });
  assert.deepEqual(statsFor(room, oldGod, 'god'), impact(1, 0, {
    averageSelfPositive: 4.5, averageReceivedNegative: -1, averageOpponentNegative: -2, averageOpponentCount: 1, ...perPerson(1, 0, -2),
    ...whenScoring(1, 4.5), ...whenPenalizing(1, -2),
  }));
  assert.equal(statsFor(room, newGod, 'god').averageSelfPositive, 8.5);
});

test('ambiguous historical God source or missing bound data stays unknown', () => {
  const base = savedRound(1, {
    god: { borrowedRoleId: 14, boundPlayerId: 'p1' },
    godResult: result('god', { judgeName: godName, borrowedRoleId: 14, boundPlayerId: 'p1' }),
    skillTrace: [{ sourceId: 'p1', playerId: 'p1', requestId: 'borrowed', delta: 8 }],
  });
  const room = savedRoom([base]);
  assert.deepEqual(statsFor(room), impact(0, 1));
  assert.deepEqual(statsFor(room, godName, 'god'), impact(0, 1));
  base.skills = [{ id: 'borrowed', playerId: 'p1', actorType: 'god', ownerId: 'god', status: 'approved', roleId: 14 }];
  assert.equal(statsFor(room, godName, 'god').averageSelfPositive, 8, 'historical approved request restores actor ownership');
  base.skillTrace[0].actorType = 'god'; base.skillTrace[0].ownerId = 'another-god';
  assert.deepEqual(statsFor(room, godName, 'god'), impact(0, 1));
  delete base.godResult.boundPlayerId; delete base.god.boundPlayerId;
  assert.deepEqual(statsFor(room, godName, 'god'), impact(0, 1));
});
