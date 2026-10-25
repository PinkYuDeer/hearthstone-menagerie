import { ANIMAL_ROLE_COUNT, GOD_ROLE_ID } from '../../lib/skills.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { activatePassiveSkills, applySkill, calcSettlement, roleForSkill, validateSkillRequest } from '../../lib/skills.mjs';
import { projectRoom, roomViewer } from '../../lib/visibility.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';
import { postgamePreparation } from '../../lib/postgame.mjs';

function game({ godRole = null, sourceRank = 1 } = {}) {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, autoConfirmScoreSkills: true });
  const judge = engine.createSession({ name: '雄鸡裁判', role: 'judge' });
  const helper = engine.createSession({ name: '雄鸡辅助裁判', role: 'judge' });
  const outsider = engine.createSession({ name: '未入座', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `雄鸡玩家${i}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '五德结算', plannedRounds: 1 }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (actor, type, payload = {}) => engine.action(id, actor.token, { type, ...payload, revision: room().revision });
  actors.forEach((actor, i) => act(actor, 'join', { seat: i + 1 }));
  act(helper, 'join_judge');
  const ids = room().players.map(player => player.id);
  room().phase = 'playing';
  room().current.picks = Object.fromEntries(ids.map((playerId, i) => [playerId, [godRole === 24 ? 1 : 24, 7, 11, 5, 12, 1, 8, 9][i]]));
  room().current.rankings = [...ids.slice(1, sourceRank), ids[0], ...ids.slice(sourceRank)];
  room().current.eliminationRounds = Object.fromEntries(room().current.rankings.slice(1).map((playerId, i) => [playerId, 20 - i]));
  if (godRole) {
    // The borrowed animal cannot also be selected by an ordinary player.
    for (const playerId of ids) if (room().current.picks[playerId] === godRole) room().current.picks[playerId] = 2;
    room().current.god = { ...room().current.god, borrowedRoleId: godRole, boundPlayerId: ids[0], boundAtGameRound: 8, effectStartRound: 9, alivePlayerIds: ids };
  }
  activatePassiveSkills(room());
  const skill = (playerId = ids[0], god = false) => room().current.skills.find(request => request.status === 'approved' && request.kind === 'use' && request.playerId === playerId && (request.actorType === 'god') === god && roleForSkill(room(), request) === 24);
  const score = playerId => calcSettlement(room()).results.find(result => result.playerId === playerId).skillScore;
  const trace = () => calcSettlement(room()).trace;
  const report = (actor, payload) => { act(actor, 'record_skill_battle', { skillRequestId: skill(ids[0], godRole === 24).id, ...payload }); return room().current.battleReports.at(-1); };
  const reject = (actor, type, payload, status) => {
    const before = engine.serialize();
    assert.throws(() => act(actor, type, payload), error => error.status === status);
    assert.deepEqual(engine.serialize(), before);
  };
  const view = actor => projectRoom(room(), roomViewer(engine, room(), actor));
  return { engine, judge, helper, outsider, actors, ids, act, skill, score, trace, report, reject, view, get room() { return room(); } };
}

const brave = (g, patch = {}) => ({ metric: 'courage', gameRound: 10, opponentId: g.ids[5], selfHealth: 10, opponentHealth: 20, damage: 10, ...patch });
const entries = (g, label) => g.trace().filter(entry => entry.label.includes(label));

test('rooster is the twenty-fourth animal, separate from God, and activates without a declaration', () => {
  const g = game();
  assert.ok(ANIMAL_ROLE_COUNT >= 24);
  assert.equal(GOD_ROLE_ID, ANIMAL_ROLE_COUNT + 1);
  assert.equal(g.room.god.roleId, GOD_ROLE_ID);
  assert.equal(g.skill().automatic, true);
  assert.equal(g.skill().roleId, 24);
  g.reject(g.actors[0], 'request_skill', { payload: {} }, 409);
  g.room.phase = 'pregame';
  assert.equal(pregamePreparation(g.room).participants.find(item => item.id === g.ids[0]).required, false);
  assert.equal(g.view(g.actors[0]).current.skillStates[g.ids[0]].label, '无需发动');
  g.room.phase = 'postgame';
  assert.equal(postgamePreparation(g.room).participants.find(item => item.id === g.ids[0]).required, true, 'automatic Five Virtues still needs its final Ren facts checked');
  assert.equal(postgamePreparation(g.room).combatChecks.find(item => item.skillRequestId === g.skill().id).status, 'waiting');
});

test('Wen grants two points only to the winner, Xin subtracts each losing placement independently of base and adjustments', () => {
  for (let placement = 1; placement <= 8; placement++) {
    const g = game({ sourceRank: placement });
    g.room.current.adjustments[g.ids[0]] = 0.5;
    const result = calcSettlement(g.room).results.find(item => item.playerId === g.ids[0]);
    assert.equal(result.skillScore, placement === 1 ? 2 : -placement);
    assert.equal(result.baseScore, g.room.baseScores[placement - 1]);
    assert.equal(result.adjustment, 0.5);
    assert.equal(entries(g, '五德·信').length, placement === 1 ? 0 : 1);
  }
});

test('Wu requires the actual champion to retain armor at the final round, and can be withdrawn and corrected', () => {
  const g = game();
  g.room.phase = 'postgame';
  for (const fields of [{ armor: -1 }, { gameRound: 19 }, { armor: 1.5 }]) {
    g.reject(g.judge, 'record_skill_battle', { skillRequestId: g.skill().id, metric: 'armored_win', gameRound: 20, armor: 1, ...fields }, fields.gameRound ? 409 : 400);
  }
  const report = g.report(g.helper, { metric: 'armored_win', gameRound: 20, armor: 3 });
  assert.equal(report.status, 'approved');
  assert.equal(g.score(g.ids[0]), 3);
  g.reject(g.actors[1], 'record_skill_battle', { skillRequestId: g.skill().id, metric: 'armored_win', gameRound: 20, armor: 3 }, 403);
  g.reject(g.judge, 'record_skill_battle', { skillRequestId: g.skill().id, metric: 'armored_win', gameRound: 20, armor: 2 }, 409);
  g.act(g.judge, 'remove_skill_battle', { reportId: report.id });
  assert.equal(g.score(g.ids[0]), 2);
  g.report(g.judge, { metric: 'armored_win', gameRound: 20, armor: 2 });
  assert.equal(g.score(g.ids[0]), 3);
  g.room.current.eliminationRounds[g.ids[1]] = 19;
  assert.equal(g.score(g.ids[0]), 2, 'correcting the final round invalidates the old armor fact without deleting it');
  g.room.current.eliminationRounds[g.ids[1]] = 20;
  g.room.current.rankings = [g.ids[1], g.ids[0], ...g.ids.slice(2)];
  assert.equal(g.score(g.ids[0]), -2, 'rank correction invalidates the old win instead of retaining its bonus');
});

test('Yong checks beginning-of-battle health, damage threshold, ownership and one trigger per game', () => {
  const g = game();
  for (const patch of [{ selfHealth: 20 }, { opponentHealth: 9 }, { damage: 9 }, { selfHealth: 0 }, { opponentId: g.ids[0] }, { metric: 'fake' }]) {
    g.reject(g.actors[0], 'record_skill_battle', { skillRequestId: g.skill().id, ...brave(g, patch) }, 400);
  }
  g.reject(g.actors[1], 'record_skill_battle', { skillRequestId: g.skill().id, ...brave(g) }, 403);
  g.reject(g.outsider, 'record_skill_battle', { skillRequestId: g.skill().id, ...brave(g) }, 403);
  const report = g.report(g.actors[0], brave(g));
  assert.equal(report.status, 'pending');
  assert.equal(g.score(g.ids[0]), 2);
  g.reject(g.actors[0], 'record_skill_battle', { skillRequestId: g.skill().id, ...brave(g) }, 409);
  g.act(g.helper, 'resolve_skill_battle', { reportId: report.id, approved: true });
  assert.equal(g.score(g.ids[0]), 3);
  g.reject(g.actors[0], 'remove_skill_battle', { reportId: report.id }, 403);
  g.act(g.judge, 'remove_skill_battle', { reportId: report.id });
  assert.equal(g.score(g.ids[0]), 2);
  g.report(g.helper, brave(g, { gameRound: 11 }));
  assert.equal(g.score(g.ids[0]), 3);
  g.room.current.eliminationRounds[g.ids[5]] = 10;
  assert.equal(g.score(g.ids[0]), 2, 'corrected elimination timing invalidates a later battle without deleting its audit');
  g.act(g.judge, 'remove_skill_battle', { reportId: g.room.current.battleReports.at(-1).id });
  g.reject(g.judge, 'record_skill_battle', { skillRequestId: g.skill().id, ...brave(g, { gameRound: 11 }) }, 409);
});

test('Yong cannot be registered after a known final round, even if the opponent has no elimination round', () => {
  const g = game();
  g.room.phase = 'settlement';
  delete g.room.current.eliminationRounds[g.ids[2]];
  const fact = brave(g, { gameRound: 21, opponentId: g.ids[2] });
  g.reject(g.judge, 'record_skill_battle', { skillRequestId: g.skill().id, ...fact }, 409);
  g.reject(g.actors[0], 'record_skill_battle', { skillRequestId: g.skill().id, ...fact }, 409);
  const report = g.report(g.helper, { ...fact, gameRound: 20 });
  assert.equal(report.status, 'approved');
  assert.equal(entries(g, '五德·勇')[0].battleReportId, report.id, 'a battle in the final round is still valid');
});

test('Yong approval rechecks the final round established after a player submitted the fact', () => {
  const g = game();
  delete g.room.current.eliminationRounds[g.ids[1]];
  delete g.room.current.eliminationRounds[g.ids[2]];
  const report = g.report(g.actors[0], brave(g, { gameRound: 21, opponentId: g.ids[2] }));
  g.room.current.eliminationRounds[g.ids[1]] = 20;
  g.room.phase = 'settlement';
  g.reject(g.judge, 'resolve_skill_battle', { reportId: report.id, approved: true }, 409);
  assert.equal(g.room.current.battleReports.find(item => item.id === report.id).status, 'pending');
  assert.equal(entries(g, '五德·勇').length, 0);
  g.act(g.helper, 'resolve_skill_battle', { reportId: report.id, approved: false });
  assert.equal(g.room.current.battleReports.find(item => item.id === report.id).status, 'rejected');
});

test('correcting the final round excludes obsolete Yong facts while preserving the earliest valid score', () => {
  const g = game();
  delete g.room.current.eliminationRounds[g.ids[2]];
  const late = g.report(g.helper, brave(g, { gameRound: 20, opponentId: g.ids[2] }));
  assert.equal(entries(g, '五德·勇')[0].battleReportId, late.id);
  g.room.current.eliminationRounds[g.ids[1]] = 19;
  assert.equal(entries(g, '五德·勇').length, 0);
  assert.equal(g.score(g.ids[0]), 2, 'only Wen remains after the final round is corrected');
  assert.equal(g.room.current.battleReports.find(item => item.id === late.id).status, 'approved', 'obsolete facts remain available for audit');
  const valid = g.report(g.helper, brave(g, { gameRound: 19, opponentId: g.ids[2] }));
  assert.equal(entries(g, '五德·勇')[0].battleReportId, valid.id);
  assert.equal(g.score(g.ids[0]), 3);
  g.room.current.eliminationRounds[g.ids[1]] = 20;
  assert.equal(entries(g, '五德·勇')[0].battleReportId, valid.id);
  assert.equal(entries(g, '五德·勇').length, 1, 'restoring a later final round never awards the score twice');
});

test('Yong permits several rounds, scores the earliest confirmed one once and falls back after withdrawal', () => {
  const g = game();
  const later = g.report(g.helper, brave(g, { gameRound: 12 }));
  const early = g.report(g.actors[0], brave(g, { gameRound: 9 }));
  const middle = g.report(g.actors[0], brave(g, { gameRound: 10 }));
  assert.equal(g.room.current.battleReports.length, 3);
  assert.equal(g.score(g.ids[0]), 3);
  assert.equal(entries(g, '五德·勇')[0].battleReportId, later.id, 'pending earlier rounds do not affect scoring');
  g.act(g.judge, 'resolve_skill_battle', { reportId: middle.id, approved: true });
  g.act(g.helper, 'resolve_skill_battle', { reportId: early.id, approved: true });
  assert.equal(g.score(g.ids[0]), 3);
  assert.equal(entries(g, '五德·勇').length, 1);
  assert.equal(entries(g, '五德·勇')[0].battleReportId, early.id, 'fact timing wins over report or approval order');
  g.reject(g.judge, 'record_skill_battle', { skillRequestId: g.skill().id, ...brave(g, { gameRound: 9 }) }, 409);
  g.act(g.judge, 'remove_skill_battle', { reportId: early.id });
  assert.equal(entries(g, '五德·勇')[0].battleReportId, middle.id);
  assert.equal(g.score(g.ids[0]), 3);
  g.act(g.judge, 'remove_skill_battle', { reportId: middle.id });
  assert.equal(entries(g, '五德·勇')[0].battleReportId, later.id);
  const replacement = g.report(g.judge, brave(g, { gameRound: 9 }));
  assert.equal(entries(g, '五德·勇')[0].battleReportId, replacement.id, 'withdrawn rounds can be corrected independently');
  g.room.current.battleReports.reverse();
  assert.equal(entries(g, '五德·勇')[0].battleReportId, replacement.id, 'saved ledger order does not change the selected fact');
});

test('Yong approval revalidates duplicate rounds and records from later rounds still cause only one reflection', () => {
  const g = game();
  const reflection = { id: 'yong-reflection', playerId: g.ids[4], payload: { targetId: g.ids[0] } };
  Object.assign(reflection, validateSkillRequest(g.room, reflection), { status: 'approved' });
  g.room.current.skills.push(reflection); applySkill(g.room, reflection);
  const first = g.report(g.helper, brave(g, { gameRound: 9 }));
  const pending = g.report(g.actors[0], brave(g, { gameRound: 10 }));
  // Simulate a restored legacy duplicate: approval must validate live state.
  g.room.current.battleReports.find(report => report.id === pending.id).gameRound = 9;
  g.reject(g.judge, 'resolve_skill_battle', { reportId: pending.id, approved: true }, 409);
  g.room.current.battleReports.find(report => report.id === pending.id).gameRound = 10;
  g.act(g.judge, 'resolve_skill_battle', { reportId: pending.id, approved: true });
  g.report(g.helper, brave(g, { gameRound: 12 }));
  const yong = entries(g, '五德·勇');
  assert.equal(yong.length, 1);
  assert.equal(yong[0].battleReportId, first.id);
  assert.equal(yong[0].delta, -1);
  assert.equal(g.trace().filter(entry => entry.reflectionReward && entry.battleReportId === first.id).length, 1);
  assert.equal(g.trace().filter(entry => entry.reflectionReward && entry.battleReportId && entry.battleReportId !== first.id).length, 0);
  assert.equal(g.score(g.ids[0]), -3, 'Wen and the single Yong reverse once each');
  assert.equal(g.score(g.ids[4]), -1.5, 'Skunk shares only the Wen and one Yong score');
});

test('Ren scores only the first real kill, uses the surviving roster and excludes simultaneous deaths', () => {
  const g = game();
  g.room.current.eliminationRounds[g.ids[6]] = 10;
  const payload = { skillRequestId: g.skill().id, killerId: g.ids[0], victimId: g.ids[7], gameRound: 10, lethal: true, alivePlayerIds: g.ids.slice(0, 7) };
  g.reject(g.actors[0], 'record_combat', { ...payload, lethal: false }, 400);
  g.reject(g.actors[0], 'record_combat', { ...payload, killerId: g.ids[5] }, 400);
  g.reject(g.actors[0], 'record_combat', { ...payload, alivePlayerIds: g.ids }, 400);
  g.act(g.actors[0], 'record_combat', payload);
  const report = g.room.current.combatReports.at(-1);
  assert.equal(entries(g, '五德·仁').length, 0, 'player reports require review');
  g.act(g.helper, 'resolve_combat_report', { reportId: report.id, approved: true });
  const ren = entries(g, '五德·仁');
  assert.deepEqual(ren.map(entry => entry.playerId).sort(), g.ids.slice(0, 6).sort());
  assert.equal(ren.find(entry => entry.playerId === g.ids[2]).delta, 0, 'Bear is immune to Ren');
  assert.equal(ren.find(entry => entry.playerId === g.ids[3]).delta, 0.5, 'Turtle halves Ren');
  g.act(g.judge, 'record_combat', { ...payload, victimId: g.ids[5], gameRound: 11, alivePlayerIds: g.ids.slice(0, 5) });
  assert.equal(entries(g, '五德·仁').length, 6, 'later kills do not grant another Ren');
  g.act(g.judge, 'remove_combat', { eventId: g.room.current.combatEvents.find(event => event.victimId === g.ids[7]).id });
  assert.equal(entries(g, '五德·仁').length, 5, 'removing the earlier kill re-derives the first trigger');
});

test('Ren cannot register or approve a kill after the known final round', () => {
  const g = game();
  delete g.room.current.eliminationRounds[g.ids[1]];
  delete g.room.current.eliminationRounds[g.ids[2]];
  const fact = { skillRequestId: g.skill().id, killerId: g.ids[0], victimId: g.ids[2], gameRound: 21, lethal: true, alivePlayerIds: [g.ids[0]] };
  g.act(g.actors[0], 'record_combat', fact);
  const pendingId = g.room.current.combatReports.at(-1).id;
  g.room.current.eliminationRounds[g.ids[1]] = 20;
  g.room.phase = 'settlement';
  g.reject(g.judge, 'record_combat', fact, 409);
  g.reject(g.actors[0], 'record_combat', fact, 409);
  const { skillRequestId, ...directFact } = fact;
  g.reject(g.helper, 'record_combat', directFact, 409);
  g.reject(g.helper, 'resolve_combat_report', { reportId: pendingId, approved: true }, 409);
  assert.equal(g.room.current.combatReports.find(item => item.id === pendingId).status, 'pending');
  assert.equal(entries(g, '五德·仁').length, 0);
  g.act(g.judge, 'resolve_combat_report', { reportId: pendingId, approved: false });
  assert.equal(g.room.current.combatReports.find(item => item.id === pendingId).status, 'rejected');
  g.act(g.helper, 'record_combat', { ...fact, gameRound: 20 });
  assert.equal(entries(g, '五德·仁').length, 1, 'a real kill in the final round remains valid');
});

test('Ren recalculates after a final-round correction without discarding its approved audit', () => {
  const g = game();
  delete g.room.current.eliminationRounds[g.ids[2]];
  g.act(g.helper, 'record_combat', { skillRequestId: g.skill().id, killerId: g.ids[0], victimId: g.ids[2], gameRound: 20, lethal: true, alivePlayerIds: [g.ids[0]] });
  assert.equal(entries(g, '五德·仁').length, 1);
  assert.equal(g.score(g.ids[0]), 3);
  g.room.current.eliminationRounds[g.ids[1]] = 19;
  assert.equal(entries(g, '五德·仁').length, 0);
  assert.equal(g.score(g.ids[0]), 2);
  assert.equal(g.room.current.combatEvents.length, 1, 'the original fact remains available for audit');
  g.room.current.eliminationRounds[g.ids[1]] = 20;
  assert.equal(entries(g, '五德·仁').length, 1);
  assert.equal(g.score(g.ids[0]), 3, 'restoring the final round restores its real score once');
});

test('shared real kills merge between player and judges and the judge may correct the surviving roster', () => {
  const g = game();
  const payload = { skillRequestId: g.skill().id, killerId: g.ids[0], victimId: g.ids[7], gameRound: 10, lethal: true, alivePlayerIds: [g.ids[0], g.ids[1]] };
  g.act(g.actors[0], 'record_combat', payload);
  g.act(g.judge, 'record_combat', payload);
  g.act(g.helper, 'resolve_combat_report', { reportId: g.room.current.combatReports[0].id, approved: true });
  assert.equal(g.room.current.combatEvents.length, 1);
  assert.equal(entries(g, '五德·仁').length, 2);
  g.act(g.helper, 'record_combat', { ...payload, alivePlayerIds: [g.ids[0]] });
  assert.equal(g.room.current.combatEvents.length, 1);
  assert.equal(entries(g, '五德·仁').length, 1);
});

test('Parrot automatically activates copied Five Virtues and reports under its own skill owner', () => {
  const g = game();
  g.room.phase = 'pregame';
  g.act(g.actors[1], 'request_skill', { payload: { mode: 'copy', targetId: g.ids[0] } });
  const copy = g.room.current.skills.find(request => request.playerId === g.ids[1] && request.kind === 'copy');
  assert.equal(copy.status, 'approved');
  const copied = g.skill(g.ids[1]);
  assert.ok(copied?.automatic);
  assert.equal(roleForSkill(g.room, copied), 24);
  assert.equal(pregamePreparation(g.room).participants.find(item => item.id === g.ids[1]).status, 'approved');
  g.room.phase = 'playing';
  g.act(g.actors[1], 'record_skill_battle', { skillRequestId: copied.id, ...brave(g) });
  const report = g.room.current.battleReports.at(-1);
  assert.equal(report.playerId, g.ids[1]);
  g.act(g.helper, 'resolve_skill_battle', { reportId: report.id, approved: true });
  assert.equal(g.score(g.ids[1]), -1, 'copied Xin -2 and Yong +1 apply to the copy owner');
});

test('first-game God starts at round nine and cannot retroactively grant Ren for a pre-window first kill', () => {
  const g = game({ godRole: 24 });
  const skill = g.skill(g.ids[0], true);
  assert.ok(skill?.automatic);
  g.reject(g.judge, 'record_skill_battle', { skillRequestId: skill.id, ...brave(g, { gameRound: 8 }) }, 409);
  g.reject(g.actors[0], 'record_skill_battle', { skillRequestId: skill.id, ...brave(g) }, 403);
  g.report(g.judge, brave(g));
  assert.equal(g.score(g.ids[0]), 3);
  g.act(g.judge, 'record_combat', { skillRequestId: skill.id, killerId: g.ids[0], victimId: g.ids[7], gameRound: 8, alivePlayerIds: [g.ids[0], g.ids[1]] });
  g.act(g.judge, 'record_combat', { skillRequestId: skill.id, killerId: g.ids[0], victimId: g.ids[6], gameRound: 10, alivePlayerIds: [g.ids[0], g.ids[1]] });
  assert.equal(entries(g, '五德·仁').length, 0);
  assert.equal(g.view(g.actors[0]).current.skills.find(request => request.id === skill.id).roleId, GOD_ROLE_ID, 'borrowed rooster remains private');
});

test('first-game God Xin does not penalize a host eliminated before round nine', () => {
  const g = game({ godRole: 24, sourceRank: 8 });
  g.room.current.eliminationRounds[g.ids[0]] = 8;
  assert.equal(g.score(g.ids[0]), 0);
  g.room.current.eliminationRounds[g.ids[0]] = 9;
  assert.equal(g.score(g.ids[0]), -8);
});

test('God Parrot copying Five Virtues uses independent reports and the first real kill window', () => {
  const g = game({ godRole: 7 });
  g.room.phase = 'pregame';
  g.act(g.judge, 'request_god_skill', { payload: { mode: 'copy', targetId: g.ids[0] } });
  const copied = g.skill(g.ids[0], true);
  assert.ok(copied?.automatic);
  assert.equal(copied.roleId, 7);
  assert.equal(copied.payload.copiedRoleId, 24);
  g.room.phase = 'playing';
  g.act(g.judge, 'record_skill_battle', { skillRequestId: copied.id, ...brave(g) });
  assert.equal(g.score(g.ids[0]), 5, 'native Wen and copied Wen remain separate, with copied Yong');
  g.act(g.judge, 'record_combat', { killerId: g.ids[0], victimId: g.ids[7], gameRound: 8, alivePlayerIds: [g.ids[0], g.ids[1]] });
  g.act(g.judge, 'record_combat', { killerId: g.ids[0], victimId: g.ids[6], gameRound: 10, alivePlayerIds: [g.ids[0], g.ids[1]] });
  assert.equal(entries(g, '五德·仁').length, 2, 'native Ren triggers early while God Parrot cannot replay a later kill');
  assert.ok(entries(g, '五德·仁').every(entry => entry.actorType !== 'god'));
  g.act(g.judge, 'remove_combat', { eventId: g.room.current.combatEvents.find(event => event.gameRound === 8).id });
  assert.equal(entries(g, '五德·仁').length, 4, 'correcting the first kill re-derives both independent abilities');
});

test('legacy God metadata 24 remains read-only in settled history while a current rooster is a real animal', () => {
  const g = game();
  const saved = g.engine.serialize();
  saved.rooms[g.room.id].god.roleId = 24;
  const history = { number: 0, confirmedAt: '2026-10-01', skills: [], combatEvents: [], achievementReports: [], godResult: { kind: 'god', playerId: g.room.god.id, roleId: 24, finalScore: 2 } };
  saved.rooms[g.room.id].rounds.push(history);
  const restored = new TournamentEngine(saved);
  const room = restored.getPrivateRoom(g.room.id);
  assert.equal(room.god.roleId, GOD_ROLE_ID);
  assert.deepEqual(room.rounds[0], history, 'old settled God results remain immutable');
  assert.equal(room.current.picks[g.ids[0]], 24);
  assert.equal(roleForSkill(room, room.current.skills.find(request => request.id === g.skill().id)), 24);
});

test('ordinary rooster activates after an initial draw and animal count controls the whole random pool', () => {
  const openingAnimals = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).filter(role => role !== 1 && role !== 14);
  const engine = new TournamentEngine({}, { randomInt: max => max === openingAnimals.indexOf(24) + 1 ? 7 : max - 1, godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '抽签裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `抽签玩家${i}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '雄鸡随机池', plannedRounds: 1 }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (actor, type, payload = {}) => engine.action(id, actor.token, { type, ...payload, revision: room().revision });
  actors.forEach((actor, i) => act(actor, 'join', { seat: i + 1 }));
  act(judge, 'begin_ban');
  assert.equal(room().phase, 'draw');
  const pickedBy = room().players.find(player => room().current.picks[player.id] === 24)?.id;
  assert.ok(pickedBy, 'the normal first-round random draw includes animal 24');
  assert.equal(room().current.picks[pickedBy], 24);
  act(judge, 'advance');
  act(judge, 'start_game');
  assert.equal(room().phase, 'playing');
  assert.ok(room().current.skills.some(request => request.playerId === pickedBy && request.roleId === 24 && request.automatic));
});

test('reflections reverse each real Five Virtues score separately, including Xin, without changing placement', () => {
  const g = game({ sourceRank: 2 });
  const request = { id: 'reflection', playerId: g.ids[4], payload: { targetId: g.ids[0] } };
  Object.assign(request, validateSkillRequest(g.room, request), { status: 'approved' });
  g.room.current.skills.push(request); applySkill(g.room, request);
  g.report(g.helper, brave(g));
  assert.equal(g.score(g.ids[0]), 1, 'Xin -2 becomes +2 and Yong +1 becomes -1');
  assert.equal(g.score(g.ids[4]), 0.5, 'Skunk receives half of the separately reversed +2 and -1');
  assert.equal(calcSettlement(g.room).results.find(item => item.playerId === g.ids[0]).baseScore, 7);
  assert.equal(entries(g, '五德·勇')[0].delta, -1);
  assert.equal(entries(g, '五德·信')[0].delta, 2);
});

test('Turtle and borrowed Bear modify Five Virtues through the same common scoring rules', () => {
  const turtle = game({ godRole: 5, sourceRank: 2 });
  turtle.report(turtle.helper, brave(turtle));
  assert.equal(turtle.score(turtle.ids[0]), 0.5, 'Turtle immunizes Xin and halves Yong');
  const bear = game({ godRole: 11 });
  bear.report(bear.helper, brave(bear));
  assert.equal(bear.score(bear.ids[0]), 0, 'Bear immunizes both own and borrowed directed score entries');
});

test('approved Five Virtues facts survive serialization and may be corrected until settlement is confirmed', () => {
  const g = game();
  const pending = g.report(g.actors[0], brave(g));
  assert.equal(g.view(g.actors[1]).current.battleReports.length, 0);
  assert.equal(g.view(g.actors[0]).current.battleReports.length, 1);
  g.act(g.helper, 'resolve_skill_battle', { reportId: pending.id, approved: true });
  const restored = new TournamentEngine(g.engine.serialize());
  const saved = restored.getPrivateRoom(g.room.id);
  assert.equal(saved.current.battleReports[0].metric, 'courage');
  assert.equal(calcSettlement(saved).results.find(item => item.playerId === g.ids[0]).skillScore, 3);
  g.room.phase = 'settlement';
  const armor = g.report(g.actors[0], { metric: 'armored_win', gameRound: 20, armor: 2 });
  assert.equal(g.room.current.skillResults.find(item => item.playerId === g.ids[0]).skillScore, 3);
  g.reject(g.judge, 'confirm_settlement', {}, 409);
  g.act(g.helper, 'resolve_skill_battle', { reportId: armor.id, approved: true });
  assert.equal(g.room.current.skillResults.find(item => item.playerId === g.ids[0]).skillScore, 4);
  g.act(g.judge, 'remove_skill_battle', { reportId: armor.id });
  assert.equal(g.room.current.skillResults.find(item => item.playerId === g.ids[0]).skillScore, 3);
  g.act(g.judge, 'record_combat', { killerId: g.ids[0], victimId: g.ids[7], gameRound: 10, alivePlayerIds: [g.ids[0], g.ids[1]] });
  assert.equal(g.room.current.skillResults.find(item => item.playerId === g.ids[0]).skillScore, 4);
  g.act(g.judge, 'submit_postgame_combat_check', { skillRequestId: g.skill().id, noTrigger: false });
  g.report(g.judge, { metric: 'armored_win', gameRound: 20, armor: 0 });
  g.act(g.judge, 'confirm_settlement');
  assert.equal(g.room.phase, 'finished');
  g.reject(g.judge, 'record_skill_battle', { skillRequestId: g.skill().id, metric: 'armored_win', gameRound: 20, armor: 2 }, 409);
});
