import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { businessTimestamp } from '../../lib/business-time.mjs';

test('unqualified dates and wall-clock timestamps mean Beijing time', () => {
  for (const input of ['2026-10-17T00:30', '2026-10-17 00:30:00', ' 2026-10-17T00:30:00.000 ']) {
    assert.equal(new Date(businessTimestamp(input)).toISOString(), '2026-10-16T16:30:00.000Z');
  }
  assert.equal(new Date(businessTimestamp('2026-10-17')).toISOString(), '2026-10-16T16:00:00.000Z');
  assert.equal(new Date(businessTimestamp('2028-02-29T08:00:00.123')).toISOString(), '2028-02-29T00:00:00.123Z');
});

test('explicit offsets and already parsed instants retain their original moment', () => {
  const expected = Date.parse('2026-10-16T16:30:00.123Z');
  for (const input of [
    '2026-10-16T16:30:00.123Z', '2026-10-17T00:30:00.123+08:00',
    '2026-10-16T09:30:00.123-07:00', new Date(expected), expected,
  ]) assert.equal(businessTimestamp(input), expected);
});

test('impossible calendar dates and ambiguous or malformed inputs are rejected', () => {
  for (const input of [
    undefined, null, {}, true, NaN, Infinity, new Date(NaN), '', 'tomorrow',
    '2026-02-29', '2026-02-30T12:00', '2026-13-01', '2026-10-00',
    '2026-10-17T24:00', '2026-10-17T10:60', '2026-10-17T10:10:60',
    '2026-10-17T00:00+25:00', '2026-10-17Z',
  ]) assert.ok(Number.isNaN(businessTimestamp(input)), String(input));
});

test('standalone callers parse Beijing calendar dates consistently across host timezones and DST', () => {
  const moduleUrl = new URL('../../lib/business-time.mjs', import.meta.url).href;
  const source = `
    import { businessTimestamp } from ${JSON.stringify(moduleUrl)};
    console.log(JSON.stringify([
      '2026-01-01T00:30', '2026-07-01T00:30',
      '2026-03-08T02:30', '2026-11-01T01:30'
    ].map(value => new Date(businessTimestamp(value)).toISOString())));
  `;
  for (const timezone of ['UTC', 'America/Los_Angeles', 'Pacific/Auckland']) {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', source], {
      encoding: 'utf8', env: { ...process.env, TZ: timezone }, timeout: 15000,
    });
    assert.equal(result.status, 0, `${timezone}: ${result.stderr || result.error}`);
    assert.deepEqual(JSON.parse(result.stdout), [
      '2025-12-31T16:30:00.000Z', '2026-06-30T16:30:00.000Z',
      '2026-03-07T18:30:00.000Z', '2026-10-31T17:30:00.000Z',
    ], timezone);
  }
});
