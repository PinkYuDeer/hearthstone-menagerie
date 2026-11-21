/**
 * The sealed snapshot's format, generated from the protocol table: its lists, the fields a kept value may carry and the
 * read-side checks. Capture storage writes values in this format (ingest/storage/observations.mjs); fact files declare
 * the lists they read and room records validate what they hold against it. A kept observation is one protocol event
 * (in the players list, one player row of an event) reduced to the typed fields the table declares, with player ids
 * bound to room seats; untyped object, array and any fields are not kept. Storage adds only the annotations listed here.
 */
import { PROTOCOL_ROWS, afterTerminalRound, parseType, protocolShape, scalarChecks } from '#server/protocol/protocol.mjs';
import { contentHash } from '#server/protocol/documents.mjs';

/** @typedef {{ fields: Record<string, string>, required?: string[], closed?: boolean }} Shape */
/** @typedef {{ annotations: Record<string, string>, row?: string, required?: string[] }} Section */

/** Version of the sealed rule snapshot format. */
export const RULE_SNAPSHOT_VERSION = 1;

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

export const own = (value, key) => Object.hasOwn(value ?? {}, key);
/** @param {unknown} value @returns {value is Record<string, unknown>} */
export const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
/** Stored text: short, non-empty, without control characters. */
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 256
  && !/[\u0000-\u001f\u007f]/.test(value);
export const untyped = new Set(['object', 'array', 'any']);
/** @param {string} name @returns {Shape | undefined} */
export const rowShape = name => PROTOCOL_ROWS[name] ?? ANNOTATION_ROWS[name];
/** @type {Record<string, (value: unknown) => boolean>} */
export const storedScalars = { ...scalarChecks, string: text, seat: value => Number.isSafeInteger(value) || text(value) };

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

/**
 * The roster binding of a sealed snapshot, which the website recomputes without ingest account or source binding
 * details. Callers supply only active seats; a player is `{ playerId | id, fullBattleTag | name }`.
 * @param {unknown} players
 */
export function ruleSnapshotRosterDigest(players) {
  const fail = field => { throw new TypeError(`invalid_rule_snapshot:${field}`); };
  if (!Array.isArray(players)) fail('roster');
  const rows = players.map(player => {
    if (!object(player)) fail('roster.player');
    if (Reflect.ownKeys(player).some(key => typeof key !== 'string'
        || !own(Object.getOwnPropertyDescriptor(player, key), 'value'))) fail('roster.player.accessor');
    const id = player.playerId ?? player.id, name = player.fullBattleTag ?? player.name ?? null;
    if (!text(id) || name !== null && !text(name)) fail('roster.player');
    return { playerId: id, name: name === null ? null : name.normalize('NFC') };
  });
  if (new Set(rows.map(row => row.playerId)).size !== rows.length) fail('roster.duplicate');
  return contentHash(rows.sort((a, b) => a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0));
}
