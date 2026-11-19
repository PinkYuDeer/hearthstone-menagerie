import assert from 'node:assert/strict';
import test from 'node:test';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { room, ids, at, sessions, physicalFact } from '#test/server/engine/room/support/fixture.mjs';
import { stored, setStored } from '#test/server/support/room-builder.mjs';
import { publicRoomSample } from '#test/server/support/public-room-contract.mjs';

function season() {
  let serial = 0;
  // B holds a starry identity: the finished samples show it on the champion and history rows.
  const options = { id: () => `frozen-${++serial}`, now: () => at, randomInt: n => n - 1,
    pageIdentityEffect: name => name === 'B' ? 'starry' : null };
  const base = (n, games = []) => {
    const value = room({ phase: 'settlement' });
    setStored(value, 'game', n);
    setStored(value, 'games', games);
    setStored(value, 'plannedGames', 2);
    setStored(value, 'god', { id: 'GOD', name: n === 1 ? '首局裁判' : 'Judge' });
    if (n === 1) stored(value).judges.push({ id: 'first-ref', name: '首局裁判' });
    Object.assign(stored(value).draft.picks, { D: 'bear', E: 'mouse', F: 'deer', G: 'turtle', H: 'viper' });
    stored(value).draft.godAnimalKey = 'wolf';
    stored(value).decisions.godBinding = { playerId: 'C', gameRound: 1, at };
    ids.forEach((playerId, i) => {
      physicalFact(value, 'placement.final', { playerId }, { rank: i + 1 }, `rank-${playerId}`);
      if (i) physicalFact(value, 'eliminationRound', { playerId }, { gameRound: 19 - i }, `out-${playerId}`);
    });
    physicalFact(value, 'game.terminal', { kind: 'rules' }, { gameRound: 18 });
    return value;
  };
  const create = input => new RoomEngine({ rooms: { room: input }, sessions: sessions() }, options);
  const act = (engine, token, type, data = {}) => engine.action('room', token, { ...data, type, revision: engine.roomRevision('room') });
  const finish = f => {
    act(f, 'judge', 'adjust', { playerId: 'B', value: 2, note: '已确认的修正' });
    act(f, 'judge', 'confirm_settlement');
  };
  const first = base(1);
  Object.assign(stored(first).draft.picks, { A: 'chameleon', B: 'parrot', C: 'cat' });
  setStored(first, 'phase', 'pregame');
  const f = create(first);
  act(f, 'player-A', 'prepare_animal_choice', { ownerId: 'A' });
  const draw = stored(f.storedRoom('room')).draft.abilitySelections.A;
  const form = draw.options.find(key => key !== 'chameleon');
  act(f, 'judge', 'confirm_animal_form', { ownerId: 'A', animalKey: form });
  act(f, 'player-B', 'request_skill', { kind: 'copy', payload: { targetId: 'C' } });
  const checkpoint = f.serialize();
  setStored(checkpoint.rooms.room, 'phase', 'settlement');
  f.restore(checkpoint);
  finish(f);
  const second = base(2, stored(f.storedRoom('room')).games);
  Object.assign(stored(second).draft.picks, { A: 'rabbit', B: 'fox', C: 'deer' });
  const engine = create(second);
  act(engine, 'player-A', 'submit_settlement_fact', { fact: { type: 'kill', subjectId: 'A', targetId: 'B', gameRound: 8, note: '公开补充事实' },
    operationId: 'frozen-public-supplement-001' });
  const review = engine.getRoomPage('room', 'judge').registrations.find(r => r.command?.type === 'review_settlement_fact');
  act(engine, 'judge', review.command.type, { ...review.command.payload, approved: true, note: '裁判内部审核备注', operationId: 'frozen-review-action-001' });
  finish(engine);
  return { engine, form };
}

test('完赛取两份真正确认的归档：并列冠军、最高分、每局形态/复制/共生与历史裁判，不重判也不拿现名补旧名', () => {
  const { engine, form } = season();
  const before = engine.serialize();
  for (const [role, token] of [['judge', 'judge'], ['player', 'player-A'], ['observer', null]]) {
    const { display, control, registrations } = engine.getRoomPage('room', token);
    assert.equal(display.stage, 'finished');
    assert.deepEqual(display.finished.winnerIds, ['A', 'B']);
    assert.equal(display.finished.highestById.B, 9);
    const [one, two] = display.history;
    const identity = (game, id) => game.identities.find(row => row.id === id);
    assert.equal(identity(one, 'A').name, null);
    assert.equal(identity(one, 'A').formAnimalKey, form);
    assert.equal(identity(one, 'B').copiedAnimalKey, 'cat');
    assert.equal(identity(two, 'A').animalKey, 'rabbit');
    assert.equal(identity(two, 'A').formAnimalKey, null);
    assert.equal(identity(one, 'GOD').name, '首局裁判');
    assert.equal(identity(two, 'GOD').name, 'Judge');
    assert.equal(identity(one, 'GOD').boundPlayerId, 'C');
    const kept = id => ['A', 'B', 'GOD'].includes(id);
    const rows = registrations.filter(row => row.command?.type === 'add_overtime' || row.subject.gameNumber === 2 && row.values?.fact);
    assert.ok(rows.some(row => row.subject.gameNumber === 2 && row.values.fact.note === '公开补充事实'));
    assert.equal(rows.some(row => row.command?.type === 'add_overtime'), role === 'judge');
    const sample = { display: { roomId: display.roomId, stage: display.stage, viewingAs: display.viewingAs,
      gameNumber: display.gameNumber, participants: display.participants.filter(person => kept(person.id) || person.id === 'C'), symbiosis: display.symbiosis,
      standings: display.standings.filter(row => kept(row.id)), finished: { ...display.finished, highestById: Object.fromEntries(
        Object.entries(display.finished.highestById).filter(([id]) => kept(id))) },
      history: display.history.map(game => ({ ...game, scores: game.scores.filter(row => kept(row.participantId)),
        identities: game.identities.filter(row => kept(row.id) || row.id === 'C') })) }, registrations: rows, control };
    if (role === 'observer') assert.doesNotMatch(JSON.stringify(sample), /裁判内部审核备注/);
    assert.doesNotMatch(JSON.stringify(sample), /frozen-public-supplement-001|sessionToken|confirmationId/);
    publicRoomSample(`finished-display-${role}`, sample);
  }
  assert.deepEqual(engine.serialize(), before);
  const finished = engine.getRoomPage('room', 'judge');
  const more = finished.registrations.find(row => row.command?.type === 'add_overtime');
  engine.action('room', 'judge', { type: more.command.type, ...more.command.payload, revision: finished.display.revision });
  assert.deepEqual(engine.getRoomPage('room', null).display.history, finished.display.history,
    '加赛之后的同一份历史，不因当前阶段变化而删改当时身份和裁判');
});

test('没有冻结成绩的完赛房间不颁发冠军、不制造零分总榜', () => {
  const engine = new RoomEngine({ rooms: { room: room({ phase: 'finished' }) }, sessions: sessions() });
  const { display } = engine.getRoomPage('room', null);
  assert.deepEqual(display.finished.winnerIds, []);
  assert.equal(display.finished.highestById.A, null);
  assert.deepEqual(display.standings, []);
});
