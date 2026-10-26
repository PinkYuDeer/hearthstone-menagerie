const BATTLETAG_ERROR = '请输入完整战网 ID（名称#数字），须为 1–24 个字符';

const battleTagCache = new Map();
const BATTLETAG_CACHE_LIMIT = 4096;

export function battleTagValue(value) {
  if (typeof value !== 'string' || value.length > 64) return null;
  if (battleTagCache.has(value)) return battleTagCache.get(value);
  const name = value.trim();
  const result = !name || [...name].length > 24 || /[\p{Cc}\p{Cf}]/u.test(name)
    || !/^[^#\s](?:[^#]*[^#\s])?#[0-9]+$/u.test(name) ? null : name;
  if (battleTagCache.size >= BATTLETAG_CACHE_LIMIT) battleTagCache.clear();
  battleTagCache.set(value, result);
  return result;
}

export function cleanBattleTag(value) {
  const name = battleTagValue(value);
  if (name === null) {
    const error = new Error(BATTLETAG_ERROR);
    error.status = 400;
    error.code = 'BATTLETAG_INVALID';
    throw error;
  }
  return name;
}

export function isBattleTag(value) {
  return battleTagValue(value) !== null;
}

export function requireBattleTag(actor) {
  if (isBattleTag(actor?.name)) return actor;
  const error = new Error('请先补全战网 ID（名称#数字），再继续操作');
  error.status = 428;
  error.code = 'BATTLETAG_REQUIRED';
  throw error;
}
