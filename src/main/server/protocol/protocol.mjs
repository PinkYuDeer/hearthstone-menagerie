import { PROTOCOL_TABLE } from '#server/protocol/events.mjs';

/** @typedef {import('#server/protocol/events.js').ProtocolEventKind} ProtocolEventKind */
/** @typedef {{ visibility: string, moment: string, fields: Record<string, string>, required?: string[] }} ProtocolEntry */

/** @type {Record<string, ProtocolEntry>} */
const entries = PROTOCOL_TABLE.events;
export { PROTOCOL_TABLE };
export const PROTOCOL_VERSION = PROTOCOL_TABLE.version;
/** @type {readonly ProtocolEventKind[]} */
export const PROTOCOL_KINDS = Object.freeze(Object.keys(entries).filter(isProtocolKind));

const PHASES = new Set(['unknown', 'hero_select', 'recruit', 'combat', 'complete']);
const forbidden = new Set(['__proto__', 'constructor', 'prototype']);
/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
/** @param {unknown} value */
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 256;

/**
 * @param {unknown} kind
 * @returns {kind is ProtocolEventKind}
 */
export function isProtocolKind(kind) {
  return typeof kind === 'string' && Object.hasOwn(entries, kind);
}

/**
 * Any JSON tree within the size limits an upload may carry.
 * @param {unknown} value
 * @returns {boolean}
 */
export function boundedTree(value, depth = 0) {
  if (depth > 32) return false;
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') return value.length <= 262144;
  if (Array.isArray(value)) return value.length <= 4096 && value.every(item => boundedTree(item, depth + 1));
  return object(value) && Object.keys(value).length <= 256
    && Object.entries(value).every(([key, item]) => !forbidden.has(key) && boundedTree(item, depth + 1));
}

/** @type {Record<string, (value: unknown) => boolean>} */
export const scalarChecks = {
  string: value => typeof value === 'string',
  integer: value => Number.isSafeInteger(value),
  number: value => typeof value === 'number' && Number.isFinite(value),
  boolean: value => typeof value === 'boolean',
  scalar: value => ['string', 'boolean'].includes(typeof value) || typeof value === 'number' && Number.isFinite(value),
  player: value => Number.isSafeInteger(value),
  object,
  array: Array.isArray,
  any: () => true,
};

/** @typedef {{ base: string, list: boolean }} TypeAlternative */
/**
 * A field type split into its alternatives; `row` names a table row.
 * @param {string} type
 * @returns {{ nullable: boolean, alternatives: TypeAlternative[] }}
 */
export function parseType(type) {
  const nullable = type.endsWith('?');
  const alternatives = type.replace(/\?$/, '').split('|')
    .map(part => part.endsWith('[]') ? { base: part.slice(0, -2), list: true } : { base: part, list: false });
  return { nullable, alternatives };
}

/** @type {Record<string, { fields: Record<string, string>, required?: string[], closed?: boolean }>} */
export const PROTOCOL_ROWS = PROTOCOL_TABLE.rows;

/**
 * The outer shape of one alternative: a list, a row object or a scalar.
 * @param {TypeAlternative} alternative
 * @param {unknown} value
 */
export function outerValid({ base, list }, value) {
  if (list) return Array.isArray(value);
  if (Object.hasOwn(PROTOCOL_ROWS, base)) return object(value);
  return scalarChecks[base](value);
}

/**
 * @param {string} type
 * @param {unknown} value
 */
function fieldValid(type, value) {
  const { nullable, alternatives } = parseType(type);
  if (value === null) return nullable;
  return alternatives.some(alternative => outerValid(alternative, value));
}

/**
 * The declared fields and required paths of an event kind or a row.
 * @param {string} name
 * @returns {{ fields: Record<string, string>, required: string[] }}
 */
export function protocolShape(name) {
  const entry = isProtocolKind(name) ? entries[name] : PROTOCOL_ROWS[name];
  return { fields: entry.fields, required: entry.required ?? [] };
}

/**
 * The wire visibility the table requires; owner data names the player whose own view it is.
 * @param {ProtocolEventKind} kind
 */
export const wireVisibility = kind => entries[kind].visibility === 'owner' ? 'owner_private' : 'public';

const MOMENTS = new Set(['round_start', 'combat_start', 'combat_end', 'game_end']);

/**
 * The physical point an event belongs to: its table moment, or for an `any` event the moment its boundary names.
 * @param {unknown} kind
 * @param {{ boundary?: unknown } | null | undefined} payload
 */
export function eventMoment(kind, payload) {
  if (!isProtocolKind(kind)) return 'any';
  const moment = entries[kind].moment;
  const boundary = payload?.boundary;
  return moment === 'any' && typeof boundary === 'string' && MOMENTS.has(boundary) ? boundary : moment;
}

/**
 * Whether an event happened after the game's terminal round, judged by the round it belongs to, not by when it
 * arrived. The next round's start and the game's own end still close the terminal round; everything else later is late.
 * @param {{ kind: unknown, gameRound?: unknown, payload?: { boundary?: unknown } | null }} event
 * @param {unknown} terminalRound
 */
export function afterTerminalRound({ kind, gameRound, payload }, terminalRound) {
  if (!Number.isSafeInteger(gameRound) || !Number.isSafeInteger(terminalRound)) return false;
  const round = Number(gameRound);
  const terminal = Number(terminalRound);
  if (round <= terminal) return false;
  return round > terminal + 1 || !['round_start', 'game_end'].includes(eventMoment(kind, payload));
}

/**
 * Checks one uploaded event against the table. Returns null when valid, otherwise a short reason.
 * @param {unknown} event
 * @param {{ captureId: string, seq: number }} expected
 * @returns {string | null}
 */
export function eventProblem(event, { captureId, seq }) {
  if (!object(event)) return 'event';
  const kind = event.kind;
  if (!isProtocolKind(kind)) return 'kind';
  if (event.seq !== seq) return 'seq';
  if (!text(event.eventId) || !text(event.observedAt)) return 'identity';
  if (event.sessionId != null && !text(event.sessionId)) return 'sessionId';
  if (!PHASES.has(String(event.phase))) return 'phase';
  const round = event.gameRound;
  if (!(round === null || Number.isInteger(round) && Number(round) >= 1 && Number(round) <= 100)) return 'gameRound';
  if (event.visibility !== wireVisibility(kind)) return 'visibility';
  const evidence = event.evidence;
  if (!object(evidence) || evidence.eventId !== `${captureId}:${seq}`) return 'evidence';
  if (event.visibility === 'owner_private' && !text(evidence.ownerPlayerId)) return 'owner';
  const payload = event.payload;
  if (!object(payload) || !boundedTree(payload)) return 'payload';
  const fields = entries[kind].fields;
  for (const [name, value] of Object.entries(payload)) {
    if (!Object.hasOwn(fields, name)) return `payload.${name}:unknown`;
    if (!fieldValid(fields[name], value)) return `payload.${name}:type`;
  }
  return null;
}
