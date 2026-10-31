import { ANIMAL_ROLE_COUNT, GOD_ROLE_ID } from '../../lib/skills.mjs';
import { hawkArmorAction } from '../helpers/hawk-armor-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { confirmEntryNotices } from '../helpers/unit-flow-entry-notices.mjs';

function game(plannedRounds = 3, godWorkflowVersion = 1, autoConfirmScoreSkills = true) {
  const engine = new TournamentEngine({}, { randomInt: () => 0, godWorkflowVersion, draftWorkflowVersion: 2, autoConfirmScoreSkills });
  const judge = engine.createSession({ name: '共生裁判', role: 'judge' });
  const players = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `选手${index + 1}`, role: 'player' }));
  let room = engine.createRoom(judge.token, { title: '上帝共生验证', plannedRounds });
  const action = (actor, type, payload = {}) => {
    room = engine.action(room.id, actor.token, hawkArmorAction(room, actor, { ...payload, type, revision: room.revision }));
    return room;
  };
  for (const [index, player] of players.entries()) action(player, 'join', { seat: index + 1 });
  return { engine, judge, players, action, get room() { return room; }, get ids() { return room.players.map((player) => player.id); } };
}

function firstPregame(g, bannedRoles = [1, 2, 3, 4, 5, 6, 7, 8]) {
  g.action(g.judge, 'begin_ban');
  for (const [index, playerId] of g.room.current.banOrder.entries()) g.action(g.judge, 'ban', { playerId, roles: [bannedRoles[index]] });
  g.action(g.judge, 'advance');
  if (Object.keys(g.room.current.picks).length !== 8) g.action(g.judge, 'draw');
  g.action(g.judge, 'advance');
  assert.equal(g.room.phase, 'pregame');
  confirmEntryNotices(g.engine, g.room.id, g.judge, (type, payload) => g.action(g.judge, type, payload));
}

function choose(g, roleId) { g.action(g.judge, 'choose_god_role', { roleId }); }

function bindFirst(g, alivePlayerIds = g.ids) {
  g.action(g.judge, 'bind_god', { gameRound: 8, alivePlayerIds });
}

function finish(g, rankings = g.ids) {
  for (const [index, playerId] of rankings.entries()) g.action(g.judge, 'rank', { rank: index + 1, playerId });
  for (const playerId of g.room.current.timingMissingPlayerIds) g.action(g.judge, 'set_elimination_round', { playerId, gameRound: 20 - rankings.indexOf(playerId) });
  g.action(g.judge, 'finish_game');
  g.action(g.judge, 'prepare_settlement');
}

function laterPregame(g, roles = [1, 2, 3, 4, 5, 6, 7, 8], keepAvailable = []) {
  const unused = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).filter((roleId) => !roles.includes(roleId) && !keepAvailable.includes(roleId));
  for (const [index, playerId] of g.room.current.banOrder.entries()) g.action(g.judge, 'ban', { playerId, roles: unused.slice(index * 4, index * 4 + 4) });
  g.action(g.judge, 'advance');
  const chosen = new Map(g.ids.map((playerId, index) => [playerId, roles[index]]));
  for (const playerId of g.room.current.pickOrder) g.action(g.judge, 'pick', { playerId, roleId: chosen.get(playerId) });
  g.action(g.judge, 'advance');
  assert.equal(g.room.phase, 'pregame');
  confirmEntryNotices(g.engine, g.room.id, g.judge, (type, payload) => g.action(g.judge, type, payload));
}

function firstBorrowedPregame(g, roleId, keepAvailable = []) {
  // Keep the former fixtures' selected animals and indices stable while adding
  // hedgehog to the real draw pool. Old armor fixture 12 becomes 21;
  // penguin replaces the first-draw-excluded monkey without adding score effects.
  const legacyRole = roleId === 21 ? 12 : roleId;
  const oldAll = Array.from({ length: 20 }, (_, index) => index + 1);
  const oldKeep = keepAvailable.map(id => id === 21 ? 12 : id);
  const oldBanned = oldAll.filter(id => id !== legacyRole && !oldKeep.includes(id)).slice(0, 8);
  const oldAvailable = oldAll.filter(id => !oldBanned.includes(id));
  const withheld = oldAvailable.indexOf(legacyRole);
  [oldAvailable[withheld], oldAvailable[oldAvailable.length - 1]] = [oldAvailable.at(-1), oldAvailable[withheld]];
  const banned = oldBanned.map(id => id === 12 ? 21 : id);
  const available = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).filter(id => !banned.includes(id) && ![1, 14].includes(id));
  const selected = oldAvailable.slice(0, 8).map(id => id === 12 ? 21 : id === 14 ? 17 : id);
  assert.equal(new Set(selected).size, 8);
  assert.ok(selected.every(id => available.includes(id)));
  const desired = [...selected, ...available.filter(id => !selected.includes(id) && id !== roleId), roleId];
  const stream = [8, 7, 6, 5, 4, 3, 2].map(max => max - 1);
  for (let index = available.length - 1; index > 0; index--) {
    const next = available.indexOf(desired[index]); stream.push(next);
    [available[index], available[next]] = [available[next], available[index]];
  }
  g.engine.randomInt = max => {
    const value = stream.shift();
    assert.ok(Number.isInteger(value) && value >= 0 && value < max, 'fixture supplies valid random draws');
    return value;
  };
  firstPregame(g, banned);
  assert.equal(stream.length, 0);
  assert.deepEqual(Object.values(g.room.current.picks), selected);
  choose(g, roleId);
}

function reject(g, actor, type, payload, status) {
  const before = g.engine.serialize();
  assert.throws(() => g.action(actor, type, payload), (error) => error.status === status);
  assert.deepEqual(g.engine.serialize(), before, 'invalid God actions cannot mutate room state or totals');
}

test('God is a separate ninth scoring identity and old history remains unchanged on restore', () => {
  const g = game(2);
  assert.deepEqual(g.room.god, { id: `god-${g.room.id}`, name: g.judge.name, roleId: GOD_ROLE_ID });
  assert.equal(g.room.players.length, 8);
  assert.equal(g.room.totals[g.room.god.id], 0);
  assert.equal(g.room.players.some((player) => player.id === g.room.god.id), false);
  assert.equal(g.engine.listRooms()[0].occupied, 8);
  firstPregame(g);
  g.action(g.judge, 'start_game');
  finish(g);
  g.action(g.judge, 'confirm_settlement');
  assert.equal(g.room.rounds[0].godResult.finalScore, 0, 'legacy-compatible first rounds may finish without invoking God');
  const state = g.engine.serialize();
  const old = state.rooms[g.room.id];
  const godId = old.god.id;
  delete old.god;
  delete old.current.god;
  delete old.current.godResult;
  delete old.totals[godId];
  delete old.rounds[0].god;
  delete old.rounds[0].godResult;
  const historical = structuredClone(old.rounds);
  const restored = new TournamentEngine(state).getRoom(g.room.id);
  assert.equal(restored.god.id, godId);
  assert.equal(restored.totals[godId], 0);
  assert.deepEqual(restored.rounds, historical, 'no retroactive judge scores or history rewriting');
  assert.equal(restored.players.length, 8);
  assert.equal(JSON.stringify(restored).includes(g.judge.token), false);
  assert.deepEqual(new TournamentEngine(new TournamentEngine(state).serialize()).getRoom(g.room.id), restored, 'normalization is stable across restarts');
});

test('only the judge can choose an unused and unbanned God ability after the eight picks', () => {
  const g = game();
  reject(g, g.judge, 'choose_god_role', { roleId: 19 }, 409);
  firstPregame(g);
  reject(g, g.players[0], 'choose_god_role', { roleId: 19 }, 403);
  reject(g, g.judge, 'choose_god_role', { roleId: 1 }, 409);
  reject(g, g.judge, 'choose_god_role', { roleId: g.room.current.picks[g.ids[0]] }, 409);
  reject(g, g.judge, 'choose_god_role', { roleId: GOD_ROLE_ID }, 400);
  choose(g, 19);
  assert.equal(g.room.current.god.borrowedRoleId, 19);
  choose(g, 20);
  assert.equal(g.room.current.god.borrowedRoleId, 20, 'unsubmitted ability choices can be revised');
  assert.equal(Object.keys(g.room.current.picks).length, 8, 'God is never inserted into the game picks');
  g.action(g.judge, 'start_game');
  reject(g, g.judge, 'choose_god_role', { roleId: 19 }, 409);
  assert.equal(g.room.current.god.borrowedRoleId, 20);
});

test('God may immediately borrow during first draw once server results exist, without waiting for the client reveal', () => {
  const g = game(1);
  g.action(g.judge, 'begin_ban');
  for (const [index, playerId] of g.room.current.banOrder.entries()) g.action(g.judge, 'ban', { playerId, roles: [index + 1] });
  g.action(g.judge, 'advance');
  assert.equal(g.room.phase, 'draw');
  assert.equal(Object.keys(g.room.current.picks).length, 8);
  const drawStart = g.room.current.drawStartedAt;
  const picks = structuredClone(g.room.current.picks);
  reject(g, g.players[0], 'choose_god_role', { roleId: 9 }, 403);
  reject(g, g.judge, 'choose_god_role', { roleId: 1 }, 409);
  reject(g, g.judge, 'choose_god_role', { roleId: Object.values(picks)[0] }, 409);
  choose(g, 9);
  assert.equal(g.room.phase, 'draw');
  assert.equal(g.room.current.god.borrowedRoleId, 9);
  assert.ok(g.room.current.god.chosenAt);
  assert.equal(g.room.current.drawStartedAt, drawStart, 'choosing God does not restart anyone reveal animation');
  assert.deepEqual(g.room.current.picks, picks);
  reject(g, g.judge, 'request_god_skill', { payload: { effectiveRound: 9, targetId: g.ids[0] } }, 409);
  g.action(g.judge, 'advance');
  assert.equal(g.room.phase, 'pregame');
  assert.equal(g.room.current.god.borrowedRoleId, 9, 'advance preserves the already chosen remaining animal');
});

test('manual draw clears an unsubmitted God choice that becomes a selected player animal, preserving rejected audit records', () => {
  const g = game(1);
  g.action(g.judge, 'begin_ban');
  for (const [index, playerId] of g.room.current.banOrder.entries()) g.action(g.judge, 'ban', { playerId, roles: [index + 1] });
  g.action(g.judge, 'advance');
  choose(g, 9);
  const previousStart = g.room.current.drawStartedAt;
  const oldRejected = { id: 'old-rejected', actorType: 'god', ownerId: g.room.god.id, playerId: null, roleId: 9, kind: 'use', status: 'rejected', payload: {}, replies: [{ note: '已拒绝审核记录' }] };
  g.engine.rooms[g.room.id].current.skills.push(oldRejected);
  g.engine.rooms[g.room.id].current.notices.push({ requestId: 'obsolete-god', actorType: 'god', roleId: 9, summary: '旧未绑定元数据' });
  g.engine.randomInt = max => max - 1;
  g.action(g.judge, 'draw');
  assert.ok(Object.values(g.room.current.picks).includes(9));
  assert.equal(g.room.current.god.borrowedRoleId, null);
  assert.equal(g.room.current.god.chosenAt, undefined);
  assert.equal(g.room.current.god.boundPlayerId, null);
  assert.equal(g.room.current.godResult, null);
  assert.equal(g.room.current.notices.some(notice => notice.actorType === 'god'), false);
  assert.deepEqual(g.engine.serialize().rooms[g.room.id].current.skills.find(request => request.id === oldRejected.id), oldRejected);
  assert.ok(Date.parse(g.room.current.drawStartedAt) > Date.parse(previousStart));
  reject(g, g.judge, 'choose_god_role', { roleId: 9 }, 409);
  choose(g, 19);
  assert.equal(g.room.current.god.borrowedRoleId, 19);
});

test('old draw states without complete results cannot borrow, while stored active God declarations lock selection and redraw', () => {
  const g = game(1);
  g.action(g.judge, 'begin_ban');
  for (const [index, playerId] of g.room.current.banOrder.entries()) g.action(g.judge, 'ban', { playerId, roles: [index + 1] });
  const saved = g.engine.serialize();
  const old = saved.rooms[g.room.id];
  old.phase = 'draw'; old.current.picks = {};
  const unassigned = new TournamentEngine(saved);
  assert.throws(() => unassigned.action(g.room.id, g.judge.token, { type: 'choose_god_role', roleId: 19, revision: old.revision }), error => error.status === 409);
  g.action(g.judge, 'advance');
  const active = g.engine.rooms[g.room.id];
  active.current.god.borrowedRoleId = 19;
  active.current.skills.push({ id: 'saved-active', actorType: 'god', ownerId: active.god.id, playerId: null, roleId: 19, kind: 'use', declarationPhase: 'pre', declaredBeforeBinding: true, status: 'approved', payload: { targetId: g.ids[0] } });
  reject(g, g.judge, 'choose_god_role', { roleId: 20 }, 409);
  reject(g, g.judge, 'draw', {}, 409);
});

test('first-round binding uses the complete round-eight order including eliminated players and locks the target', () => {
  const g = game();
  firstPregame(g);
  reject(g, g.judge, 'bind_god', { gameRound: 8, alivePlayerIds: g.ids }, 409);
  g.action(g.judge, 'start_game');
  reject(g, g.players[0], 'bind_god', { gameRound: 8, alivePlayerIds: g.ids }, 403);
  reject(g, g.judge, 'bind_god', { gameRound: 7, alivePlayerIds: g.ids }, 409);
  reject(g, g.judge, 'bind_god', { gameRound: 9, alivePlayerIds: g.ids }, 409);
  reject(g, g.judge, 'bind_god', { gameRound: 8, alivePlayerIds: [g.ids[0], g.ids[0]] }, 400);
  reject(g, g.judge, 'bind_god', { gameRound: 8, alivePlayerIds: ['foreign'] }, 400);
  reject(g, g.judge, 'bind_god', { gameRound: 8, alivePlayerIds: g.ids.slice(0, 7) }, 409);
  g.action(g.judge, 'rank', { rank: 8, playerId: g.ids[7] });
  g.action(g.judge, 'record_combat', { killerId: g.ids[0], victimId: g.ids[6], gameRound: 7, lethal: true });
  g.action(g.judge, 'record_combat', { killerId: g.ids[0], victimId: g.ids[5], gameRound: 8, lethal: true });
  const livingOrder = [g.ids[5], g.ids[4], g.ids[3], g.ids[2], g.ids[0], g.ids[1]];
  reject(g, g.judge, 'bind_god', { gameRound: 8, alivePlayerIds: livingOrder }, 409);
  const completeOrder = [...livingOrder, g.ids[6], g.ids[7]];
  bindFirst(g, completeOrder);
  assert.equal(g.room.current.god.boundPlayerId, g.ids[7]);
  assert.equal(g.room.current.god.boundAtGameRound, 8);
  assert.equal(g.room.current.god.bindingSource, 'round-eight');
  assert.deepEqual(g.room.current.god.alivePlayerIds, livingOrder);
  assert.deepEqual(g.room.current.god.rankingsAtBinding, completeOrder);
  reject(g, g.judge, 'bind_god', { gameRound: 8, alivePlayerIds: [...livingOrder].reverse() }, 409);
});

test('choosing an ability requires first-round binding before finish, while binding alone already earns full final score', () => {
  const g = game(1);
  firstPregame(g);
  choose(g, 19);
  g.action(g.judge, 'start_game');
  reject(g, g.judge, 'finish_game', {}, 409);
  const bound = g.ids[7];
  bindFirst(g);
  finish(g, [bound, ...g.ids.slice(0, 7)]);
  g.action(g.judge, 'adjust', { playerId: bound, value: -2, note: '裁判核验额外扣分' });
  const source = g.engine.results(g.engine.getPrivateRoom(g.room.id)).find((result) => result.playerId === bound);
  const result = g.room.current.godResult;
  assert.equal(result.kind, 'god');
  assert.equal(result.playerId, g.room.god.id);
  assert.equal(result.boundPlayerId, bound);
  assert.equal(result.borrowedRoleId, 19);
  assert.equal(result.roleId, GOD_ROLE_ID);
  for (const key of ['rank', 'baseScore', 'skillScore', 'adjustment', 'finalScore', 'note', 'trace']) assert.deepEqual(result[key], source[key]);
  g.action(g.judge, 'confirm_settlement');
  assert.equal(g.room.rounds[0].results.length, 8);
  assert.equal(g.room.current.skillResults.length, 8);
  assert.equal(g.room.rounds[0].godResult.finalScore, 7);
  assert.equal(g.room.totals[g.room.god.id], 7);
  assert.deepEqual(g.room.winnerIds.sort(), [bound, g.ids[0], g.room.god.id].sort(), 'God participates in tied championship standings');
  reject(g, g.judge, 'confirm_settlement', {}, 409);
  const restored = new TournamentEngine(g.engine.serialize()).getRoom(g.room.id);
  assert.deepEqual(restored.rounds[0].godResult, g.room.rounds[0].godResult);
  assert.deepEqual(restored.rounds[0].god, g.room.rounds[0].god);
});

test('later-round binding uses the cumulative eighth player, including deterministic ties, but not the judge', () => {
  const g = game(3);
  firstPregame(g);
  g.action(g.judge, 'start_game');
  bindFirst(g);
  finish(g);
  const [p1, , , , , , p7, p8] = g.ids;
  g.action(g.judge, 'adjust', { playerId: p7, value: -1 });
  g.action(g.judge, 'confirm_settlement');
  assert.equal(g.room.totals[p7], g.room.totals[p8]);
  const tieExpected = [p7, p8].sort((a, b) => g.room.players.find((player) => player.id === b).number - g.room.players.find((player) => player.id === a).number)[0];
  assert.equal(g.room.current.pickOrder.length, 8);
  assert.equal(g.room.current.banOrder.length, 2);
  assert.equal(g.room.current.pickOrder.includes(g.room.god.id), false);
  laterPregame(g);
  assert.equal(g.room.current.god.boundPlayerId, tieExpected);
  assert.equal(g.room.current.god.boundAtGameRound, 1);
  assert.equal(g.room.current.god.bindingSource, 'total-score');
  reject(g, g.judge, 'bind_god', { gameRound: 8, alivePlayerIds: g.ids }, 409);
  g.action(g.judge, 'start_game');
  // Give a previously high scorer a very low total, demonstrating cumulative rather than last-round placement selection.
  finish(g, [...g.ids.slice(1), p1]);
  g.action(g.judge, 'adjust', { playerId: p1, value: -100 });
  g.action(g.judge, 'confirm_settlement');
  assert.ok(g.room.totals[g.room.god.id] > g.room.totals[p1]);
  laterPregame(g);
  assert.equal(g.room.current.god.boundPlayerId, p1);
  assert.equal(g.room.current.banOrder[0], p1);
  assert.equal(g.room.current.god.borrowedRoleId, null, 'a fresh game does not inherit a prior ability choice');
});

test('an unselected God ability can still mirror a bound player, and overtime resets choice and binds anew', () => {
  const g = game(1);
  firstPregame(g);
  g.action(g.judge, 'start_game');
  bindFirst(g);
  finish(g);
  g.action(g.judge, 'confirm_settlement');
  assert.equal(g.room.rounds[0].god.borrowedRoleId, null);
  assert.equal(g.room.rounds[0].godResult.finalScore, 1);
  const total = g.room.totals[g.room.god.id];
  g.action(g.judge, 'add_overtime');
  assert.equal(g.room.roundNumber, 2);
  assert.equal(g.room.current.god.boundPlayerId, null);
  assert.equal(g.room.current.godResult, null);
  assert.equal(g.room.totals[g.room.god.id], total);
  laterPregame(g);
  assert.equal(g.room.current.god.boundPlayerId, g.ids[7]);
  assert.equal(g.room.current.pickOrder.includes(g.room.god.id), false);
});

test('God and the symbiotic player each retain their own ability request and evidence workflow', () => {
  const g = game(1, 1, false);
  firstPregame(g);
  choose(g, 19);
  const bound = g.ids[7];
  const target = g.ids[0];
  reject(g, g.players[7], 'request_god_skill', { payload: { targetId: target } }, 403);
  g.action(g.judge, 'request_god_skill', { payload: { targetId: target } });
  const godRequest = g.room.current.skills.at(-1);
  assert.equal(godRequest.actorType, 'god');
  assert.equal(godRequest.ownerId, g.room.god.id);
  assert.equal(godRequest.playerId, null);
  assert.equal(godRequest.awaitingBinding, true);
  assert.equal(godRequest.roleId, 19);
  assert.equal(godRequest.status, 'pending', 'judge initiation still requires the ordinary confirmation workflow');
  reject(g, g.judge, 'choose_god_role', { roleId: 20 }, 409);
  reject(g, g.judge, 'request_god_skill', { payload: { targetId: target } }, 409);
  reject(g, g.players[0], 'reply_skill', { requestId: godRequest.id, note: '目标不能自动取得 God 申请协作权限' }, 403);
  g.action(g.judge, 'require_skill_evidence', { requestId: godRequest.id, required: true });
  reject(g, g.judge, 'resolve_skill', { requestId: godRequest.id, approved: true }, 409);
  g.action(g.players[0], 'reply_skill', { requestId: godRequest.id, note: '收到共生能力目标通知' });
  g.action(g.judge, 'require_skill_evidence', { requestId: godRequest.id, required: false });
  reject(g, g.players[0], 'reply_skill', { requestId: godRequest.id, note: '截图协作取消后不能继续回复' }, 403);
  g.action(g.judge, 'resolve_skill', { requestId: godRequest.id, approved: true });
  reject(g, g.judge, 'request_god_skill', { payload: { targetId: g.ids[1] } }, 409);
  g.action(g.judge, 'start_game');
  bindFirst(g);
  assert.equal(g.room.current.skills.find(skill => skill.id === godRequest.id).playerId, bound);
  assert.equal(g.room.current.skills.find(skill => skill.id === godRequest.id).effectStartRound, 9);
  reject(g, g.players[7], 'reply_skill', { requestId: godRequest.id, note: '共生对象不是 God 申请人' }, 403);
  reject(g, g.players[7], 'request_skill', { actorType: 'god', ownerId: g.room.god.id, payload: { targetId: target } }, 409);
  finish(g, [bound, target, ...g.ids.slice(1, 7)]);
  assert.equal(g.room.current.skillResults.find((result) => result.playerId === bound).skillScore, -1);
  assert.equal(g.room.current.skillResults.find((result) => result.playerId === target).skillScore, 1);
  assert.equal(g.room.current.godResult.skillScore, -1);
  assert.equal(g.room.current.godResult.finalScore, 8);
  g.action(g.judge, 'confirm_settlement');
  assert.deepEqual(g.room.winnerIds.sort(), [bound, target, g.room.god.id].sort());
  assert.equal(g.room.rounds[0].skills.find(skill => skill.id === godRequest.id).ownerId, g.room.god.id);
});

test('pending ordinary and God requests have independent once-only namespaces in later games', () => {
  const g = game(2, 1, false);
  firstPregame(g);
  g.action(g.judge, 'start_game');
  finish(g);
  g.action(g.judge, 'confirm_settlement');
  laterPregame(g, [1, 2, 3, 5, 6, 7, 8, 4]);
  const bound = g.room.current.god.boundPlayerId;
  assert.equal(bound, g.ids[7]);
  choose(g, 19);
  g.action(g.judge, 'request_god_skill', { payload: { targetId: g.ids[0] } });
  const godRequest = g.room.current.skills.at(-1);
  assert.equal(godRequest.actorType, 'god');
  g.action(g.players[7], 'request_skill', { actorType: 'god', ownerId: g.room.god.id, payload: { targetId: g.ids[1] } });
  const own = g.room.current.skills.at(-1);
  assert.notEqual(own.actorType, 'god', 'ordinary player requests cannot forge the special role');
  assert.equal(own.roleId, 4);
  assert.equal(own.playerId, bound);
  assert.equal(g.room.current.skills.filter((request) => request.status === 'pending').length, 2);
  reject(g, g.players[7], 'request_skill', { payload: { targetId: g.ids[2] } }, 409);
  reject(g, g.judge, 'start_game', {}, 409);
  g.action(g.judge, 'resolve_skill', { requestId: godRequest.id, approved: false });
  choose(g, 20);
  g.action(g.judge, 'request_god_skill', { payload: {} });
  g.action(g.judge, 'resolve_skill', { requestId: g.room.current.skills.at(-1).id, approved: true });
  g.action(g.judge, 'resolve_skill', { requestId: own.id, approved: true });
  reject(g, g.players[7], 'request_skill', { payload: { targetId: g.ids[2] } }, 409);
  g.action(g.judge, 'start_game');
});

test('God skunk is declared pregame and never charges blood lost in the first eight rounds', () => {
  const g = game(1);
  firstBorrowedPregame(g, 21);
  g.action(g.judge, 'request_god_skill', { payload: {} });
  const skillRequestId = g.room.current.skills.at(-1).id;
  g.action(g.judge, 'resolve_skill', { requestId: skillRequestId, approved: true });
  g.action(g.judge, 'start_game');
  const bound = g.ids[7];
  g.action(g.judge, 'record_combat', { gameRound: 7, killerId: g.ids[0], victimId: bound, damage: 10, lethal: false });
  bindFirst(g);
  reject(g, g.players[7], 'report_skunk_damage', { skillRequestId, entries: [{ killerId: g.ids[1] }] }, 403);
  reject(g, g.judge, 'report_skunk_damage', { skillRequestId, entries: [{ gameRound: 8, killerId: g.ids[0], damage: 10 }] }, 409);
  g.action(g.judge, 'record_combat', { gameRound: 9, killerId: g.ids[0], victimId: bound, damage: 9, lethal: false });
  g.action(g.judge, 'report_skunk_damage', { skillRequestId, entries: [{ gameRound: 9, killerId: g.ids[1], damage: 10 }, { gameRound: 10, outcome: 'win' }, { gameRound: 11, outcome: 'tie' }] });
  const report = g.room.current.damageReports.at(-1);
  assert.equal(report.status, 'approved');
  assert.equal(report.actorType, 'god');
  assert.equal(report.ownerId, g.room.god.id);
  assert.equal(report.skillRequestId, skillRequestId);
  finish(g);
  const scores = new Map(g.room.current.skillResults.map((result) => [result.playerId, result.skillScore]));
  assert.equal(scores.get(g.ids[0]), -1, 'only automatic panda applies; pre-entry damage cannot combine with nine post-entry damage');
  assert.equal(scores.get(g.ids[1]), -2, 'automatic panda and qualifying God反甲 each subtract one');
  assert.equal(g.room.current.combatEvents.length, 2, 'reports never invent combat facts');
  const trace = g.room.current.skillTrace.find((entry) => entry.playerId === g.ids[1] && entry.roleId === 21);
  assert.equal(trace.actorType, 'god');
  assert.equal(trace.ownerId, g.room.god.id);
  g.action(g.judge, 'confirm_settlement');
  assert.equal(g.room.rounds[0].damageReports[0].playerId, bound);
  assert.equal(g.room.rounds[0].godResult.finalScore, 2, 'automatic panda adds one to the last-place host');
});

test('God copied rabbit follows separate copy, next-round declaration, target revision and gold approval', () => {
  const g = game(1, 1, false);
  firstBorrowedPregame(g, 7, [9]);
  const rabbit = g.room.players.find((player) => g.room.current.picks[player.id] === 9);
  assert.ok(rabbit);
  g.action(g.judge, 'request_god_skill', { payload: { mode: 'copy', targetId: rabbit.id } });
  const copy = g.room.current.skills.at(-1);
  assert.equal(copy.payload.copiedRoleId, 9);
  g.action(g.judge, 'resolve_skill', { requestId: copy.id, approved: true });
  g.action(g.judge, 'start_game');
  bindFirst(g);
  reject(g, g.judge, 'request_god_skill', { payload: { mode: 'use', gameRound: 7, effectiveRound: 8 } }, 409);
  g.action(g.judge, 'request_god_skill', { payload: { mode: 'use', gameRound: 8, effectiveRound: 9 } });
  const use = g.room.current.skills.at(-1);
  assert.equal(use.roleId, 7);
  assert.equal(use.payload.copiedRoleId, 9);
  assert.deepEqual(use.targetIds, []);
  const target = g.ids[0];
  g.action(g.judge, 'revise_skill', { requestId: use.id, payload: { targetId: target } });
  reject(g, g.judge, 'resolve_skill', { requestId: use.id, approved: true }, 400);
  g.action(g.judge, 'resolve_skill', { requestId: use.id, approved: true, payload: { canUpgrade: false } });
  const notice = g.room.current.notices.find((item) => item.requestId === use.id);
  assert.equal(notice.actorType, 'god');
  assert.equal(notice.ownerId, g.room.god.id);
  assert.equal(notice.ineffective, true);
  assert.equal(notice.consumed, true);
  assert.deepEqual(notice.targetIds, [target]);
  finish(g);
  g.action(g.judge, 'confirm_settlement');
  assert.equal(g.room.rounds[0].skills.filter(skill => skill.actorType === 'god').length, 2);
  assert.equal(g.room.rounds[0].skills.find(skill => skill.id === use.id).payload.copiedRoleId, 9);
  assert.equal(g.room.rounds[0].skills.filter(skill => skill.automatic).length, 4, 'native bear, armadillo, hedgehog and panda also activate');
});

test('first-round God does not reopen expired opening skills, and panda never retroactively scores eliminated players', () => {
  for (const roleId of [15]) {
    const g = game(1);
    firstBorrowedPregame(g, roleId);
    g.action(g.judge, 'start_game');
    bindFirst(g);
    reject(g, g.judge, 'request_god_skill', { payload: { targetId: g.ids[0] } }, 409);
  }
  const g = game(1);
  firstBorrowedPregame(g, 20);
  g.action(g.judge, 'request_god_skill', { payload: {} });
  g.action(g.judge, 'resolve_skill', { requestId: g.room.current.skills.at(-1).id, approved: true });
  g.action(g.judge, 'start_game');
  const eliminated = g.ids[6];
  g.action(g.judge, 'rank', { rank: 8, playerId: eliminated });
  // This timing-only fixture uses the referee's explicit fallback. Complete
  // leaderboard selection, including eliminated players, is covered separately.
  g.action(g.judge, 'bind_god', { gameRound: 8, playerId: g.ids[7] });
  const bound = g.room.current.god.boundPlayerId;
  const rankings = [bound, ...g.ids.filter((id) => ![bound, eliminated].includes(id)), eliminated];
  finish(g, rankings);
  assert.equal(g.room.current.skillResults.find((result) => result.playerId === eliminated).skillScore, 0);
  assert.equal(g.room.current.godResult.skillScore, 1);
  assert.equal(g.room.current.godResult.finalScore, 10);
});

test('first-round God turtle becomes active automatically and can bind its real host without a manual declaration', () => {
  const g = game(1);
  firstBorrowedPregame(g, 5);
  g.action(g.judge, 'start_game');
  const requestId = g.room.current.skills.find(request => request.actorType === 'god').id;
  bindFirst(g);
  const request = g.room.current.skills.find(request => request.id === requestId);
  assert.equal(request.automatic, true);
  assert.equal(request.status, 'approved');
  assert.deepEqual(request.payload, {});
  assert.equal(request.playerId, g.room.current.god.boundPlayerId);
  assert.equal(request.effectStatus, 'active');
  assert.equal(request.effectStartRound, 9);
  assert.equal(request.collaboration, undefined);
  assert.equal(g.room.current.notices.some(notice => notice.requestId === requestId), false);
  reject(g, g.judge, 'request_god_skill', { payload: {} }, 409);
});

test('God consecutive-target restrictions follow the scoring identity even when a later round changes its host', () => {
  const g = game(2);
  firstBorrowedPregame(g, 3);
  const target = g.ids[1];
  g.action(g.judge, 'request_god_skill', { payload: { targetId: target } });
  g.action(g.judge, 'resolve_skill', { requestId: g.room.current.skills.at(-1).id, approved: true });
  g.action(g.judge, 'start_game');
  bindFirst(g);
  const oldBound = g.room.current.god.boundPlayerId;
  finish(g);
  g.action(g.judge, 'adjust', { playerId: g.ids[0], value: -100 });
  g.action(g.judge, 'confirm_settlement');
  laterPregame(g, [1, 2, 4, 5, 6, 7, 8, 9], [3]);
  assert.notEqual(g.room.current.god.boundPlayerId, oldBound);
  choose(g, 3);
  reject(g, g.judge, 'request_god_skill', { payload: { targetId: target } }, 400);
  g.action(g.judge, 'request_god_skill', { payload: { targetId: g.ids[2] } });
  assert.equal(g.room.current.skills.at(-1).actorType, 'god');
});

test('legacy ongoing later games migrate a current symbiosis from settled totals without rewriting old games or completed finals', () => {
  const g = game(3);
  firstPregame(g);
  g.action(g.judge, 'start_game');
  finish(g);
  g.action(g.judge, 'confirm_settlement');
  laterPregame(g);
  const original = g.engine.serialize();
  const godId = g.room.god.id;
  const expected = g.ids[7];
  const old = original.rooms[g.room.id];
  delete old.god;
  delete old.current.god;
  delete old.current.godResult;
  delete old.totals[godId];
  for (const round of old.rounds) {
    delete round.god;
    delete round.godResult;
  }
  const history = structuredClone(old.rounds);
  const totals = structuredClone(old.totals);
  for (const phase of ['pregame', 'playing', 'postgame', 'settlement']) {
    const state = structuredClone(original);
    state.rooms[g.room.id].phase = phase;
    const migrated = new TournamentEngine(state).getRoom(g.room.id);
    assert.equal(migrated.god.id, godId);
    assert.equal(migrated.current.god.boundPlayerId, expected);
    assert.equal(migrated.current.god.boundAtGameRound, 1);
    assert.equal(migrated.current.god.bindingSource, 'total-score');
    assert.equal(migrated.totals[godId], 0);
    assert.deepEqual(migrated.rounds, history);
    for (const playerId of g.ids) assert.equal(migrated.totals[playerId], totals[playerId]);
  }
  const finalState = structuredClone(original);
  finalState.rooms[g.room.id].phase = 'finished';
  finalState.rooms[g.room.id].winnerIds = [g.ids[0]];
  const finished = new TournamentEngine(finalState).getRoom(g.room.id);
  assert.equal(finished.current.god.boundPlayerId, null);
  assert.deepEqual(finished.rounds, history);
  assert.deepEqual(finished.winnerIds, [g.ids[0]]);
});

test('new rooms require pregame God selection, approve null-subject declarations, preserve rankings while awaiting timing, and enable later opening skills', () => {
  const g = game(2, 2, false);
  firstPregame(g);
  assert.equal(g.room.settings.godWorkflowVersion, 2);
  assert.equal(g.room.current.god.effectStartRound, 9);
  reject(g, g.judge, 'start_game', {}, 409);
  choose(g, 19);
  g.action(g.judge, 'request_god_skill', { payload: { targetId: g.ids[0] } });
  const declaration = g.room.current.skills.at(-1);
  assert.equal(declaration.playerId, null);
  assert.equal(declaration.declarationPhase, 'pre');
  assert.equal(declaration.awaitingBinding, true);
  reject(g, g.judge, 'start_game', {}, 409);
  g.action(g.judge, 'resolve_skill', { requestId: declaration.id, approved: true });
  assert.equal(g.room.current.skills.at(-1).effectStatus, 'awaiting_binding');
  const restoredPre = new TournamentEngine(g.engine.serialize()).getRoom(g.room.id);
  assert.equal(restoredPre.current.skills.at(-1).playerId, null);
  assert.equal(restoredPre.current.skills.at(-1).status, 'approved');
  g.action(g.judge, 'start_game');
  bindFirst(g);
  const host = g.ids[7];
  const rankings = [host, ...g.ids.filter(id => id !== host)];
  for (const [index, playerId] of rankings.entries()) g.action(g.judge, 'rank', { rank: index + 1, playerId });
  assert.deepEqual(g.room.current.rankings, rankings, 'the last placement must commit before missing timing can be supplied');
  assert.deepEqual(g.room.current.timingMissingPlayerIds, [rankings[1]]);
  reject(g, g.judge, 'finish_game', {}, 409);
  reject(g, g.players[0], 'set_elimination_round', { playerId: rankings[1], gameRound: 8 }, 403);
  g.action(g.judge, 'set_elimination_round', { playerId: rankings[1], gameRound: 8 });
  assert.equal(g.room.current.skills.at(-1).effectStatus, 'ineffective');
  g.action(g.judge, 'finish_game');
  g.action(g.judge, 'prepare_settlement');
  assert.equal(g.room.current.godResult.skillScore, 0, 'a bound God earns the host score but no own effect in a game ending at round eight');
  g.action(g.judge, 'adjust', { playerId: host, value: -2 });
  g.action(g.judge, 'confirm_settlement');
  assert.equal(g.room.rounds[0].godResult.finalScore, 7);
  assert.equal(g.room.rounds[0].eliminationRounds[rankings[1]], 8);
  assert.equal(g.room.rounds[0].skills.at(-1).declaredBeforeBinding, true);
  assert.deepEqual(new TournamentEngine(g.engine.serialize()).getRoom(g.room.id).rounds, g.room.rounds);
  laterPregame(g, [1, 2, 3, 4, 6, 7, 8, 9], [16]);
  assert.equal(g.room.current.god.effectStartRound, 1);
  assert.ok(g.room.current.god.boundPlayerId);
  reject(g, g.judge, 'start_game', {}, 409);
  choose(g, 16);
  g.action(g.judge, 'request_god_skill', { payload: { targetId: g.ids[0] } });
  g.action(g.judge, 'resolve_skill', { requestId: g.room.current.skills.at(-1).id, approved: true });
  assert.equal(g.room.current.skills.at(-1).effectStatus, 'active');
  assert.equal(g.room.current.notices.at(-1).effectiveFromRound, 1);
  const openingRequest = g.room.current.skills.at(-1);
  reject(g, g.judge, 'start_game', {}, 409);
  g.action(g.players[0], 'acknowledge_skill_collaboration', { requestId: openingRequest.id });
  g.action(g.judge, 'start_game');
  reject(g, g.judge, 'choose_god_role', { roleId: 19 }, 409);
});

test('God postgame timing correction clears stale inactivity, waits for the actual end round, and keeps registered placements and historical attribution', () => {
  const g = game(1, 2);
  firstBorrowedPregame(g, 6);
  g.action(g.judge, 'start_game');
  bindFirst(g);
  for (const [index, playerId] of g.ids.entries()) g.action(g.judge, 'rank', { rank: index + 1, playerId });
  g.action(g.judge, 'finish_game');
  const runnerUp = g.ids[1];
  g.action(g.judge, 'set_elimination_round', { playerId: runnerUp, gameRound: 8 });
  g.action(g.judge, 'request_god_skill', { payload: { targetId: g.ids[0] } });
  g.action(g.judge, 'resolve_skill', { requestId: g.room.current.skills.at(-1).id, approved: true });
  const requestId = g.room.current.skills.at(-1).id;
  assert.equal(g.room.current.skills.at(-1).effectStatus, 'ineffective');
  g.action(g.judge, 'set_elimination_round', { playerId: runnerUp, gameRound: null });
  assert.equal(g.room.current.skills.at(-1).effectStatus, 'active');
  assert.deepEqual(g.room.current.timingMissingPlayerIds, [runnerUp]);
  assert.deepEqual(g.room.current.rankings, g.ids);
  reject(g, g.judge, 'prepare_settlement', {}, 409);
  g.action(g.judge, 'set_elimination_round', { playerId: runnerUp, gameRound: 9 });
  g.action(g.judge, 'prepare_settlement');
  assert.equal(g.room.current.godResult.skillScore, 2, 'host gains one from theft and one from automatic panda');
  assert.equal(g.room.current.skillResults.find(result => result.playerId === g.ids[0]).skillScore, 0, 'panda win bonus offsets theft');
  g.action(g.judge, 'confirm_settlement');
  assert.equal(g.room.rounds[0].skills.at(-1).id, requestId);
  assert.equal(g.room.rounds[0].eliminationRounds[runnerUp], 9);
  assert.equal(g.room.rounds[0].godResult.finalScore, 3);
});

test('automatic elephant waits for real timing and recalculates its existing preview without reactivation', () => {
  const g = game(1, 2);
  firstBorrowedPregame(g, 2);
  g.action(g.judge, 'start_game');
  const elephant = () => g.room.current.skills.find(request => request.actorType === 'god' && request.kind === 'use');
  const requestId = elephant().id;
  assert.equal(elephant().status, 'approved'); assert.equal(elephant().automaticReason, 'elimination_passive');
  assert.equal(elephant().awaitingBinding, true);
  bindFirst(g);
  const host = g.room.current.god.boundPlayerId;
  for (const [index, playerId] of g.ids.entries()) g.action(g.judge, 'rank', { rank: index + 1, playerId });
  for (const playerId of g.room.current.timingMissingPlayerIds.filter(id => id !== host)) g.action(g.judge, 'set_elimination_round', { playerId, gameRound: 20 - g.ids.indexOf(playerId) });
  assert.deepEqual(g.room.current.timingMissingPlayerIds, [host]);
  reject(g, g.judge, 'finish_game', {}, 409);
  reject(g, g.judge, 'request_god_skill', { payload: { rank: 8 } }, 409);
  g.action(g.judge, 'set_elimination_round', { playerId: host, gameRound: 8 });
  assert.equal(elephant().effectStatus, 'ineffective');
  g.action(g.judge, 'finish_game'); g.action(g.judge, 'prepare_settlement');
  assert.equal(g.room.current.godResult.finalScore, 2, 'round-eight elephant is inactive while ordinary panda still grants one point');
  g.action(g.judge, 'set_elimination_round', { playerId: host, gameRound: 9 });
  assert.equal(elephant().payload.gameRound, 9); assert.equal(elephant().effectStatus, 'active');
  assert.equal(elephant().id, requestId);
  assert.equal(g.room.current.godResult.finalScore, 4, 'elephant promotion and automatic panda both affect the host');
  g.action(g.judge, 'set_elimination_round', { playerId: host, gameRound: null });
  assert.equal(elephant().payload.gameRound, undefined);
  assert.deepEqual(g.room.current.timingMissingPlayerIds, [host]);
  assert.deepEqual(g.room.current.skillResults, []); assert.equal(g.room.current.godResult, null);
  reject(g, g.judge, 'confirm_settlement', {}, 409);
  g.action(g.judge, 'set_elimination_round', { playerId: host, gameRound: 9 });
  assert.equal(g.room.current.godResult.finalScore, 4); assert.equal(elephant().id, requestId);
  g.action(g.judge, 'confirm_settlement');
  assert.equal(g.room.rounds[0].eliminationRounds[host], 9);
  const restored = new TournamentEngine(g.engine.serialize()).getRoom(g.room.id);
  assert.equal(restored.rounds[0].skills.find(request => request.id === requestId).payload.gameRound, 9);
});

test('restoring an ongoing first game projects current God effect timing without rewriting saved declarations or historical scores', () => {
  const g = game(1);
  firstBorrowedPregame(g, 19);
  g.action(g.judge, 'request_god_skill', { payload: { targetId: g.ids[0] } });
  g.action(g.judge, 'resolve_skill', { requestId: g.room.current.skills.at(-1).id, approved: true });
  g.action(g.judge, 'start_game');
  bindFirst(g);
  const saved = g.engine.serialize();
  const legacy = saved.rooms[g.room.id];
  legacy.current.god.effectStartRound = 8;
  legacy.current.skills.at(-1).effectStartRound = 8;
  legacy.current.skills.at(-1).effectStatus = 'ineffective';
  legacy.current.skills.at(-1).ineffectiveReason = '旧缓存状态';
  const originalSkill = structuredClone(legacy.current.skills.at(-1));
  const originalTotals = structuredClone(legacy.totals);
  const restored = new TournamentEngine(saved);
  const view = restored.getRoom(g.room.id);
  assert.equal(view.current.god.effectStartRound, 9);
  assert.equal(view.current.skills.at(-1).effectStartRound, 9);
  assert.equal(view.current.skills.at(-1).effectStatus, 'active');
  assert.equal(view.current.skills.at(-1).ineffectiveReason, '');
  assert.deepEqual(restored.serialize().rooms[g.room.id].current.skills.at(-1), originalSkill);
  assert.deepEqual(view.totals, originalTotals);
  assert.deepEqual(view.rounds, []);
});
