(() => {
  const pattern = '[^#\\s](?:[^#]*[^#\\s])?#[0-9]+';
  const error = '请输入完整战网 ID，例如 小鹿#5210（# 后须为数字，最多 24 个字符）。';
  function isValid(value) {
    if (typeof value !== 'string') return false;
    const name = value.trim();
    return [...name].length <= 24 && !/[\p{Cc}\p{Cf}]/u.test(name) && /^[^#\s](?:[^#]*[^#\s])?#[0-9]+$/u.test(name);
  }
  globalThis.ZooBattleTag = Object.freeze({ pattern, error, isValid });
})();
