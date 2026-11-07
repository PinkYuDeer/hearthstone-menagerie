import test from 'node:test';
import assert from 'node:assert/strict';
import { ANIMAL_ROLE_COUNT, applySkill, calcSettlement, validateSkillRequest, finishedGameRoundFor, skillNotices, pufferfishSettlementOrder, runtimeSkillEffect } from '../../lib/skills.mjs';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { projectRoom } from '../../lib/visibility.mjs';

function fixture(picks = {}) {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}`, number: i + 1 }));
  return { workflowVersion: 2, phase: 'pregame', roundNumber: 2, rounds: [], players, baseScores: [9, 7, 6, 5, 4, 3, 2, 1], current: {
    picks: Object.fromEntries(players.map(p => [p.id, picks[p.id] ?? 1])), rankings: players.map(p => p.id), skills: [], combatEvents: [], adjustments: {},
  } };
}
function approve(room, playerId, payload = {}, metadata = {}) {
  const input = { playerId, payload, ...metadata };
  const skill = { ...input, ...validateSkillRequest(room, input), id: `skill-${room.current.skills.length}`, status: 'approved' };
  room.current.skills.push(skill); applySkill(room, skill); return skill;
}
const predictions = room => room.players.map((player, i) => ({ playerId: player.id, rank: i + 1 }));
const scores = room => Object.fromEntries(calcSettlement(room).results.map(result => [result.playerId, result]));

for (const mode of ['native', 'parrot', 'god', 'god-parrot']) test(`${mode} monkey scores one per correct prediction and recalculates after rank corrections`, () => {
  const god = mode.startsWith('god'), copied = mode.endsWith('parrot');
  const room = fixture({ p1: god ? 1 : copied ? 7 : 14, p2: copied ? 14 : 1 });
  const metadata = god ? { actorType: 'god', ownerId: 'god-seat' } : {};
  if (god) {
    room.god = { id: 'god-seat' };
    room.current.god = { borrowedRoleId: copied ? 7 : 14, boundPlayerId: 'p1', effectStartRound: 1 };
  }
  if (copied) approve(room, 'p1', { mode: 'copy', targetId: 'p2' }, metadata);
  const skill = approve(room, 'p1', { ...(copied ? { mode: 'use' } : {}), predictions: predictions(room) }, metadata);
  assert.equal(scores(room).p1.skillScore, 8);
  assert.equal(scores(room).p1.trace.filter(entry => entry.requestId === skill.id && entry.delta === 1).length, 8);
  [room.current.rankings[2], room.current.rankings[3]] = [room.current.rankings[3], room.current.rankings[2]];
  assert.equal(scores(room).p1.skillScore, 6);
  assert.equal(skill.payload.predictions.length, 8, 'a correction does not rewrite the original declaration');
});

test('monkey accepts a complete player-to-rank mapping and rejects incomplete or duplicate predictions', () => {
  const room = fixture({ p1: 14 });
  const all = predictions(room);
  const accepted = validateSkillRequest(room, { playerId: 'p1', payload: { predictions: Object.fromEntries(all.map(item => [item.playerId, item.rank])) } });
  assert.deepEqual(accepted.payload.predictions, all);
  for (const invalid of [all.slice(0, 7), [...all, { playerId: 'p1', rank: 1 }], all.map((item, i) => i === 7 ? { ...item, playerId: 'p7' } : item), all.map((item, i) => i === 7 ? { ...item, rank: 7 } : item), all.map((item, i) => i === 7 ? { ...item, rank: 9 } : item), all.map((item, i) => i === 7 ? { ...item, playerId: 'foreign' } : item)]) {
    assert.throws(() => validateSkillRequest(room, { playerId: 'p1', payload: { predictions: invalid } }), error => error.status === 400);
  }
});

test('legacy archived monkey winner/last declarations retain their previous three-point scoring', () => {
  const room = fixture({ p1: 14 });
  room.current.skills = [{ id: 'archived', playerId: 'p1', roleId: 14, kind: 'use', status: 'approved', payload: { winnerId: 'p1', lastId: 'p8' } }];
  assert.equal(scores(room).p1.skillScore, 3);
});

test('mouse champion-target immunity is recalculated from final ranks and does not immunize a champion source', () => {
  const room = fixture({ p2: 3 });
  const skill = approve(room, 'p2', { targetId: 'p1' });
  assert.equal(scores(room).p2.finalScore, 7);
  assert.equal(scores(room).p1.finalScore, 9);
  assert.ok(calcSettlement(room).trace.filter(entry => entry.requestId === skill.id).every(entry => entry.delta === 0));
  room.current.rankings = ['p3', 'p2', 'p1', 'p4', 'p5', 'p6', 'p7', 'p8'];
  assert.equal(scores(room).p2.finalScore, 6);
  assert.equal(scores(room).p1.finalScore, 7);
  room.current.rankings = ['p2', 'p3', 'p1', 'p4', 'p5', 'p6', 'p7', 'p8'];
  assert.equal(scores(room).p2.finalScore, 6, 'only the bound target finishing first cancels the swap');
  assert.equal(scores(room).p1.finalScore, 9);
});

test('duck shares other animal scores and both judge adjustments regardless of declaration order', () => {
  const room = fixture({ p1: 19, p2: 6, p3: 14 });
  approve(room, 'p1', { targetId: 'p3' });
  room.phase = 'postgame'; approve(room, 'p2', { targetId: 'p1' });
  room.phase = 'pregame'; approve(room, 'p3', { predictions: predictions(room) });
  room.current.adjustments = { p1: -1, p3: 2 };
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = scores(room);
    assert.equal(result.p1.finalScore, 11.5); // (9 - 1 theft - 1 adjustment + 6 + 8 monkey + 2 adjustment) / 2
    assert.equal(result.p3.finalScore, 11.5);
    assert.equal(result.p2.finalScore, 8, 'the unbound thief keeps its own score');
    room.current.skills.reverse();
  }
});

test('lion records only its activation round and resolves the next round last elimination', () => {
  const room = fixture({ p1: 1 });
  room.phase = 'playing';
  const skill = approve(room, 'p1', { gameRound: 10 });
  assert.equal(skill.payload.targetId, undefined);
  assert.equal(runtimeSkillEffect(room, skill).awaitingTarget, true);
  room.current.combatEvents.push({ id: 'e1', killerId: 'p2', victimId: 'p7', gameRound: 11, lethal: true });
  room.current.combatEvents.push({ id: 'e2', killerId: 'p3', victimId: 'p8', gameRound: 11, lethal: true });
  const effect = runtimeSkillEffect(room, skill);
  assert.equal(effect.effectRound, 11);
  assert.deepEqual(effect.targetIds, ['p8']);
});

test('koi scores signed half of the second die and the double-six bonus, including skunk reflection', () => {
  const room = fixture({ p1: 28, p2: 12 });
  room.phase = 'pregame';
  approve(room, 'p2', { targetId: 'p1' });
  room.phase = 'postgame';
  const koi = approve(room, 'p1', { dice: [4, 4] });
  const result = scores(room);
  assert.equal(result.p1.skillScore, -2, 'skunk reverses the +2 koi score');
  assert.equal(result.p2.skillScore, -1, 'skunk receives half of the reversed result');
  assert.match(result.p1.trace.find(entry => entry.requestId === koi.id).label, /好运来/);
  const bonusRoom = fixture({ p1: 28 });
  bonusRoom.phase = 'postgame';
  approve(bonusRoom, 'p1', { dice: [6, 6] });
  assert.equal(scores(bonusRoom).p1.skillScore, 6);
  const reflectedBonus = fixture({ p1: 28, p2: 12 });
  reflectedBonus.phase = 'pregame';
  approve(reflectedBonus, 'p2', { targetId: 'p1' });
  reflectedBonus.phase = 'postgame';
  approve(reflectedBonus, 'p1', { dice: [6, 6] });
  assert.equal(scores(reflectedBonus).p1.skillScore, -6, 'skunk also reverses the double-six bonus');
  assert.equal(scores(reflectedBonus).p2.skillScore, -3, 'skunk receives half of the reversed double-six result');
});

test('koi completes the real postgame request, settlement preparation, and final confirmation flow', () => {
  const g = game([28, 2, 3, 4, 6, 8, 9, 10]);
  g.action(g.judge, 'start_game');
  g.ids.forEach((playerId, index) => g.action(g.judge, 'rank', { playerId, rank: index + 1 }));
  g.action(g.judge, 'finish_game');
  assert.equal(g.room.phase, 'postgame');
  g.engine.randomInt = () => 5;
  g.action(g.actors[0], 'request_skill', { payload: { dice: [1, 1] } });
  const request = g.room.current.skills.find(skill => skill.playerId === g.ids[0] && skill.roleId === 28);
  assert.equal(request.status, 'approved');
  assert.equal(request.automaticReason, 'score_only');
  assert.deepEqual(request.payload.dice, [6, 6], 'server roll ignores client supplied dice');
  assert.equal(request.koiRoll.source, 'server');
  assert.equal(request.koiRoll.dice.join(','), request.payload.dice.join(','));
  const spectator = projectRoom(g.raw, { isJudge: false, playerId: g.ids[1] });
  const publicRoll = spectator.current.skills.find(skill => skill.id === request.id);
  assert.equal(publicRoll.visibility, 'full', 'every player can see the server roll while it animates');
  assert.deepEqual(publicRoll.koiRoll.dice, [6, 6]);
  g.action(g.judge, 'prepare_settlement');
  assert.equal(g.room.phase, 'settlement');
  g.action(g.judge, 'confirm_settlement');
  assert.equal(g.room.phase, 'finished');
  assert.equal(calcSettlement(g.raw).results.find(result => result.playerId === g.ids[0]).skillScore, 6);
});

function game(roles) {
  const engine = new TournamentEngine({}, { randomInt: max => max - 1, godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ name: '新增动物裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `选手${i + 1}`, role: 'player' }));
  let state = engine.createRoom(judge.token, { title: '新增动物规则回归', plannedRounds: 1 });
  const action = (actor, type, payload = {}) => (state = engine.action(state.id, actor.token, { type, ...payload, revision: state.revision }));
  actors.forEach((actor, i) => action(actor, 'join', { seat: i + 1 }));
  const ids = state.players.map(p => p.id);
  const all = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, i) => i + 1);
  const banned = all.filter(role => !roles.includes(role)).slice(0, 8);
  action(judge, 'begin_ban');
  actors.forEach((actor, i) => action(actor, 'ban', { roles: [banned[i]] }));
  const available = all.filter(role => !banned.includes(role) && ![1, 14].includes(role));
  const desired = [...roles, ...available.filter(role => !roles.includes(role))];
  const stream = [8, 7, 6, 5, 4, 3, 2].map(max => max - 1);
  for (let i = available.length - 1; i > 0; i--) {
    const next = available.indexOf(desired[i]); stream.push(next);
    [available[i], available[next]] = [available[next], available[i]];
  }
  engine.randomInt = () => stream.shift();
  action(judge, 'advance'); action(judge, 'advance');
  assert.deepEqual(ids.map(id => state.current.picks[id]), roles);
  return { engine, judge, actors, ids, action, get room() { return state; }, get raw() { return engine.rooms[state.id]; } };
}

test('dog judge battle reporting awards one point per confirmed killable survival and prevents duplicates', () => {
  const g = game([27, 2, 3, 4, 6, 8, 9, 10]);
  g.action(g.judge, 'start_game');
  const dog = g.room.current.skills.find(skill => skill.playerId === g.ids[0] && skill.roleId === 27);
  assert.equal(dog.automatic, true);
  const fact = { skillRequestId: dog.id, gameRound: 8, opponentId: g.ids[1], killable: true, survived: true, healthArmor: 10 };
  for (const patch of [{ killable: false }, { survived: false }, { opponentId: g.ids[0] }]) {
    assert.throws(() => g.action(g.judge, 'record_skill_battle', { ...fact, ...patch }), error => error.status === 400);
  }
  g.action(g.judge, 'record_skill_battle', fact);
  assert.equal(g.room.current.battleReports.at(-1).status, 'approved');
  assert.throws(() => g.action(g.judge, 'record_skill_battle', fact), error => error.status === 409);
  g.action(g.judge, 'record_combat', { killerId: g.ids[1], victimId: g.ids[0], gameRound: 8, lethal: false, killable: true });
  g.action(g.judge, 'record_skill_battle', { ...fact, gameRound: 9 });
  g.raw.current.rankings = [...g.ids];
  const result = calcSettlement(g.raw).results.find(item => item.playerId === g.ids[0]);
  assert.equal(result.skillScore, 2, 'a matching legacy combat fact does not double count the confirmed report');
  const reports = g.raw.current.battleReports.filter(report => report.skillRequestId === dog.id);
  assert(reports.every(report => report.metric === 'survival'));
  assert.deepEqual(result.trace.map(entry => entry.battleReportId), reports.map(report => report.id));
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, 'persisted history retains exact report references');
  g.raw.current.battleReports.push({ ...structuredClone(reports[0]), id: 'legacy-duplicate-same-round' });
  assert.equal(calcSettlement(g.raw).results.find(item => item.playerId === g.ids[0]).skillScore, 2,
    'an existing legacy duplicate cannot add a second point for one round');
});

test('judge repairs and withdraws an existing approved hedgehog damage without changing its identity or duplicating scores', () => {
  const g = game([21, 2, 3, 4, 6, 8, 9, 10]);
  g.action(g.judge, 'start_game');
  const skill = g.room.current.skills.find(item => item.playerId === g.ids[0] && item.roleId === 21);
  g.action(g.judge, 'report_skunk_damage', { skillRequestId: skill.id, entries: [{ killerId: g.ids[1], damage: 10 }] });
  const original = structuredClone(g.raw.current.damageReports.at(-1));
  const payload = { reportId: original.id, reportRevision: 0, decision: 'revise', noTrigger: false,
    entries: [{ killerId: g.ids[1], damage: 10, gameRound: 2 }], note: '逐场核对并补齐真实回合' };
  assert.throws(() => g.action(g.actors[0], 'revise_skunk_damage', payload), error => error.status === 403);
  g.action(g.judge, 'revise_skunk_damage', payload);
  assert.throws(() => g.action(g.judge, 'revise_skunk_damage', payload), error => error.status === 409);
  const repaired = g.raw.current.damageReports.at(-1);
  assert.equal(repaired.id, original.id); assert.equal(repaired.entries[0].gameRound, 2);
  assert.deepEqual(repaired.manualRevisionHistory[0].previous.entries, original.entries);
  g.raw.current.rankings = [...g.ids];
  assert.equal(calcSettlement(g.raw).results.find(item => item.playerId === g.ids[1]).skillScore, -1);
  g.action(g.judge, 'revise_skunk_damage', { reportId: original.id, reportRevision: 1, decision: 'withdraw', note: '撤回误记' });
  assert.equal(g.raw.current.damageReports.length, 1);
  assert.equal(calcSettlement(g.raw).results.find(item => item.playerId === g.ids[1]).skillScore, 0);
  const other = projectRoom(g.raw, { playerId: g.ids[2] });
  assert.equal(other.current.damageReports[0].manualRevisionHistory, undefined);
});

for (const mode of ['native', 'parrot', 'god']) test(`${mode} pufferfish self-elimination neither ends the game nor awards reflection income`, () => {
  const state = fixture({ p1: mode === 'native' ? 26 : mode === 'parrot' ? 7 : 1, p2: mode === 'god' ? 1 : 26, p3: 12 });
  if (mode === 'god') {
    state.god = { id: 'god-seat' };
    state.current.god = { borrowedRoleId: 26, boundPlayerId: 'p1', effectStartRound: 1 };
  }
  if (mode === 'parrot') approve(state, 'p1', { mode: 'copy', targetId: 'p2' });
  const puffer = approve(state, 'p1', mode === 'parrot' ? { mode: 'use' } : {}, mode === 'god' ? { actorType: 'god', ownerId: 'god-seat' } : {});
  approve(state, 'p3', { targetId: 'p1' });
  state.phase = 'playing';
  state.current.eliminationRounds = { p1: 10 };
  const result = scores(state);
  assert.equal(finishedGameRoundFor(state), undefined);
  assert.ok(!skillNotices(state).some(notice => notice.roleId === 26));
  assert.equal(result.p3.skillScore, 0);
  assert.ok(result.p1.trace.find(entry => entry.requestId === puffer.id).label.includes('不触发'));
  // Even an imported self-kill cannot be mistaken for an external trigger.
  state.current.combatEvents.push({ killerId: 'p1', victimId: 'p1', gameRound: 10, lethal: true });
  assert.equal(finishedGameRoundFor(state), undefined);
  assert.ok(!skillNotices(state).some(notice => notice.roleId === 26));
  assert.deepEqual(pufferfishSettlementOrder(state, state.current.rankings), state.current.rankings);
});

test('a pufferfish can register ordinary self-elimination while play continues for everyone else', () => {
  const g = game([26, 2, 3, 4, 6, 8, 9, 10]);
  g.action(g.judge, 'start_game');
  assert.throws(() => g.action(g.judge, 'record_combat', { killerId: g.ids[0], victimId: g.ids[0], gameRound: 10, lethal: true }), error => error.status === 400);
  g.action(g.judge, 'record_elimination', { playerId: g.ids[0] });
  g.action(g.judge, 'set_elimination_round', { playerId: g.ids[0], gameRound: 10 });
  assert.equal(g.room.phase, 'playing');
  assert.equal(g.room.current.rankings[7], g.ids[0]);
  assert.equal(g.room.current.pufferfishPlayerId, undefined);
  assert.ok(!g.room.current.notices.some(notice => notice.roleId === 26));
});

test('pufferfish lethal combat immediately ends play, rejects later rounds and reverses surviving ranks around bear immunity', () => {
  const g = game([26, 11, 12, 2, 3, 4, 6, 8]);
  g.action(g.actors[2], 'request_skill', { payload: { targetId: g.ids[0] } });
  const reflectionId = g.room.current.skills.at(-1).id;
  g.action(g.judge, 'resolve_skill', { requestId: reflectionId, approved: true });
  g.action(g.judge, 'start_game');
  g.action(g.judge, 'record_combat', { killerId: g.ids[3], victimId: g.ids[0], gameRound: 9, lethal: false });
  assert.equal(g.room.phase, 'playing', 'nonlethal damage cannot trigger the pufferfish');
  // Earlier deaths retain seventh/eighth place even when the supplied current leaderboard lists them differently.
  g.action(g.judge, 'rank', { playerId: g.ids[6], rank: 7 });
  g.action(g.judge, 'rank', { playerId: g.ids[7], rank: 8 });
  const original = [g.ids[3], g.ids[4], g.ids[0], g.ids[1], g.ids[2], g.ids[5], g.ids[7], g.ids[6]];
  assert.throws(() => g.action(g.judge, 'record_pufferfish_order', { rankings: original }), error => error.status === 409);
  g.action(g.judge, 'record_combat', { killerId: g.ids[3], victimId: g.ids[0], gameRound: 10, lethal: true });
  assert.equal(g.room.phase, 'postgame');
  assert.equal(g.room.current.pufferfishEndedRound, 10);
  const survivors = g.ids.slice(1, 6);
  const notice = () => g.room.current.notices.find(item => item.roleId === 26);
  const assertNoticeVisibility = () => {
    for (const playerId of g.ids) {
      const shown = projectRoom(g.raw, { playerId }).current.notices.some(item => item.roleId === 26);
      assert.equal(shown, survivors.includes(playerId), 'the actual player projection delivers the notice only to living participants');
    }
  };
  assert.deepEqual([...notice().targetIds].sort(), [...survivors].sort(), 'only still-living players receive the stop notice');
  assertNoticeVisibility();
  assert.equal(g.room.current.combatEvents.at(-1).alivePlayerIds, undefined, 'the judge did not supply a living roster');
  assert.throws(() => g.action(g.actors[3], 'record_pufferfish_order', { rankings: original }), error => error.status === 403);
  for (const invalid of [original.slice(0, 7), [...original, g.ids[0]], original.map((id, i) => i === 7 ? original[6] : id), original.map((id, i) => i === 7 ? 'foreign' : id), null]) {
    const before = structuredClone(g.raw.current);
    assert.throws(() => g.action(g.judge, 'record_pufferfish_order', { rankings: invalid }), error => error.status === 400);
    assert.deepEqual(g.raw.current, before, 'an invalid permutation cannot partially rewrite rankings');
  }
  g.action(g.judge, 'record_pufferfish_order', { rankings: original });
  const expected = [g.ids[1], g.ids[5], g.ids[2], g.ids[4], g.ids[3], g.ids[0], g.ids[6], g.ids[7]];
  assert.deepEqual(g.room.current.pufferfishPreRankings, original);
  assert.deepEqual(g.room.current.rankings, expected);
  assert.equal(new Set(g.room.current.rankings).size, 8);
  assert.deepEqual([...notice().targetIds].sort(), [...survivors].sort(), 'filling settlement ranks does not notify earlier deaths');
  assertNoticeVisibility();
  assert.throws(() => g.action(g.judge, 'record_combat', { killerId: g.ids[3], victimId: g.ids[4], gameRound: 11, lethal: true }), error => error.status === 409);
  const result = Object.fromEntries(calcSettlement(g.raw).results.map(item => [item.playerId, item]));
  assert.deepEqual(expected.map(id => result[id].rank), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(result[g.ids[1]].baseScore, 9);
  assert.equal(result[g.ids[0]].rank, 6);
});

test('unreflected pufferfish stops the game without reversing the judge’s current ranking', () => {
  const g = game([26, 2, 3, 4, 6, 8, 9, 10]);
  g.action(g.judge, 'start_game');
  g.action(g.judge, 'rank', { playerId: g.ids[6], rank: 7 });
  g.action(g.judge, 'rank', { playerId: g.ids[7], rank: 8 });
  const ranking = [g.ids[1], g.ids[2], g.ids[0], g.ids[3], g.ids[4], g.ids[5], g.ids[7], g.ids[6]];
  g.action(g.judge, 'record_combat', { killerId: g.ids[1], victimId: g.ids[0], gameRound: 10, lethal: true });
  assert.equal(g.room.phase, 'postgame');
  g.action(g.judge, 'record_pufferfish_order', { rankings: ranking });
  const expected = [g.ids[1], g.ids[2], g.ids[3], g.ids[4], g.ids[5], g.ids[0], g.ids[6], g.ids[7]];
  assert.deepEqual(g.room.current.rankings, expected);
  const result = Object.fromEntries(calcSettlement(g.raw).results.map(item => [item.playerId, item]));
  assert.deepEqual(expected.map(id => result[id].rank), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(result[g.ids[0]].baseScore, 3);
});
