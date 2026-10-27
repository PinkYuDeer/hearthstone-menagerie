import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRewardCode } from '../../lib/reward-codes.mjs';

const skin = 'ZSK-1234567890ABCDEF12345678', coin = 'ZRC-1234567890ABCDEF12345678', invite = 'A'.repeat(30);
test('skin reward parser accepts repeated prefixed pasted messages and normalized generated codes', () => {
  assert.deepEqual(parseRewardCode(`皮肤兑换码：${skin.toLowerCase()}\n星空之神 ${skin}`), {kind:'skin',code:skin});
  assert.deepEqual(parseRewardCode('zsk 12 34 56 78 90 ab cd ef 12 34 56 78'), {kind:'skin',code:skin});
  assert.deepEqual(parseRewardCode(coin), {kind:'refresh_coins',code:coin});
  assert.deepEqual(parseRewardCode(invite), {kind:'invite',code:invite});
  for (const value of [null, '', 'ZSK-123', `${skin}F`, `prefix_${skin}`, `X${skin}`]) assert.throws(() => parseRewardCode(value), /填写|未识别/);
});
test('different skin codes and mixed reward kinds are rejected before selecting any asset', () => {
  for (const value of [`${skin}\n${coin}`, `${skin}\n${invite}`, `${skin}\nZSK-FFFFFFFFFFFFFFFFFFFFFFFF`]) {
    assert.throws(() => parseRewardCode(value), error => error.status === 400 && error.code === 'REWARD_CODE_AMBIGUOUS');
  }
});
