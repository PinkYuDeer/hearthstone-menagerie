import test from 'node:test';
import assert from 'node:assert/strict';
import { pageSession } from '#test/server/support/demo-page-session.mjs';

test('automatic page advances on its own clock, pauses on demand and denies test navigation', () => {
  const s = pageSession('auto');
  assert.equal(s.page.room.display.viewingAs.role, 'judge');
  assert.equal(s.menu('demo_observer_step', 1), undefined);
  assert.throws(() => s.submit({ type: 'demo_observer_page', payload: { direction: 1 } }), error => error.status === 403);
  s.poll();
  assert.equal(s.page.room.display.participants.length, 1);
  s.submit(s.menu('demo_pause').command);
  assert.equal(s.page.demo.nextInMs, null);
  assert.equal(s.poll(1000).room.display.participants.length, 1);
  s.submit(s.menu('demo_resume').command);
  assert.equal(s.poll().room.display.participants.length, 2);
  assert.equal(s.page.demo.graduated, false);
});
