const fail = (message, code) => Object.assign(new Error(message), { status: 400, code });

// Only generated code formats count as candidates. Invitation messages repeat
// their code in a link, so normalize and deduplicate before choosing a reward.
export function parseRewardCode(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw fail('请填写兑换码或邀请码', 'REWARD_CODE_INVALID');
  }
  const codes = new Map();
  const pattern = /(?<![A-Za-z0-9_-])(?:(?:ZRC|ZSK)[ -]*[A-F0-9](?:[ -]*[A-F0-9]){23}|[A-F0-9]{30})(?![A-Za-z0-9_-])/gi;
  for (const [matched] of value.matchAll(pattern)) {
    const compact = matched.toUpperCase().replace(/[ -]/g, '');
    const reward = compact.startsWith('ZRC')
      ? { kind: 'refresh_coins', code: `ZRC-${compact.slice(3)}` }
      : compact.startsWith('ZSK') ? { kind: 'skin', code: `ZSK-${compact.slice(3)}` }
      : { kind: 'invite', code: compact };
    codes.set(reward.code, reward);
  }
  if (codes.size > 1) throw fail('检测到多个不同的兑换码或邀请码，请每次只兑换一个', 'REWARD_CODE_AMBIGUOUS');
  if (!codes.size) throw fail('未识别到兑换码或邀请码，请检查后重试', 'REWARD_CODE_INVALID');
  return codes.values().next().value;
}
