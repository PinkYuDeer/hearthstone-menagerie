export const BUSINESS_TIME_ZONE = 'Asia/Shanghai';

/** A timestamp with an offset keeps its instant. A date or wall-clock input
 * without one means Beijing time, even in CLI tools on a foreign-timezone host. */
export function businessTimestamp(value) {
  if (value instanceof Date || typeof value === 'number') return new Date(value).getTime();
  if (typeof value !== 'string') return NaN;
  const input = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,3})?)?)?(Z|[+-]\d{2}:\d{2})?$/i.exec(input);
  if (!match || (!match[4] && match[8])) return NaN;
  const [, year, month, day, hour = '00', minute = '00', second = '00', fraction = '', offset = '+08:00'] = match;
  const date = `${year}-${month}-${day}`;
  const calendar = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== date
    || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return NaN;
  return Date.parse(`${date}T${hour}:${minute}:${second}${fraction}${offset.toUpperCase()}`);
}
