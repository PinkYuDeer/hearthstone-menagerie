/**
 * The shape of a sealed observation, generated from the protocol table. A kept observation is one protocol event (in
 * the players list, one player row of an event) reduced to the typed fields the table declares, with player ids bound
 * to room seats; untyped object, array and any fields are not kept. Storage adds only the annotations listed here.
 * Problems never drop an observation; they are written to its `missing` list:
 * - `field:invalid` the value has the wrong type;
 * - `field:unbound` a player id that does not belong to a room seat (a list row without a seat is dropped);
 * - `field:duplicate` a second row for the same player in one list;
 * - `field:missing` a required event field, or a non-nullable one, is absent or null;
 * - `field:unknown` the same inside a row (the players list is a row);
 * - `field:undeclared` an event field the table does not declare (the gateway refuses such events).
 */
import { PROTOCOL_ROWS, afterTerminalRound, parseType, protocolShape, scalarChecks } from '#server/protocol/protocol.mjs';

/** @typedef {{ fields: Record<string, string>, required?: string[], closed?: boolean }} Shape */
/** @typedef {{ annotations: Record<string, string>, row?: string, required?: string[] }} Section */
/** @typedef {(raw: unknown) => string | null} Bind */

const KIND = { kind: 'string' };
/** Rows storage itself writes; typed with the table's type names. */
/** @type {Record<string, Shape>} */
const ANNOTATION_ROWS = {
  context: { fields: { gameUuid: 'string?', gameType: 'string?', gameTypeRaw: 'string?', localRole: 'string?',
    role: 'string?', localPlayerId: 'seat?', perspectiveOwner: 'seat?' } },
  resourceProof: { fields: { version: 'integer', validated: 'boolean', complete: 'boolean', missing: 'string[]',
    inputDigest: 'string', playerId: 'player', counts: 'resourceCounts?', inputProof: 'proof' } },
  resourceCounts: { fields: { boardMinionCount: 'integer', handMinionCount: 'integer', coinSpellCount: 'integer',
    bloodCoinSpellCount: 'integer', corruptedCoinSpellCount: 'integer' } },
  proof: { fields: { eventId: 'string', sourceEventId: 'string', observedAt: 'string', sessionId: 'string',
    sourceId: 'string', sourceSequence: 'integer', seq: 'integer', fromSeq: 'integer', throughSeq: 'integer',
    offset: 'integer', lineStart: 'integer', lineEnd: 'integer' } },
};

/**
 * The sealed snapshot's lists. A list holds observations of its event kinds (a value names its kind, or the list has
 * only one); the players list holds player rows. Annotations are the fields storage adds to a kept value.
 * @type {Readonly<Record<string, Section>>}
 */
export const SNAPSHOT_SECTIONS = Object.freeze({
  publicCombats: { kinds: ['public_combat_memory'], annotations: { ...KIND, playerId: 'player', opponentPlayerId: 'player',
    gameRound: 'integer', damageTaken: 'integer', damageDealt: 'integer', ghost: 'boolean' },
  required: ['playerId', 'opponentPlayerId', 'gameRound', 'damageTaken', 'damageDealt', 'ghost'] },
  coinCaps: { kinds: ['coin_cap_snapshot'], annotations: KIND },
  combatResults: { kinds: ['combat_result'], annotations: KIND },
  pairings: { kinds: ['combat_pairing'], annotations: KIND },
  combatOpenings: { kinds: ['board_snapshot'], annotations: KIND },
  protections: { kinds: ['combat_start_protection'], annotations: KIND },
  affordability: { kinds: ['tavern_upgrade_affordability'], annotations: { ...KIND, resourceProof: 'resourceProof?' } },
  activities: { kinds: ['tavern_upgraded', 'player_activity'], annotations: KIND },
  selections: { kinds: ['selection_snapshot', 'selection_picked'], annotations: KIND },
  recruitment: { kinds: ['recruitment_snapshot'], annotations: KIND },
  buildObservations: { kinds: ['game_build_observed'], annotations: KIND },
  boundaries: { kinds: ['game_started', 'game_ended', 'round_changed'], annotations: KIND },
  continuity: { kinds: ['coverage_gap', 'session_interrupted', 'spectator_ended', 'session_context', 'role_changed',
    'perspective_changed'], annotations: { ...KIND, reason: 'string', beforeContext: 'context', afterContext: 'context',
    appliesFromSeq: 'integer?', appliesThroughSeq: 'integer?' } },
  players: { row: 'playerState', annotations: { ...KIND, framePlayerCount: 'integer', framePlayerIdsUnique: 'boolean',
    frameBoundary: 'string?', frameQuality: 'string?', frameComplete: 'boolean?' } },
});
export const SNAPSHOT_LISTS = Object.freeze(Object.keys(SNAPSHOT_SECTIONS).filter(name => name !== 'players'));

const own = (value, key) => Object.hasOwn(value ?? {}, key);
/** @param {unknown} value @returns {value is Record<string, unknown>} */
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
/** Stored text: short, non-empty, without control characters. */
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 256
  && !/[\u0000-\u001f\u007f]/.test(value);
const untyped = new Set(['object', 'array', 'any']);
/** @param {string} name @returns {Shape | undefined} */
const rowShape = name => PROTOCOL_ROWS[name] ?? ANNOTATION_ROWS[name];
/** @type {Record<string, (value: unknown) => boolean>} */
const storedScalars = { ...scalarChecks, string: text, seat: value => Number.isSafeInteger(value) || text(value) };
const compare = (left, right) => {
  const a = JSON.stringify(left);
  const b = JSON.stringify(right);
  return a < b ? -1 : a > b ? 1 : 0;
};

/**
 * The declared fields and required paths of one kept value of a list.
 * @param {string} section
 * @param {unknown} kind
 */
export function observationShape(section, kind) {
  const spec = SNAPSHOT_SECTIONS[section];
  const named = spec.kinds?.includes(String(kind)) ? kind : spec.kinds?.length === 1 ? spec.kinds[0] : null;
  const base = spec.row ? protocolShape(spec.row) : named ? protocolShape(named) : { fields: {}, required: [] };
  const declared = { ...base.fields, ...spec.annotations };
  const fields = Object.fromEntries(Object.entries(declared)
    .filter(([, type]) => parseType(type).alternatives.some(({ base: name }) => !untyped.has(name))));
  const required = spec.row ? spec.required ?? [] : [...base.required, ...spec.required ?? []];
  return { fields, required, declared: Object.keys(declared) };
}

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

/** @param {unknown} value @param {string} type @returns {boolean} */
function storedField(value, type) {
  if (value === null) return true;
  return parseType(type).alternatives.some(({ base, list }) => {
    const one = item => {
      const shape = rowShape(base);
      if (shape) return storedRow(item, shape.fields);
      if (base === 'player' || base === 'seat') return text(item);
      return storedScalars[base](item);
    };
    return list ? Array.isArray(value) && value.every(one) : one(value);
  });
}

/** @param {unknown} value @param {Record<string, string>} fields */
function storedRow(value, fields) {
  return object(value) && Object.entries(value).every(([name, item]) => own(fields, name) && storedField(item, fields[name]));
}

/**
 * Whether a stored value of a snapshot list has only declared fields of their declared types (players bound to seats).
 * @param {string} section
 * @param {unknown} value
 */
export function storedObservation(section, value) {
  return object(value) && storedRow(value, observationShape(section, value.kind).fields);
}

/** Whether a stored annotation row (such as an event proof) has only its declared fields. */
export function storedAnnotation(row, value) {
  return storedRow(value, rowShape(row).fields);
}

/**
 * Whether an observation of a game round happened after the known terminal round (late data is judged by the round it
 * happened in). The rule snapshot sets such observations aside; the capture keeps them.
 * @param {string} section
 * @param {Record<string, unknown>} value
 * @param {number} gameRound
 * @param {number | null | undefined} terminalRound
 */
export function afterTerminal(section, value, gameRound, terminalRound) {
  const kinds = SNAPSHOT_SECTIONS[section].kinds;
  const kind = value?.kind ?? (kinds?.length === 1 ? kinds[0] : null);
  return afterTerminalRound({ kind, gameRound, payload: value }, terminalRound);
}
