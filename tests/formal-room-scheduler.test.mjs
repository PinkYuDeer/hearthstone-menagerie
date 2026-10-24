import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../lib/tournament.mjs';
import { formalPregameReadiness } from '../lib/formal-pregame-readiness.mjs';

function fixture(options = {}) {
  const engine = new TournamentEngine({}, { formalSettlementGuard: () => {}, randomInt: max => max - 1, ...options });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `自动房选手${index + 1}`, role: 'player' }));
  const id = engine.createRoom(actors[0].token, { title: '八人真实自动房', plannedRounds: 1,
    settings: { pregameConfirmationVersion: 1 } }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (index, type, payload = {}) => engine.action(id, actors[index].token, { type, ...payload, revision: room().revision });
  const seat = index => act(index, 'join', { seat: index + 1 });
  const advance = options => engine.advanceFormalRoom(id, options);
  const openReveal = () => { room().current.animalRefreshOpensAt = new Date(Date.now() - 1).toISOString(); };
  const ids = () => room().players.map(player => player.id);
  const toPregame = () => {
    actors.forEach((_, index) => seat(index));
    advance(); openReveal();
    actors.forEach((_, index) => act(index, 'confirm_draw_animal', { expectedRoleId: room().current.picks[ids()[index]] }));
    advance();
  };
  return { engine, actors, id, act, seat, advance, openReveal, ids, toPregame, get room() { return room(); } };
}

test('formal player creates an eight-seat room without gaining judge membership or creating a judge token', () => {
  const g = fixture();
  assert.equal(g.room.settings.automaticReferee, true);
  assert.equal(g.room.hostPlayerName, g.actors[0].name);
  assert.equal(g.room.judgeSessionToken, null);
  assert.deepEqual(g.room.judges, []);
  assert.equal(g.room.god.automatic, true);
  assert.equal(g.room.current.god.borrowedRoleId, null);
  assert.equal(g.engine.isJudge(g.room, g.actors[0]), false);
  assert.equal(Object.keys(g.engine.sessions).length, 8);
  assert.ok(Object.values(g.engine.sessions).every(session => session.role === 'player'));
  for (const type of ['draw', 'begin_ban', 'start_game', 'resolve_skill']) {
    assert.throws(() => g.act(0, type), error => error.status === 403);
  }
  const restored = new TournamentEngine(g.engine.serialize(), { formalSettlementGuard: () => {} });
  assert.deepEqual(restored.getPrivateRoom(g.id).judges, []);
  assert.equal(restored.isJudge(restored.getPrivateRoom(g.id), g.actors[0]), false);
  assert.equal(Object.keys(restored.sessions).length, 8);
});

test('eight real player sessions progress lobby, draw, preparation and play only after their actual confirmations', () => {
  const g = fixture(), beforeSessions = structuredClone(g.engine.sessions);
  for (let index = 0; index < 7; index++) g.seat(index);
  const before = g.engine.serialize();
  assert.deepEqual(g.advance().waiting, { code: 'players_required', reason: '等待八位真实选手入座' });
  assert.deepEqual(g.engine.serialize(), before);
  g.seat(7);
  const drawn = g.advance();
  assert.equal(drawn.advanced, true);
  assert.deepEqual(drawn.actions, ['begin_ban']);
  assert.equal(g.room.phase, 'draw');
  assert.equal(new Set(Object.values(g.room.current.picks)).size, 8);
  assert.equal(drawn.waiting.code, 'draw_ready');
  assert.throws(() => g.act(0, 'confirm_draw_animal', { expectedRoleId: g.room.current.picks[g.ids()[0]] }), /揭晓动画/);
  g.openReveal();
  for (let index = 0; index < 7; index++) g.act(index, 'confirm_draw_animal', { expectedRoleId: g.room.current.picks[g.ids()[index]] });
  assert.deepEqual(g.advance().waiting.playerIds, [g.ids()[7]]);
  assert.equal(g.room.phase, 'draw');
  g.act(7, 'confirm_draw_animal', { expectedRoleId: g.room.current.picks[g.ids()[7]] });
  const prepared = g.advance();
  assert.deepEqual(prepared.actions, ['advance']);
  assert.equal(prepared.waiting.code, 'pregame_confirmation');
  assert.equal(g.room.phase, 'pregame');
  const preparedState = g.engine.serialize();
  const waitingId = formalPregameReadiness(g.room).declinablePlayerIds[0];
  assert.ok(waitingId);
  for (const readiness of [g.ids().filter(id => id !== waitingId), [...g.ids(), g.ids()[0]], [...g.ids().slice(0, 7), 'foreign-player']]) {
    assert.equal(g.advance({ pregameReadyPlayerIds: readiness }).waiting.code, 'pregame_confirmation');
    assert.deepEqual(g.engine.serialize(), preparedState);
  }
  const played = g.advance({ pregameReadyPlayerIds: g.ids() });
  assert.deepEqual(played.actions, ['start_game']);
  assert.equal(g.room.phase, 'playing');
  assert.equal(g.room.current.god.borrowedRoleId, null);
  assert.ok(g.room.current.skills.every(request => request.automatic === true));
  assert.ok(g.room.current.skills.every(request => request.actorType !== 'god'));
  assert.deepEqual(g.engine.sessions, beforeSessions);
  assert.deepEqual(g.room.judges, []);
});

test('invalid pending declarations stay pending without persisting failed setup mutations', () => {
  const g = fixture({ autoConfirmScoreSkills: false }); g.toPregame();
  const source = g.ids().find(id => g.room.current.picks[id] === 3);
  assert.ok(source, 'deterministic genuine draw includes mouse');
  const sourceIndex = g.ids().indexOf(source);
  g.act(sourceIndex, 'request_skill', { payload: { targetId: g.ids().find(id => id !== source) } });
  assert.ok(g.room.current.skills.some(request => request.playerId === source && request.status === 'pending'));
  g.room.current.skills.find(request => request.playerId === source && request.status === 'pending').payload.targetId = 'foreign-player';
  const before = g.engine.serialize();
  const waiting = g.advance({ pregameReadyPlayerIds: g.ids() });
  assert.equal(waiting.advanced, false);
  assert.equal(waiting.waiting.code, 'declaration_validation');
  assert.match(waiting.waiting.reason, /选手|不存在/);
  assert.deepEqual(g.engine.serialize(), before);
  assert.deepEqual(g.advance({ pregameReadyPlayerIds: g.ids() }).waiting, waiting.waiting);
});

test('later automatic draft waits for actual staged selections and every crowd player readiness', () => {
  const g = fixture(); g.toPregame(); g.advance({ pregameReadyPlayerIds: g.ids() });
  g.room.plannedRounds = 2;
  g.ids().forEach((playerId, index) => g.engine.applyCompanionAction(g.id, { type: 'rank', playerId, rank: index + 1 }));
  for (const type of ['finish_game', 'prepare_settlement', 'confirm_settlement']) g.engine.applyCompanionAction(g.id, { type });
  assert.equal(g.room.phase, 'ban');
  assert.equal(g.advance().waiting.code, 'draft_choices');
  const choices = [{ roleId: 21, roles: [1] }, { roleId: 20, roles: [2, 3] }, { roleId: 19, roles: [4, 5, 6] }];
  for (const [index, choice] of choices.entries()) {
    const playerIndex = g.ids().indexOf(g.room.current.draftTurnId);
    g.act(playerIndex, 'stage_draft', { ...choice, confirmed: true });
    if (index < 2) assert.equal(g.advance().waiting.code, 'draft_choices');
  }
  assert.equal(g.room.phase, 'pick');
  const crowd = g.ids().filter(id => !g.room.current.lockedPickIds.includes(id));
  for (const [index, playerId] of crowd.entries()) g.act(g.ids().indexOf(playerId), 'pick', { roleId: index + 7 });
  const unready = g.advance();
  assert.equal(unready.advanced, false);
  assert.equal(unready.waiting.code, 'pick_ready');
  assert.deepEqual(unready.waiting.playerIds, crowd);
  for (const playerId of crowd.slice(0, -1)) g.act(g.ids().indexOf(playerId), 'confirm_pick_animal', {
    draftRound: 2, expectedRoleId: g.room.current.picks[playerId] });
  assert.deepEqual(g.advance().waiting.playerIds, [crowd.at(-1)]);
  g.act(g.ids().indexOf(crowd.at(-1)), 'confirm_pick_animal', { draftRound: 2, expectedRoleId: g.room.current.picks[crowd.at(-1)] });
  const prepared = g.advance();
  assert.deepEqual(prepared.actions, ['advance']);
  assert.equal(g.room.phase, 'pregame');
  assert.equal(prepared.waiting.code, 'pregame_confirmation');
  assert.equal(g.room.current.pickReadinessOverride, undefined);
});

test('virtual God stays out of human referee attendance and settlement points', () => {
  const g = fixture(); g.toPregame(); g.advance({ pregameReadyPlayerIds: g.ids() });
  g.ids().forEach((playerId, index) => g.engine.applyCompanionAction(g.id, { type: 'rank', playerId, rank: index + 1 }));
  for (const type of ['finish_game', 'prepare_settlement', 'confirm_settlement']) g.engine.applyCompanionAction(g.id, { type });
  assert.equal(g.room.phase, 'finished');
  assert.deepEqual(g.room.rounds[0].referees, []);
  assert.equal(g.room.rounds[0].god.automatic, true);
  assert.equal(g.room.rounds[0].godResult.automatic, true);
  assert.equal(g.room.rounds[0].godResult.finalScore, 0);
  const restored = new TournamentEngine(g.engine.serialize(), { formalSettlementGuard: () => {} });
  assert.deepEqual(restored.getPrivateRoom(g.id).judges, []);
});

test('ordinary engines keep judge-only creation and setup; formal judge-created rooms retain real judge compatibility', () => {
  const ordinary = new TournamentEngine();
  const player = ordinary.createSession({ name: '普通选手', role: 'player' });
  assert.throws(() => ordinary.createRoom(player.token, { title: '伪装自动房', settings: { automaticReferee: true } }), error => error.status === 403);
  const judge = ordinary.createSession({ name: '普通裁判', role: 'judge' });
  const id = ordinary.createRoom(judge.token, { title: '普通房', settings: { automaticReferee: true } }).id;
  const before = ordinary.serialize();
  assert.equal(ordinary.getPrivateRoom(id).settings.automaticReferee, undefined);
  assert.equal(ordinary.advanceFormalRoom(id).waiting.code, 'automatic_referee_disabled');
  assert.deepEqual(ordinary.serialize(), before);

  const formal = new TournamentEngine({}, { formalSettlementGuard: () => {} });
  const realJudge = formal.createSession({ name: '正式兼容裁判', role: 'judge' });
  const formalId = formal.createRoom(realJudge.token, { title: '兼容房' }).id;
  assert.equal(formal.isJudge(formal.getPrivateRoom(formalId), realJudge), true);
  assert.equal(formal.getPrivateRoom(formalId).god.automatic, undefined);
  assert.equal(formal.getPrivateRoom(formalId).judgeSessionToken, realJudge.token);
});
