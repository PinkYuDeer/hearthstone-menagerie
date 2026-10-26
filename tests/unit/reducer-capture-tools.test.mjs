import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, symlinkSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { noLinks, confined, syntheticSource, workRoot } from '../support/reducer-capture-safety.mjs';
test('synthetic provenance accepts only intended source families', () => {
  for (const value of ['formal-companion.test.mjs:123', 'live-test-automation.test.mjs', 'platform/bridge.test.mjs']) assert.ok(syntheticSource(value));
  for (const value of ['integration/private.test.mjs', '../formal-companion.test.mjs', 'server.mjs', 'indirect-synthetic-call']) assert.equal(syntheticSource(value), false);
});
test('fixture containment rejects ancestor and cross-drive escapes', () => {
  const root = resolve(workRoot(), 'runtime/tests/capture-root');
  assert.doesNotThrow(() => confined(root, resolve(root, 'child/file')));
  assert.throws(() => confined(root, resolve(root, '../other')));
  if (process.platform === 'win32') assert.throws(() => confined('C:/capture', 'D:/elsewhere'));
});
test('fixture path rejects linked ancestors before opening data', t => {
  const parent = noLinks(resolve(workRoot(), 'runtime/tests'));
  mkdirSync(parent, { recursive: true });
  const temp = mkdtempSync(resolve(parent, 'reducer-capture-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  mkdirSync(resolve(temp, 'target'));
  try { symlinkSync(resolve(temp, 'target'), resolve(temp, 'link'), process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) { if (['EPERM', 'EACCES'].includes(error.code)) return t.skip('link creation not permitted'); throw error; }
  assert.throws(() => noLinks(resolve(temp, 'link/payload.json')), /Links/);
  assert.doesNotThrow(() => noLinks(resolve(temp, 'target/payload.json')));
});
