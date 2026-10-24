import test from 'node:test';
import assert from 'node:assert/strict';
import { applySkill, assertSkillPhase, bindGodDeclarations, calcSettlement, skillNotices, skillUseLimit, validateSkillRequest } from '../../lib/skills.mjs';
import { TournamentEngine } from '../../lib/tournament.mjs';

function room(picks = {}, roundNumber = 2) {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}`, number: i + 1 }));
  return { workflowVersion: 2, phase: 'pregame', roundNumber, rounds: [], players, baseScores: [9, 7, 6, 5, 4, 3, 2, 1], current: { picks: Object.fromEntries(players.map((player, i) => [player.id, picks[player.id] ?? i + 1])), rankings: players.map(player => player.id), skills: [], combatEvents: [], adjustments: {}, eliminationRounds: { p2: 20, p3: 19, p4: 18, p5: 17, p6: 16, p7: 15, p8: 14 } } };
}
function request(state, playerId, payload = {}, metadata = {}) {
  const draft = { id: `request-${state.current.skills.length}`, playerId, payload, ...metadata };
  const skill = { ...draft, ...validateSkillRequest(state, draft), status: 'pending' };
  assertSkillPhase(state, skill);
  state.current.skills.push(skill);
  return skill;
}
function approve(state, skill, supplement) {
  if (supplement) Object.assign(skill.payload, supplement);
  skill.status = 'approved'; applySkill(state, skill); return skill;
}
function use(state, playerId, payload = {}, metadata = {}, supplement) { return approve(state, request(state, playerId, payload, metadata), supplement); }
const scores = state => Object.fromEntries(calcSettlement(state).results.map(result => [result.playerId, result]));

function setup(roleId, mode, roundNumber = 2) {
  const god = mode.startsWith('god');
  const copied = mode.endsWith('parrot');
  const subject = god ? 'p4' : 'p1';
  const role = copied ? 7 : roleId;
  const state = room({ [subject]: god ? 2 : role, p2: copied ? roleId : 2 }, roundNumber);
  const metadata = god ? { actorType: 'god', ownerId: 'god-seat', roleId: role } : {};
  if (god) {
    for (const player of state.players) if (state.current.picks[player.id] === role) state.current.picks[player.id] = 20;
    state.god = { id: 'god-seat', name: '上帝' };
    state.current.god = { borrowedRoleId: role, boundPlayerId: subject, effectStartRound: roundNumber === 1 ? 9 : 1 };
  }
  if (copied) use(state, subject, { mode: 'copy', targetId: 'p2' }, metadata);
  return { state, subject, metadata, copied };
}

test('苦命鸳鸯 shares final scores including judge adjustments and retains each one-point bonus', () => {
  for (const rankings of [undefined, ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p8', 'p7']]) {
    const state = room({ p7: 19 });
    if (rankings) state.current.rankings = rankings;
    use(state, 'p7', { targetId: 'p8' });
    state.current.adjustments.p7 = 0.5;
    const result = scores(state);
    assert.equal(result.p7.finalScore, 2.75);
    assert.equal(result.p8.finalScore, 2.75);
    for (const id of ['p7', 'p8']) {
      assert.equal(result[id].trace.filter(entry => entry.label.includes('苦命鸳鸯')).length, 1);
      assert.equal(result[id].trace.find(entry => entry.label.includes('苦命鸳鸯')).delta, 1);
    }
  }
  for (const rankings of [['p1', 'p2', 'p3', 'p4', 'p5', 'p7', 'p6', 'p8'], ['p1', 'p2', 'p3', 'p4', 'p5', 'p7', 'p8', 'p6']]) {
    const state = room({ p7: 19 });
    state.current.rankings = rankings;
    use(state, 'p7', { targetId: 'p8' });
    assert.equal(calcSettlement(state).trace.some(entry => entry.label.includes('苦命鸳鸯')), false);
  }
});

test('reciprocal copied duck gives the same pair one average and one 苦命鸳鸯 bonus independent of approval order', () => {
  const state = room({ p7: 19, p8: 7 });
  use(state, 'p7', { targetId: 'p8' });
  use(state, 'p8', { mode: 'copy', targetId: 'p7' });
  use(state, 'p8', { mode: 'use', targetId: 'p7' });
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = scores(state);
    assert.equal(result.p7.finalScore, 2.5);
    assert.equal(result.p8.finalScore, 2.5);
    assert.equal(calcSettlement(state).trace.filter(entry => entry.label.includes('苦命鸳鸯')).length, 2);
    state.current.skills.reverse();
  }
});

test('God duck 苦命鸳鸯 works after late binding, but both bonus and averaging stop before its first-game effect window', () => {
  const state = room({ p8: 1 }, 1);
  state.god = { id: 'god-seat' };
  state.current.god = { borrowedRoleId: 19, boundPlayerId: null, effectStartRound: 9 };
  const metadata = { actorType: 'god', ownerId: state.god.id, roleId: 19 };
  use(state, null, { targetId: 'p8' }, metadata);
  state.phase = 'playing'; state.current.god.boundPlayerId = 'p7'; bindGodDeclarations(state);
  assert.equal(scores(state).p7.finalScore, 2.5);
  assert.equal(scores(state).p8.finalScore, 2.5);
  state.phase = 'pregame'; state.current.picks.p8 = 11; use(state, 'p8');
  assert.equal(scores(state).p7.finalScore, 2, 'the average includes the partner’s immunity-blocked bonus');
  assert.equal(scores(state).p8.finalScore, 1, 'bear blocks both averaging and achievement bonus');
  assert.deepEqual(scores(state).p8.trace.map(entry => entry.attemptedDelta), [1, 1]);
  state.current.eliminationRounds.p2 = 8;
  assert.equal(scores(state).p7.finalScore, 2);
  assert.equal(scores(state).p8.finalScore, 1);
});

for (const roleId of [8, 9]) for (const mode of ['native', 'parrot', 'god', 'god-parrot']) test(`${mode} role ${roleId} has two use allowances, rejected uses refund, ineffective approvals consume, and copy remains once`, () => {
  const { state, subject, metadata, copied } = setup(roleId, mode);
  state.phase = 'playing';
  const input = round => ({ ...(copied ? { mode: 'use' } : {}), effectiveRound: round, targetId: 'p3' });
  const first = request(state, subject, input(8), metadata);
  assert.equal(skillUseLimit(state, first), 2);
  approve(state, first, roleId === 9 ? { canUpgrade: false } : {});
  const notice = skillNotices(state).find(item => item.requestId === first.id);
  assert.equal(notice.consumed, true);
  if (roleId === 9) assert.equal(notice.ineffective, true);
  const rejected = request(state, subject, input(9), metadata);
  assert.throws(() => validateSkillRequest(state, { playerId: subject, payload: input(10), ...metadata }), /两次/);
  rejected.status = 'rejected';
  const second = request(state, subject, input(10), metadata);
  approve(state, second, roleId === 9 ? { canUpgrade: true } : {});
  assert.notEqual(first.id, second.id);
  assert.equal(skillNotices(state).filter(item => [first.id, second.id].includes(item.requestId)).length, 2);
  assert.throws(() => validateSkillRequest(state, { playerId: subject, payload: input(9), ...metadata }), /两次/);
  if (copied) {
    assert.equal(skillUseLimit(state, { playerId: subject, roleId: 7, kind: 'copy', payload: { mode: 'copy', targetId: 'p2' }, ...metadata }), 1);
    assert.throws(() => validateSkillRequest(state, { playerId: subject, payload: { mode: 'copy', targetId: 'p2' }, ...metadata }), /复制一次/);
  }
});

test('native and God copied cat each keep two independent allowances on the same real player', () => {
  const state = room({ p4: 8, p7: 20 });
  state.god = { id: 'god-seat' };
  state.current.god = { borrowedRoleId: 7, boundPlayerId: 'p4', effectStartRound: 1 };
  const metadata = { actorType: 'god', ownerId: state.god.id, roleId: 7 };
  use(state, 'p4', { mode: 'copy', targetId: 'p4' }, metadata);
  state.phase = 'playing';
  for (const round of [9, 10]) {
    use(state, 'p4', { effectiveRound: round, targetId: 'p2' });
    use(state, 'p4', { mode: 'use', effectiveRound: round, targetId: 'p3' }, metadata);
  }
  assert.equal(skillNotices(state).length, 4);
  assert.throws(() => validateSkillRequest(state, { playerId: 'p4', payload: { effectiveRound: 8, targetId: 'p2' } }), /两次/);
  assert.throws(() => validateSkillRequest(state, { playerId: 'p4', payload: { mode: 'use', effectiveRound: 8, targetId: 'p2' }, ...metadata }), /两次/);
});

test('God first-game cat/rabbit two-use quotas preserve round nine start and battle announcement restrictions', () => {
  for (const roleId of [8, 9]) {
    const { state, subject, metadata } = setup(roleId, 'god', 1);
    state.phase = 'playing';
    assert.throws(() => request(state, subject, { effectiveRound: 8, targetId: 'p2' }, metadata), /不能早于/);
    for (const round of [9, 10]) use(state, subject, { effectiveRound: round, targetId: 'p2' }, metadata, roleId === 9 ? { canUpgrade: true } : {});
  }
});

for (const mode of ['native', 'parrot', 'god', 'god-parrot']) test(`${mode} spider gives other killer −2 or its actual subject +1, ignores nonlethal damage, and never sends death notices`, () => {
  const { state, subject, metadata, copied } = setup(18, mode);
  use(state, subject, { targetId: 'p8', ...(copied ? { mode: 'use' } : {}) }, metadata);
  state.current.combatEvents = [{ id: 'hit', killerId: 'p3', victimId: 'p8', gameRound: 10, damage: 20, lethal: false }];
  assert.ok(Object.values(scores(state)).every(result => result.skillScore === 0));
  state.current.combatEvents.push({ id: 'kill', killerId: 'p3', victimId: 'p8', gameRound: 11, lethal: true });
  assert.equal(scores(state).p3.skillScore, -2);
  assert.equal(scores(state)[subject].skillScore, 0);
  assert.equal(skillNotices(state).some(notice => notice.roleId === 18), false);
  state.current.combatEvents = [{ id: 'self-kill', killerId: subject, victimId: 'p8', gameRound: 11, lethal: true }];
  assert.equal(scores(state)[subject].skillScore, 1);
  assert.equal(calcSettlement(state).trace.some(entry => entry.delta === -2), false);
  assert.match(scores(state)[subject].note, /自己击杀.*额外 \+1 分、不扣分/);
  state.current.combatEvents = [];
  assert.ok(Object.values(scores(state)).every(result => result.skillScore === 0), 'deleting the kill restores initial scores');
});

test('God spider scores only its active window in the first game and all rounds in later games', () => {
  for (const roundNumber of [1, 2]) {
    const { state, subject, metadata } = setup(18, 'god', roundNumber);
    use(state, subject, { targetId: 'p8' }, metadata);
    state.current.combatEvents = [
      { killerId: 'p2', victimId: 'p8', gameRound: 8, lethal: true },
      { killerId: subject, victimId: 'p8', gameRound: 9, lethal: true },
    ];
    assert.equal(scores(state).p2.skillScore, roundNumber === 1 ? 0 : -2);
    assert.equal(scores(state)[subject].skillScore, 1);
    assert.ok(calcSettlement(state).trace.every(entry => entry.actorType === 'god'));
  }
});

test('spider killing-point deltas respect both poisoned-target and killer bear protection at the actual event round', () => {
  const state = room({ p1: 18, p2: 11, p3: 11 });
  use(state, 'p1', { targetId: 'p8' }); use(state, 'p2');
  state.current.combatEvents = [{ killerId: 'p2', victimId: 'p8', gameRound: 10, lethal: true }];
  assert.equal(scores(state).p2.skillScore, 0);
  assert.equal(scores(state).p2.trace[0].attemptedDelta, -2);
  const target = room({ p1: 18, p8: 1 });
  use(target, 'p1', { targetId: 'p8' }); target.current.picks.p8 = 11; use(target, 'p8');
  target.current.combatEvents = [{ killerId: 'p2', victimId: 'p8', gameRound: 10, lethal: true }];
  assert.equal(scores(target).p2.skillScore, 0);
  assert.match(scores(target).p1.note, /目标.*巨型保护/);
  const god = room({ p1: 18 }, 1);
  god.god = { id: 'god-seat' }; god.current.god = { borrowedRoleId: 11, boundPlayerId: 'p4', effectStartRound: 9 };
  use(god, 'p1', { targetId: 'p8' }); use(god, 'p4', {}, { actorType: 'god', ownerId: god.god.id, roleId: 11 });
  god.current.combatEvents = [{ killerId: 'p4', victimId: 'p8', gameRound: 8, lethal: true }, { killerId: 'p4', victimId: 'p8', gameRound: 9, lethal: true }];
  assert.equal(scores(god).p4.skillScore, -2);
  assert.deepEqual(scores(god).p4.trace.map(entry => entry.delta), [-2, 0]);
});

test('restored live snapshots suppress obsolete spider death notices while preserving history and legitimate status notices', () => {
  const engine = new TournamentEngine();
  const judge = engine.createSession({ name: '恢复验证裁判', role: 'judge' });
  const created = engine.createRoom(judge.token, { title: '旧蜘蛛通知恢复验证' });
  const privateRoom = engine.rooms[created.id];
  privateRoom.current.notices = [
    { requestId: 'old-general', roleId: 18, summary: '本局真正击杀目标的选手须同时死亡，裁判登记淘汰顺序。' },
    { requestId: 'old-lethal', roleId: 18, eventId: 'old-kill', summary: '请同时死亡' },
    { requestId: 'old-immunity', roleId: 18, eventId: 'old-protected-kill', summary: '免疫同时死亡效果' },
    { requestId: 'waiting-god', roleId: 18, actorType: 'god', summary: '首局第9回合起生效，当前等待绑定' },
    { requestId: 'cat', roleId: 8, summary: '下回合仅购买首个面板' },
  ];
  privateRoom.rounds = [{ number: 1, results: [], notices: structuredClone(privateRoom.current.notices), confirmedAt: 'saved-time', achievementReports: [] }];
  const history = structuredClone(privateRoom.rounds);
  const before = engine.serialize();
  const restored = new TournamentEngine(before);
  const projected = restored.getRoom(created.id);
  assert.deepEqual(projected.current.notices.map(notice => notice.requestId), ['waiting-god', 'cat']);
  assert.deepEqual(projected.rounds, history);
  assert.deepEqual(restored.serialize(), before, 'projection never mutates saved declarations or prior audit history');
});
