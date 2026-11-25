import test from 'node:test';
import assert from 'node:assert/strict';
import { pageSession } from '#test/server/support/demo-page-session.mjs';

test('test page selects the real viewer, changes a drawn animal, and restores the room and draw clock', () => {
  const s = pageSession('test');
  assert.equal(s.page.demo.paused, true);
  assert.equal(s.menu('demo_observer_step', -1), undefined);
  s.submit(s.menu('demo_observer_page', 1).command);
  const judge = s.page.room, [first, second] = judge.display.participants;
  assert.equal(judge.display.stage, 'draw');
  const view = s.menu('demo_observer_view');
  assert.ok(view.form.properties.playerId.enum.includes(first.id));
  s.submit(view.command, { playerId: first.id });
  assert.deepEqual(s.page.room.display.viewingAs, { role: 'player', playerId: first.id });
  assert.equal(s.page.room.display.participants.find(p => p.id === second.id).animalKey, null);
  assert.equal(s.page.room.control.command, null);
  assert.throws(() => s.submit({ type: 'choose_god_role', payload: {} }), error => error.status === 403);

  const pick = s.menu('demo_observer_pick');
  assert.ok(pick.form.properties.animalKey.enum.includes(second.animalKey));
  s.submit(pick.command, { playerId: first.id, animalKey: second.animalKey });
  assert.equal(s.page.room.display.participants.find(p => p.id === first.id).animalKey, second.animalKey);
  const oldClock = judge.display.draw.serverNow;
  s.poll(20_000);
  assert.ok(s.page.room.registrations.some(r => r.command?.type === 'refresh_animal'));
  s.submit(s.menu('demo_observer_step', -1).command);
  assert.equal(s.page.reset, true);
  assert.equal(s.page.room.display.draw.serverNow, oldClock);
  assert.equal(s.page.room.display.participants.find(p => p.id === first.id).animalKey, first.animalKey);
  assert.ok(!s.page.room.registrations.some(r => r.command?.type === 'refresh_animal'));
  assert.ok(s.page.demo.nextInMs > 0);
  s.poll();
  assert.ok(s.page.room.registrations.some(r => r.command?.type === 'refresh_animal'));
});

test('测试视角的模拟裁判可以用正式席位动作调整座次', () => {
  const s = pageSession('test');
  s.submit(s.menu('demo_observer_step', 1).command);
  const first = s.page.room.display.participants.find(person => person.seat === 1);
  const move = s.page.room.registrations.find(row => row.command?.type === 'move_seat' && row.subject.playerId === first.id);
  assert.ok(move);
  s.submit(move.command, { seat: 2 });
  assert.equal(s.page.room.display.participants.find(person => person.id === first.id).seat, 2);
});
