import { createHash } from 'node:crypto';
import { ANIMAL_KEYS } from "./evidence-rules.mjs";

/** A verdict describes evidence, never a player decision or a domain action.
 * Consumers must still establish identity, permission and the rule's actual
 * evidence requirements before constructing it. Only opaque evidence refs
 * belong here; cards, private targets and raw event payloads do not. */
export const ANIMAL_VERDICT_STATES = Object.freeze([
  'pending_evidence', 'satisfied', 'violated', 'no_trigger', 'not_applicable', 'conflict',
]);
export const ANIMAL_VERDICT_SCOPES = Object.freeze([
  'round', 'round_range', 'effect_window', 'alive', 'game', 'declaration', 'automatic', 'server_generated',
]);

const animals = new Set(ANIMAL_KEYS), states = new Set(ANIMAL_VERDICT_STATES);
const scopes = new Set(ANIMAL_VERDICT_SCOPES);
const temporal = new Set(['round', 'round_range', 'effect_window', 'alive', 'game']);
const fail = field => { throw new TypeError(`invalid_animal_verdict:${field}`); };
const text = (value, maximum = 512) => typeof value === 'string' && value.length > 0
  && value.length <= maximum && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);
const round = value => Number.isSafeInteger(value) && value >= 1 && value <= 100;

function shape(value, fields, required, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail(label);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).some(key => typeof key !== 'string' || !fields.includes(key)
      || !Object.hasOwn(descriptors[key], 'value') || !descriptors[key].enumerable)
      || required.some(key => !Object.hasOwn(value, key))) fail(`${label}.fields`);
}

function strings(value, field) {
  if (!Array.isArray(value) || value.length > 1000) fail(field);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  // Reject sparse arrays, extra payload properties and accessors before
  // reading entries. A missing ref must never serialize as a synthetic null.
  if (Reflect.ownKeys(descriptors).length !== value.length + 1) fail(field);
  for (let index = 0; index < value.length; index++) {
    const entry = descriptors[index];
    if (!entry || !Object.hasOwn(entry, 'value') || !text(entry.value)) fail(field);
  }
  if (new Set(value).size !== value.length) fail(`${field}.duplicate`);
}

function validateFields(value, withDigest) {
  shape(value, ['animalKey', 'rulesVersion', 'declarationId', 'state', 'window', 'evidence', 'reason'],
    ['animalKey', 'rulesVersion', 'declarationId', 'state', 'window', 'evidence', 'reason'], 'verdict');
  if (!animals.has(value.animalKey)) fail('animalKey');
  if (!text(value.rulesVersion, 128) || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(value.rulesVersion)) fail('rulesVersion');
  // Passive animals have no declaration. Null is explicit, never a fabricated ID.
  if (value.declarationId !== null && !text(value.declarationId, 256)) fail('declarationId');
  if (!states.has(value.state)) fail('state');
  if (value.reason !== null && !text(value.reason)) fail('reason');

  const window = value.window, evidence = value.evidence;
  shape(window, ['scope', 'fromRound', 'throughRound', 'closed', 'closedBy'],
    ['scope', 'fromRound', 'throughRound', 'closed', 'closedBy'], 'window');
  if (!scopes.has(window.scope) || typeof window.closed !== 'boolean') fail('window');
  if (temporal.has(window.scope)) {
    if (!round(window.fromRound) || window.throughRound !== null && !round(window.throughRound)
        || window.throughRound !== null && window.throughRound < window.fromRound) fail('window.range');
    if (window.scope === 'round' && window.fromRound !== window.throughRound) fail('window.round');
    if (window.scope === 'game' && window.fromRound !== 1) fail('window.game_start');
    if (window.closed && window.throughRound === null) fail('window.closed_range');
  } else if (window.fromRound !== null || window.throughRound !== null) fail('window.non_temporal_range');
  if (window.closed ? !text(window.closedBy) : window.closedBy !== null) fail('window.closedBy');

  const fields = ['refs', 'complete', 'missing', 'conflicts', ...(withDigest ? ['digest'] : [])];
  shape(evidence, fields, fields, 'evidence');
  for (const field of ['refs', 'missing', 'conflicts']) strings(evidence[field], `evidence.${field}`);
  if (typeof evidence.complete !== 'boolean') fail('evidence.complete');
  if (window.closed && !evidence.refs.includes(window.closedBy)) fail('window.closure_evidence');
  if (evidence.complete && (evidence.missing.length || evidence.conflicts.length)) fail('evidence.complete_with_gaps');

  if (['satisfied', 'violated', 'no_trigger'].includes(value.state)) {
    if (!evidence.refs.length || evidence.missing.length || evidence.conflicts.length) fail('evidence.decisive');
  }
  // A positive event can be reliable before its window closes. Its absence
  // cannot: the exact finite range, closure ref and complete coverage are due.
  if (value.state === 'no_trigger'
      && (!temporal.has(window.scope) || !window.closed || !evidence.complete)) fail('no_trigger.coverage');
  if (value.state === 'pending_evidence'
      && (evidence.complete || !evidence.missing.length && value.reason === null)) fail('pending_evidence.reason');
  if (value.state === 'conflict' && (!evidence.conflicts.length || evidence.refs.length < 2)) fail('conflict.evidence');
  if (value.state !== 'conflict' && evidence.conflicts.length) fail('conflict.state');
  if (value.state === 'not_applicable' && value.reason === null) fail('not_applicable.reason');
  if (withDigest && (typeof evidence.digest !== 'string' || !/^[a-f0-9]{64}$/.test(evidence.digest))) fail('evidence.digest');
}

function digest(value) {
  const { animalKey, rulesVersion, declarationId, state, window, reason, evidence } = value;
  // Fixed field order and set-valued refs make identity, window and evidence
  // changes visible without depending on upload order or object key order.
  return createHash('sha256').update(JSON.stringify({ animalKey, rulesVersion, declarationId, state,
    window: { scope: window.scope, fromRound: window.fromRound, throughRound: window.throughRound,
      closed: window.closed, closedBy: window.closedBy }, reason,
    evidence: { refs: [...evidence.refs].sort(), complete: evidence.complete,
      missing: [...evidence.missing].sort(), conflicts: [...evidence.conflicts].sort() } })).digest('hex');
}

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

/** Construct a detached immutable verdict. Input includes every field except
 * evidence.digest; neither defaults nor truthiness invent missing facts. */
export function createAnimalVerdict(input) {
  validateFields(input, false);
  const result = structuredClone(input);
  for (const field of ['refs', 'missing', 'conflicts']) result.evidence[field].sort();
  result.evidence.digest = digest(result);
  return freeze(result);
}

/** Validate a persisted/transmitted verdict, including its bound digest.
 * Returns the same value on success; throws TypeError on malformed evidence. */
export function validateAnimalVerdict(value) {
  validateFields(value, true);
  if (value.evidence.digest !== digest(value)) fail('evidence.digest_mismatch');
  return value;
}

export function isAnimalVerdict(value) {
  try { validateAnimalVerdict(value); return true; } catch { return false; }
}
