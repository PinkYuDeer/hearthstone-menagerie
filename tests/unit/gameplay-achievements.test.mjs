import test from 'node:test';
import assert from 'node:assert/strict';
import { GAMEPLAY_ACHIEVEMENTS, gameplayAchievements } from '../../lib/gameplay-achievements.mjs';
import { activatePassiveSkills, applySkill, calcSettlement, validateSkillBattleReport, validateSkillRequest } from '../../lib/skills.mjs';

const stamp = '2026-10-12T12:00:00.000Z';
const TRUE = { name: '五德鸡#1234', id: 'true_five_virtues_rooster', title: '真·五德鸡', earnedAt: stamp };
const FAUX = { ...TRUE, id: 'faux_five_virtues_rooster', title: '伪·五德鸡' };
function fixture({ pick = 24, god = false } = {}) {
  const trace = ['文', '武', '勇', '仁'].map((virtue, i) => ({
    playerId: 'p1', sourceId: 'p1', requestId: 'rooster', roleId: 24,
    label: `${god ? '上帝共生 · ' : ''}雄鸡·五德·${virtue}：实际生效`, delta: i ? 1 : 2,
    ...(god ? { actorType: 'god', ownerId: 'god' } : {}),
  }));
  const round = { number: 1, confirmedAt: stamp, picks: { p1: pick }, results: [{ playerId: 'p1', rank: 1, trace }] };
  if (god) Object.assign(round, { god: { boundPlayerId: 'p1', borrowedRoleId: 24 },
    godResult: { playerId: 'god', boundPlayerId: 'p1', borrowedRoleId: 24, judgeName: '历史裁判#1234', rank: 1, trace: structuredClone(trace) } });
  return { players: [{ id: 'p1', name: TRUE.name }], god: { id: 'god', name: '新裁判#2345' }, rounds: [round] };
}

test('all four self-triggered positive virtues in a confirmed winner settlement earn the true rooster', () => {
  const room = fixture(), before = structuredClone(room);
  assert.deepEqual(gameplayAchievements(room), [TRUE]);
  assert.deepEqual(room, before, 'detection must not mutate stored settlements');
});

for (const index of [0, 1, 2, 3]) {
  test(`missing or zero/negative/invalid virtue ${index} does not grant the achievement`, () => {
    for (const delta of [0, -1, NaN, Infinity, '1', undefined]) {
      const room = fixture(); room.rounds[0].results[0].trace[index].delta = delta;
      assert.deepEqual(gameplayAchievements(room), []);
    }
    const room = fixture(); room.rounds[0].results[0].trace.splice(index, 1);
    assert.deepEqual(gameplayAchievements(room), []);
  });
}

test('reflected positive virtues qualify only when the final applied deltas remain positive', () => {
  const room = fixture();
  Object.assign(room.rounds[0].results[0].trace[1], { originalDelta: 1, reflected: true, delta: -1 });
  assert.deepEqual(gameplayAchievements(room), []);
  room.rounds[0].results[0].trace[1].delta = 1;
  assert.deepEqual(gameplayAchievements(room), [TRUE]);
});

test('Xin immunity, reflection, or manually adjusted totals cannot qualify a nonwinner', () => {
  for (const delta of [-2, 0, 2]) {
    const room = fixture(), result = room.rounds[0].results[0];
    result.rank = 2; result.finalScore = 99; result.adjustment = 99;
    result.trace.push({ ...result.trace[0], label: '雄鸡·五德·信', delta });
    assert.deepEqual(gameplayAchievements(room), []);
  }
  const room = fixture(), result = room.rounds[0].results[0];
  result.trace.push({ ...result.trace[0], label: '雄鸡·五德·信', delta: -1 });
  assert.deepEqual(gameplayAchievements(room), []);
});

test('Ren from another rooster and entries for another player never count as self-triggered', () => {
  for (const fields of [{ sourceId: 'p2' }, { playerId: 'p2' }, { roleId: 12 }, { requestId: null }]) {
    const room = fixture(); Object.assign(room.rounds[0].results[0].trace[3], fields);
    assert.deepEqual(gameplayAchievements(room), []);
  }
});

test('virtues cannot be assembled across requests or across games', () => {
  const requests = fixture(); requests.rounds[0].results[0].trace[3].requestId = 'another-request';
  assert.deepEqual(gameplayAchievements(requests), []);
  const games = fixture(), second = structuredClone(games.rounds[0]);
  second.number = 2; second.results[0].trace = second.results[0].trace.slice(2);
  games.rounds[0].results[0].trace = games.rounds[0].results[0].trace.slice(0, 2);
  games.rounds.push(second);
  assert.deepEqual(gameplayAchievements(games), []);
});

test('unconfirmed current settlements, demo rooms, and tutorials do not grant gameplay achievements', () => {
  const room = fixture(); room.current = structuredClone(room.rounds[0]); room.phase = 'finished';
  room.rounds[0].confirmedAt = null;
  assert.deepEqual(gameplayAchievements(room), []);
  room.rounds = []; assert.deepEqual(gameplayAchievements(room), []);
  assert.deepEqual(gameplayAchievements({ ...fixture(), demo: { mode: 'player' } }), []);
  assert.deepEqual(gameplayAchievements({ ...fixture(), tutorial: true }), []);
  assert.deepEqual(gameplayAchievements(null), []);
});

test('a parrot copying the complete Five Virtues receives the faux achievement', () => {
  assert.deepEqual(gameplayAchievements(fixture({ pick: 7 })), [FAUX]);
  assert.deepEqual(gameplayAchievements(fixture({ pick: 2 })), []);
});

test('God complete Five Virtues belongs to the archived judge, never the bound player', () => {
  const room = fixture({ pick: 2, god: true });
  assert.deepEqual(gameplayAchievements(room), [{ ...FAUX, name: '历史裁判#1234' }]);
  room.rounds[0].godResult.borrowedRoleId = 2;
  assert.deepEqual(gameplayAchievements(room), []);
});

test('God and player entries cannot be combined even if a request id collides', () => {
  const room = fixture(); room.rounds[0].results[0].trace[3].actorType = 'god';
  assert.deepEqual(gameplayAchievements(room), []);
});

test('repeat awards retain their first confirmed date and preserve distinct true/faux history', () => {
  const room = fixture(), later = structuredClone(room.rounds[0]);
  later.confirmedAt = '2026-10-13T12:00:00.000Z'; later.number = 2;
  room.rounds.unshift(later);
  assert.deepEqual(gameplayAchievements(room), [TRUE]);
  const copied = structuredClone(later); copied.number = 3; copied.picks.p1 = 7; room.rounds.push(copied);
  assert.deepEqual(gameplayAchievements(room), [TRUE, { ...FAUX, earnedAt: later.confirmedAt }]);
});

test('legacy shared skillTrace supports detection without counting another player’s entries', () => {
  const room = fixture(), round = room.rounds[0];
  round.skillTrace = round.results[0].trace; delete round.results[0].trace;
  round.skillTrace.push({ ...round.skillTrace[3], playerId: 'p2', sourceId: 'p2' });
  assert.deepEqual(gameplayAchievements(room), [TRUE]);
  round.skillTrace = round.skillTrace.filter(entry => entry.playerId !== 'p1' || !entry.label.includes('五德·仁'));
  assert.deepEqual(gameplayAchievements(room), []);
});

test('canonical scoring output detects the complete native Five Virtues game', () => {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: i ? `玩家${i}#1234` : TRUE.name, number: i + 1 }));
  const room = { players, roundNumber: 2, rounds: [], phase: 'postgame', workflowVersion: 2,
    current: { picks: Object.fromEntries(players.map((player, i) => [player.id, i ? 2 : 24])),
      rankings: players.map(player => player.id), skills: [], battleReports: [], adjustments: {},
      eliminationRounds: Object.fromEntries(players.slice(1).map(player => [player.id, player.id === 'p8' ? 10 : 20])),
      combatEvents: [{ id: 'first-kill', killerId: 'p1', victimId: 'p8', gameRound: 10, lethal: true }],
    } };
  activatePassiveSkills(room);
  const skill = room.current.skills.find(request => request.playerId === 'p1');
  for (const raw of [{ metric: 'courage', gameRound: 10, opponentId: 'p8', selfHealth: 10, opponentHealth: 20, damage: 10 },
    { metric: 'armored_win', gameRound: 20, armor: 3 }]) {
    room.current.battleReports.push({ id: raw.metric, ...validateSkillBattleReport(room, skill, raw), status: 'approved' });
  }
  const { results, trace } = calcSettlement(room);
  assert.equal(results[0].skillScore, 5);
  room.rounds.push({ number: 2, confirmedAt: stamp, picks: structuredClone(room.current.picks), results, skillTrace: trace });
  assert.deepEqual(gameplayAchievements(room), [TRUE]);
});

const DUCK = { id: 'unlucky_mandarin_ducks', title: '苦命鸳鸯', earnedAt: stamp };
const duckAwards = () => ['选手7#1234', '选手8#1234'].map(name => ({ ...DUCK, name }));
function duckFixture({ copied = false, god = false, reflected = false, immune = false, ranks } = {}) {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}#1234`, number: i + 1 }));
  const room = { players, roundNumber: 2, workflowVersion: 2, phase: 'pregame', rounds: [],
    current: { picks: Object.fromEntries(players.map(p => [p.id, 20])),
      rankings: ranks ?? players.map(p => p.id), skills: [], combatEvents: [], adjustments: {},
      eliminationRounds: { p2: 20, p3: 19, p4: 18, p5: 17, p6: 16, p7: 15, p8: 14 } } };
  const use = (playerId, payload, metadata = {}) => {
    const draft = { id: `skill-${room.current.skills.length}`, playerId, payload, ...metadata };
    const skill = { ...draft, ...validateSkillRequest(room, draft), status: 'approved' };
    room.current.skills.push(skill); applySkill(room, skill);
  };
  if (god) {
    room.god = { id: 'god-seat', name: '历史裁判#1234' };
    room.current.god = { borrowedRoleId: copied ? 7 : 19, boundPlayerId: 'p7', effectStartRound: 1 };
    const metadata = { actorType: 'god', ownerId: room.god.id, roleId: copied ? 7 : 19 };
    if (copied) { room.current.picks.p1 = 19; use('p7', { mode: 'copy', targetId: 'p1' }, metadata); }
    use('p7', { ...(copied ? { mode: 'use' } : {}), targetId: 'p8' }, metadata);
  } else {
    room.current.picks.p7 = copied ? 7 : 19;
    if (copied) {
      room.current.picks.p1 = 19;
      use('p7', { mode: 'copy', targetId: 'p1' });
    }
    use('p7', { ...(copied ? { mode: 'use' } : {}), targetId: 'p8' });
  }
  if (reflected) { room.current.picks.p2 = 12; use('p2', { targetId: 'p8' }); }
  if (immune) { room.current.picks.p8 = 11; use('p8', {}); }
  const { results, trace } = calcSettlement(room);
  room.rounds.push({ number: 2, confirmedAt: stamp, picks: structuredClone(room.current.picks), results, skillTrace: trace,
    ...(god ? { god: structuredClone(room.current.god), godResult: { playerId: room.god.id, borrowedRoleId: room.current.god.borrowedRoleId, boundPlayerId: 'p7', judgeName: room.god.name } } : {}) });
  return room;
}

test('苦命鸳鸯 is a public achievement and canonical native and copied skills award both bound players', () => {
  assert.equal(GAMEPLAY_ACHIEVEMENTS.unlucky_mandarin_ducks.description, '与绑定对象分列第 7、8 名，触发苦命鸳鸯。每次触发时，鸳鸯二人各自 +1 分。');
  for (const copied of [false, true]) {
    const room = duckFixture({ copied }), before = structuredClone(room);
    assert.deepEqual(gameplayAchievements(room), duckAwards());
    assert.deepEqual(room, before);
  }
});

test('God borrowing 鸳鸯 awards both bound players and the archived skill owner, never the later judge', () => {
  for (const copied of [false, true]) {
    const room = duckFixture({ god: true, copied });
    room.god.name = '后来裁判#2345'; room.judgeName = room.god.name;
    assert.deepEqual(gameplayAchievements(room), [...duckAwards(), { ...DUCK, name: '历史裁判#1234' }]);
    delete room.rounds[0].godResult.judgeName;
    assert.deepEqual(gameplayAchievements(room), duckAwards(), 'unknown historical owner must not fall back to the current judge');
  }
});

test('reflection and immunity modify the 苦命鸳鸯 points but preserve the triggered achievement', () => {
  for (const fields of [{ reflected: true }, { god: true, immune: true }]) {
    const room = duckFixture(fields);
    const entry = room.rounds[0].results.find(r => r.playerId === 'p8').trace.find(e => e.label.includes('苦命鸳鸯'));
    assert.equal(entry.delta, fields.reflected ? -1 : 0);
    assert.deepEqual(gameplayAchievements(room).filter(a => a.name.startsWith('选手')), duckAwards());
  }
});

test('averaging alone, mismatched ranks, unrelated roles and unconfirmed/demo/tutorial games do not award 苦命鸳鸯', () => {
  const otherRanks = ['p1', 'p2', 'p3', 'p4', 'p5', 'p7', 'p6', 'p8'];
  assert.deepEqual(gameplayAchievements(duckFixture({ ranks: otherRanks })), []);
  const onlyAverage = duckFixture();
  for (const result of onlyAverage.rounds[0].results) result.trace = result.trace.filter(e => !e.label.includes('苦命鸳鸯'));
  onlyAverage.rounds[0].skillTrace = onlyAverage.rounds[0].skillTrace.filter(e => !e.label.includes('苦命鸳鸯'));
  assert.deepEqual(gameplayAchievements(onlyAverage), []);
  for (const roleId of [7, 20]) {
    const room = duckFixture();
    for (const entry of room.rounds[0].skillTrace) entry.roleId = roleId;
    for (const result of room.rounds[0].results) for (const entry of result.trace) entry.roleId = roleId;
    assert.deepEqual(gameplayAchievements(room), []);
  }
  const badRanks = duckFixture(); badRanks.rounds[0].results.find(r => r.playerId === 'p7').rank = 6;
  assert.deepEqual(gameplayAchievements(badRanks), []);
  const pending = duckFixture(); pending.current.results = pending.rounds[0].results; pending.rounds[0].confirmedAt = null;
  assert.deepEqual(gameplayAchievements(pending), []);
  assert.deepEqual(gameplayAchievements({ ...duckFixture(), demo: true }), []);
  assert.deepEqual(gameplayAchievements({ ...duckFixture(), tutorial: true }), []);
});

test('legacy shared traces and repeated historical 苦命鸳鸯 awards retain the earliest confirmed date', () => {
  const room = duckFixture();
  for (const result of room.rounds[0].results) delete result.trace;
  const later = structuredClone(room.rounds[0]); later.number = 3; later.confirmedAt = '2026-10-13T12:00:00.000Z';
  room.rounds.unshift(later);
  assert.deepEqual(gameplayAchievements(room), duckAwards());
  assert.deepEqual(gameplayAchievements(room), duckAwards(), 'repeated backfill remains deterministic');
});

test('a player name containing 苦命鸳鸯 cannot turn an averaging trace into a triggered award', () => {
  const room = duckFixture();
  for (const result of room.rounds[0].results) result.trace = result.trace.filter(entry => !entry.label.includes('苦命鸳鸯：'));
  room.rounds[0].skillTrace = room.rounds[0].skillTrace.filter(entry => !entry.label.includes('苦命鸳鸯：'));
  for (const result of room.rounds[0].results) for (const entry of result.trace) {
    entry.label = '鸳鸯·连锁：与 苦命鸳鸯#6100 平分最终得分';
  }
  assert.deepEqual(gameplayAchievements(room), []);
});

const FLYING = { id:'flying_together_mandarin_ducks', title:'比翼双飞', earnedAt:stamp };
const flyingAwards = () => duckAwards().map(({ name }) => ({ ...FLYING, name }));
const firstTwoRanks = ['p7', 'p8', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6'];
function flyingFixture(options = {}) { return duckFixture({ ranks:firstTwoRanks, ...options }); }
function resettleArchived(room) {
  const { results, trace } = calcSettlement(room);
  Object.assign(room.rounds[0], { results, skillTrace:trace });
  return room;
}

test('比翼双飞 canonical first/second linked native and copied ducks earn both partners without extra scoring', () => {
  assert.equal(GAMEPLAY_ACHIEVEMENTS.flying_together_mandarin_ducks.title, '比翼双飞');
  for (const copied of [false, true]) for (const reversed of [false, true]) {
    const ranks = [...firstTwoRanks];
    if (reversed) [ranks[0], ranks[1]] = [ranks[1], ranks[0]];
    const room = flyingFixture({ copied, ranks }), before = structuredClone(room);
    assert.deepEqual(gameplayAchievements(room), flyingAwards());
    assert.deepEqual(room, before, 'achievement detection never changes settlement points');
    for (const playerId of ['p7', 'p8']) {
      const result = room.rounds[0].results.find(item => item.playerId === playerId);
      assert.equal(result.finalScore, 8);
      assert.equal(result.trace.length, 1, 'only original averaging is scored');
      assert.equal(result.trace.some(entry => entry.label.includes('比翼双飞')), false);
    }
  }
});

test('God direct or parrot-copy duck 比翼双飞 belongs to both players and the archived judge', () => {
  for (const copied of [false, true]) {
    const room = flyingFixture({ god:true, copied });
    room.god.name = '后来裁判#2345'; room.judgeName = room.god.name;
    assert.deepEqual(gameplayAchievements(room), [...flyingAwards(), { ...FLYING, name:'历史裁判#1234' }]);
    delete room.rounds[0].godResult.judgeName;
    assert.deepEqual(gameplayAchievements(room), flyingAwards());
  }
});

test('zero-point averaging and averaging under reflection still count as actual 比翼双飞 bindings', () => {
  const zero = flyingFixture(); zero.baseScores = [8, 8, 6, 5, 4, 3, 2, 1]; resettleArchived(zero);
  assert.ok(zero.rounds[0].skillTrace.every(entry => entry.delta === 0));
  assert.deepEqual(gameplayAchievements(zero), flyingAwards());
  const reflected = flyingFixture({ reflected:true });
  const averaging = reflected.rounds[0].results.find(result => result.playerId === 'p8').trace.find(entry => entry.roleId === 19);
  assert.equal(averaging.delta, 1);
  assert.equal(averaging.reflected, undefined, 'the final average is applied after reflection');
  assert.deepEqual(gameplayAchievements(reflected), flyingAwards());
});

test('unbound, rejected, ineffective and wrong-ranked ducks cannot earn 比翼双飞 from current picks', () => {
  for (const modify of [
    room => { room.current.skills = []; },
    room => { room.current.skills.forEach(skill => { skill.status = 'rejected'; }); },
    room => { room.current.skills.forEach(skill => { skill.effectStatus = 'ineffective'; skill.ineffectiveReason = '本局未生效'; }); },
    room => { room.current.skills.forEach(skill => { skill.awaitingBinding = true; }); },
  ]) {
    const room = flyingFixture(); modify(room); resettleArchived(room);
    assert.deepEqual(gameplayAchievements(room), []);
  }
  const beforeGodWindow = flyingFixture({ god:true });
  beforeGodWindow.roundNumber = 1;
  beforeGodWindow.current.god.effectStartRound = 30; resettleArchived(beforeGodWindow);
  assert.deepEqual(gameplayAchievements(beforeGodWindow), []);
  assert.deepEqual(gameplayAchievements(flyingFixture({ ranks:['p7','p1','p8','p2','p3','p4','p5','p6'] })), []);
  const pending = flyingFixture(); pending.current.results = pending.rounds[0].results; delete pending.rounds[0].confirmedAt;
  assert.deepEqual(gameplayAchievements(pending), []);
  assert.deepEqual(gameplayAchievements({ ...flyingFixture(), demo:true }), []);
  assert.deepEqual(gameplayAchievements({ ...flyingFixture(), tutorial:true }), []);
});

test('比翼双飞 requires both sides of one real averaging request rather than stale labels or mismatched requests', () => {
  for (const modify of [
    entry => { entry.label = '鸳鸯·连锁：与 比翼双飞#1234 的同一绑定已平分最终得分，不重复平均'; },
    entry => { entry.roleId = 4; },
    entry => { if (entry.playerId === 'p8') entry.requestId = 'other-request'; },
    entry => { if (entry.playerId === 'p8') entry.actorType = 'god'; },
    entry => { if (entry.playerId === 'p8') entry.sourceId = 'p8'; },
  ]) {
    const room = flyingFixture();
    for (const result of room.rounds[0].results) for (const entry of result.trace) modify(entry);
    for (const entry of room.rounds[0].skillTrace) modify(entry);
    assert.deepEqual(gameplayAchievements(room), []);
  }
});

test('比翼双飞 legacy shared trace, earliest-date deduplication and separate 苦命鸳鸯 awards remain compatible', () => {
  const room = flyingFixture();
  for (const result of room.rounds[0].results) delete result.trace;
  const later = structuredClone(room.rounds[0]); later.number = 3; later.confirmedAt = '2026-10-13T12:00:00.000Z';
  room.rounds.unshift(later);
  assert.deepEqual(gameplayAchievements(room), flyingAwards());
  const unlucky = duckFixture().rounds[0]; unlucky.number = 4; unlucky.confirmedAt = '2026-10-14T12:00:00.000Z'; room.rounds.push(unlucky);
  assert.deepEqual(gameplayAchievements(room), [...flyingAwards(), ...duckAwards().map(item => ({ ...item, earnedAt:unlucky.confirmedAt }))]);
});
