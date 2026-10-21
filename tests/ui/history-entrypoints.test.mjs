import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../../dist/js/garden-analytics.js', import.meta.url), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));

test('the full-server archive lives beside tournament analytics and follows the existing garden access context', async () => {
  const elements = new Map(), requests = [];
  const get = id => {
    if (!elements.has(id)) elements.set(id, { innerHTML: '', hidden: false, setAttribute() {}, addEventListener() {}, querySelectorAll: () => [] });
    return elements.get(id);
  };
  const scope = vm.createContext({
    document: { getElementById: get }, URLSearchParams, Intl, Date, AbortController,
    fetch: async path => { requests.push(String(path)); return { ok: true, json: async () => ({}) }; },
  });
  vm.runInContext(source, scope, { filename: 'garden-analytics.js' });
  const account = { id: 'management-1', name: '管理园长#1234' };
  scope.ZooGardenAnalytics.setContext({ account, allowed: false, active: true });
  await settle();
  assert.equal(requests.length, 0);
  assert.equal(get('garden-content').innerHTML, '');
  scope.ZooGardenAnalytics.setContext({ account, allowed: true, active: true });
  await settle();
  assert.equal(requests.length, 1);
  const html = get('garden-content').innerHTML;
  const archive = html.match(/<a\b[^>]*class="garden-archive-entry"[^>]*>[\s\S]*?<\/a>/)?.[0];
  assert.ok(archive, 'successful authorized analytics exposes the archive');
  assert.match(archive, /href="\/arena\?view=history"/);
  assert.match(archive, /全园历史对局/);
  assert.match(archive, /全服赛事、历局动物与计分明细/);
  assert.match(archive, /<svg\b[^>]*aria-hidden="true"[^>]*focusable="false"/);
  assert.doesNotMatch(archive, /data-hall-view/);
  const position = html.indexOf(archive);
  assert.ok(position > html.indexOf('garden-tournaments'));
  assert.ok(position < html.indexOf('garden-animals'));
  scope.ZooGardenAnalytics.setContext({ account, allowed: false, active: true });
  assert.equal(get('garden-content').innerHTML, '', 'revoking the garden capability removes the archive entry');
});
