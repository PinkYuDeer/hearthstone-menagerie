import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { DemoController, DemoTournamentEngine } from '../../lib/demo.mjs';
import { ANIMAL_ROLE_COUNT, ROLE_NAMES, activatePassiveSkills, pendingViperTargets, roleForSkill } from '../../lib/skills.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';
import { postgamePreparation } from '../../lib/postgame.mjs';

function fixture(seed = 29, plannedRounds = 3, Engine = TournamentEngine, engineOptions = {}) {
  let current = seed;
  const random = () => {
    current = Math.imul(current, 1664525) + 1013904223 >>> 0;
    return current / 4294967296;
  };
  const engine = new Engine({}, { randomInt: max => Math.floor(random() * max), ...engineOptions });
  const judge = engine.createSession({ name: '演示裁判', role: 'judge' });
  const created = engine.createRoom(judge.token, {
    title: '游客流程演示', plannedRounds,
    settings: { pregameConfirmationVersion: 1, postgameConfirmationVersion: 1 },
  });
  const controller = new DemoController(engine, { random });
  const act = (type, payload = {}) => engine.action(created.id, judge.token, { type, ...payload, revision: engine.getPrivateRoom(created.id).revision });
  return { engine, judge, id: created.id, controller, act, get room() { return engine.getPrivateRoom(created.id); } };
}

function fill(g) {
  for (let count = 0; count < 8; count++) assert.equal(g.controller.fillSeat(g.id, g.judge.token).changed, true);
}

function drain(g) {
  for (let count = 0; count < 250; count++) {
    const result = g.controller.step(g.id, g.judge.token);
    if (!result.more) return result;
  }
  assert.fail('demonstration driver did not stop for a manual confirmation');
}

function review(g) {
  for (const request of g.room.current.skills) {
    if (request.status !== 'pending') continue;
    g.act('resolve_skill', { requestId: request.id, approved: true });
    return true;
  }
  for (const [collection, action] of [['damageReports', 'resolve_skunk_damage'], ['combatReports', 'resolve_combat_report'], ['battleReports', 'resolve_skill_battle']]) {
    const report = (g.room.current[collection] ?? []).find(item => item.status === 'pending');
    if (report) { g.act(action, { reportId: report.id, approved: true }); return true; }
  }
  const check = postgamePreparation(g.room).combatChecks?.find(item => item.status === 'pending');
  if (check) {
    g.act('resolve_postgame_combat_check', { skillRequestId: check.skillRequestId, approved: true });
    return true;
  }
  if (['playing', 'postgame'].includes(g.room.phase)) {
    const poison = pendingViperTargets(g.room)[0];
    if (poison) {
      g.act('confirm_viper_target', { requestId: poison.id, payload: { targetId: g.room.players[0].id } });
      return true;
    }
  }
  if (g.room.phase === 'playing') {
    if (!g.room.current.god.boundPlayerId) {
      g.act('bind_god', { gameRound: 8, playerId: g.room.players.at(-1).id });
      return true;
    }
    const execution = g.room.current.skills.find(request => request.status === 'approved' && request.collaboration?.mode === 'two_step'
      && !request.collaboration.completedAt && request.collaboration.playerIds.every(id => request.collaboration.acknowledgedPlayerIds?.includes(id)));
    if (execution) {
      g.act('complete_skill_collaboration', { requestId: execution.id });
      return true;
    }
  }
  return false;
}

function play(g) {
  fill(g);
  let previousRound = 0;
  for (let actionCount = 0; actionCount < 1000; actionCount++) {
    const result = drain(g);
    if (g.room.phase === 'finished') return;
    if (review(g)) continue;
    const phase = g.room.phase;
    if (phase === 'lobby') g.act('draw');
    else if (phase === 'draw' || phase === 'pick') g.act('advance');
    else if (phase === 'pregame') {
      assert.equal(pregamePreparation(g.room).ready, true, result.message);
      g.act('start_game');
    } else if (phase === 'playing') {
      assert.equal(g.room.current.rankings.filter(Boolean).length, 8, result.message);
      g.act('finish_game');
    } else if (phase === 'postgame') {
      assert.equal(postgamePreparation(g.room).ready, true, result.message);
      g.act('prepare_settlement');
    } else if (phase === 'settlement') {
      assert.equal(g.room.rounds.length, previousRound);
      g.act('confirm_settlement');
      previousRound++;
    } else assert.fail(`unhandled manual stop: ${phase}: ${result.message}`);
  }
  assert.fail('demonstration did not finish');
}

test('one-seat fill uses distinct real bot sessions and waits for manual draw', () => {
  const g = fixture();
  fill(g);
  assert.equal(g.room.phase, 'lobby');
  assert.equal(new Set(g.room.players.map(player => player.name)).size, 8);
  assert.equal(new Set(g.room.players.map(player => player.seat)).size, 8);
  for (const player of g.room.players) {
    assert.match(player.name, /^[^#]+#[1-9]\d{3}$/u);
    assert.equal(g.engine.session(player.sessionToken).role, 'player');
    assert.equal(player.connected, true);
  }
  const before = g.engine.serialize();
  const result = g.controller.fillSeat(g.id, g.judge.token);
  assert.equal(result.changed, false);
  assert.deepEqual(g.engine.serialize(), before);
  assert.equal(g.controller.step(g.id, g.judge.token).more, false);
  assert.deepEqual(g.engine.serialize(), before);
});

test('explicit demonstration seats respect occupancy and validation without creating spare bot identities', () => {
  const g = fixture();
  const joined = g.controller.fillSeat(g.id, g.judge.token, 7);
  assert.equal(joined.changed, true);
  assert.equal(g.room.players[0].seat, 7);
  assert.equal(joined.playerId, g.room.players[0].id);
  assert.match(joined.name, /^[^#]+#[1-9]\d{3}$/u);
  const before = g.engine.serialize();
  assert.throws(() => g.controller.fillSeat(g.id, g.judge.token, 7), { status: 409 });
  for (const seat of [0, 9, 'invalid', null]) assert.throws(() => g.controller.fillSeat(g.id, g.judge.token, seat), { status: 400 });
  assert.deepEqual(g.engine.serialize(), before);
  assert.equal(g.controller.state(g.id).bots.size, 1);
  for (let seat = 1; seat <= 8; seat++) if (seat !== 7) g.controller.fillSeat(g.id, g.judge.token, seat);
  assert.equal(g.room.players.length, 8);
  assert.equal(g.room.players.find(player => player.id === joined.playerId).seat, 7);
  g.act('draw');
  const drawn = g.engine.serialize();
  assert.throws(() => g.controller.fillSeat(g.id, g.judge.token, 1), { status: 409 });
  assert.deepEqual(g.engine.serialize(), drawn);
});

test('only the isolated demo engine keeps a manual visitor as number one without fixing the other drawn numbers', () => {
  const assignments = new Set();
  for (const seed of [1, 29, 97]) {
    const g = fixture(seed, 3, DemoTournamentEngine);
    const joined = g.controller.fillSeat(g.id, g.judge.token, 7);
    g.engine.demoOpeningPlayerId = joined.playerId;
    for (let seat = 1; seat <= 8; seat++) if (seat !== 7) g.controller.fillSeat(g.id, g.judge.token, seat);
    for (let draw = 0; draw < 2; draw++) {
      g.act('draw');
      const me = g.room.players.find(player => player.id === joined.playerId);
      assert.equal(me.number, 1);
      assert.equal(me.seat, 7);
      assert.equal(me.name, joined.name);
      assert.equal(g.room.current.picks[me.id], 2);
      assert.deepEqual([...g.room.players].sort((a, b) => a.number - b.number).map(player => g.room.current.picks[player.id]), [2, 9, 20, 6, 13, 14, 17, 15]);
      assert.deepEqual(g.room.players.map(player => player.number).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8]);
      assignments.add(g.room.players.filter(player => player.id !== me.id).map(player => player.number).join(','));
      assert.equal(JSON.stringify(g.engine.serialize()).includes('demoOpeningPlayerId'), false, 'the tutorial marker never enters room storage');
    }
    const real = fixture(seed), ordinary = fixture(seed);
    fill(real); fill(ordinary);
    real.engine.demoOpeningPlayerId = real.room.players.find(player => player.seat === 7).id;
    real.act('draw'); ordinary.act('draw');
    assert.deepEqual(real.room.players.map(player => player.number), ordinary.room.players.map(player => player.number), 'real room draws ignore any tutorial marker');
    assert.deepEqual(Object.values(real.room.current.picks), Object.values(ordinary.room.current.picks));
  }
  assert.ok(assignments.size > 1, 'the other seven numbers retain random order across draws');
});

test('only isolated demo engines fix all eight first-round examples while numbers and later rounds remain random', () => {
  const expected = [4, 9, 20, 6, 13, 14, 17, 15];
  assert.deepEqual(expected.map(roleId => ROLE_NAMES[roleId]), ['小鹿', '兔子', '熊猫', '黄鼠狼', '蝮蛇', '猴子', '白狼', '穿山甲']);
  const assignments = [];
  for (const seed of [1, 29, 97]) {
    const g = fixture(seed, 3, DemoTournamentEngine);
    fill(g);
    for (let draw = 0; draw < 2; draw++) {
      g.act('draw');
      assert.deepEqual([...g.room.players].sort((a, b) => a.number - b.number).map(player => g.room.current.picks[player.id]), expected);
      assignments.push(g.room.players.map(player => player.number).join(','));
    }
  }
  assert.ok(new Set(assignments).size > 1, 'the final role examples do not fix the seat-to-number draw');
  const real = fixture();
  fill(real);
  real.act('draw');
  assert.notDeepEqual([...real.room.players].sort((a, b) => a.number - b.number).map(player => real.room.current.picks[player.id]), expected,
    'the normal tournament engine keeps its ordinary random first draw');
  const later = [];
  for (const seed of [1, 97]) {
    const g = fixture(seed, 3, DemoTournamentEngine);
    play(g);
    assert.deepEqual(Object.values(g.room.rounds[0].picks).sort((a, b) => a - b), [...expected].sort((a, b) => a - b));
    const second = Object.values(g.room.rounds[1].picks).sort((a, b) => a - b);
    assert.notDeepEqual(second, [...expected].sort((a, b) => a - b));
    later.push(second);
  }
  assert.notDeepEqual(later[0], later[1], 'later draft choices still vary with the random demonstration');
});

test('all autonomous changes preserve phase confirmations and pending judge reviews', () => {
  const g = fixture();
  fill(g);
  g.act('draw');
  drain(g);
  assert.equal(g.room.phase, 'draw');
  g.act('advance');
  drain(g);
  assert.equal(g.room.phase, 'pregame');
  assert.ok(g.room.current.skills.length);
  assert.ok(g.room.current.skills.some(request => request.status === 'pending'));
  const revision = g.room.revision;
  for (let count = 0; count < 5; count++) assert.equal(g.controller.step(g.id, g.judge.token).changed, false);
  assert.equal(g.room.revision, revision);
});

test('three real rounds demonstrate varied animals, skills, combat and score settlement', () => {
  const g = fixture();
  play(g);
  assert.equal(g.room.phase, 'finished');
  assert.equal(g.room.rounds.length, 3);
  const animals = new Set(g.room.rounds.flatMap(round => [...Object.values(round.picks), round.god.borrowedRoleId]));
  assert.equal(animals.size, Math.min(ANIMAL_ROLE_COUNT, 9 * g.room.rounds.length), 'each round has eight player animals and one God choice');
  const effects = new Set(g.room.rounds.flatMap(round => round.skills.filter(request => request.status === 'approved' && request.kind !== 'copy').map(request => roleForSkill({ ...g.room, current: round }, request))));
  assert.ok([...animals].filter(role => role !== 7).every(role => effects.has(role)), 'every selected animal demonstrates its ordinary or copied effect');
  assert.ok([...effects].every(role => role >= 1 && role <= ANIMAL_ROLE_COUNT && role !== 7));
  assert.ok(g.room.rounds.some(round => round.battleReports.length));
  assert.ok(g.room.rounds.some(round => round.damageReports.length));
  assert.ok(g.room.rounds.some(round => round.combatReports.length));
  assert.ok(g.room.rounds.some(round => round.skills.some(request => request.roleId === 7 && request.kind === 'copy')));
  for (const round of g.room.rounds) {
    assert.equal(new Set(round.rankings).size, 8);
    assert.ok(round.results.every(result => Number.isFinite(result.finalScore)));
    // A rabbit notice whose receipt window has passed stays dormant, as in a real room.
    assert.ok(round.skills.filter(request => request.status === 'approved' && request.collaboration
      && request.collaboration.receiptWindow?.receiptRequired !== false).every(request => request.collaboration.completedAt));
  }
  const before = g.engine.serialize();
  assert.equal(g.controller.step(g.id, g.judge.token).changed, false);
  assert.deepEqual(g.engine.serialize(), before);
});

test('only later player and judge tutorials exclude whole-table skills from random choices', () => {
  for (const mode of [null, 'player', 'judge', 'auto', 'test']) {
    for (const roundNumber of [1, 2, 3, 4]) {
      const g = fixture();
      g.controller.mode = mode;
      const room = { ...g.room, roundNumber };
      const restricted = ['player', 'judge'].includes(mode) && [2, 3].includes(roundNumber);
      assert.equal([8, 9].includes(g.controller.chooseRole(room, [8, 9])), !restricted, `${mode}, round ${roundNumber}`);
      if (restricted) {
        assert.equal(g.controller.chooseRole(room, [8, 9]), null, 'an empty eligible pool never falls back to the excluded roles');
        assert.equal(g.controller.chooseRole(room, [8, 9, 10]), 10);
        g.controller.preferUnseen = false;
        assert.equal(g.controller.chooseRole(room, [8, 9, 10]), 10, 'the policy also applies without the unseen-role preference');
      }
    }
  }
});

test('later novice-player random choices omit hawk while referee and unrestricted modes retain it', () => {
  for (const mode of [null, 'player', 'judge', 'auto', 'test']) {
    for (const roundNumber of [1, 2, 3, 4]) {
      const g = fixture();
      g.controller.mode = mode;
      const room = { ...g.room, roundNumber };
      const excluded = mode === 'player' && [2, 3].includes(roundNumber);
      assert.equal(g.controller.chooseRole(room, [16]), excluded ? null : 16, `${mode}, round ${roundNumber}`);
      if (excluded) {
        assert.equal(g.controller.chooseRole(room, [8, 9, 16, 17]), 17);
        g.controller.preferUnseen = false;
        assert.equal(g.controller.chooseRole(room, [16, 17]), 17);
      }
    }
  }
});

test('the first-card draft example skips excluded random roles but can still ban them', () => {
  const g = fixture();
  fill(g);
  const playerId = g.room.players[0].id;
  const room = { ...g.room, roundNumber: 2, phase: 'ban', current: { ...g.room.current,
    picks: {}, bans: { [playerId]: Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).filter(role => ![8, 9, 10].includes(role)) },
    draftTurnId: playerId, banOrder: [playerId] } };
  g.controller.mode = 'player';
  const plan = g.controller.draftPlan(room, g.judge.token, { firstChoice: true });
  assert.equal(plan.payload.roleId, 10);
  assert.equal(plan.payload.confirmed, true);
  assert.equal(plan.payload.roles.length, 1);
  assert.ok([8, 9].includes(plan.payload.roles[0]), 'excluded random animals remain legal ban targets');
  assert.equal(g.controller.draftPlan({ ...room, current: { ...room.current,
    bans: { [playerId]: [...room.current.bans[playerId], 10] } } }, g.judge.token, { firstChoice: true }), null);
});

test('random demonstrations complete across different copy, reflection and God combinations', () => {
  for (const seed of [1, 2, 3, 4, 8, 16, 42, 97, 1007]) {
    // Rabbit receipts use the isolated teaching clock, as in real demo rooms.
    // Disable fixed opening examples to retain coverage of random role mixes.
    const g = fixture(seed, 3, DemoTournamentEngine, { tutorialExamples: false });
    play(g);
    assert.equal(g.room.phase, 'finished', `seed ${seed}`);
    assert.equal(g.room.rounds.length, 3, `seed ${seed}`);
  }
});

test('God fallback rehearsal uses the last of all eight rankings even if eliminated before turn eight', () => {
  const g = fixture(); fill(g);
  const ids = g.room.players.map(player => player.id), eliminated = ids[2];
  g.room.phase = 'playing';
  g.room.current.god = { borrowedRoleId: 12, boundPlayerId: null };
  g.room.current.rankings = [null, null, null, null, null, null, null, eliminated];
  g.room.current.eliminationRounds = { [eliminated]: 6 };
  const before = structuredClone(g.room), plan = g.controller.judgePlan(g.room, g.judge.token);
  assert.deepEqual(plan.payload, { type: 'bind_god', gameRound: 8, playerId: eliminated });
  assert.equal(plan.lesson, 'god-binding');
  assert.match(g.controller.waiting(g.room), /完整八人排名末位.*已淘汰/);
  assert.deepEqual(g.room, before, 'planning neither binds nor manufactures capture evidence');
  g.controller.applyPlan(g.id, g.judge.token, plan);
  assert.equal(g.room.current.god.boundPlayerId, eliminated);
  assert.equal(g.room.current.god.effectStartRound, 9);
  assert.equal(g.room.current.god.bindingEvidence, undefined);
});

test('room authorization is enforced and a driver never controls human seats', () => {
  const g = fixture();
  const otherJudge = g.engine.createSession({ name: '其他裁判', role: 'judge' });
  assert.throws(() => g.controller.fillSeat(g.id, otherJudge.token), error => error.status === 403);
  assert.throws(() => g.controller.step(g.id, otherJudge.token), error => error.status === 403);
  const human = g.engine.createSession({ name: '真实游客', role: 'player' });
  g.engine.action(g.id, human.token, { type: 'join', seat: 1, revision: g.room.revision });
  for (let count = 0; count < 7; count++) g.controller.fillSeat(g.id, g.judge.token);
  assert.equal(g.controller.botToken(g.room, g.room.players.find(player => player.name === '真实游客').id), null);
  assert.equal(g.room.players.filter(player => g.controller.botToken(g.room, player.id)).length, 7);
});

function combatCheckFixture({ borrowedRooster = false } = {}) {
  const g = fixture(29, 1);
  fill(g);
  const ids = g.room.players.map(player => player.id);
  g.room.phase = 'pregame';
  g.room.current.picks = Object.fromEntries(ids.map((id, index) => [id, (borrowedRooster
    ? [2, 5, 11, 20, 5, 2, 5, 11] : [24, 7, 18, 11, 5, 2, 20, 5])[index]]));
  if (borrowedRooster) g.room.current.god = { ...g.room.current.god, borrowedRoleId: 24,
    boundPlayerId: ids[0], boundAtGameRound: 8, effectStartRound: 9 };
  activatePassiveSkills(g.room, { enteringGame: true });
  const playerAct = (index, payload) => g.controller.act(g.id, g.controller.botToken(g.room, ids[index]), payload);
  if (!borrowedRooster) {
    playerAct(1, { type: 'request_skill', payload: { mode: 'copy', targetId: ids[0] } });
    const copied = g.room.current.skills.find(request => request.playerId === ids[1] && request.kind === 'copy');
    g.act('resolve_skill', { requestId: copied.id, approved: true });
    playerAct(2, { type: 'request_skill', payload: { targetId: ids[5] } });
    const spider = g.room.current.skills.find(request => request.playerId === ids[2] && roleForSkill(g.room, request) === 18);
    g.act('resolve_skill', { requestId: spider.id, approved: true });
    g.room.phase = 'playing';
    playerAct(2, { type: 'record_combat', skillRequestId: spider.id, killerId: ids[2], victimId: ids[5], gameRound: 12, damage: 15, lethal: true });
    g.act('resolve_combat_report', { reportId: g.room.current.combatReports.at(-1).id, approved: true });
    g.act('record_combat', { killerId: ids[0], victimId: ids[6], gameRound: 13, damage: 15, lethal: true });
  }
  g.room.current.rankings = [...ids];
  g.room.current.eliminationRounds = Object.fromEntries(ids.slice(1).map((id, index) => [id, 20 - index]));
  if (!borrowedRooster) {
    g.room.current.eliminationRounds[ids[5]] = 12;
    g.room.current.eliminationRounds[ids[6]] = 13;
  }
  g.room.phase = 'postgame';
  return { ...g, ids, get room() { return g.room; } };
}

function confirmDemoCombatChecks(g) {
  for (const check of postgamePreparation(g.room).combatChecks) {
    const submit = g.controller.combatCheckPlan(g.room, g.judge.token);
    g.controller.applyPlan(g.id, g.judge.token, submit);
    if (postgamePreparation(g.room).combatChecks.find(item => item.skillRequestId === check.skillRequestId).status === 'pending') {
      g.controller.applyPlan(g.id, g.judge.token, g.controller.judgePlan(g.room, g.judge.token));
    }
  }
}

function confirmDemoArmor(g) {
  const submit = g.controller.armorCheckPlan(g.room, g.judge.token);
  assert.equal(submit.payload.type, 'record_skill_battle');
  assert.equal(submit.payload.metric, 'armored_win');
  g.controller.applyPlan(g.id, g.judge.token, submit);
  if (!postgamePreparation(g.room).armorReady) {
    g.controller.applyPlan(g.id, g.judge.token, g.controller.judgePlan(g.room, g.judge.token));
  }
  assert.equal(postgamePreparation(g.room).armorReady, true);
  return submit;
}

test('demo bots register native and copied Ren plus spider facts only after play, then wait for referee confirmation', () => {
  const g = combatCheckFixture();
  const checks = postgamePreparation(g.room).combatChecks;
  assert.equal(checks.length, 3);
  assert.equal(checks.find(check => check.playerId === g.ids[0]).hasTrigger, true);
  assert.equal(checks.find(check => check.playerId === g.ids[1]).hasTrigger, false);
  assert.equal(checks.find(check => check.playerId === g.ids[2]).hasTrigger, true);
  assert.equal(g.controller.combatCheckPlan({ ...g.room, phase: 'playing' }, g.judge.token), null);
  for (const expected of checks) {
    assert.equal(g.controller.stagePlan(g.room, g.judge.token), null, 'settlement waits for every check');
    const submit = g.controller.plan(g.room, g.judge.token);
    assert.equal(submit.payload.type, 'submit_postgame_combat_check');
    assert.equal(submit.payload.skillRequestId, expected.skillRequestId);
    assert.equal(submit.payload.noTrigger, !expected.hasTrigger);
    assert.equal(submit.token, g.controller.botToken(g.room, expected.playerId));
    g.controller.applyPlan(g.id, g.judge.token, submit);
    assert.equal(postgamePreparation(g.room).combatChecks.find(check => check.skillRequestId === expected.skillRequestId).status, 'pending');
    assert.match(g.controller.waiting(g.room), /等待裁判确认局后战斗核对/);
    const approval = g.controller.judgePlan(g.room, g.judge.token);
    assert.equal(approval.payload.type, 'resolve_postgame_combat_check');
    assert.equal(approval.payload.skillRequestId, expected.skillRequestId);
    g.controller.applyPlan(g.id, g.judge.token, approval);
  }
  assert.equal(postgamePreparation(g.room).combatReady, true);
  assert.equal(g.controller.stagePlan(g.room, g.judge.token), null, 'the champion also reports their remaining armor');
  confirmDemoArmor(g);
  assert.equal(g.controller.stagePlan(g.room, g.judge.token).payload.type, 'prepare_settlement');
});

test('a borrowed rooster final check uses the referee identity and reopens when combat facts change', () => {
  const g = combatCheckFixture({ borrowedRooster: true });
  const first = g.controller.plan(g.room, g.judge.token);
  assert.equal(first.payload.type, 'submit_postgame_combat_check');
  assert.equal(first.payload.noTrigger, true);
  assert.equal(first.token, g.judge.token);
  g.controller.applyPlan(g.id, g.judge.token, first);
  assert.equal(postgamePreparation(g.room).combatChecks[0].status, 'approved');
  g.room.current.eliminationRounds[g.ids[1]] = 19;
  assert.equal(postgamePreparation(g.room).combatChecks[0].status, 'waiting');
  assert.equal(g.controller.stagePlan(g.room, g.judge.token), null);
  g.controller.applyPlan(g.id, g.judge.token, g.controller.plan(g.room, g.judge.token));
  assert.equal(postgamePreparation(g.room).combatReady, true);
  confirmDemoArmor(g);
});

test('legacy demo settlement completes missing final combat checks before confirming scores', () => {
  const g = combatCheckFixture({ borrowedRooster: true });
  g.room.phase = 'settlement';
  assert.equal(g.controller.stagePlan(g.room, g.judge.token), null);
  const check = g.controller.plan(g.room, g.judge.token);
  assert.equal(check.payload.type, 'submit_postgame_combat_check');
  g.controller.applyPlan(g.id, g.judge.token, check);
  assert.equal(g.controller.stagePlan(g.room, g.judge.token), null, 'legacy settlement also waits for champion armor');
  confirmDemoArmor(g);
  assert.equal(g.controller.stagePlan(g.room, g.judge.token).payload.type, 'confirm_settlement');
});

test('a champion rooster bot explicitly reports no armor and waits for referee confirmation', () => {
  const g = combatCheckFixture();
  confirmDemoCombatChecks(g);
  g.controller.random = () => 0;
  const check = postgamePreparation(g.room).armorChecks[0];
  assert.equal(check.playerId, g.ids[0]);
  assert.equal(g.controller.armorCheckPlan({ ...g.room, phase: 'playing' }, g.judge.token), null);
  const submit = g.controller.plan(g.room, g.judge.token);
  assert.deepEqual(submit.payload, { type: 'record_skill_battle', skillRequestId: check.skillRequestId,
    metric: 'armored_win', gameRound: check.gameRound, armor: 0 });
  assert.equal(submit.token, g.controller.botToken(g.room, g.ids[0]));
  g.controller.applyPlan(g.id, g.judge.token, submit);
  assert.equal(postgamePreparation(g.room).armorChecks[0].status, 'pending');
  assert.match(g.controller.waiting(g.room), /等待裁判确认夺冠护甲/);
  assert.equal(g.controller.stagePlan(g.room, g.judge.token), null);
  const approval = g.controller.judgePlan(g.room, g.judge.token);
  assert.equal(approval.payload.type, 'resolve_skill_battle');
  g.controller.applyPlan(g.id, g.judge.token, approval);
  assert.equal(postgamePreparation(g.room).armorChecks[0].armor, 0);
  assert.equal(g.controller.stagePlan(g.room, g.judge.token).payload.type, 'prepare_settlement');
});

test('a champion parrot reports copied rooster armor as its own simulated identity', () => {
  const g = combatCheckFixture();
  [g.room.current.rankings[0], g.room.current.rankings[1]] = [g.ids[1], g.ids[0]];
  delete g.room.current.eliminationRounds[g.ids[1]];
  g.room.current.eliminationRounds[g.ids[0]] = 20;
  confirmDemoCombatChecks(g);
  const check = postgamePreparation(g.room).armorChecks[0];
  assert.equal(check.playerId, g.ids[1]);
  const submit = confirmDemoArmor(g);
  assert.equal(submit.token, g.controller.botToken(g.room, g.ids[1]));
  const report = g.room.current.battleReports.at(-1);
  assert.equal(report.skillRequestId, check.skillRequestId);
  assert.equal(report.submittedBy.playerId, g.ids[1]);
  assert.equal(report.roleId, 24);
});

test('borrowed champion armor is re-registered after the final round changes', () => {
  const g = combatCheckFixture({ borrowedRooster: true });
  confirmDemoCombatChecks(g);
  const submit = confirmDemoArmor(g);
  assert.equal(submit.token, g.judge.token);
  const oldReport = g.room.current.battleReports.at(-1);
  g.room.current.eliminationRounds[g.ids[1]] = 21;
  // Changed finals also invalidate the independent Ren check.
  confirmDemoCombatChecks(g);
  assert.equal(postgamePreparation(g.room).armorReady, false);
  const withdraw = g.controller.plan(g.room, g.judge.token);
  assert.deepEqual(withdraw.payload, { type: 'remove_skill_battle', reportId: oldReport.id });
  assert.equal(withdraw.token, g.judge.token);
  g.controller.applyPlan(g.id, g.judge.token, withdraw);
  assert.equal(g.room.current.battleReports.find(report => report.id === oldReport.id).status, 'withdrawn');
  const replacement = confirmDemoArmor(g);
  assert.equal(replacement.payload.gameRound, 21);
  assert.equal(g.room.current.battleReports.at(-1).status, 'approved');
  assert.equal(g.controller.stagePlan(g.room, g.judge.token).payload.type, 'prepare_settlement');
});
