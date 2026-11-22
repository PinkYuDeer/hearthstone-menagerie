import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInThisContext } from 'node:vm';
import { roomDom } from '#test/web/support/room-dom.mjs';

const web = new URL('../../main/web/', import.meta.url);

test('profile panels → only the active panel stays in the page; hidden panels keep their elements and cancel their reads', t => {
  const { document, window } = roomDom(t, 'http://localhost/profile#stats');
  const page = readFileSync(new URL('profile.html', web), 'utf8');
  document.body.innerHTML = /<body[^>]*>([\s\S]*)<\/body>/.exec(page)[1];
  t.after(() => { delete globalThis.ZooProfilePanels; });
  runInThisContext(readFileSync(new URL('js/profile-panels.js', web), 'utf8'));
  const panels = globalThis.ZooProfilePanels;
  panels.activate(['stats']);
  document.dispatchEvent(new window.Event('DOMContentLoaded'));
  const attached = [...document.querySelectorAll('#account-main > section[id^="account-panel-"]')].map(node => node.id);
  assert.deepEqual(attached, ['account-panel-stats']);
  assert.equal(panels.isActive('stats'), true);
  assert.equal(panels.signal('achievements').aborted, true);
  assert.equal(panels.signal('stats').aborted, false);
  assert.ok(panels.get('account-achievements-title'), 'a detached panel\'s elements stay reachable for the page script');
  panels.activate(['achievements']);
  assert.deepEqual([...document.querySelectorAll('#account-main > section[id^="account-panel-"]')].map(node => node.id),
    ['account-panel-achievements']);
});
