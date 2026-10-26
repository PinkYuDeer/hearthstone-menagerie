const BATTLETAG_ERROR = '请输入完整战网 ID（名称#数字），须为 1–24 个字符';

export function cleanBattleTag(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || [...name].length > 24 || /[\p{Cc}\p{Cf}]/u.test(name) || !/^[^#\s](?:[^#]*[^#\s])?#[0-9]+$/u.test(name)) {
    const error = new Error(BATTLETAG_ERROR);
    error.status = 400;
    error.code = 'BATTLETAG_INVALID';
    throw error;
  }
  return name;
}

export function isBattleTag(value) {
  try { cleanBattleTag(value); return true; }
  catch { return false; }
}

export function requireBattleTag(actor) {
  if (isBattleTag(actor?.name)) return actor;
  const error = new Error('请先补全战网 ID（名称#数字），再继续操作');
  error.status = 428;
  error.code = 'BATTLETAG_REQUIRED';
  throw error;
}
