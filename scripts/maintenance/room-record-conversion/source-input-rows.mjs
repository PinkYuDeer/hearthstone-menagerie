import { canonicalJson } from '#server/protocol/documents.mjs';

/** @param {unknown} value @returns {value is Record<string, unknown>} */
export const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
/** @param {unknown} value @returns {Record<string, unknown>} */
export function record(value) {
  if (!object(value)) throw new TypeError('invalid_legacy_source_value');
  return value;
}
/** @param {unknown} value @param {string[]} names */
export const pick = (value, names) => Object.fromEntries(names.filter(name => Object.hasOwn(record(value), name))
  .map(name => [name, structuredClone(record(value)[name])]));
/** Old rows call a fight against an eliminated player `ghost`; records call it `corpse`. */
export const currentNames = ({ ghost, ...rest }) => ghost === undefined ? rest : { ...rest, corpse: ghost };
/** Project only the original optional name evidence leaves; qualification remains with the real caller.
 * @param {unknown} value */
export function gameNames(value) {
  return value === null ? null : Object.fromEntries(Object.entries(record(value))
    .map(([playerId, saved]) => [playerId, pick(saved, ['gameName', 'evidenceFactId'])]));
}
/** @param {unknown} value */
export const automatic = value => {
  const row = record(value), ingest = object(row.ingestCombat) ? row.ingestCombat : {};
  return row.authority === 'ingest_auto' || ingest.authority === 'ingest_auto'
    || row.source === 'companion' || row.source === 'ingest_auto';
};
/** @param {Record<string, unknown>} row */
const human = row => row.authority === 'human' || row.source === 'judge' || !!row.reviewedAt
  || row.submittedBy != null && !(object(row.submittedBy) && row.submittedBy.role === 'system') && row.authority !== 'ingest_auto'
  || object(row.ingestCombat) && row.ingestCombat.authority === 'human'
  || !row.ingestCombat && !row.authority && !row.source && (row.killerId != null || row.skillRequestId != null);
const statuses = new Set(['accepted', 'approved', 'pending', 'rejected', 'withdrawn', 'conflict', 'suspended', 'superseded', 'revoked']);
/** @param {unknown} value */
const sourceStatus = value => value == null ? null : typeof value === 'string' && statuses.has(value) ? value : 'neutral';
/** @param {Record<string, unknown>} row @param {boolean} execution @param {boolean} accepted */
function sourceState(row, execution, accepted) {
  const status = execution && (row.withdrawn || row.verdict === 'withdrawn') ? 'withdrawn' : sourceStatus(row.status);
  return { activity: !row.ingestCombat || object(row.ingestCombat) && row.ingestCombat.state === 'active' ? 'active' : 'inactive',
    status, withdrawal: row.withdrawn === true ? 'withdrawn' : 'live',
    reportedDispute: accepted ? row.dispute ? 'always' : 'none' : execution ? 'none'
      : row.verdict === 'conflict' ? 'always' : row.verdict === 'suspended' && row.status == null ? 'without-status' : 'none' };
}
/** @param {Record<string, unknown>} row */
function binding(row, names = ['ownerId', 'subjectId', 'playerId']) {
  if (row.skillRequestId != null && row.requestId != null && row.skillRequestId !== row.requestId)
    throw new TypeError('ambiguous_request_fk');
  const value = pick(row, names);
  if (Object.hasOwn(row, 'skillRequestId') || Object.hasOwn(row, 'requestId')) value.requestId = row.skillRequestId ?? row.requestId ?? null;
  return value;
}
/** @param {Record<string, unknown>} row @param {string} collection @param {Record<string, unknown> | null} [entry] */
export function reportReference(row, collection, entry = null) {
  const requestId = row.skillRequestId ?? row.requestId;
  /** @type {Record<string, unknown>} */
  const identity = collection === 'combatEvents' ? { eventId: row.id } : { reportId: row.reportId ?? row.id };
  if (requestId != null) identity.requestId = requestId;
  if (entry) Object.assign(identity, entry.id != null ? { entryId: entry.id }
    : { entry: Object.fromEntries(['killerId', 'gameRound', 'damage', 'outcome'].map(name => [name, entry[name] ?? null])) });
  if (identity.eventId == null && identity.reportId == null)
    Object.assign(identity, Object.fromEntries(['playerId', 'killerId', 'victimId', 'gameRound', 'metric'].map(name => [name, row[name] ?? null])));
  if (collection === 'combatReports' && Object.hasOwn(row, 'eventId')) identity.eventId = row.eventId;
  const key = Object.fromEntries(['id', 'reportId', 'eventId', 'entry', 'playerId', 'killerId', 'victimId', 'gameRound', 'opponentId', 'metric']
    .filter(name => row[name] != null).map(name => [name, row[name]]));
  if (row.id == null && row.reportId == null && row.factCollection) key.factCollection = row.factCollection;
  if (requestId != null) key.requestId = requestId;
  if (entry) { delete key.entry; Object.assign(key, entry.id != null ? { entryId: entry.id } : { entryIdentity: identity.entry }); }
  /** @type {{version?:number}} */
  const version = {};
  if (['combatReports', 'battleReports', 'damageReports'].includes(collection) && Object.hasOwn(row, 'version')) {
    if (typeof row.version !== 'number' || !Number.isSafeInteger(row.version) || row.version < 0)
      throw new TypeError('invalid_legacy_report_version');
    version.version = row.version;
  }
  return { identity: Object.fromEntries(Object.entries(identity).filter(([, value]) => value !== undefined)), key, ...version };
}
/** @param {Record<string,unknown>} row */
function sourceMetadata(row) {
  const value = pick(row, ['createdAt', 'updatedAt']);
  for (const leaf of Object.values(value)) if (leaf !== null && typeof leaf !== 'string')
    throw new TypeError('invalid_legacy_source_metadata');
  if (Object.hasOwn(row, 'submittedBy')) {
    if (row.submittedBy === null) value.submittedBy = null;
    else {
      if (!object(row.submittedBy)) throw new TypeError('invalid_legacy_source_metadata');
      const actor = pick(row.submittedBy, ['id', 'name', 'role', 'playerId']);
      for (const leaf of Object.values(actor)) if (leaf !== null && typeof leaf !== 'string')
        throw new TypeError('invalid_legacy_source_metadata');
      value.submittedBy = actor;
    }
  }
  return Object.keys(value).length ? { metadata: value } : {};
}
/** @param {string} kind @param {Record<string, unknown>} row @param {unknown} origin @param {unknown} data
 * @param {{execution?:boolean,accepted?:boolean,reference?:Record<string,unknown>,coordinates?:Record<string,unknown>,binding?:Record<string,unknown>,missing?:string[]}} [options] */
export function input(kind, row, origin, data, options = {}) {
  return { kind, origin, ...sourceMetadata(row), authority: options.accepted ? row.authority === 'human' ? 'human' : 'automatic' : human(row) ? 'human' : 'automatic',
    sourceState: sourceState(row, options.execution ?? false, options.accepted ?? false),
    coordinates: options.coordinates ?? pick(row, ['gameRound']), binding: options.binding ?? binding(row),
    reference: options.reference ?? { identity: {}, key: {}, evidenceRefs: [] }, missing: options.missing ?? [], data };
}
/** @typedef {import('#server/ingest/integration/observation-repository-types.js').ObservationSourceRef} SourceRef */
/** @typedef {{source:SourceRef,path:(string|number)[]}} Pointer */
/** @param {SourceRef} source @param {(string|number)[]} path @param {unknown} values @returns {Pointer[]} */
export function pointers(source, path, values) {
  if (values == null) return [];
  if (!Array.isArray(values)) throw new TypeError('invalid_legacy_source_evidence');
  return values.map((_, index) => ({ source, path: [...path, index] }));
}
/** @param {Pointer[]} refs @param {(ref:Pointer)=>unknown} resolve */
export function uniquePointers(refs, resolve) {
  /** @type {Map<string,Pointer>} */
  const byText = new Map();
  for (const ref of refs) {
    const text = canonicalJson(resolve(ref));
    if (!byText.has(text)) byText.set(text, ref);
  }
  return [...byText.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([, ref]) => ref);
}
/** @param {Record<string, unknown>} row */
export function scopeClaim(row) {
  const value = row.scope;
  if (value == null) return { kind: 'unscoped' };
  if (!object(value) || typeof value.roomId !== 'string' || value.roomId === ''
    || typeof value.roomRound !== 'number' || !Number.isSafeInteger(value.roomRound) || value.roomRound < 0
    || !Object.hasOwn(value, 'attemptId') || value.attemptId !== null && typeof value.attemptId !== 'string'
    || !Object.hasOwn(value, 'gameUuid') || value.gameUuid !== null && typeof value.gameUuid !== 'string') return { kind: 'unusable' };
  return { kind: 'coordinates', value: pick(value, ['roomId', 'roomRound', 'attemptId', 'gameUuid']) };
}
/** @param {unknown} value */
const scalar = value => value === null || ['string', 'number', 'boolean'].includes(typeof value);
/** @param {unknown} value */
const originalLeaf = value => scalar(value) ? structuredClone(value) : { kind: 'unusable' };
/** Only original archive proof carriers belong here; no current room/grant state is consulted.
 * @param {Record<string,unknown>} row */
export function archiveTriggerEvidence(row) {
  if (!['ingestPufferfishManualTrigger', 'ingestPufferfishTrigger', 'ingestPufferfish', 'ingestCombat']
    .some(name => Object.hasOwn(row, name))) return {};
  /** @type {Record<string,unknown>} */
  const value = { manual: Boolean(row.ingestPufferfishManualTrigger) };
  if (Object.hasOwn(row, 'ingestPufferfishTrigger')) {
    const saved = row.ingestPufferfishTrigger, alive = object(saved) ? saved.alivePlayerIds : undefined;
    if (Array.isArray(alive) && !alive.every(scalar)) throw new TypeError('invalid_legacy_trigger_evidence');
    value.trigger = !saved ? saved : typeof alive === 'string' || Array.isArray(alive)
      ? { alivePlayerIds: structuredClone(alive) } : { kind: 'unusable' };
  }
  if (Object.hasOwn(row, 'ingestPufferfish')) {
    const saved = row.ingestPufferfish;
    value.marker = !saved ? null : object(saved) ? Object.fromEntries(['state', 'authority', 'scopeKey']
      .filter(name => Object.hasOwn(saved, name)).map(name => [name, originalLeaf(saved[name])])) : { kind: 'unusable' };
  }
  if (Object.hasOwn(row, 'ingestCombat')) value.combatMarker = Object.fromEntries(Object.entries(pick(row.ingestCombat, ['authority']))
    .map(([name, leaf]) => [name, originalLeaf(leaf)]));
  return { triggerEvidence: value };
}
const combat = ['killerId', 'victimId', 'lethal', 'damage', 'alivePlayerIds', 'killable', 'survivedKillable', 'couldBeKilled', 'hasIceBlock',
  'ingestEvidenceVersion', 'ingestKillCoverageThroughRound'];
const battle = ['opponentId', 'outcome', 'ghost', 'metric', 'tribes', 'selfCount', 'opponentCount', 'selfHealth', 'opponentHealth',
  'damage', 'survived', 'killable', 'hasIceBlock', 'armor'];
const details = ['upgraded', 'fromTier', 'toTier', 'explicitEvent', 'windowClosed', 'cannotUpgrade', 'boardComplete', 'observedCount',
  'cannotPlay', 'used', 'effectFromRound', 'observedThroughRound'];
const upgrades = ['upgradeCost', 'availableCoins', 'boardMinionCount', 'handMinionCount', 'coinSpellCount', 'bloodCoinSpellCount',
  'corruptedCoinSpellCount', 'tavernTier', 'maximumTavernTier', 'atMaximumTier', 'trigger', 'quality', 'evidenceDigest', 'evidenceFactIds',
  'acceptedCannotUpgrade', 'reviewedEvidenceDigest', 'suspended', 'invalidatedAt'];
const requirements = new Set(['upgrade_tavern', 'do_not_upgrade_tavern', 'maximum_six_minions', 'play_minion', 'do_not_play_minion', 'maximum_two_dark_gifts']);
/** @param {Record<string, unknown>} row */
function damageData(row) {
  const data = pick(row, ['noTrigger', 'eventIds', 'reportRevision']);
  if (Object.hasOwn(row, 'entries')) {
    if (!Array.isArray(row.entries)) throw new TypeError('invalid_legacy_source_damage');
    const entries = row.entries.map(record);
    data.entries = entries.map((entry, index) => ({ ...pick(entry, ['id', 'gameRound', 'targetId', 'killerId', 'damage']),
      outcome: entry.outcome ?? 'loss', occurrence: entry.occurrence ?? entries.slice(0, index + 1)
        .filter(other => other.gameRound === entry.gameRound).length,
      reference: reportReference({ ...pick(row, ['id', 'skillRequestId', 'playerId', 'noTrigger']), reportId: row.id,
        factCollection: 'damageReports', requestId: row.skillRequestId ?? row.requestId, gameRound: entry.gameRound,
        killerId: entry.killerId }, 'damageReports', entry) }));
  }
  return data;
}
/** @param {string} field @param {unknown} value @param {SourceRef} source
 * @param {(row:Record<string,unknown>,path:(string|number)[])=>{evidenceRefs:Pointer[],dependencies:Pointer[]}} evidence */
export function arrayInputs(field, value, source, evidence) {
  if (value === null) return [];
  if (!Array.isArray(value)) throw new TypeError('invalid_legacy_source_rows');
  return value.flatMap((saved, index) => {
    const row = record(saved), path = ['payload', 'value', index], origin = { source, path };
    let kind, data;
    if (field === 'ingestOpeningRegistrations') {
      kind = 'opening-observation'; data = row.conclusion == null ? {} : currentNames(pick(row.conclusion, ['opponentId', 'ghost']));
      return [input(kind, row, origin, data, { binding: binding(row, ['playerId']) })];
    }
    if (field === 'upgradeAssessments') { kind = 'upgrade-assessment'; data = pick(row, upgrades); }
    else if (field === 'formalExecutionEvidence') {
      if (row.source !== 'companion' && row.source !== 'ingest_auto' && row.authority !== 'ingest_auto') return [];
      kind = 'execution-assessment'; data = pick(row, ['observedAt', 'lethal', 'victimId']);
      for (const name of ['lethal', 'victimId']) if (data[name] !== null && typeof data[name] === 'object')
        throw new TypeError('invalid_legacy_termination_witness');
      if (Object.hasOwn(row, 'requirement')) data.requirement = typeof row.requirement === 'string' && requirements.has(row.requirement)
        ? row.requirement : { kind: 'other' };
      data.terminationStatus = sourceStatus(row.status ?? row.verdict);
      if (Object.hasOwn(row, 'details')) data.details = pick(row.details, details);
    } else {
      if (!automatic(row)) return [];
      if (field === 'combatEvents') {
        kind = 'combat-event'; data = { ...pick(row, [...combat, 'reportIds', 'directRecorded', 'outcome']), ...archiveTriggerEvidence(row) };
        if (Object.hasOwn(row, 'outcome') && row.outcome !== null
          && (typeof row.outcome !== 'string' || !['win', 'loss', 'tie'].includes(row.outcome)))
          throw new TypeError('invalid_legacy_combat_outcome');
      }
      else if (field === 'combatReports') { kind = 'combat-claim'; data = pick(row, combat); }
      else if (field === 'battleReports') { kind = 'battle-report'; data = currentNames(pick(row, battle)); }
      else if (field === 'damageReports') { kind = 'damage-report'; data = damageData(row); }
      else if (field === 'achievementReports') {
        kind = 'coin-cap'; data = { ...pick(row, ['coinCap', 'revision', 'playerName', 'evidenceDigest']), replaySeed: row.authority === 'ingest_auto' };
        if (Object.hasOwn(row, 'evidenceDigest') && typeof row.evidenceDigest !== 'string')
          throw new TypeError('invalid_legacy_coin_evidence_digest');
      }
      else throw new TypeError('invalid_legacy_source_family');
    }
    if (field === 'formalExecutionEvidence' || field === 'upgradeAssessments') data.scopeClaim = scopeClaim(row);
    const refs = evidence(row, path), collection = field === 'upgradeAssessments' ? 'formalUpgradeAssessments' : field;
    const names = ['combatEvents', 'combatReports', 'battleReports', 'damageReports'].includes(field)
      ? ['playerId', 'ownerId', 'subjectId'] : ['playerId'];
    if (field === 'battleReports') names.push('actorType', 'animalKey');
    if (field === 'damageReports') names.push('actorType');
    return [input(kind, row, origin, data, { execution: ['formalExecutionEvidence', 'upgradeAssessments'].includes(field),
      binding: binding(row, names), coordinates: pick(row, ['combatEvents', 'combatReports'].includes(field) ? ['gameRound', 'occurrence'] : ['gameRound']),
      reference: { ...reportReference(row, collection), ...refs } })];
  });
}
