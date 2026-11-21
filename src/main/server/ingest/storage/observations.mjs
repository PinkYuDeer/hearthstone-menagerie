/**
 * Capture storage's side of the sealed snapshot format (protocol/snapshot.mjs): keeps the declared fields of one
 * incoming value. Problems never drop an observation; they are written to its `missing` list:
 * - `field:invalid` the value has the wrong type;
 * - `field:unbound` a player id that does not belong to a room seat (a list row without a seat is dropped);
 * - `field:duplicate` a second row for the same player in one list;
 * - `field:missing` a required event field, or a non-nullable one, is absent or null;
 * - `field:unknown` the same inside a row (the players list is a row);
 * - `field:undeclared` an event field the table does not declare (the gateway refuses such events).
 */
import { parseType } from '#server/protocol/protocol.mjs';
import { SNAPSHOT_SECTIONS, object, observationShape, own, rowShape, storedScalars, untyped } from '#server/protocol/snapshot.mjs';

/** @typedef {import('#server/protocol/snapshot.mjs').Shape} Shape */
/** @typedef {(raw: unknown) => string | null} Bind */

const compare = (left, right) => {
  const a = JSON.stringify(left);
  const b = JSON.stringify(right);
  return a < b ? -1 : a > b ? 1 : 0;
};

/**
 * Keeps the declared fields of one value. `issue(path, reason)` records a problem; `inRow` selects the row suffix.
 * @param {Record<string, unknown>} value
 * @param {{ fields: Record<string, string>, required: string[] }} shape
 * @param {{ bind: Bind, issue: (path: string) => void }} env
 * @param {string} prefix
 * @param {boolean} inRow
 */
function keepValue(value, shape, env, prefix, inRow) {
  /** @type {Record<string, unknown>} */
  const result = {};
  const absent = inRow ? 'unknown' : 'missing';
  for (const [name, type] of Object.entries(shape.fields)) {
    if (!own(value, name)) continue;
    const kept = keepField(value[name], type, env, `${prefix}${name}`, inRow);
    if (kept !== undefined) result[name] = kept;
  }
  for (const path of shape.required) {
    const [head, field] = path.split('.');
    if (!field) {
      if (result[head] == null) env.issue(`${prefix}${head}:${absent}`);
      continue;
    }
    const rows = Array.isArray(result[head]) ? result[head] : object(result[head]) ? [result[head]] : [];
    rows.forEach((row, index) => {
      const at = Array.isArray(result[head]) ? `${prefix}${head}.${index}.` : `${prefix}${head}.`;
      if (row[field] == null) env.issue(`${at}${field}:unknown`);
    });
  }
  return result;
}

/** @param {unknown} raw @param {string} type @param {{ bind: Bind, issue: (path: string) => void }} env */
function keepField(raw, type, env, path, inRow) {
  const { nullable, alternatives } = parseType(type);
  if (raw === null) {
    if (!nullable) env.issue(`${path}:${inRow ? 'unknown' : 'missing'}`);
    return null;
  }
  const choice = alternatives.find(({ base, list }) => !untyped.has(base) && (list
    ? Array.isArray(raw) && raw.every(item => rowShape(base) ? object(item) : storedScalars[base](item))
    : rowShape(base) ? object(raw) : storedScalars[base](raw)));
  if (!choice) {
    env.issue(`${path}:invalid`);
    return undefined;
  }
  if (!choice.list) return keepOne(raw, choice.base, env, path);
  if (!rowShape(choice.base)) return /** @type {unknown[]} */ (raw).map(item => keepOne(item, choice.base, env, path));
  return keepRows(/** @type {Record<string, unknown>[]} */ (raw), choice.base, env, path);
}

/** @param {unknown} raw @param {string} base @param {{ bind: Bind, issue: (path: string) => void }} env */
function keepOne(raw, base, env, path) {
  const shape = rowShape(base);
  if (shape) {
    const row = /** @type {Record<string, unknown>} */ (raw);
    if (shape.closed) for (const name of Object.keys(row))
      if (!own(shape.fields, name)) env.issue(`${path}.${name}:undeclared`);
    return keepValue(row, { fields: shape.fields, required: shape.required ?? [] }, env, `${path}.`, true);
  }
  if (base === 'player') {
    const id = env.bind(raw);
    if (id === null) env.issue(`${path}:unbound`);
    return id;
  }
  if (base === 'seat') return env.bind(raw);
  return raw;
}

/** Rows of a list; a row naming a player without a room seat is dropped and player rows are kept in a stable order. */
function keepRows(raw, base, env, path) {
  const shape = rowShape(base);
  const keyed = own(shape.fields, 'playerId');
  const seen = new Set();
  const rows = [];
  raw.forEach((item, index) => {
    const at = `${path}.${index}`;
    if (keyed) {
      const id = env.bind(item.playerId);
      if (id === null) {
        env.issue(`${at}.playerId:unbound`);
        return;
      }
      if (seen.has(id)) env.issue(`${at}.playerId:duplicate`);
      seen.add(id);
    }
    rows.push(keepOne(item, base, env, at));
  });
  return keyed ? rows.sort(compare) : rows;
}

/**
 * Keeps one observation value of a snapshot list. Problems go to `missing`.
 * @param {string} section
 * @param {Record<string, unknown>} value
 * @param {Bind} bind
 * @param {string[]} missing
 */
export function keepObservation(section, value, bind, missing) {
  const env = { bind, issue: path => missing.push(path) };
  const shape = observationShape(section, value.kind);
  const row = Boolean(SNAPSHOT_SECTIONS[section].row);
  // An event field outside the table never passes the gateway; one reaching storage is marked, not silently dropped.
  if (!row) for (const name of Object.keys(value)) if (!shape.declared.includes(name)) missing.push(`${name}:undeclared`);
  return keepValue(value, shape, env, '', row);
}

/**
 * Keeps an annotation row such as an event proof.
 * @param {string} row
 * @param {Record<string, unknown>} value
 * @param {string[]} missing
 * @param {string} prefix
 */
export function keepAnnotation(row, value, missing, prefix) {
  const shape = rowShape(row);
  const env = { bind: () => null, issue: path => missing.push(path) };
  return keepValue(value, { fields: shape.fields, required: shape.required ?? [] }, env, prefix, false);
}

