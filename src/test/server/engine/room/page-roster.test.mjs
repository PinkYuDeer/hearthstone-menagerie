import assert from 'node:assert/strict';
import test from 'node:test';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { startJudgeTestBots } from '#server/tournament/test-bot-room.mjs';
import { contractRoom, publicRoomSample } from '#test/server/support/public-room-contract.mjs';

function fixture() {
  let id = 0, token = 0;
  const engine = new RoomEngine({}, { id: () => `seat-${++id}`, token: () => `private-session-${++token}`,
    joinCodeRandomInt: () => 0, now: () => '2026-11-17T12:00:00Z', testRoomsEnabled: true,
    pageAccountNameProtected: name => name === '本人#1' });
  const session = (role, name) => engine.createSession({ role, name });
  const judge = session('judge', '裁判#1'), helper = session('judge', '辅助#2');
  const owner = session('player', '本人#1'), visitor = session('player', '游客#2');
  const { id: roomId } = engine.createRoom(judge.token, { title: '八席练习' });
  const page = actor => engine.getRoomPage(roomId, actor?.token);
  const send = (actor, row, answers = {}) => {
    assert.ok(row?.command, '此项管理操作应可实际提交');
    const { type, payload, target } = row.command;
    if (target === 'companion') return startJudgeTestBots(engine, roomId, actor);
    return engine.action(roomId, actor.token, { type, ...payload, ...answers, revision: engine.roomRevision(roomId) });
  };
  const rows = actor => page(actor).registrations.filter(row => row.id.startsWith('roster:'));
  const find = (actor, type, match = () => true) => rows(actor).find(row => row.command?.type === type && match(row));
  return { judge, owner, helper, visitor, engine, page, send, find, rows, session, roomId };
}

test('未入座选手和房外裁判各获其入口；匿名无操作，座位管理不洩漏会话且读不写', () => {
  const f = fixture(), { judge, owner, helper, visitor } = f;
  const join = (actor, seat) => f.find(actor, 'join', row => row.command.payload.seat === seat);
  assert.equal(f.find(judge, 'start_beta_test'), undefined, '没有真人时不可补位');
  f.send(owner, join(owner, 1));
  assert.equal(f.page(visitor).display.viewingAs.role, 'observer');
  assert.equal(join(visitor, 1), undefined);
  assert.deepEqual(f.rows(null), []);
  assert.ok(!f.find(owner, 'rename'), '账户姓名不提供无效改名表单');
  f.send(helper, f.find(helper, 'join_judge'));
  assert.ok(!f.find(helper, 'join_judge'));
  const before = f.engine.serialize();
  for (const [role, actor] of [['judge', judge], ['player', visitor], ['observer', null]]) {
    const { display, control } = f.page(actor);
    const registrations = f.rows(actor).filter(row => row.subject.seat === 2 || ['move_seat', 'kick', 'rename_room', 'dissolve_room',
      'start_beta_test'].includes(row.command?.type));
    assert.doesNotMatch(JSON.stringify({ display, registrations, control }), /private-session|sessionToken|playerSnapshot/);
    publicRoomSample(`lobby-display-${role}`, { display: { roomId: display.roomId, stage: display.stage, title: display.title,
      viewingAs: display.viewingAs, participants: display.participants, symbiosis: display.symbiosis, referees: display.referees, lobby: display.lobby },
    registrations, control });
  }
  assert.deepEqual(f.engine.serialize(), before);
  const stale = f.find(judge, 'set_seat', r => r.subject.seat === 2);
  f.send(visitor, join(visitor, 2));
  assert.throws(() => f.send(judge, stale, { name: '过期#8' }), { status: 409 });
  f.send(visitor, f.find(visitor, 'move_seat'), { seat: 1 });
  assert.equal(f.page(visitor).display.lobby.seats[0].playerId, f.page(visitor).display.viewingAs.playerId);
  f.send(visitor, f.find(visitor, 'leave'));
  const originalId = f.page(owner).display.viewingAs.playerId;
  f.engine.expirePlayer(f.roomId, originalId, owner.token);
  assert.equal(f.page(owner).display.viewingAs.role, 'observer');
  assert.equal(f.find(owner, 'rejoin'), undefined);
  f.send(owner, join(owner, 3));
  assert.equal(f.page(owner).display.viewingAs.playerId, originalId);
  assert.equal(f.page(owner).display.lobby.seats[2].playerId, originalId);
  f.send(judge, f.find(judge, 'start_beta_test'));
  assert.equal(f.page(judge).display.lobby.seats.filter(s => s.testBot).length, 7);
  // With one person among the bots, 人机5 and 人机7 show a companion and 人机4 the starry skin, to preview those looks.
  const shown = f.page(visitor).display.participants.filter(person => person.name.startsWith('人机'));
  const look = name => shown.find(person => person.name === name);
  assert.deepEqual(shown.filter(person => person.companionConnected).map(person => person.name).sort(), ['人机5', '人机7']);
  assert.deepEqual(shown.filter(person => person.identityEffect).map(person => [person.name, person.identityEffect]), [['人机4', 'starry']]);
  assert.equal(look('人机1')?.companionConnected, null);
  assert.ok(!f.find(judge, 'start_beta_test'));
  assert.ok(f.page(judge).control.command?.type === 'draw');
});

test('身份特效由账户身份成就给出：每个视角看到同一份公开标记，人机和未授予的名字没有', () => {
  const granted = new Set(['GuardPlayer3#1001', 'GuardJudge#1001']);
  const effect = name => granted.has(name) ? 'starry' : name === 'GuardPlayer5#1001' ? 'unknown' : null;
  const s = contractRoom({}, { pageIdentityEffect: effect });
  publicRoomSample('identity-effect-lobby-observer', { display: s.engine.getRoomPage(s.roomId, null).display });
  s.act('draw');
  s.act('advance');
  s.act('choose_god_role', { animalKey: 'bear' });
  for (const actor of [s.judge, s.players[0], s.players[3], null]) {
    const { participants, symbiosis } = s.engine.getRoomPage(s.roomId, actor?.token).display;
    assert.deepEqual(participants.filter(person => person.identityEffect).map(person => person.name), ['GuardPlayer3#1001']);
    assert.equal(participants.find(person => person.name === 'GuardPlayer5#1001').identityEffect, undefined, 'only a known effect is public');
    assert.equal(symbiosis.identityEffect, 'starry');
  }
});

test('裁判席等级由账户上帝服务成就给出：上帝与辅助裁判各带一档，未知等级不公开', () => {
  const level = name => name === 'GuardJudge#1001' ? 'senior' : 'legendary';
  const s = contractRoom({}, { pageJudgeLevel: level });
  s.act('draw');
  s.act('advance');
  s.act('choose_god_role', { animalKey: 'bear' });
  for (const actor of [s.judge, s.players[0], null]) {
    const { referees, symbiosis, participants } = s.engine.getRoomPage(s.roomId, actor?.token).display;
    assert.equal(symbiosis.judgeLevel, 'senior');
    assert.ok(referees.every(person => person.name === 'GuardJudge#1001' ? person.judgeLevel === 'senior' : !('judgeLevel' in person)));
    assert.ok(participants.every(person => !('judgeLevel' in person)), 'players never carry a referee tier');
  }
});

test('disbanding → the judge must tick “我确认作废此次对局”; without it the room stays', () => {
  const f = fixture(), row = f.find(f.judge, 'dissolve_room');
  assert.deepEqual(row.form.required, ['voidMatchConfirmed']);
  assert.throws(() => f.send(f.judge, row), { status: 400 });
  assert.throws(() => f.send(f.judge, row, { voidMatchConfirmed: false }), { status: 400 });
  assert.ok(f.page(f.judge));
  f.send(f.judge, row, { voidMatchConfirmed: true });
  assert.throws(() => f.page(f.judge), { status: 404 });
});
