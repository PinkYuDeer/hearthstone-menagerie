import test from 'node:test';
import assert from 'node:assert/strict';
import { hawkRegistrationRequirements, hawkRegistrationRecords } from '../../lib/ingest-hawk-display.mjs';
import { hawkFixture, applyHawk } from './hawk-fixtures.mjs';

test('completed hawk facts replace mechanical initial armor and black-gift forms without exposing dependencies', () => {
  const g = hawkFixture(); applyHawk(g);
  const existing = ['manual_hawk_armor', 'manual_completion', 'execution', 'pending_collaboration'].map(kind => ({
    kind, skillRequestId: g.requestId, registrationForms: ['manual_armor'] }));
  assert.deepEqual(hawkRegistrationRequirements(g.room(), existing), []);
  const records = hawkRegistrationRecords(g.room()); assert.equal(records.length, 2);
  assert.ok(records.every(record => record.finalized));
  assert.doesNotMatch(JSON.stringify(records), /initialArmorByPlayer|selected|sourceId|evidenceDigest|PRIVATE|proof|choiceId/);
});

test('pending and corrected hawk facts request reliable input or judge review without mechanical forms', () => {
  const g = hawkFixture(); applyHawk(g, { ended: false });
  let rows = hawkRegistrationRequirements(g.room()); assert.equal(rows.length, 1); assert.deepEqual(rows[0].registrationForms, []);
  assert.match(rows[0].reason, /范围/);
  applyHawk(g, { armor: [10, 0, 20, 0, 0, 0, 0, 0] });
  rows = hawkRegistrationRequirements(g.room()); assert.match(rows[0].reason, /裁判/);
  assert.equal(hawkRegistrationRecords(g.room()).some(row => row.reviewRequired), true);
});
