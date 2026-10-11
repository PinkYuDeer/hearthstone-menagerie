import { GOD_ROLE_ID } from '../../lib/skills.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSkillRequest, applySkill, calcSettlement, validateSkillBattleReport, skillStageFor, skillNotices } from '../../lib/skills.mjs';

function room(picks = {}, { godRole, roundNumber = 2 } = {}) {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}`, number: i + 1 }));
  return { players, roundNumber, rounds: [], phase: 'pregame', workflowVersion: 2,
    ...(godRole ? { god: { id: 'god', name: '裁判', roleId: GOD_ROLE_ID } } : {}),
    current: { picks: Object.fromEntries(players.map(p => [p.id, picks[p.id] ?? 2])),
      rankings: players.map(p => p.id), skills: [], combatEvents: [], battleReports: [], adjustments: {},
      eliminationRounds: Object.fromEntries(players.slice(1).map(p => [p.id, 15])),
      ...(godRole ? { god: { borrowedRoleId: godRole, boundPlayerId: 'p8', effectStartRound: roundNumber === 1 ? 9 : 1, alivePlayerIds: players.map(p => p.id) } } : {}) } };
}
function declare(r, playerId, payload, kind, god = false) {
  const input = { playerId, payload, ...(kind ? { kind } : {}), ...(god ? { actorType: 'god', ownerId: r.god.id, roleId: r.current.god.borrowedRoleId } : {}) };
  const s = { id: `s${r.current.skills.length}`, ...input, ...validateSkillRequest(r, input), status: 'approved' };
  r.current.skills.push(s); applySkill(r, s); return s;
}
function report(r, s, fields, status = 'approved') {
  const b = { id: `b${r.current.battleReports.length}`, ...validateSkillBattleReport(r, s, fields), status };
  r.current.battleReports.push(b); return b;
}
const scores = r => Object.fromEntries(calcSettlement(r).results.map(x => [x.playerId, x]));

test('birds declare before play, enforce three distinct positive rounds and a valid tribe, and keep only their choices', () => {
  const r = room({ p1: 22, p2: 23 });
  for (const gameRounds of [[0, 2, 5], [-1, 2, 5], [1, 1, 5], [1, 2], [1, 2, 101], [1, 2, 5.5]]) {
    assert.throws(() => validateSkillRequest(r, { playerId: 'p1', payload: { gameRounds, tribe: '龙' } }));
  }
  assert.throws(() => validateSkillRequest(r, { playerId: 'p1', payload: { gameRounds: [6, 8, 9], tribe: '随意种族' } }), /种族/);
  assert.throws(() => validateSkillRequest(r, { playerId: 'p2', payload: { gameRound: 5 } }), /分界回合/);
  const peacock = declare(r, 'p1', { gameRounds: ['5', '1', '2'], tribe: '中立', selfCount: 99 });
  const owl = declare(r, 'p2', { gameRound: '8', outcome: 'win' });
  assert.deepEqual(peacock.payload, { gameRounds: [1, 2, 5], tribes: ['中立'] });
  assert.doesNotMatch(peacock.summary, /第 5 回合以后|第 6 回合起|至少第 6/);
  assert.deepEqual(owl.payload, { gameRound: 8 });
  assert.match(owl.summary, /黄昏/);
  assert.equal(skillStageFor(r, peacock), 'pre'); assert.equal(skillStageFor(r, owl), 'pre');
  assert.deepEqual(skillNotices(r), [], 'score-only declarations do not notify targets or require game execution');
});

test('peacock accepts one or two distinct current tribes and rejects missing, repeated or excessive choices', () => {
  const r = room({ p1: 22 });
  for (const tribes of [undefined, [], ['龙', '龙'], ['龙', '中立', '畸变怪'], ['纳迦'], ['娜迦'], ['无效种族'], '龙']) {
    assert.throws(() => validateSkillRequest(r, { playerId: 'p1', payload: { gameRounds: [1, 2, 5], tribes } }), /种族/);
  }
  for (const tribes of [['畸变怪'], ['龙', '中立']]) {
    const normalized = validateSkillRequest(r, { playerId: 'p1', payload: { gameRounds: [1, 2, 5], tribes } });
    assert.deepEqual(normalized.payload, { gameRounds: [1, 2, 5], tribes });
    assert.match(normalized.summary, new RegExp(tribes.join('、')));
  }
});

test('legacy single-tribe declarations normalize to the current tribe list', () => {
  const r = room({ p1: 22 });
  for (const tribe of ['纳迦', '娜迦']) {
    const normalized = validateSkillRequest(r, { playerId: 'p1', payload: { gameRounds: [1, 2, 5], tribe } });
    assert.deepEqual(normalized.payload.tribes, ['畸变怪']);
    assert.doesNotMatch(normalized.summary, /纳迦|娜迦/);
  }
});

for (const tribes of [['龙'], ['龙', '畸变怪']]) for (const [selfCount, opponentCount, deltas] of [[2, 2, [1, 1]], [2, 1, [0, -1]], [0, 2, [-1, 0]], [1, 0, [-1, -1]]]) {
  test(`peacock ${tribes.join('/')} counts ${selfCount}/${opponentCount}: each side scores according to its combined formation`, () => {
    const r = room({ p1: 22 }); const s = declare(r, 'p1', { gameRounds: [1, 2, 5], tribes });
    const b = report(r, s, { gameRound: 1, opponentId: 'p2', selfCount, opponentCount });
    const result = scores(r);
    assert.deepEqual([result.p1.skillScore, result.p2.skillScore], deltas);
    assert.ok(result.p1.trace.every(x => x.battleReportId === b.id && x.effectRound === 1));
    assert.ok(result.p1.trace.every(x => x.label.includes(tribes.join('、'))));
    assert.equal(r.current.combatEvents.length, 0, 'an ordinary combat is not a lethal event');
  });
}

test('only approved valid reports score; pending/rejected/withdrawn rows and unrelated skills never add points', () => {
  const r = room({ p1: 22 }); const s = declare(r, 'p1', { gameRounds: [6, 8, 10], tribe: '野兽' });
  report(r, s, { gameRound: 6, opponentId: 'p2', selfCount: 2, opponentCount: 2 }, 'pending');
  report(r, s, { gameRound: 8, opponentId: 'p3', selfCount: 2, opponentCount: 2 }, 'rejected');
  report(r, s, { gameRound: 10, opponentId: 'p4', selfCount: 0, opponentCount: 0 }, 'withdrawn');
  r.current.battleReports.push({ id: 'foreign', status: 'approved', skillRequestId: 'foreign' });
  assert.equal(scores(r).p1.skillScore, 0);
  assert.throws(() => validateSkillBattleReport(r, s, { gameRound: 7, opponentId: 'p2', selfCount: 2, opponentCount: 2 }), /声明/);
  assert.throws(() => validateSkillBattleReport(r, s, { gameRound: 6, opponentId: 'p1', selfCount: 2, opponentCount: 2 }), /本人/);
  assert.throws(() => validateSkillBattleReport(r, s, { gameRound: 6, opponentId: 'p2', selfCount: -1, opponentCount: 2 }), /随从数/);
  r.current.battleReports[0].status = 'approved';
  assert.equal(scores(r).p1.skillScore, 1);
  r.current.battleReports.push({ ...r.current.battleReports[0], id: 'duplicate' });
  assert.throws(() => calcSettlement(r), /一条已确认/);
});

test('persisted legacy single-tribe facts still settle with the current name and original counts', () => {
  const r = room({ p1: 22 }); const s = declare(r, 'p1', { gameRounds: [1, 2, 5], tribe: '龙' });
  s.payload = { gameRounds: [1, 2, 5], tribe: '纳迦' };
  report(r, s, { gameRound: 1, opponentId: 'p2', selfCount: 2, opponentCount: 2 });
  const result = scores(r);
  assert.deepEqual([result.p1.skillScore, result.p2.skillScore], [1, 1]);
  assert.match(result.p1.trace[0].label, /畸变怪随从合计/);
  assert.doesNotMatch(result.p1.trace[0].label, /纳迦|娜迦|undefined/);
});

for (const [gameRound, outcome, expected] of [[7, 'loss', -0.5], [7, 'win', 0], [7, 'tie', 0], [9, 'win', 0.5], [9, 'loss', 0], [9, 'tie', 0]]) {
  test(`owl at round ${gameRound} ${outcome}: day/night trigger ${expected}`, () => {
    const r = room({ p1: 23 }); const s = declare(r, 'p1', { gameRound: 8 });
    report(r, s, { gameRound, outcome, opponentId: 'p2' });
    assert.deepEqual([scores(r).p1.skillScore, scores(r).p2.skillScore], [expected, expected]);
    assert.throws(() => validateSkillBattleReport(r, s, { gameRound: 8, outcome, opponentId: 'p2' }), /黄昏/);
    // Persisted twilight facts are harmless audit, even if old imports contain one.
    r.current.battleReports.push({ id: 'twilight', status: 'approved', skillRequestId: s.id, gameRound: 8, opponentId: 'p3', outcome: 'win' });
    assert.equal(scores(r).p3.skillScore, 0);
  });
}

test('owl with only non-scoring battle reports leaves no skill trace', () => {
  const r = room({ p1: 23 }); const s = declare(r, 'p1', { gameRound: 8 });
  report(r, s, { gameRound: 7, opponentId: 'p2', outcome: 'win' });
  report(r, s, { gameRound: 9, opponentId: 'p3', outcome: 'loss' });
  const result = scores(r);
  assert.equal(result.p1.skillScore, 0);
  assert.equal(result.p2.skillScore, 0);
  assert.equal(result.p3.skillScore, 0);
  assert.equal(result.p1.trace.some(entry => entry.roleId === 23), false);
  assert.equal(result.p2.trace.some(entry => entry.roleId === 23), false);
  assert.equal(result.p3.trace.some(entry => entry.roleId === 23), false);
});

test('parrot uses its own subject and separate declaration for either bird', () => {
  for (const role of [22, 23]) {
    const r = room({ p1: role, p2: 7 }); declare(r, 'p2', { targetId: 'p1' }, 'copy');
    const s = declare(r, 'p2', role === 22 ? { gameRounds: [1, 2, 5], tribe: '龙' } : { gameRound: 8 }, 'use');
    report(r, s, role === 22 ? { gameRound: 1, opponentId: 'p3', selfCount: 2, opponentCount: 2 } : { gameRound: 10, opponentId: 'p3', outcome: 'win' });
    assert.equal(scores(r).p1.skillScore, 0);
    assert.equal(scores(r).p2.skillScore, role === 22 ? 1 : 0.5);
    assert.equal(scores(r).p3.skillScore, role === 22 ? 1 : 0.5);
  }
});

test('God bird effects start at round nine in game one and follow their full windows in later games', () => {
  for (const role of [22, 23]) for (const roundNumber of [1, 2]) {
    const r = room({}, { godRole: role, roundNumber });
    const s = declare(r, 'p8', role === 22 ? { gameRounds: [1, 9, 10], tribe: '中立' } : { gameRound: 8 }, 'use', true);
    report(r, s, role === 22 ? { gameRound: 1, opponentId: 'p2', selfCount: 2, opponentCount: 2 } : { gameRound: 6, opponentId: 'p2', outcome: 'loss' });
    report(r, s, role === 22 ? { gameRound: 9, opponentId: 'p3', selfCount: 2, opponentCount: 2 } : { gameRound: 9, opponentId: 'p3', outcome: 'win' });
    assert.equal(scores(r).p8.skillScore, role === 22 ? roundNumber === 1 ? 1 : 2 : roundNumber === 1 ? 0.5 : 0);
    assert.equal(scores(r).p2.skillScore, roundNumber === 1 ? 0 : role === 22 ? 1 : -0.5);
  }
});

test('bear blocks its own signed bird score while the other combatant still scores independently', () => {
  for (const role of [22, 23]) {
    const r = room({ p1: role, p2: 11 }); declare(r, 'p2', {});
    const s = declare(r, 'p1', role === 22 ? { gameRounds: [6, 8, 10], tribe: '龙' } : { gameRound: 8 });
    report(r, s, role === 22 ? { gameRound: 10, opponentId: 'p2', selfCount: 2, opponentCount: 2 } : { gameRound: 10, opponentId: 'p2', outcome: 'win' });
    assert.equal(scores(r).p1.skillScore, role === 22 ? 1 : 0.5);
    assert.equal(scores(r).p2.skillScore, 0); assert.equal(scores(r).p2.trace[0].immune, true);
  }
});

test('God peacock with three early rounds stays declared but ineffective without requiring unrelated elimination timing', () => {
  const r = room({}, { godRole: 22, roundNumber: 1 });
  const s = declare(r, 'p8', { gameRounds: [1, 2, 5], tribe: '龙' }, 'use', true);
  assert.equal(s.effectStatus, 'ineffective');
  r.current.eliminationRounds = {};
  assert.equal(scores(r).p8.skillScore, 0);
  assert.match(scores(r).p8.trace[0].label, /早于第 9 回合/);
});

test('reflection handles owl quarter-point shares and peacock repeated effects without changing base or adjustments', () => {
  for (const role of [22, 23]) {
    const r = room({ p1: role, p2: 12, p3: 7 });
    declare(r, 'p2', { targetId: 'p1' }); declare(r, 'p3', { targetId: 'p2' }, 'copy');
    const copied = declare(r, 'p3', { targetId: 'p1' }, 'use');
    const s = declare(r, 'p1', role === 22 ? { gameRounds: [6, 9, 10], tribe: '机械' } : { gameRound: 8 });
    const b = report(r, s, role === 22 ? { gameRound: 10, opponentId: 'p4', selfCount: 2, opponentCount: 2 } : { gameRound: 10, opponentId: 'p4', outcome: 'win' });
    r.current.adjustments.p1 = 2;
    const score = scores(r); const unit = role === 22 ? 1 : 0.5;
    assert.equal(score.p1.skillScore, unit, 'even reflection restores the original');
    assert.equal(score.p2.skillScore, -unit / 2); assert.equal(score.p3.skillScore, unit / 2);
    assert.equal(score.p1.baseScore, 9); assert.equal(score.p1.adjustment, 2);
    assert.equal(score.p3.trace.find(x => x.requestId === copied.id).battleReportId, b.id);
  }
});
