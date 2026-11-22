import assert from 'node:assert/strict';
import test from 'node:test';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { at, ids, physicalFact, room, sessions } from '#test/server/engine/room/support/fixture.mjs';
import { setDeclarations, submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import { stored } from '#test/server/support/room-builder.mjs';
import { publicRoomSample } from '#test/server/support/public-room-contract.mjs';

function fixture(animalKey, payload, { phase = 'playing', clock } = {}) {
  const input = room({ phase }), useId = 'observed-use';
  stored(input).draft.picks.A = animalKey;
  const use = submittedUse({ id: useId, playerId: 'A', animalKey, payload, submittedAt: at,
    submittedPhase: ['goshawk', 'viper'].includes(animalKey) ? 'pre' : 'during' });
  setDeclarations(input, { uses: [use], reviews: [{ id: useId, status: 'approved', reviewAuthority: 'system', approvedAt: at }] });
  if (clock) physicalFact(input, 'game.clock', {}, { gameRound: clock, phase: 'recruit' });
  let seq = 0;
  const engine = new RoomEngine({ rooms: { room: input }, sessions: sessions() }, { now: () => at, id: () => `observation-${++seq}` });
  const rows = token => engine.getRoomPage('room', token).registrations.filter(row => row.id.startsWith('observation:'));
  return { rows, submit(row, fields, token = 'judge') {
    assert.ok(row?.command, '观察者获得真实命令');
    for (const name of row.form.required) assert.ok(Object.hasOwn(fields, name), `表单缺少 ${name}`);
    for (const name of Object.keys(fields)) assert.ok(Object.hasOwn(row.form.properties, name), `表单未提供 ${name}`);
    engine.action('room', token, { type: row.command.type, ...row.command.payload, ...fields, revision: engine.roomRevision('room') });
  } };
}

const board = ids.map((playerId, i) => ({ playerId, place: i + 1, health: 30 - i }));
const timed = { gameRound: 1, effectiveRound: 2 };
const resources = { assessment: { upgradeCost: 7, availableCoins: 5, boardMinionCount: 1, handMinionCount: 1,
  coinSpellCount: 0, bloodCoinSpellCount: 0, corruptedCoinSpellCount: 0 } };
test('按实际声明给裁判表单：登记榜单、实际配对、命中目标及两种能力共用的资源，随后按当前版本更正', () => {
  for (const [animal, payload, type, fields] of [
    ['lion', { gameRound: 10, effectiveRound: 11 }, 'record_lion_survivor_board', { players: board, confirmed: true, note: '全员已核对' }],
    ['fox', timed, 'bind_formal_fox_opponent', { targetId: 'B', corpse: false }],
    ['viper', { gameRound: 3, targetRank: 2 }, 'confirm_viper_target', { payload: { targetId: 'B' } }],
    ['cat', timed, 'record_formal_upgrade_affordability', resources], ['rabbit', timed, 'record_formal_upgrade_affordability', resources],
  ]) {
    const f = fixture(animal, payload);
    const row = f.rows('judge').find(r => r.command?.type === type);
    assert.ok(row, animal);
    if (animal === 'fox') assert.ok(!row.form.properties.targetId.enum.includes('A'));
    if (animal === 'viper') publicRoomSample('observation-playing-judge-target', { registrations: [row] });
    assert.deepEqual(f.rows('player-A'), []);
    assert.deepEqual(f.rows(null), []);
    f.submit(row, fields);
    const done = f.rows('judge').find(r => r.id === row.id);
    assert.equal(done.status, 'completed', animal);
    if (animal !== 'viper') assert.equal(done.command.payload.version, 1);
    f.submit(done, fields);
  }
});

test('已知时钟未到生效回合或处于赛前时，不提前发目标/配对命令', () => {
  assert.deepEqual(fixture('fox', timed, { clock: 1 }).rows('judge'), []);
  assert.deepEqual(fixture('viper', { gameRound: 4, targetRank: 1 }, { phase: 'pregame' }).rows('judge'), []);
});

test('初甲仅本人可代报，裁判按版本核实；黑赐窗口可补录单回合或真实累计值', () => {
  const f = fixture('goshawk', {}), armor = { payload: { initialArmorByPlayer: Object.fromEntries(ids.map((id, i) => [id, i])) } };
  const [mine] = f.rows('player-A');
  assert.equal(mine.command.type, 'declare_hawk_armor');
  assert.deepEqual(f.rows('player-B'), []);
  assert.ok(!f.rows('judge').some(r => r.command?.type === 'record_hawk_manual_evidence'), '初甲未定，没有可定位的作用人窗口');
  f.submit(mine, armor, 'player-A');
  const pending = f.rows('judge').find(r => r.id === mine.id);
  assert.equal(pending.status, 'required');
  assert.equal(pending.command.payload.version, 1);
  assert.deepEqual(pending.values, armor);
  f.submit(pending, pending.values);
  const [done] = f.rows('player-A');
  assert.equal(done.status, 'completed');
  assert.equal(done.command, null);
  publicRoomSample('observation-playing-owner-completed', { registrations: [{ id: done.id, title: done.title,
    kind: done.kind, subject: done.subject, status: done.status, command: done.command, blocking: done.blocking }] });
  const windows = () => f.rows('judge').filter(r => r.command?.type === 'record_hawk_manual_evidence' && r.subject.playerId === 'B');
  assert.ok(!Object.hasOwn(windows()[0].form.properties, 'digest'));
  const fields = { fromRound: 1, throughRound: 3, used: 3, thirdChoiceRound: 3, windowClosed: false, terminalKind: 'none' };
  f.submit(windows()[0], fields);
  assert.equal(windows()[0].status, 'completed');
  f.submit(windows()[0], { ...fields, fromRound: 3 });
  const single = windows().find(r => r.command.payload.fromRound === 3);
  assert.equal(single.command.payload.version, 1);
  const { fromRound: _from, ...edit } = fields;
  f.submit(single, edit);
});
