import test from 'node:test';
import assert from 'node:assert/strict';
import { animalKeys } from '#test/server/support/animals.mjs';
import { contractRoom, publicRoomSample } from '#test/server/support/public-room-contract.mjs';
import { confirmEntryNotices, rank } from '#test/server/support/room.mjs';

// The first three owners cover the three actual registration commands. The same subjects, dates and IDs survive regeneration.
function playing() {
  const first = ['rooster', 'hedgehog', 'spider', 'dog', 'flamingo', 'deer', 'weasel', 'mouse'];
  const s = contractRoom({}, { allowedAnimalKeys: [...new Set([...first, ...animalKeys])] });
  s.act('draw');
  s.act('advance');
  s.act('choose_god_role', { animalKey: 'bear' });
  s.act('request_skill', { payload: { targetId: s.id(4) } }, s.players[2]);
  confirmEntryNotices(s);
  s.start();
  const roomId = s.room.id;
  function rows(actor) { return s.engine.getRoomPage(roomId, actor?.token).registrations.filter(row => row.id.startsWith('battle:')); }
  const select = (actor, type, fixed = {}) => rows(actor).find(row => row.command?.type === type
    && Object.entries(fixed).every(([key, value]) => row.command.payload[key] === value));
  function submit(actor, type, fixed, input = {}) {
    const row = select(actor, type, fixed);
    assert.ok(row, type + ': missing command');
    assert.ok(row.form.required?.every(key => Object.hasOwn(input, key)) ?? true, 'supply real inputs described by the offered form');
    s.act(type, { ...row.command.payload, ...input }, actor);
    return row;
  }
  return { s, rows, select, submit };
}

test('击杀、战报、伤害表单照清单提交；只披露本人登记和允许公开的物理事件', () => {
  const { s, rows, select, submit } = playing();
  const [owner, damage, spider, outsider] = s.players, judge = s.judge;
  const kill = select(spider, 'record_combat');
  assert.equal(kill.command.payload.victimId, s.id(4));
  assert.ok(!Object.hasOwn(kill.form.properties, 'victimId'));
  submit(spider, 'record_combat', {}, { killerId: s.id(6), gameRound: 5 });
  const review = select(judge, 'resolve_combat_report', { approved: true });
  const reportId = review.command.payload.reportId;
  const waiting = rows(spider).find(row => row.status === 'waiting');
  assert.ok(waiting.blocking);
  publicRoomSample('battle-playing-owner-waiting', { registrations: [waiting] });
  publicRoomSample('battle-playing-judge-required', { registrations: [review] });
  for (const actor of [null, outsider]) assert.ok(!JSON.stringify(rows(actor)).includes(reportId));
  submit(judge, 'resolve_combat_report', { reportId, approved: true });
  assert.ok(!select(spider, 'remove_combat_report', { reportId }));
  assert.ok(rows(spider).some(row => row.id.startsWith('battle:event:') && !row.command));
  for (const actor of [null, outsider]) assert.ok(!rows(actor).some(row => row.id.startsWith('battle:event:')));
  submit(judge, 'record_combat', {}, { killerId: s.id(5), victimId: s.id(3), gameRound: 6, damage: 12 });
  const physical = rows(null).find(row => row.id.startsWith('battle:event:'));
  assert.deepEqual(physical.values, { killerId: s.id(5), victimId: s.id(3), gameRound: 6, lethal: true, damage: 12,
    createdAt: '2026-11-17T12:00:00Z' });
  assert.deepEqual(physical.subject, { factKind: 'kill', gameRound: 6 });
  assert.equal(physical.command, null);
  publicRoomSample('battle-playing-observer-completed', { registrations: [physical] });
  submit(judge, 'record_combat', { killerId: s.id(5), victimId: s.id(3), gameRound: 6 }, { damage: 13 });
  assert.equal(rows(null).find(row => row.id === physical.id).values.damage, 13);

  const battle = submit(owner, 'record_skill_battle', { metric: 'courage' }, {
    opponentId: s.id(1), gameRound: 8, selfHealth: 30, opponentHealth: 20, damage: 4,
  });
  publicRoomSample('battle-playing-owner-available', { registrations: [battle] });
  const savedBattle = select(owner, 'remove_skill_battle');
  submit(owner, 'remove_skill_battle', savedBattle.command.payload);
  assert.ok(!select(judge, 'resolve_skill_battle', savedBattle.command.payload));
  submit(damage, 'report_skunk_damage', {}, { noTrigger: false, entries: [{ gameRound: 8, killerId: s.id(0), damage: 4 }] });
  submit(judge, 'resolve_skunk_damage', { approved: true });
  submit(judge, 'revise_skunk_damage', { decision: 'revise' }, { noTrigger: true, entries: [], note: '此前误录伤害' });
  submit(judge, 'revise_skunk_damage', { decision: 'withdraw' }, { note: '此轮无需申报' });
  assert.ok(!select(outsider, 'report_skunk_damage'));
});

test('冠军护甲登记只向实际主体和裁判开放，终局回合固定，已提交后不能重复申报', () => {
  const { s, rows, select, submit } = playing();
  const owner = s.players[0], other = s.players[1], judge = s.judge;
  const metric = { metric: 'armored_win' };
  assert.ok(!select(owner, 'record_skill_battle', metric));
  s.act('bind_god', { gameRound: 8, rankings: s.players.map((_, index) => s.id(index)) });
  rank(s, [0, 1, 2, 3, 4, 5, 6, 7]);
  s.act('finish_game');
  const offered = select(owner, 'record_skill_battle', metric);
  assert.ok(offered && !select(other, 'record_skill_battle', metric));
  assert.equal(offered.status, 'required');
  assert.ok(offered.blocking);
  publicRoomSample('battle-postgame-champion-required', { registrations: [offered] });
  assert.equal(offered.command.payload.gameRound, 20);
  assert.ok(!Object.hasOwn(offered.form.properties, 'gameRound'));
  submit(owner, 'record_skill_battle', metric, { armor: 0 });
  assert.ok(!select(owner, 'record_skill_battle', metric));
  submit(judge, 'resolve_skill_battle', { approved: true });
  assert.ok(rows(owner).some(row => row.status === 'completed' && row.values?.armor === 0));
});
