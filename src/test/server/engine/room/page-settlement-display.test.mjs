import assert from 'node:assert/strict';
import test from 'node:test';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { at, ids, physicalFact, room, sessions } from '#test/server/engine/room/support/fixture.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';
import { publicRoomSample } from '#test/server/support/public-room-contract.mjs';

function fixture() {
  const input = room({ phase: 'settlement' });
  setStored(input, 'plannedGames', 2);
  let sequence = 0;
  // Confirm round one through the actual archive command so both totals and the tie break have a real history.
  const engine = raw => new RoomEngine({ rooms: { room: raw }, sessions: sessions() },
    { now: () => at, id: () => `settlement-${++sequence}` });
  const ranks = (round, order) => {
    order.forEach((playerId, i) => {
      physicalFact(round, 'placement.final', { playerId }, { rank: i + 1 }, `place-${playerId}`);
      if (i) physicalFact(round, 'eliminationRound', { playerId }, { gameRound: 19 - i }, `death-${playerId}`);
    });
    physicalFact(round, 'game.terminal', { kind: 'rules' }, { gameRound: 18 });
  };
  ranks(input, ids);
  const prior = engine(input);
  prior.action('room', 'judge', { type: 'confirm_settlement', revision: prior.roomRevision('room') });
  const current = room({ cat: true, phase: 'settlement' });
  setStored(current, 'game', 2);
  setStored(current, 'plannedGames', 2);
  setStored(current, 'games', stored(prior.serialize().rooms.room).games);
  setStored(current, 'god', { id: 'GOD', name: 'Judge' });
  stored(current).draft.godAnimalKey = 'skunk';
  stored(current).decisions.godBinding = { playerId: 'B', gameRound: 1, at };
  stored(current).decisions.referees.push({ id: 'earlier-judge', name: '第一位裁判', role: 'auxiliary' });
  ranks(current, ['B', 'A', ...ids.slice(2)]);
  for (const id of ids) physicalFact(current, 'tavern.upgrade', { playerId: id, gameRound: 2 },
    { upgraded: id === 'B', fromTier: 2, toTier: id === 'B' ? 3 : 2, explicitEvent: id === 'B' }, `upgrade-${id}`);
  const f = engine(current);
  const page = token => f.getRoomPage('room', token);
  const submit = (command, fields = {}) => f.action('room', 'judge', { ...command.payload, ...fields, type: command.type,
    revision: f.roomRevision('room') });
  return { page, submit };
}

test('未登记真实名次时，不用零分冒充本局累计预览', () => {
  const engine = new RoomEngine({ rooms: { room: room({ phase: 'settlement' }) }, sessions: sessions() }, { now: () => at });
  const { display, control } = engine.getRoomPage('room', 'judge');
  assert.equal(display.settlement.previewStandings, null);
  assert.deepEqual(display.scores, []);
  assert.equal(control.command, null);
});

test('结算预览只加入本局一次，采用归档相同的平分顺序；上帝和三视角只读取实际可见分项', () => {
  const { page, submit } = fixture();
  const player = 'player-B';
  const adjust = page('judge').registrations.find(row => row.command?.type === 'adjust' && row.subject.playerId === 'B');
  submit(adjust.command, { value: 3, note: '已核实的裁判加分' });
  const { display: initial } = page('judge');
  const score = (display, id) => display.scores.find(row => row.participantId === id);
  const standing = (rows, id) => rows.find(row => row.id === id);
  assert.equal(score(initial, 'B').penalty, -3);
  assert.equal(score(initial, 'B').adjustment, 3);
  assert.equal(score(initial, 'GOD').total, score(initial, 'B').total);
  const expected = initial.settlement.previewStandings;
  assert.ok(expected);
  assert.equal(standing(initial.standings, 'B').total, 7);
  assert.equal(standing(expected, 'B').total, 16);
  assert.equal(standing(expected, 'A').total, 16);
  assert.ok(standing(expected, 'B').rank < standing(expected, 'A').rank, '总分和最高单局相同时按最近一局比较');
  for (const [role, token] of [['judge', 'judge'], ['player', player], ['observer', null]]) {
    const { display, control, registrations } = page(token);
    assert.deepEqual(display.settlement.previewStandings, expected);
    const row = score(display, 'B');
    if (role === 'observer') assert.equal(row.penalties, undefined);
    else assert.deepEqual(row.penalties, [{ label: '禁止升级酒馆', gameRound: 2, delta: -3 }]);
    assert.equal(row.correctionNote, '已核实的裁判加分');
    const relevant = id => ['A', 'B', 'GOD'].includes(id);
    const rows = registrations.filter(r => r.command?.type === 'adjust' && r.subject.playerId === 'B'
      || r.id === 'settle:choice:add_overtime' || role === 'player' && r.command?.type === 'report_achievement');
    publicRoomSample(`settlement-display-${role}`, { display: { stage: display.stage, viewingAs: display.viewingAs,
      gameNumber: display.gameNumber, plannedGames: display.plannedGames, participants: display.participants.filter(r => relevant(r.id)),
      history: display.history.map(game => ({ gameNumber: game.gameNumber, scores: game.scores.slice(0, 1) })),
      symbiosis: display.symbiosis, scores: display.scores.filter(r => relevant(r.participantId)),
      standings: display.standings.filter(r => relevant(r.id)), settlement: { ...display.settlement,
        previewStandings: display.settlement.previewStandings.filter(r => relevant(r.id)) } }, control, registrations: rows });
  }
  const control = page('judge').control;
  assert.equal(control.command?.type, 'confirm_settlement', control.blockers.join('；'));
  submit(control.command);
  const finished = page(null).display;
  assert.equal(finished.stage, 'finished');
  assert.equal(finished.settlement, undefined);
  assert.deepEqual(finished.standings, expected);
  assert.equal(finished.history.length, 2);
});
