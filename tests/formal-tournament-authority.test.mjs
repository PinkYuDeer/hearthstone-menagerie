import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../lib/tournament.mjs';

function fixture(options = {}) {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, ...options });
  const judge = engine.createSession({ name: '真实裁判', role: 'judge' });
  const players = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `真实选手${index + 1}`, role: 'player' }));
  const created = engine.createRoom(judge.token, { title: '正式权威测试', plannedRounds: 1 });
  const id = created.id;
  for (const [index, player] of players.entries()) engine.action(id, player.token, { type: 'join', seat: index + 1, revision: engine.getPrivateRoom(id).revision });
  const room = engine.getPrivateRoom(id); room.phase = 'playing';
  room.current.picks = Object.fromEntries(room.players.map(player => [player.id, 5]));
  const ordinary = (type, payload = {}, token = judge.token, authority) => engine.action(id, token,
    { type, ...payload, revision: engine.getPrivateRoom(id).revision }, authority);
  const internal = (type, payload = {}) => engine.applyCompanionAction(id, { type, ...payload });
  const ranked = () => { engine.getPrivateRoom(id).current.rankings = engine.getPrivateRoom(id).players.map(player => player.id); };
  return { engine, judge, players, id, ordinary, internal, ranked,
    get room() { return engine.getPrivateRoom(id); }, get ids() { return engine.getPrivateRoom(id).players.map(player => player.id); } };
}

test('companion applies only registration actions, overrides revision, and creates no judge session', () => {
  const f = fixture(), beforeSessions = structuredClone(f.engine.sessions);
  const output = f.internal('rank', { rank: 8, playerId: f.ids[7], revision: -999 });
  assert.equal(output.current.rankings[7], f.ids[7]);
  assert.deepEqual(f.engine.sessions, beforeSessions);
  assert.ok(!f.room.judges.some(judge => judge.name === '自动裁判'));
  for (const type of ['adjust', 'refresh_animal', 'request_skill', 'request_god_skill', 'choose_god_role', 'start_game',
    'create_session', 'join_judge', 'dissolve_room', 'set_seat', 'revise_skill', 'settle_match']) {
    const before = f.engine.serialize();
    assert.throws(() => f.internal(type, { roleId: 28, value: 999 }), error => error.status === 403);
    assert.deepEqual(f.engine.serialize(), before);
  }
});

test('HTTP-shaped JSON, fake system names, arbitrary Symbols and player tokens cannot impersonate companion authority', () => {
  const f = fixture(), before = f.engine.serialize();
  const forged = { type: 'set_elimination_round', playerId: f.ids[0], gameRound: 9, revision: f.room.revision,
    authority: 'companion authority', internal: true, role: 'system', name: '自动裁判', COMPANION_AUTHORITY: true };
  for (const authority of [undefined, true, 'companion authority', Symbol('companion authority'), { internal: true }]) {
    assert.throws(() => f.engine.action(f.id, f.players[0].token, forged, authority), error => error.status === 403);
    assert.deepEqual(f.engine.serialize(), before);
  }
  assert.throws(() => f.engine.action(f.id, null, forged), error => error.status === 403);
  assert.equal(f.engine.isJudge(f.room, { role: 'system', name: '自动裁判' }), false);
  assert.equal(f.engine.isJudge(f.room, { role: 'judge', name: '自动裁判', internal: true }), false);
});

test('companion retains normal phase, player, skill, duplicate and battle validation with a system audit name', () => {
  const f = fixture(), source = f.ids[0], opponent = f.ids[1];
  f.room.current.picks[source] = 23;
  f.room.current.skills.push({ id: 'owl', roleId: 23, playerId: source, kind: 'use', status: 'approved', payload: { gameRound: 6 } });
  f.internal('record_skill_battle', { skillRequestId: 'owl', opponentId: opponent, gameRound: 2, outcome: 'loss' });
  const report = f.room.current.battleReports[0];
  assert.equal(report.status, 'approved');
  assert.deepEqual(report.submittedBy, { name: '自动裁判', role: 'system', playerId: null });
  assert.ok(!Object.hasOwn(report.submittedBy, 'token'));
  for (const payload of [{ skillRequestId: 'owl', opponentId: opponent, gameRound: 2, outcome: 'loss' },
    { skillRequestId: 'owl', opponentId: opponent, gameRound: 3, outcome: 'unknown' },
    { skillRequestId: 'owl', opponentId: source, gameRound: 3, outcome: 'win' },
    { skillRequestId: 'owl', opponentId: opponent, gameRound: 6, outcome: 'win' }]) {
    const before = f.engine.serialize();
    assert.throws(() => f.internal('record_skill_battle', payload));
    assert.deepEqual(f.engine.serialize(), before);
  }
  assert.throws(() => f.internal('rank', { rank: 8, playerId: 'foreign-player' }));
  f.room.phase = 'pregame';
  assert.throws(() => f.internal('record_skill_battle', { skillRequestId: 'owl', opponentId: opponent, gameRound: 3, outcome: 'win' }), error => error.status === 409);
});

test('formal engine finish always reaches postgame without calculating negative missing conditions', () => {
  const calls = [];
  const f = fixture({ formalSettlementGuard: (room, type) => calls.push([room.id, type]) });
  f.ranked();
  f.engine.calculateSkills = () => { throw new Error('must not calculate at finish'); };
  f.internal('finish_game');
  assert.equal(f.room.phase, 'postgame');
  assert.equal(f.room.current.postgameSkipped, undefined);
  assert.deepEqual(calls, []);
});

test('formal settlement guard gates every settlement entry including real-judge shortcut and final commit', () => {
  let blocked = true;
  const calls = [];
  const f = fixture({ formalSettlementGuard: (room, type) => {
    calls.push(type);
    if (blocked) throw Object.assign(new Error('仍有真实待补资料'), { status: 409 });
  } });
  f.ranked(); f.internal('finish_game');
  for (const type of ['prepare_settlement', 'settle_match']) {
    const before = f.engine.serialize();
    assert.throws(() => f.ordinary(type), /仍有真实待补资料/);
    assert.deepEqual(f.engine.serialize(), before);
  }
  blocked = false; f.internal('prepare_settlement');
  assert.equal(f.room.phase, 'settlement');
  blocked = true;
  const before = f.engine.serialize();
  assert.throws(() => f.internal('confirm_settlement'), /仍有真实待补资料/);
  assert.deepEqual(f.engine.serialize(), before);
  blocked = false; f.internal('confirm_settlement');
  assert.equal(f.room.phase, 'finished');
  assert.deepEqual(calls, ['prepare_settlement', 'settle_match', 'prepare_settlement', 'confirm_settlement', 'confirm_settlement']);
});

test('guard approval never bypasses the existing rankings and pending-registration validators', () => {
  const f = fixture({ formalSettlementGuard: () => {} });
  assert.throws(() => f.internal('finish_game'), /完整|名次/);
  f.ranked(); f.internal('finish_game');
  f.room.current.damageReports.push({ id: 'pending', status: 'pending', playerId: f.ids[0] });
  assert.throws(() => f.internal('prepare_settlement'), /扣血|反甲|待/);
  assert.equal(f.room.phase, 'postgame');
});

test('overtime cannot commit an unreviewed formal settlement and does not re-gate an already finished round', () => {
  let blocked = false;
  const calls = [];
  const f = fixture({ formalSettlementGuard: (room, type) => {
    calls.push(type);
    if (blocked) throw Object.assign(new Error('八人尚未确认'), { status: 409 });
  } });
  f.ranked(); f.internal('finish_game'); f.internal('prepare_settlement');
  blocked = true;
  const before = f.engine.serialize();
  assert.throws(() => f.ordinary('add_overtime'), /八人尚未确认/);
  assert.deepEqual(f.engine.serialize(), before);
  assert.equal(f.room.rounds.length, 0);
  blocked = false; f.ordinary('add_overtime');
  assert.equal(f.room.rounds.length, 1);
  assert.equal(f.room.roundNumber, 2);
  assert.equal(f.room.plannedRounds, 2);
  assert.deepEqual(calls, ['prepare_settlement', 'add_overtime', 'add_overtime']);

  let archived = false;
  const finished = fixture({ formalSettlementGuard: () => { if (archived) throw new Error('must not re-gate archived result'); } });
  finished.ranked(); finished.internal('finish_game'); finished.internal('prepare_settlement'); finished.internal('confirm_settlement');
  assert.equal(finished.room.phase, 'finished');
  archived = true;
  finished.ordinary('add_overtime');
  assert.equal(finished.room.roundNumber, 2);
});

test('default engine retains its existing automatic postgame skip and original authentication', () => {
  const f = fixture(); f.ranked();
  assert.throws(() => f.engine.action(f.id, 'missing-token', { type: 'finish_game', revision: f.room.revision }), error => error.status === 403);
  f.ordinary('finish_game');
  assert.equal(f.room.phase, 'settlement');
  assert.equal(f.room.current.postgameSkipped, true);
  f.ordinary('prepare_settlement');
  f.ordinary('confirm_settlement');
  assert.equal(f.room.phase, 'finished');
  assert.equal(f.room.rounds.length, 1);
});
