import test from 'node:test';
import assert from 'node:assert/strict';
import { battleTagValue, cleanBattleTag, isBattleTag, requireBattleTag } from '../../lib/battletag.mjs';
import { cleanBattleTag as oldClean, isBattleTag as oldIs, requireBattleTag as oldRequire } from '../support/frozen-reducer/battletag.mjs';

const outcome = (fn, value) => {
  try { return { value: fn(value) }; }
  catch (error) { return { error: { name: error.name, message: error.message, status: error.status, code: error.code } }; }
};
function compare(value) {
  const expected = outcome(oldClean, value);
  assert.deepEqual(outcome(cleanBattleTag, value), expected);
  assert.equal(isBattleTag(value), oldIs(value));
  assert.equal(battleTagValue(value), expected.error ? null : expected.value);
}
test('BattleTag boundary and Unicode behavior exactly match frozen implementation', () => {
  const cases = ['', ' ', '\t\r\n', 'a#1', ' a#1 ', 'a'.repeat(22) + '#1', 'a'.repeat(23) + '#1',
    '😀'.repeat(22) + '#1', '😀'.repeat(23) + '#1', 'a b#123', 'a #123', '#123', 'a##123', 'a#1#2',
    'a#', 'a#abc', 'a#１２３', 'a#١٢٣', 'a#0', 'a#0001', 'a#1\n', '\ufeffa#1\ufeff',
    'a\u0000b#1', 'a\u001fb#1', 'a\u007fb#1', 'a\u0085b#1', 'a\u200db#1', 'a\u200eb#1',
    'a\u2060b#1', 'a\ufeffb#1', 'e\u0301#1', '\ud800#1', '\udfff#1', 'a\u2028b#1', 'a\u2029b#1'];
  for (const value of cases) compare(value);
  assert.equal(battleTagValue('😀'.repeat(22) + '#1'), '😀'.repeat(22) + '#1');
  assert.equal(battleTagValue('😀'.repeat(23) + '#1'), null);
  assert.equal(battleTagValue(' a b#123 '), 'a b#123');
});
test('nonstrings are never coerced or mutated and require returns the original actor', () => {
  const hostile = Object.freeze({ toString() { throw new Error('must not coerce'); }, valueOf() { throw new Error('must not coerce'); } });
  for (const value of [undefined, null, false, true, 0, 1n, Symbol('tag'), [], {}, new String('a#1'), hostile]) compare(value);
  const actor = Object.freeze({ name: '  Valid#1234  ', other: Object.freeze({ x: 1 }) });
  assert.equal(requireBattleTag(actor), actor);
  assert.equal(actor.name, '  Valid#1234  ');
  for (const value of [undefined, null, {}, { name: '' }, { name: hostile }]) assert.deepEqual(outcome(requireBattleTag, value), outcome(oldRequire, value));
  const first = outcome(cleanBattleTag, 'invalid');
  assert.deepEqual(first.error, { name: 'Error', message: '请输入完整战网 ID（名称#数字），须为 1–24 个字符', status: 400, code: 'BATTLETAG_INVALID' });
  let a, b; try { cleanBattleTag('invalid'); } catch (error) { a = error; }
  try { cleanBattleTag('invalid'); } catch (error) { b = error; }
  assert.notEqual(a, b, 'invalid clean calls must construct independent errors');
});
test('10000 deterministic random strings match frozen clean/is exactly', () => {
  let seed = 0x260126d;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  const alphabet = ['a', 'Z', '猫', '😀', '#', '0', '9', ' ', '\t', '\n', '\u0000', '\u007f', '\u200d', '\ufeff', '\ud800', '\udfff', '\u0301', '\u2028'];
  for (let i = 0; i < 10000; i++) {
    let value = '';
    for (let n = next() % 34; n > 0; n--) value += alphabet[next() % alphabet.length];
    // Exercise legal names too; uniformly malformed strings alone are a weak oracle.
    if (i % 4 === 0) value = '猫' + 'a'.repeat(next() % 26) + '#' + String(next() % 100000);
    if (i % 7 === 0) value = ' \t' + value + '\n ';
    compare(value);
  }
});
test('string results including null are cached and 4096-entry cache clears on overflow', async () => {
  const isolated = await import('../../lib/battletag.mjs?cache-boundary-test');
  const trim = String.prototype.trim;
  let trims = 0;
  // Synchronous instrumentation is restored before yielding; no production cache API added.
  String.prototype.trim = function () { trims++; return trim.call(this); };
  try {
    assert.equal(isolated.battleTagValue('Cache#1'), 'Cache#1');
    assert.equal(isolated.battleTagValue('Cache#1'), 'Cache#1');
    assert.equal(trims, 1);
    assert.equal(isolated.battleTagValue('invalid'), null);
    assert.equal(isolated.battleTagValue('invalid'), null);
    assert.equal(trims, 2, 'cached null must be distinguishable from missing');
    for (let i = 0; i < 4094; i++) isolated.battleTagValue(`Entry${i}#1`);
    const full = trims;
    isolated.battleTagValue('Cache#1'); assert.equal(trims, full, '4096 entries still cached');
    isolated.battleTagValue('Overflow#1'); assert.equal(trims, full + 1);
    isolated.battleTagValue('Cache#1'); assert.equal(trims, full + 2, 'old entry evicted after clear');
    isolated.battleTagValue('Cache#1'); assert.equal(trims, full + 2);
    isolated.battleTagValue({}); assert.equal(trims, full + 2, 'objects are not coerced/cached');
  } finally { String.prototype.trim = trim; }
});

test('raw strings over 64 code units are rejected before trimming or cache insertion', async () => {
  const isolated = await import('../../lib/battletag.mjs?raw-length-limit');
  const trim = String.prototype.trim;
  let trims = 0;
  String.prototype.trim = function () { trims++; return trim.call(this); };
  try {
    assert.equal(isolated.battleTagValue('Cache#1'), 'Cache#1');
    for (let i = 0; i < 4100; i++) assert.equal(isolated.battleTagValue(' '.repeat(65) + `Name#${i}`), null);
    assert.equal(isolated.battleTagValue('Cache#1'), 'Cache#1');
    assert.equal(trims, 1, 'oversized inputs must neither trim nor evict the cached valid value');
    assert.equal(isolated.battleTagValue(' '.repeat(61) + 'A#1'), 'A#1');
    assert.equal(isolated.battleTagValue(' '.repeat(62) + 'A#1'), null);
  } finally { String.prototype.trim = trim; }
});
