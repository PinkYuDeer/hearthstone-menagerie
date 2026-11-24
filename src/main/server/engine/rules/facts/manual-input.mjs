import { immutable } from '#server/engine/rules/shared/immutable.mjs';

export const field = (type, label, options = {}) => ({ type, label, ...options });
export const ordinalField = (label, min, max, options = {}) => field('integer', label,
  { ...options, min, max, options: Array.from({ length: max - min + 1 }, (_, index) => min + index) });
export const playerField = label => field('player', label);
export const roundField = (label = '游戏回合') => field('integer', label, { min: 1, max: 100 });
export const countField = label => field('integer', label, { min: 0, max: 1_000_000 });
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));

function readValue(room, value, spec) {
  if (value === undefined && spec.optional) return undefined;
  if (value === null && spec.nullable) return null;
  const invalid = () => { throw new TypeError(`请核对${spec.label}`); };
  if (spec.type === 'object') return readFields(room, value, spec.fields, spec.label);
  if (spec.type === 'array') {
    if (!Array.isArray(value) || value.length > (spec.maxItems ?? 100)
      || value.length < (spec.minItems ?? 0) || Object.keys(value).length !== value.length) invalid();
    const values = value.map(item => readValue(room, item, spec.items));
    if (spec.unique && new Set(values.map(item => JSON.stringify(item))).size !== values.length) invalid();
    return spec.unordered ? values.toSorted((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) : values;
  }
  if (spec.type === 'playerRecord') {
    if (!record(value) || Object.keys(value).length !== room.roster.players.length
      || room.roster.players.some(player => !Object.hasOwn(value, player.id))) invalid();
    return Object.fromEntries(room.roster.players.map(player => [player.id, readValue(room, value[player.id], spec.items)]));
  }
  if (spec.type === 'player') {
    if (!(room.roster.players ?? []).some(player => player.id === value)) invalid();
  } else if (spec.type === 'integer' || spec.type === 'number') {
    if (!Number.isFinite(value) || spec.type === 'integer' && !Number.isSafeInteger(value)
      || value < (spec.min ?? -1_000_000) || value > (spec.max ?? 1_000_000)) invalid();
  } else if (spec.type === 'boolean') {
    if (typeof value !== 'boolean') invalid();
  } else if (spec.type === 'enum') {
    if (!spec.options.includes(value)) invalid();
  } else if (spec.type === 'text') {
    if (typeof value !== 'string' || !value.trim() || value.length > (spec.maxLength ?? 100)
      || /[\u0000-\u001f]/u.test(value)) invalid();
  } else invalid();
  return value;
}

function readFields(room, value, fields, label) {
  if (!record(value) || Object.keys(value).some(key => !Object.hasOwn(fields, key)))
    throw new TypeError(`请核对${label}的字段`);
  return Object.fromEntries(Object.entries(fields).map(([name, spec]) => [name, readValue(room, value[name], spec)])
    .filter(([_name, entry]) => entry !== undefined));
}

/** Schema is owned by its fact file and is also the source of the judge form. */
export function manualInput({ title, key = {}, value, check = () => true, queryFields = [],
  project = (data, query) => ({ ...data, ...query }) }) {
  const fields = immutable({ key, value });
  return Object.freeze({ title, fields, queryFields: Object.freeze([...queryFields]),
    validateKey: (room, input) => readFields(room, input, key, '事实坐标'),
    validate(room, input) {
      if (!record(input) || Object.keys(input).some(name => !['key', 'value'].includes(name)))
        throw new TypeError('事实登记包含无效字段');
      const query = readFields(room, input.key, key, '事实坐标');
      const data = readFields(room, input.value, value, '事实内容');
      if (!check(room, query, data)) throw new TypeError(`请核对${title}`);
      return { key: query, value: data };
    },
    project,
  });
}
