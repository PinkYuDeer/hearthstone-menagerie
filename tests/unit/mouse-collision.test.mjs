import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSkillRequest, applySkill, calcSettlement } from '../../lib/skills.mjs';

function fixture(mouseId = 'p2', parrotId = 'p4') {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}` }));
  const picks = Object.fromEntries(players.map((p, i) => [p.id, i + 10]));
  picks[mouseId] = 3;
  picks[parrotId] = 7;
  return { players, roundNumber: 2, rounds: [], baseScores: [9, 7, 6, 5, 4, 3, 2, 1], current: { picks, rankings: players.map(p => p.id), skills: [], combatEvents: [], adjustments: {} } };
}

function submit(room, playerId, payload, status = 'approved', god = false) {
  const input = { playerId, payload, ...(god ? { actorType: 'god', ownerId: room.god.id } : {}) };
  const skill = { ...input, ...validateSkillRequest(room, input), id: `skill-${room.current.skills.length}`, status };
  room.current.skills.push(skill);
  if (status === 'approved') applySkill(room, skill);
  return skill;
}

function scores(room) { return Object.fromEntries(calcSettlement(room).results.map(r => [r.playerId, r])); }

for (const nativeFirst of [true, false]) test(`同目标：${nativeFirst ? '鼠鼠' : '鹦鹉'}先申请，目标只按鼠鼠互换`, () => {
  const room = fixture();
  submit(room, 'p4', { mode: 'copy', targetId: 'p2' });
  const calls = [() => submit(room, 'p2', { targetId: 'p6' }), () => submit(room, 'p4', { mode: 'use', targetId: 'p6' })];
  if (!nativeFirst) calls.reverse();
  const requests = calls.map(run => run());
  const result = scores(room);
  assert.equal(result.p2.finalScore, 3);
  assert.equal(result.p4.finalScore, 3);
  assert.equal(result.p6.finalScore, 7, 'target adopts native mouse base, never sums both swap deltas');
  const copyUse = requests.find(r => r.roleId === 7);
  const targetTrace = result.p6.trace.find(r => r.requestId === copyUse.id);
  assert.equal(targetTrace.delta, 0);
  assert.match(targetTrace.label, /目标仅按鼠鼠互换结算/);
  room.current.skills.reverse();
  assert.deepEqual(Object.values(scores(room)).map(r => r.finalScore), Object.values(result).map(r => r.finalScore));
});

for (const nativeStatus of ['pending', 'rejected']) test(`原鼠鼠${nativeStatus}不占用目标结算优先级`, () => {
  const room = fixture();
  submit(room, 'p4', { mode: 'copy', targetId: 'p2' });
  submit(room, 'p2', { targetId: 'p6' }, nativeStatus);
  submit(room, 'p4', { mode: 'use', targetId: 'p6' });
  const result = scores(room);
  assert.equal(result.p2.finalScore, 7);
  assert.equal(result.p4.finalScore, 3);
  assert.equal(result.p6.finalScore, 5);
});

test('原鼠鼠第8名时无效，非第8名鹦鹉仍与目标完整互换', () => {
  const room = fixture('p8');
  submit(room, 'p4', { mode: 'copy', targetId: 'p8' });
  submit(room, 'p8', { targetId: 'p6' });
  submit(room, 'p4', { mode: 'use', targetId: 'p6' });
  const result = scores(room);
  assert.equal(result.p8.finalScore, 1);
  assert.equal(result.p4.finalScore, 3);
  assert.equal(result.p6.finalScore, 5);
});

test('鹦鹉第8名时整项无效，同目标仍正常按原鼠鼠结算', () => {
  const room = fixture('p2', 'p8');
  submit(room, 'p8', { mode: 'copy', targetId: 'p2' });
  submit(room, 'p8', { mode: 'use', targetId: 'p6' });
  submit(room, 'p2', { targetId: 'p6' });
  const result = scores(room);
  assert.equal(result.p8.finalScore, 1);
  assert.equal(result.p2.finalScore, 3);
  assert.equal(result.p6.finalScore, 7);
});

test('不同目标依然各自完整互换', () => {
  const room = fixture();
  submit(room, 'p4', { mode: 'copy', targetId: 'p2' });
  submit(room, 'p2', { targetId: 'p6' });
  submit(room, 'p4', { mode: 'use', targetId: 'p5' });
  const result = scores(room);
  assert.equal(result.p2.finalScore, 3);
  assert.equal(result.p6.finalScore, 7);
  assert.equal(result.p4.finalScore, 4);
  assert.equal(result.p5.finalScore, 5);
});

test('同目标优先级不覆盖窃取与裁判调整', () => {
  const room = fixture();
  room.current.picks.p1 = 6;
  submit(room, 'p4', { mode: 'copy', targetId: 'p2' });
  submit(room, 'p2', { targetId: 'p6' });
  submit(room, 'p4', { mode: 'use', targetId: 'p6' });
  submit(room, 'p1', { targetId: 'p6' });
  room.current.adjustments.p6 = { delta: 2, note: '裁判修正' };
  const result = scores(room);
  assert.equal(result.p6.skillScore, 3, 'native +4 and independent theft -1');
  assert.equal(result.p6.finalScore, 8);
  assert.equal(result.p1.finalScore, 10);
  assert.equal(result.p2.finalScore, 3);
  assert.equal(result.p4.finalScore, 3);
});

test('已批准的鼠鼠和鹦鹉互换，在目标后来获得巨型时仍保持免疫兜底', () => {
  const room = fixture();
  submit(room, 'p4', { mode: 'copy', targetId: 'p2' });
  submit(room, 'p4', { mode: 'use', targetId: 'p6' });
  submit(room, 'p2', { targetId: 'p6' });
  room.current.picks.p6 = 11;
  submit(room, 'p6', {});
  const result = scores(room);
  assert.equal(result.p6.finalScore, 3);
  assert.ok(result.p6.trace.some(r => r.immune && r.attemptedDelta === 4));
  assert.equal(result.p2.finalScore, 3);
  assert.equal(result.p4.finalScore, 3);
});

test('上帝借用鹦鹉并复制鼠鼠，同目标使用原鼠鼠优先规则', () => {
  const room = fixture();
  room.current.picks.p4 = 4;
  room.god = { id: 'god', name: '上帝' };
  room.current.god = { borrowedRoleId: 7, boundPlayerId: 'p4', effectStartRound: 1, boundAtGameRound: 1 };
  submit(room, 'p4', { mode: 'copy', targetId: 'p2' }, 'approved', true);
  const copied = submit(room, 'p4', { mode: 'use', targetId: 'p6' }, 'approved', true);
  submit(room, 'p2', { targetId: 'p6' });
  const result = scores(room);
  assert.equal(result.p2.finalScore, 3);
  assert.equal(result.p4.finalScore, 3);
  assert.equal(result.p6.finalScore, 7);
  assert.ok(result.p6.trace.some(r => r.requestId === copied.id && r.actorType === 'god' && r.delta === 0));
});
