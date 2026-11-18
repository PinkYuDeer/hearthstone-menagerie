/** @typedef {import('./records/room-record-types.js').DraftRoom} DraftRoom */
/** @typedef {import('./records/receipt-record-types.js').CommandReceiptInput} CommandReceiptInput */
/** @typedef {import('./records/receipt-record-types.js').DeliveryReceiptInput} DeliveryReceiptInput */
/** The sole derivation boundary. Commands return record patches, never results. */
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { ROOT_RECORD_FIELDS, persistentRoom } from '#server/engine/room/records/persistence.mjs';
import { resolveObservationInputs } from '#server/engine/room/records/observation-resolution.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { isSourceTriggerEvidence } from '#server/engine/room/records/source-input-validation.mjs';
import { declarationReviewFields, registeredRecordFields } from '#server/engine/room/records/animal-review-proofs.mjs';
import { isDeepStrictEqual } from 'node:util';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { obligationExecutionRange } from '#server/engine/rules/shared/receipt-records.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
import { canonicalText, isImmutable } from '#server/engine/rules/shared/immutable.mjs';
import { deriveGodBinding } from '#server/engine/rules/adapters/god-binding.mjs';
import { recordObligationReceipt } from '#server/engine/rules/kernel/obligations.mjs';
import { allocateObligationGenerations, findCommandOperation } from '#server/engine/room/records/receipts.mjs';
import { recordedObligations } from '#server/engine/rules/kernel/recorded-obligations.mjs';
import { authenticate, authenticateViewer, authorize, mayAuthorize, phaseRefusal, reject,
  INGEST_CAPABILITY_COMMANDS, authorizeIngestEntry } from '#server/engine/room/authority.mjs';
import { projectRoom, projectFinishedRoom, assertProjectionPatch, cumulativeTotals } from '#server/engine/room/projection.mjs';
import { roomPage } from '#server/engine/room/page/room-page.mjs';
import { publicRoom } from '#server/engine/room/public-room.mjs';
import { ROOM_COMMANDS } from '#server/engine/room/commands/rooms.mjs';
import { DRAFT_COMMANDS } from '#server/engine/room/commands/draft.mjs';
import { PREGAME_COMMANDS } from '#server/engine/room/commands/pregame.mjs';
import { ANIMAL_INPUT_COMMANDS } from '#server/engine/room/commands/animal-inputs.mjs';
import { ABILITY_SELECTION_COMMANDS } from '#server/engine/room/commands/ability-selection.mjs';
import { SUPPRESSION_COMMANDS } from '#server/engine/room/commands/suppression.mjs';
import { PLAYING_COMMANDS } from '#server/engine/room/commands/playing.mjs';
import { INGEST_COMMANDS } from '#server/engine/room/commands/ingest.mjs';
import { POSTGAME_COMMANDS } from '#server/engine/room/commands/postgame.mjs';
import { SETTLEMENT_COMMANDS } from '#server/engine/room/commands/settlement.mjs';
import { standingStats, compareStanding } from '#server/engine/standings.mjs';

const runtimes = new WeakMap();
const copy = structuredClone;
export function readonly(value, seen = new WeakSet()) {
  if (value && typeof value === 'object' && !Object.isFrozen(value) && !seen.has(value)) {
    seen.add(value); Object.values(value).forEach(child => readonly(child, seen)); Object.freeze(value);
  }
  return value;
}
const own = (object, key) => Object.hasOwn(object ?? {}, key);
const lookup = (object, key) => own(object, key) ? object[key] : undefined;
const setOwn = (object, key, value) => Object.defineProperty(object, key, {
  value, writable: true, enumerable: true, configurable: true });
const ARCHIVE_KEYS = new Set(['games']);
/** Only discarded attempts are shared inside otherwise detached metadata. */
function copyMeta(meta) {
  if (!meta || !own(meta, 'discardedAttempts')) return copy(meta);
  const { discardedAttempts, ...fields } = meta;
  return { ...copy(fields), discardedAttempts: readonly(discardedAttempts) };
}
/** Frozen game archives are shared, never cloned: only live records are copied. */
/** @param {DraftRoom} room */
function copyRoom(room) {
  const result = { ...room };
  for (const [key, value] of Object.entries(room ?? {})) result[key] = ARCHIVE_KEYS.has(key) ? value : key === 'meta' ? copyMeta(value) : copy(value);
  for (const key of ARCHIVE_KEYS) if (own(result, key)) readonly(result[key]);
  return result;
}
/** @template T @param {T} object @param {readonly string[]} keys @returns {Partial<T>} */
const select = (object, keys) => /** @type {Partial<T>} */ (
  Object.fromEntries(keys.filter(key => own(object, key)).map(key => [key, key === 'meta' ? copyMeta(object[key]) : copy(object[key])])));
const encoded = value => canonicalText(value);
/** @param {DraftRoom} room */
const scopeOf = room => ({ roomId: room.id, roomRound: /** @type {number} */ (room.meta?.gameNumber),
  attemptId: room.current?.records.observations.attempt?.id ?? room.current?.records.observations.scope?.attemptId ?? null,
  gameUuid: room.current?.records.observations.scope?.gameUuid ?? null });
const currentFields = ['records'];
const rootFields = ROOT_RECORD_FIELDS;
const godFields = [];
const draftFields = ['rulesVersion', 'bans', 'banConfirmations', 'picks', 'pickConfirmations', 'drawStartedAt',
  'drawConfirmations', 'refreshes', 'abilitySelections', 'godAnimalKey', 'godChosenAt'];
const declarationFields = ['id', 'playerId', 'ownerId', 'actorType', 'animalKey', 'kind', 'payload', 'revision',
  'sourceUseId', 'submittedAt', 'submittedPhase', 'beforeBinding', 'submittedGameRound', 'withdrawal', 'origin', 'originReason'];
const factFields = ['physicalPlacements', 'eliminationRounds', 'settlementOwnership', 'combatEvents', 'combatClaims',
  'battleClaims', 'damageClaims', 'achievementClaims', 'coverageClaims', 'entries', 'settlementClaims', 'abilityInputs', 'abilityArmorInputs'];
const decisionFields = ['declarationReviews','reportReviews','coverageReviewHistory','scoreAdjustments','scoreNotes',
  'pickReadinessOverride','godBinding','referees','declarationWaivers','earlyEndDecision','earlyEndHistory','earlyEndGeneration',
  'coverageDecisions','ruleHistory','observationReviews','phaseTransitions','executionPenaltyReviews'];
const declarationPaths = ['current.records.declarations.uses', 'current.records.declarations.diceRolls'];
const declarationReceiptFields = ['id', 'operationId', 'replies', 'acknowledgedAt', 'obligationBindings', 'collaboration'];
const observationFields = ['scope', 'sources', 'admissions', 'watermarks', 'attempt'];
const receiptFields = ['declarationReceipts', 'ruleFactOperations', 'settlementFactOperations',
  'notificationConfirmations', 'executionConfirmations', 'obligations'];
const ARCHIVE_PATHS = Object.freeze(['games', 'meta.discardedAttempts']);
// Frozen game archives may only grow by the two real archive transitions: the
// settlement commit (including the overtime shortcut) and the next-game reset.
const ARCHIVE_COMMANDS = Object.freeze(['confirm_settlement', 'add_overtime', 'restart_beta_game']);
// Only whole root records that lifecycle transitions replace may be deleted;
// leaves such as committed dice locks stay write-protected even for a deletion.
/** @type {readonly string[]} */
const DELETABLE_PATHS = Object.freeze([]);
export const RECORD_PATHS = Object.freeze(['current', 'meta.gameNumber', 'meta.plannedGames', 'meta.baseScores', 'meta.title', 'meta.joinCode', 'meta.createdAt', 'meta.settings', 'meta.testMode', 'meta.testRoom', 'roster.creator', 'roster.hostName', 'roster.formerPlayers', 'roster.seatHistory', 'roster.offlineDepartures', 'roster.lastMembershipChange', 'roster.judges', 'roster.god', 'roster.players',
  ...rootFields.filter(key => !['id', 'meta', 'roster'].includes(key)),
  ...observationFields.map(key => `current.records.observations.${key}`),
  ...receiptFields.map(key => `current.records.receipts.${key}`),
  ...decisionFields.map(key => `current.records.decisions.${key}`), ...factFields.map(key => `current.records.facts.${key}`),
     ...declarationPaths, ...currentFields.map(key => `current.${key}`), ...draftFields.map(key => `current.records.draft.${key}`),
     ...godFields.map(key => `current.god.${key}`)]);
const writablePath = (command, path) => RECORD_PATHS.includes(path)
  || command.appendArchives === true && ARCHIVE_PATHS.includes(path);
const sync = value => {
  if (value && typeof value.then === 'function') throw new TypeError('Room commands must be synchronous');
  return value;
};
const runtime = engine => {
  const found = runtimes.get(engine); if (!found) throw new TypeError('RoomEngine is not initialized'); return found;
};
/** @param {DraftRoom} room */
function records(room) {
  /** @type {Partial<DraftRoom> & Pick<DraftRoom, 'id' | 'meta' | 'roster'> & { current: DraftRoom['current'] }} */
  const result = { id: room.id, meta: copyMeta(room.meta), roster: structuredClone(room.roster), ...select(room, rootFields.filter(key => !['meta', 'roster'].includes(key))),
    current: /** @type {DraftRoom['current']} */ (select(room.current, currentFields)) };
  result.current.god = select(room.current.god, godFields);
  if (own(room.current.records.receipts, 'declarationReceipts'))
    result.current.records.receipts.declarationReceipts = room.current.records.receipts.declarationReceipts.map(row =>
      /** @type {import('./records/receipt-record-types.js').DeclarationReceipt} */ (select(row, declarationReceiptFields)));
  return result;
}
/** Detached coordinates for the existing rules readers; no output is read back. */
/** @param {DraftRoom} work */
function ruleInput(work) {
  const input = { ...records(work), observationInputs: work.observationInputs, games: /** @type {DraftRoom['games']} */ ([]) }, god = input.current.god;
  if (input.current.records.decisions.godBinding) {
    const { playerId, gameRound, alivePlayerIds, rankings } = input.current.records.decisions.godBinding;
    Object.assign(god, { boundPlayerId: playerId, boundAtGameRound: gameRound,
      ...(alivePlayerIds ? { alivePlayerIds } : {}), ...(rankings ? { rankingsAtBinding: rankings } : {}) });
  } else if (work.meta?.phase === 'finished') {
    // A finished room reads the binding frozen with its confirmed archive; it is
    // never recomputed from totals that already include the settled round.
    const archived = (work.games ?? []).find(round => round.number === work.meta?.gameNumber)?.god;
    if (archived?.boundPlayerId) Object.assign(god, { boundPlayerId: archived.boundPlayerId,
      boundAtGameRound: archived.boundAtGameRound ?? 1, effectStartRound: archived.effectStartRound ?? 1,
      bindingSource: archived.bindingSource ?? 'total-score' });
  } else if (work.meta?.gameNumber === 1 && ['playing', 'postgame', 'settlement'].includes(work.meta?.phase)
      && input.current.records.draft.godAnimalKey) {
    // First-game symbiosis host: the complete round-eight recruit board's last
    // place. Recomputed from facts every command so a corrected board moves the
    // automatic binding; a recorded manualBinding (above) always wins.
    const binding = deriveGodBinding(input);
    if (binding?.boundPlayerId) Object.assign(god, { boundPlayerId: binding.boundPlayerId,
      boundAtGameRound: binding.boundAtGameRound, bindingSource: binding.bindingSource,
      alivePlayerIds: binding.alivePlayerIds, rankingsAtBinding: binding.rankingsAtBinding });
  } else if (/** @type {number} */ (work.meta?.gameNumber) > 1 && ['pregame', 'playing', 'postgame', 'settlement'].includes(work.meta?.phase)
      && work.roster.players.length === 8) {
    // Only completed rounds feed the automatic binding: the round currently being
    // settled was played under the totals from before it was archived.
    const completed = (work.games ?? []).filter(round => (round.number ?? round.roundNumber ?? Number.NaN) < /** @type {number} */ (work.meta?.gameNumber));
    const stats = standingStats({ ...work, totals: cumulativeTotals({ ...work, games: completed }) });
    const host = [...work.roster.players].sort((left, right) => compareStanding(stats[left.id], stats[right.id])
      || (right.number ?? right.seat ?? 0) - (left.number ?? left.seat ?? 0))[0];
    Object.assign(god, { boundPlayerId: host.id, boundAtGameRound: 1, effectStartRound: 1, bindingSource: 'total-score' });
  }
  input.current.obligations = recordedObligations(work.current.records.receipts.obligations, scopeOf(work));
  // Cross-game target policy reads frozen declarations, never archived scores or
  // old rule caches. Keep only the exact history adapter's canonical metadata.
  input.games = (work.games ?? []).map(round => ({ ...select(round,
    ['number', 'roundNumber', 'records', 'confirmedAt', 'observationInputs']), records: copy(round.records),
  god: select(round.god, ['id', 'ownerId', 'boundPlayerId']) }));
  // The rules boundary clones its own immutable projection; this detached input
  // is never retained or written back, so cloning it again would only cost time.
  return input;
}
function observationOptions(runtime, section, current = false) {
  const digest = section.records.observations?.watermarks?.digest;
  const getVerifiedCardCatalog = (current ? runtime.admissionOptions?.getVerifiedCardCatalog : undefined)
    ?? runtime.catalogProviders.get(digest) ?? runtime.options.getVerifiedCardCatalog;
  return { ...runtime.options, getVerifiedCardCatalog };
}
/** Resolve exact references into a detached RAM carrier. Persisted state never receives source bodies. */
function observationRoom(runtime, work) {
  const sources = runtime.observationTransaction ?? runtime.observationRepository;
  return { ...work, observationInputs: resolveObservationInputs(work, work.current, /** @type {number} */ (work.meta?.gameNumber), sources,
    observationOptions(runtime, work.current, true)),
  games: (work.games ?? []).map(round => round.records.observations ? { ...round,
    observationInputs: resolveObservationInputs(work, round, round.number ?? round.roundNumber, sources,
      observationOptions(runtime, round)) } : round) };
}
function derive(runtime, work) {
  return readonly(sync(runtime.derive(runtime.options.ruleSet ?? RULE_SET, ruleInput(observationRoom(runtime, work)))));
}

function immutableArchives(before, work, command) {
  const checks = [['games', before.games ?? [], work.games ?? []],
    ['meta.discardedAttempts', before.meta?.discardedAttempts ?? [], work.meta?.discardedAttempts ?? []]];
  for (const [name, oldValue, nextValue] of checks) {
    if (isDeepStrictEqual(oldValue, nextValue)) continue;
    if (!command.appendArchives || !Array.isArray(nextValue) || nextValue.length !== oldValue.length + 1
        || !oldValue.every((row, index) => isDeepStrictEqual(row, nextValue[index])))
      throw new TypeError('Archived games cannot be changed by a record command');
    const appended = nextValue.at(-1), section = name === 'games' ? appended : appended?.current;
    if (!isDeepStrictEqual(section?.records?.receipts?.commandOperations, before.current.records.receipts.commandOperations))
      throw new TypeError('Command operation receipts are executor-owned');
  }
}
const recordShapes = {
  roster: ['players', 'creator', 'hostName', 'formerPlayers', 'seatHistory', 'offlineDepartures', 'lastMembershipChange', 'judges', 'god'],
  'roster.creator': ['name', 'sessionToken'],
  'roster.judges': ['id', 'name', 'joinedAt'],
  'roster.god': ['id', 'name', 'automatic'],
  meta: ['revision', 'gameNumber', 'phase', 'plannedGames', 'baseScores', 'title', 'joinCode', 'createdAt', 'settings', 'testMode', 'testRoom', 'discardedAttempts', 'closedIncomplete'],
  'meta.testMode': ['live', 'demo', 'tutorial'],
  'meta.testRoom': ['enabled', 'started', 'fullCompanionTest', 'requiredCompanions', 'identityRound'],
  'meta.settings': ['orderBasis', 'skunkDamageMode', 'automaticReferee', 'scheduledSkillRounds', 'allowedAnimalKeys'],
  'roster.players': ['id', 'name', 'sessionToken', 'seat', 'lastSeat', 'membership', 'number', 'connected', 'pendingSeatRelease',
    'autoDepartedAt', 'lineageIds', 'inheritedFromPlayerId', 'joinedAt', 'gameNameDisplay', 'managed', 'testBot', 'betaPlaceholderName', 'betaIdentityRound'],
  'current.records.decisions.godBinding': ['playerId', 'gameRound', 'alivePlayerIds', 'rankings', 'actor', 'at', 'operationId'],
  'current.records.receipts.declarationReceipts': declarationReceiptFields,
  'current.records.decisions.declarationReviews': ['id', 'abilityRef', 'payload', 'status', 'resolvedAt', 'approvedAt',
    'judgeNote', 'judgeUpdates', 'evidenceRequired', 'evidenceRevision', 'reviewAuthority', 'approvedOrder', 'interruption'],
  'current.records.declarations.uses': declarationFields,
  'current.records.declarations.diceRolls': ['useId', 'dice', 'authority', 'id', 'rolledAt', 'source'],
};
const reportReviewShapes = {
  combatEvents: ['manualHistory', 'observationHistory'],
  combatClaims: ['eventId', 'automatic', 'sourceType', 'directEventId', 'eventSnapshot', 'manualHistory'],
  battleClaims: ['armorContext', 'manualHistory', 'observationHistory'],
  damageClaims: ['reportRevision', 'manualRevisionHistory', 'observationHistory'], achievementClaims: ['revisions', 'observationRevisions'],
  coverageClaims: ['invalidatedAt', 'invalidatedReason', 'sourceEligibility'], settlementClaims: ['review', 'history'],
};
function checkCanonicalInputs(path, value, options = {}) {
  const integer = value => Number.isSafeInteger(value) && value >= 1 && value <= 100;
  const times = row => {
    if (!row || typeof row !== 'object' || ['gameRound', 'fromRound', 'throughRound', 'roundNumber'].some(key => own(row, key) && !integer(row[key]))
        || own(row, 'fromRound') && own(row, 'throughRound') && row.fromRound > row.throughRound)
      throw new TypeError('Fact coordinates must be native game-round integers');
  };
  if (path.startsWith('current.records.facts.')) {
    const field = path.split('.').at(-1);
    if (field === 'eliminationRounds') for (const round of Object.values(value ?? {})) {
      if (round !== null && !integer(round)) throw new TypeError('Elimination rounds must be native integers or null');
    }
    if (['combatEvents', 'combatClaims', 'battleClaims', 'damageClaims', 'coverageClaims', 'settlementClaims'].includes(field))
      for (const row of value ?? []) {
        times(row);
        if (own(row, 'requestId')) throw new TypeError('Human facts use skillRequestId, not requestId');
        if (field === 'combatEvents' && own(row, 'triggerEvidence') && !isSourceTriggerEvidence(row.triggerEvidence))
          throw new TypeError('Combat trigger evidence must contain canonical measurements');
        if (field === 'damageClaims') for (const entry of row.entries ?? []) times(entry);
        if (field === 'settlementClaims' && row.fact != null) times(row.fact);
      }
    if (field === 'entries') for (const row of value ?? []) { if (row.key != null) times(row.key); if (row.value != null) times(row.value); }
  }
  if (path === 'current.records.decisions.reportReviews') for (const [collection, rows] of Object.entries(value ?? {})) {
    const fields = reportReviewShapes[collection];
    const auditFields = collection === 'combatEvents' ? registeredRecordFields('combatReviewAudit', { animals: options.ruleSet?.animals ?? options.animals }) : [];
    if (!fields || !Array.isArray(rows)) throw new TypeError('Invalid human report review collection');
    for (const row of rows) if (!row || Object.keys(row).some(key => !['id', 'status', 'resolvedAt', 'resolvedBy', 'judgeNote',
      'withdrawnAt', 'withdrawnBy', 'revokedAt', 'revokedBy', 'ingestCombat', ...fields, ...auditFields].includes(key))
      || own(row, 'sourceEligibility') && !['human-active', 'ineligible'].includes(row.sourceEligibility))
      throw new TypeError('Report reviews require canonical human decision fields');
  }
}
function checkRecordShape(path, value, options = {}) {
  checkCanonicalInputs(path, value, options);
  if (path === 'current.records.decisions.godBinding' && value === null) return;
  const fields = recordShapes[path];
  if (fields) for (const row of Array.isArray(value) ? value : [value])
    if (!row || Object.keys(row).some(key => !fields.includes(key))) throw new TypeError(`Record contains a projected field: ${path}`);
  if (path === 'current.records.declarations.diceRolls' && (!Array.isArray(value) || value.some(row =>
    typeof row.useId !== 'string' || !row.useId || !['server', 'recorded'].includes(row.authority)
    || !Array.isArray(row.dice) || row.dice.length !== 2
    || row.dice.some(die => !Number.isInteger(die) || die < 1 || die > 6))))
    throw new TypeError('Dice locks must contain an explicit declaration and two recorded dice');
}
function checkInputRecords(next, previous, options = {}) {
  for (const [field, value] of Object.entries(next.facts ?? {})) if (field !== 'signatureOriginals')
    checkCanonicalInputs(`current.records.facts.${field}`, value, options);
  checkCanonicalInputs('current.records.decisions.reportReviews', next.decisions?.reportReviews, options);
  if (own(next.facts ?? {}, 'signatureOriginals') !== own(previous?.facts ?? {}, 'signatureOriginals')
      || !isDeepStrictEqual(next.facts?.signatureOriginals, previous?.facts?.signatureOriginals))
    throw new TypeError('Original fact signature audit is read-only');
  const collections = new Set([...Object.keys(next.decisions?.reportReviews ?? {}), ...Object.keys(previous?.decisions?.reportReviews ?? {})]);
  for (const collection of collections) {
    const rows = next.decisions?.reportReviews?.[collection] ?? [], oldRows = previous?.decisions?.reportReviews?.[collection] ?? [];
    const auditFields = ['ingestCombat', ...(collection === 'combatEvents' ? registeredRecordFields('combatReviewAudit', { animals: options.ruleSet?.animals ?? options.animals }) : [])];
    for (const field of auditFields) {
      for (const old of oldRows) if (own(old, field)) {
        const row = rows.find(value => value.id === old.id);
        if (!row || !own(row, field) || !isDeepStrictEqual(row[field], old[field]))
          throw new TypeError('Original report signature audit is read-only');
      }
      for (const row of rows) if (own(row, field)) {
        const old = oldRows.find(value => value.id === row.id);
        if (!old || !own(old, field) || !isDeepStrictEqual(row[field], old[field]))
          throw new TypeError('Original report signature audit is read-only');
      }
    }
  }
}
/** Only extensions need animal identity resolution; ordinary review fields remain universal. */
function checkDeclarationReviewShapes(work, previous, options) {
  const path = 'current.records.decisions.declarationReviews', base = recordShapes[path];
  for (const row of work.current.records.decisions.declarationReviews ?? []) {
    if (!row || typeof row !== 'object') throw new TypeError(`Record contains a projected field: ${path}`);
    const originals = previous?.decisions?.declarationReviews?.filter(old => old.id === row.id) ?? [];
    const original = originals.length === 1 ? originals[0] : null;
    const extensions = new Set([...Object.keys(row), ...Object.keys(original ?? {})].filter(key => !base.includes(key)));
    // Retaining an exact stored value is not a new grant, nor a reason to reinterpret an old copy FK.
    const changed = [...extensions].filter(key => !original || own(row, key) !== own(original, key)
      || !isDeepStrictEqual(row[key], original[key]));
    if (!changed.length) continue;
    const allowed = declarationReviewFields(work, row, { animals: options.ruleSet?.animals ?? options.animals });
    if (allowed.some(key => base.includes(key)) || changed.some(key => !allowed.includes(key)))
      throw new TypeError(`Record contains a projected field: ${path}`);
  }
}
function patchRecords(work, patch, command, options) {
  const previousInputs = copy(work.current.records);
  for (const [path, value] of Object.entries(patch ?? {})) {
    if (!command.recordPaths.includes(path) || !writablePath(command, path)) throw new TypeError(`Not a registered record path: ${path}`);
    if (value === undefined) {
      if (!DELETABLE_PATHS.includes(path)) throw new TypeError(`Record path cannot be deleted: ${path}`);
      const parts = path.split('.'); let owner = work;
      for (const part of parts.slice(0, -1)) owner = owner?.[part];
      if (owner) delete owner[parts[parts.length - 1]];
      continue;
    }
    if (path !== 'current.records.decisions.declarationReviews') checkRecordShape(path, value, options);
    if (path === 'current.records.declarations.diceRolls'
      && !work.current.records.declarations.diceRolls.every((row, index) => isDeepStrictEqual(value[index], row)))
      throw new TypeError('A committed dice lock cannot be changed or removed');
    const parts = path.split('.'); let target = work;
    for (const part of parts.slice(0, -1)) target = target[part] ??= {};
    target[parts[parts.length - 1]] = copy(value);
  }
  if (own(patch, 'current')) {
    const operations = work.current.records.receipts.commandOperations;
    const fromArchive = command.type === 'finish_match' ? work.games?.at(-1)?.records?.receipts?.commandOperations : undefined;
    if (!isDeepStrictEqual(operations, previousInputs.receipts.commandOperations)
      && !(command.resetCurrent && (operations === undefined || isDeepStrictEqual(operations, fromArchive))))
      throw new TypeError('Command operation receipts are executor-owned');
  }
  if (own(patch, 'current.records.decisions.declarationReviews') || own(patch, 'current')) checkDeclarationReviewShapes(work, previousInputs, options);
  checkInputRecords(work.current.records, command.resetCurrent && patch && own(patch, 'current') ? undefined : previousInputs, options);
  // Whole-collection writes may not smuggle projected skill fields.
  if (command.resetCurrent && patch && own(patch, 'current')) {
    if (Object.keys(patch).some(path => !['current', 'games', 'meta.discardedAttempts', 'meta.gameNumber', 'meta.plannedGames', 'meta.testRoom', 'roster.players'].includes(path))) throw new TypeError('Reset command cannot mix record leaves');
    if (Object.keys(patch.current ?? {}).some(key => ![...currentFields, 'god'].includes(key)))
      throw new TypeError('Reset command contains a projected field');
  }
  if (patch && own(patch, 'current.records.declarations.uses')) for (const row of work.current.records.declarations.uses) {
    if (Object.keys(row).some(key => !declarationFields.includes(key))) throw new TypeError('Declaration records contain a projection field');
    // Payload is the declaration's raw input; derived states may not be hidden
    // inside the wrapper to bypass the explicit record leaf boundary.
    if (row.payload && ['executionConfirmed', 'executionStatus', 'effectiveAnimalKey', 'runtimeEffectSignature',
      'collaboration', 'skillResults', 'pufferfishAutomaticEliminations'].some(key => own(row.payload, key)))
      throw new TypeError('Declaration payload contains a projection field');
  }
}
/** @param {DraftRoom} work
 * @param {DraftRoom} previous
 * @param {CommandReceiptInput[] | undefined} receipts
 * @param {{id: string, role: 'judge'|'player'|'companion'|'system'|'observer'}} actor */
function appendReceipts(work, previous, receipts, actor, command, ctx) {
  if (!receipts?.length) return;
  if (actor.role === 'observer') reject('观战者不能登记回执', 403);
  if (!command.receipts) throw new TypeError('Command cannot write obligation receipts');
  let state = recordedObligations(previous.current.records.receipts.obligations, scopeOf(previous));
  if (!isDeepStrictEqual(scopeOf(work), scopeOf(previous)))
    reject('义务确认已变化，请刷新后重试', 409);
  for (const input of receipts) {
    const row = previous.current.obligations?.[input.key];
    if (!row || !['open', 'completed'].includes(row.state) || row.digest !== input.digest || row.generation !== input.generation)
      reject('义务确认已变化，请刷新后重试', 409);
    if (Object.keys(input).some(key => !['key', 'digest', 'generation', 'kind', 'evidence'].includes(key)))
      throw new TypeError('Receipt contains transport identity fields');
    // Execution/evidence commands have checked finite ranges; notification and
    // acknowledgement definitions deliberately contain no execution range.
    const executionRange = /** @type {import('./records/receipt-record-types.js').FiniteExecutionRange | undefined} */
      (obligationExecutionRange(row.content));
    /** @type {import('./records/receipt-record-types.js').ObligationReceipt} */
    const receipt = { ...copy(input), id: ctx.id(), at: ctx.at, actorId: actor.id,
      actorRole: actor.role === 'companion' ? 'system' : actor.role,
      useId: row.useId, instanceId: row.instanceId, scope: copy(scopeOf(previous)), audience: copy(row.audience),
      ...(executionRange ? { executionRange: copy(executionRange) } : {}) };
    state = recordObligationReceipt(state, receipt);
    work.current.records.receipts.obligations[input.key].receipts.push(receipt);
  }
}
/** @param {DraftRoom} work
 * @param {DraftRoom} previous
 * @param {DeliveryReceiptInput[] | undefined} deliveries */
function appendDeliveries(work, previous, deliveries, command, ctx) {
  if (!deliveries?.length) return;
  if (!command.deliveries || !isDeepStrictEqual(scopeOf(work), scopeOf(previous)))
    throw new TypeError('Command cannot deliver this instruction');
  let state = recordedObligations(previous.current.records.receipts.obligations, scopeOf(previous));
  for (const input of deliveries) {
    if (Object.keys(input).some(key => !['key', 'digest', 'generation', 'kind'].includes(key)))
      throw new TypeError('Delivery cannot contain actor or projection fields');
    const row = previous.current.obligations?.[input.key];
    if (input.kind !== 'notify' || !row || row.kind !== 'notify' || !['open', 'completed'].includes(row.state)
        || row.digest !== input.digest || row.generation !== input.generation) reject('投递义务已变化，请刷新后重试', 409);
    /** @type {import('./records/receipt-record-types.js').ObligationReceipt} */
    const receipt = { ...copy(input), id: ctx.id(), at: ctx.at, actorId: 'notification-dispatcher', actorRole: 'system',
      source: 'notify_skill', useId: row.useId, instanceId: row.instanceId, scope: copy(scopeOf(previous)), audience: copy(row.audience) };
    state = recordObligationReceipt(state, receipt);
    work.current.records.receipts.obligations[input.key].receipts.push(receipt);
  }
}
/** @param {DraftRoom} work */
function project(runtime, work, derivation, at) {
  const obligations = allocateObligationGenerations(work, derivation.obligations, scopeOf(work), at, runtime.id);
  const final = Object.freeze({ ...derivation, obligationState: obligations });
  // Frozen archives are read-only for the projector and can be shared; only the
  // detached record view needs its own top-level containers.
  const observed = observationRoom(runtime, work);
  const projectionInput = { ...records(work), observationInputs: observed.observationInputs, games: observed.games };
  const patch = sync(runtime.project(readonly(projectionInput), final));
  assertProjectionPatch(patch);
  if (!isDeepStrictEqual(patch['current.obligations'], obligations))
    throw new TypeError('Projector must preserve current obligation generations and receipts');
  for (const [path, value] of Object.entries(patch)) {
    const parts = path.split('.'); let target = work;
    for (const part of parts.slice(0, -1)) target = target[part] ??= {};
    // Kernel projection values are deeply frozen already; copying them again on
    // every command is pure allocation. Mutable values keep the detached copy.
    target[parts[parts.length - 1]] = isImmutable(value) ? value : copy(value);
  }
}
/** @param {DraftRoom} room */
function committedRevision(room) {
  const value = room.meta?.revision;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new TypeError('Invalid room revision');
  return value;
}
function revision(room, payload, replay = false) {
  const staged = payload.type === 'stage_draft', draft = staged || ['ban', 'pick'].includes(payload.type);
  const context = draft && (payload.draftRound !== undefined || payload.draftPhase !== undefined);
  if (context && (payload.draftRound !== room.meta?.gameNumber || payload.draftPhase !== room.meta?.phase
      || payload.draftPhase !== (staged ? 'ban' : payload.type))) reject('禁用或选角阶段已变化，请刷新后重试', 409);
  const current = committedRevision(room);
  if (!Number.isSafeInteger(payload.revision) || payload.revision < 0 || payload.revision > current
      || payload.revision !== current && !context && !replay) reject('房间已更新，请刷新后重试', 409);
}
function operationDigest(room, actor, payload) {
  const content = Object.fromEntries(Object.entries(payload).filter(([key]) => !['revision', 'operationId'].includes(key)));
  return createHash('sha256').update(encoded({ actor: select(actor, ['role', 'id', 'playerId', 'capability']),
    type: payload.type, scope: scopeOf(room), content })).digest('hex');
}
export function initializeEngine(engine, options = {}) {
  const observationRepository = options.observationRepository ?? createObservationRepository();
  const privateCapabilities = ['setup', 'declaration', ...Object.keys(INGEST_CAPABILITY_COMMANDS)];
  if (Object.keys(options.capabilities ?? {}).some(key => privateCapabilities.includes(key)))
    throw new TypeError('Setup, declaration and ingest capabilities are private');
  const capabilities = { ...options.capabilities,
    ...Object.fromEntries(privateCapabilities.map(kind => [kind, Symbol(`room-${kind}`)])) };
  if (Object.values(capabilities).some(value => typeof value !== 'symbol')
      || new Set(Object.values(capabilities)).size !== Object.keys(capabilities).length) throw new TypeError('Capabilities must be unique server symbols');
  const commands = new Map();
  for (const command of options.commands === undefined ? [...ROOM_COMMANDS, ...DRAFT_COMMANDS, ...PREGAME_COMMANDS, ...ANIMAL_INPUT_COMMANDS, ...ABILITY_SELECTION_COMMANDS,
    ...SUPPRESSION_COMMANDS, ...PLAYING_COMMANDS, ...INGEST_COMMANDS, ...POSTGAME_COMMANDS, ...SETTLEMENT_COMMANDS] : options.commands) {
    if (!command.type || commands.has(command.type) || !Array.isArray(command.authority)
        || !Array.isArray(command.recordPaths) || command.recordPaths.some(path => !writablePath(command, path))
        || command.appendArchives !== undefined && (command.appendArchives !== true || !ARCHIVE_COMMANDS.includes(command.type))
        || command.reopenFinished !== undefined && (command.reopenFinished !== true || command.type !== 'add_overtime' || command.allowFinished !== true)
        || typeof command.write !== 'function') throw new TypeError('Invalid command registration');
    commands.set(command.type, readonly({ ...command, authority: copy(command.authority), recordPaths: [...command.recordPaths],
      ...(command.phases ? { phases: [...command.phases] } : {}) }));
  }
  runtimes.set(engine, { state: { sessions: {}, rooms: {}, operations: {} }, commands, capabilities,
    derive: options.derive ?? deriveScores, project: options.project ?? projectRoom,
    publicRoom: options.publicRoom ?? ((room, actor) => publicRoom(room, actor,
      { animals: (options.ruleSet ?? RULE_SET).animals, params: (options.ruleSet ?? RULE_SET).params })),
    now: options.now ?? (() => new Date().toISOString()),
    id: options.id ?? randomUUID, randomInt: options.randomInt ?? randomInt,
    token: options.token ?? (() => randomBytes(24).toString('base64url')), observationRepository, catalogProviders: new Map(),
    options: Object.freeze({ ...options, observationRepository }) });
}
function rebuildEngine(engine, state = {}) {
  const rt = runtime(engine), next = { sessions: copy(state.sessions ?? {}), rooms: {}, operations: { ...(state.operations ?? {}) } };
  for (const [key, input] of Object.entries(state.rooms ?? {})) {
    if (input.meta?.phase === 'finished') {
      const work = persistentRoom(input);
      setOwn(next.rooms, key, { ...work, ...projectFinishedRoom(work) });
      continue;
    }
    const detached = own(input, 'meta') ? { ...input, meta: copy(input.meta) } : input;
    const work = { ...records(detached), games: copy(input.games ?? []) };
    work.current.records.receipts.obligations = copy(input.current?.records?.receipts?.obligations ?? {});
    const derivation = derive(rt, work);
    project(rt, work, derivation, rt.now());
    immutableArchives(input, work, { appendArchives: false });
    setOwn(next.rooms, key, work);
  }
  rt.state = next;
}
/** Detached last-committed RAM state for read consumers and failed-commit rollback. */
export function snapshotEngine(engine) { return copy(runtime(engine).state); }
/** Durable room inputs; live projection fields never cross the save boundary. */
export function snapshotPersistentEngine(engine) {
  const { rooms, ...state } = runtime(engine).state;
  return { ...copy(state), rooms: Object.fromEntries(Object.entries(rooms).map(([id, room]) => [id, persistentRoom(room)])) };
}
/** Roll back a trusted RAM checkpoint without deriving or allocating new inputs. */
export function rollbackEngineState(engine, state) {
  runtime(engine).state = copy({ sessions: state.sessions, rooms: state.rooms, operations: state.operations });
}
export function queryOptions(engine) { return Object.freeze({ ...runtime(engine).options }); }
function patchSessions(previous, changes = {}) {
  if (!Object.keys(changes ?? {}).length) return previous;
  const next = copy(previous);
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new TypeError('Session patches must be a token map');
  for (const [token, session] of Object.entries(changes)) {
    if (session === null) { delete next[token]; continue; }
    if (!session || session.token !== token || !['player', 'judge'].includes(session.role)
        || typeof session.name !== 'string' || !session.name.trim()) throw new TypeError('Invalid session record');
    setOwn(next, token, copy(session));
  }
  return next;
}
/** @param {string | { token?: string } | null} [supplied] */
function readRoom(engine, roomId, supplied = null, privateView = false) {
  const rt = runtime(engine), room = lookup(rt.state.rooms, roomId); if (!room) reject('房间不存在', 404);
  if (privateView) return observationRoom(rt, copy(room));
  const observed = observationRoom(rt, room);
  const actor = authenticateViewer(rt.state.sessions, room, supplied);
  // Stored rooms are only ever replaced, never edited in place (every write path
  // copies first), so the record itself is frozen and projected without a copy.
  // The projection's single clone is the caller's own mutable output.
  return sync(rt.publicRoom(readonly(observed), { ...actor, token: typeof supplied === 'string' ? supplied : supplied?.token ?? null }));
}
/** Only the authenticated actor reaches the page builder, never the token or the session table.
 * @param {string | {token?:string} | null} [token] */
export function queryRoomPage(engine, roomId, token = null) {
  const rt = runtime(engine), room = queryStoredRoom(engine, roomId);
  const actor = authenticateViewer(rt.state.sessions, room, token);
  const lookupCommand = type => rt.commands.get(type);
  const offer = (type, payload = {}) => {
    const command = lookupCommand(type);
    return !!command && mayAuthorize(command, actor, payload) && phaseRefusal(command, room.meta.phase) === null;
  };
  // A logged-in player without a seat is still an observer of private match data. Only roster setup needs their session role.
  const sessionToken = typeof token === 'string' ? token : token?.token;
  const rosterSessionRole = sessionToken ? lookup(rt.state.sessions, sessionToken)?.role : null;
  return roomPage(readonly(observationRoom(rt, room)), actor, offer, { ...rt.options, rosterSessionRole }, lookupCommand);
}
export function querySession(engine, token) {
  const session = lookup(runtime(engine).state.sessions, token); if (!session) reject('请先选择身份登录', 403); return copy(session);
}
/** Frozen, no-copy RAM views for server reads, rollback and post-commit diagnostics. */
export function queryRoomIds(engine) {
  return Object.freeze(Object.keys(runtime(engine).state.rooms));
}
/** A version check needs neither a room snapshot nor resolved observations. */
export function queryRoomRevision(engine, roomId) {
  const room = lookup(runtime(engine).state.rooms, roomId);
  if (!room) reject('房间不存在', 404);
  return committedRevision(room);
}
/** The stored record itself, frozen, for read-only callers; a missing room is the same 404 as a full read. */
export function queryStoredRoom(engine, roomId) {
  const room = lookup(runtime(engine).state.rooms, roomId); if (!room) reject('房间不存在', 404); return readonly(room);
}
export function queryRoomState(engine, roomId) {
  const room = lookup(runtime(engine).state.rooms, roomId); return room ? readonly(room) : null;
}
/** A saved room (live or archived) with its observation inputs resolved, for readers of ended games. */
export function queryObservedRoom(engine, room) { return observationRoom(runtime(engine), room); }
export function queryRoomStates(engine) {
  return readonly({ ...runtime(engine).state.rooms });
}
export function querySessionStates(engine) {
  return readonly(runtime(engine).state.sessions);
}
export function queryOptionalSession(engine, token) {
  const session = lookup(runtime(engine).state.sessions, token); return session ? readonly(session) : null;
}
/** Engine rollback boundary: restore one room (or delete it) and/or sessions
 * after a failed commit, invalidating that room's idempotency cache. */
export function rollbackRoomState(engine, roomId, roomState, sessions) {
  const rt = runtime(engine), rooms = { ...rt.state.rooms };
  if (roomState === null) delete rooms[roomId]; else rooms[roomId] = copy(roomState);
  const operations = { ...(rt.state.operations ?? {}) }; delete operations[roomId];
  rt.state = { sessions: sessions === undefined ? rt.state.sessions : copy(sessions), rooms, operations };
}
export function rollbackSessionStates(engine, sessions) {
  const rt = runtime(engine);
  rt.state = { ...rt.state, sessions: copy(sessions) };
}
function executeCommand(engine, roomId, supplied, payload = {}, capability = null) {
  const rt = runtime(engine), command = rt.commands.get(payload?.type);
  if (!command) reject('未知操作', 400);
  const before = lookup(rt.state.rooms, roomId); if (!before) reject('房间不存在', 404);
  const actor = authenticate(rt.state.sessions, before, supplied, capability, rt.capabilities);
  authorize(command, actor, payload);
  // Replay still authenticates current authority, rejects bad/future revisions
  // and checks draft context. An exact existing operation may carry its original
  // (now stale) revision, just like the original fact/refresh replay contract.
  revision(before, payload, true);
  const operationId = payload.operationId;
  if (operationId != null && (typeof operationId !== 'string' || !/^[A-Za-z0-9_-]{16,100}$/.test(operationId)))
    reject('请提供有效的操作编号', 400);
  const digest = operationId ? operationDigest(before, actor, payload) : null;
  const prior = operationId && lookup(lookup(rt.state.operations, roomId), operationId);
  const saved = operationId && !prior && findCommandOperation(before, operationId);
  const suppliedToken = typeof supplied === 'string' ? supplied : supplied?.token;
  const viewer = { ...actor, token: suppliedToken ?? null };
  if (prior || saved) {
    if ((prior ?? saved).digest !== digest) reject('该操作编号已用于其他内容或对局', 409);
    return prior ? copy(prior.result) : sync(rt.publicRoom(readonly(observationRoom(rt, before)), viewer));
  }
  revision(before, payload);
  const refusal = phaseRefusal(command, before.meta?.phase);
  if (refusal) reject(refusal, 409);
  const previous = readonly(observationRoom(rt, before)), work = copyRoom(before), frozenPayload = readonly(copy(payload));
  const at = rt.now(), ctx = Object.freeze({ actor, at, id: rt.id, token: rt.token, randomInt: rt.randomInt,
    observationSources: rt.observationTransaction,
    session: suppliedToken == null ? null : readonly(copy(lookup(rt.state.sessions, suppliedToken))),
    sessions: readonly(copy(rt.state.sessions)), options: rt.admissionOptions ? Object.freeze({ ...rt.options, ...rt.admissionOptions }) : rt.options,
    ruleSet: rt.options.ruleSet ?? RULE_SET,
    scope: readonly(scopeOf(before)), projection: previous.current.ruleProjection,
    obligations: previous.current.obligations });
  sync(command.validate?.(previous, frozenPayload, ctx));
  const output = sync(command.write(previous, frozenPayload, ctx)) ?? {};
  if (Object.keys(output).some(key => !['patch', 'receipts', 'deliveries', 'sessionPatches', 'removeRoom', 'changed', 'result'].includes(key))) throw new TypeError('Record command returned an invalid result');
  if (output.result !== undefined && !command.result) throw new TypeError('Command cannot return a record result');
  if (output.changed === false) {
    if (!command.noChange || Object.keys(output.patch ?? {}).length || output.receipts?.length || output.deliveries?.length
      || output.sessionPatches || output.removeRoom) throw new TypeError('A no-change result cannot mutate records');
    return copy(output.result ?? { changed: false });
  }
  const nextSessions = patchSessions(rt.state.sessions, output.sessionPatches);
  if (output.removeRoom) {
    if (!command.removeRoom || Object.keys(output).some(key => !['removeRoom', 'sessionPatches'].includes(key)))
      throw new TypeError('Command cannot remove this room');
    const result = { deleted: true, id: roomId };
    const nextRooms = { ...rt.state.rooms }; delete nextRooms[roomId];
    const nextOperations = { ...rt.state.operations }; delete nextOperations[roomId];
    rt.state = { sessions: nextSessions, rooms: nextRooms, operations: nextOperations };
    return result;
  }
  patchRecords(work, output.patch, command, rt.options);
  appendReceipts(work, previous, output.receipts, actor, command, ctx);
  appendDeliveries(work, previous, output.deliveries, command, ctx);
  let derivation = before.meta?.phase === 'finished' || command.resetCurrent ? null : derive(rt, work);
  if (command.advance) {
    const nextPhase = sync(command.advance(readonly(observationRoom(rt, copy(work))), frozenPayload, Object.freeze({ ...ctx, derivation })));
    if (nextPhase != null && !['lobby', 'draw', 'ban', 'pick', 'pregame', 'playing', 'postgame', 'settlement', 'finished'].includes(nextPhase))
      throw new TypeError('Advance can only return a valid phase');
    if (nextPhase != null && nextPhase !== work.meta?.phase) {
      work.meta = { ...work.meta, phase: nextPhase };
      derivation = work.meta?.phase === 'finished' ? null : derive(rt, work);
    }
  }
  if (before.meta?.phase === 'finished' && work.meta?.phase !== 'finished' && !(command.reopenFinished && work.meta?.phase === 'ban'))
    throw new TypeError('Archived room phase cannot change');
  if (work.meta?.phase === 'finished') Object.assign(work, projectFinishedRoom(work));
  else project(rt, work, derivation ?? derive(rt, work), at);
  if (command.resetCurrent && ['draw', 'ban', 'pick'].includes(work.meta?.phase)) work.current.records.receipts.obligations = {};
  immutableArchives(before, work, command);
  // A reset with no archive (such as abandoning a game) must not free used IDs.
  const carried = command.resetCurrent ? (before.current.records.receipts.commandOperations ?? [])
    .filter(row => !findCommandOperation(work, row.id)) : [];
  if (carried.length || operationId && digest) {
    const receipts = work.current.records.receipts;
    receipts.commandOperations = [...(receipts.commandOperations ?? []), ...carried,
      ...(operationId && digest ? [{ id: operationId, digest }] : [])];
  }
  work.meta = { ...work.meta, revision: committedRevision(before) + 1 };
  // Rendering and replay-result cloning must also succeed before either commit.
  const rendered = sync(rt.publicRoom(readonly(observationRoom(rt, work)), viewer));
  const result = output.result === undefined ? rendered : copy(output.result);
  const operation = operationId ? { digest, result: copy(result) } : null;
  // Operation results are immutable values: a shallow copy is enough because the
  // prior results are never mutated, only read back through copy(prior.result).
  const committed = copyRoom(work), operations = { ...(lookup(rt.state.operations, roomId) ?? {}) };
  if (operation) setOwn(operations, operationId, operation);
  setOwn(rt.state.rooms, roomId, committed);
  if (operation) setOwn(rt.state.operations, roomId, operations);
  rt.state.sessions = nextSessions;
  return result;
}
const phases = new Set(['lobby', 'draw', 'ban', 'pick', 'pregame', 'playing', 'postgame', 'settlement', 'finished']);
function containerTransaction(engine, definition, payload) {
  const rt = runtime(engine);
  if (!definition || typeof definition.write !== 'function') throw new TypeError('Invalid container operation');
  const before = readonly(copy(rt.state));
  const ctx = Object.freeze({ at: rt.now(), id: rt.id, token: rt.token, randomInt: rt.randomInt, options: rt.options,
    observationSources: rt.observationTransaction,
    session(token) { const found = lookup(before.sessions, token); if (!found) reject('请先选择身份登录', 403); return found; },
    publicRoom(room, actor = { role: 'observer' }) { return copy(sync(rt.publicRoom(readonly(observationRoom(rt, copy(room))), actor))); } });
  const output = sync(definition.write(before, readonly(copy(payload)), ctx)) ?? {};
  if (Object.keys(output).some(key => !['sessions', 'createRooms', 'removeRooms', 'roomPatches', 'result'].includes(key)))
    throw new TypeError('Invalid container transaction output');
  const next = { sessions: patchSessions(rt.state.sessions, output.sessions), rooms: { ...rt.state.rooms }, operations: { ...rt.state.operations } };
  const removed = new Set(output.removeRooms ?? []);
  for (const id of removed) {
    if (!own(rt.state.rooms, id)) reject('房间不存在', 404);
    delete next.rooms[id]; delete next.operations[id];
  }
  for (const [id, specification] of Object.entries(output.roomPatches ?? {})) {
    const original = lookup(rt.state.rooms, id);
    if (!original || removed.has(id)) reject('房间不存在', 404);
    if (!specification || Object.keys(specification).some(key => !['patch', 'phase'].includes(key)))
      throw new TypeError('Invalid container room patch');
    const work = copy(original);
    patchRecords(work, specification.patch, { recordPaths: RECORD_PATHS }, rt.options);
    if (specification.phase != null) {
      if (!phases.has(specification.phase) || original.meta?.phase === 'finished' && specification.phase !== 'finished')
        throw new TypeError('Invalid container phase');
      work.meta = { ...work.meta, phase: specification.phase };
    }
    if (work.meta?.phase === 'finished') Object.assign(work, projectFinishedRoom(work));
    else project(rt, work, derive(rt, work), ctx.at);
    immutableArchives(original, work);
    work.meta = { ...work.meta, revision: committedRevision(original) + 1 };
    setOwn(next.rooms, id, copy(work));
  }
  for (const [id, record] of Object.entries(output.createRooms ?? {})) {
    if (own(rt.state.rooms, id) || removed.has(id) || own(output.roomPatches, id)) throw new TypeError('Room identity already exists');
    if (!record || record.id !== id || !phases.has(record.meta?.phase) || record.meta?.phase === 'finished'
        || record.meta?.revision !== 0 || (record.games?.length ?? 0) || (record.meta?.discardedAttempts?.length ?? 0))
      throw new TypeError('Invalid new room record');
    if (Object.keys(record).some(key => !rootFields.includes(key) && !['current', 'games'].includes(key))
        || Object.keys(record.current ?? {}).some(key => !currentFields.includes(key) && key !== 'god'))
      throw new TypeError('New room contains a projection field');
    for (const [path, fields] of Object.entries(recordShapes)) {
      const value = path.split('.').reduce((parent, key) => parent?.[key], record);
      if (value != null && fields && path !== 'current.records.decisions.declarationReviews') checkRecordShape(path, value, rt.options);
    }
    if (own(record.current?.records?.receipts, 'commandOperations')) throw new TypeError('Command operation receipts are executor-owned');
    checkDeclarationReviewShapes(record, null, rt.options);
    checkInputRecords(record.current.records, undefined, rt.options);
    const work = { ...records(record), meta: { ...copyMeta(record.meta), discardedAttempts: [] }, games: [] };
    work.current.records.receipts.obligations = {};
    project(rt, work, derive(rt, work), ctx.at);
    setOwn(next.rooms, id, copy(work));
  }
  const result = output.result == null ? undefined : copy(sync(output.result(readonly(copy(next)), ctx)));
  rt.state = next;
  return result;
}
export function runContainer(engine, definition, payload = {}) {
  return exclusive(engine, () => containerTransaction(engine, definition, payload));
}
function exclusive(engine, operation) {
  const rt = runtime(engine);
  if (rt.busy) throw new TypeError('Nested room transactions are not allowed');
  const sources = rt.observationRepository.begin();
  rt.busy = true;
  rt.observationTransaction = sources;
  try {
    const result = operation();
    sources.commit();
    return result;
  } finally { delete rt.observationTransaction; rt.busy = false; }
}
export function runCommand(engine, roomId, supplied, payload = {}, capability = null) {
  return exclusive(engine, () => executeCommand(engine, roomId, supplied, payload, capability));
}
export function runServerCommand(engine, roomId, payload, kind) {
  if (!['setup', 'declaration'].includes(kind)) throw new TypeError('Unknown server command authority');
  const rt = runtime(engine), room = lookup(rt.state.rooms, roomId);
  if (!room) reject('房间不存在', 404);
  return runCommand(engine, roomId, null, { ...payload, revision: committedRevision(room) }, rt.capabilities[kind]);
}
export function runIngestCommand(engine, roomId, payload, capability, options = {}) {
  authorizeIngestEntry(capability, payload?.type);
  if (Object.keys(options).some(key => key !== 'getVerifiedCardCatalog')
    || options.getVerifiedCardCatalog !== undefined && typeof options.getVerifiedCardCatalog !== 'function')
    throw new TypeError('Only a trusted prepared card catalog can accompany source evidence');
  return exclusive(engine, () => {
    const rt = runtime(engine), room = lookup(rt.state.rooms, roomId);
    if (!room) reject('房间不存在', 404);
    rt.admissionOptions = options;
    try {
      const result = executeCommand(engine, roomId, null, { ...payload, revision: committedRevision(room) }, rt.capabilities[capability]);
      if (result?.changed === true && payload.snapshot?.digest && options.getVerifiedCardCatalog)
        rt.catalogProviders.set(payload.snapshot.digest, options.getVerifiedCardCatalog);
      return result;
    } finally { delete rt.admissionOptions; }
  });
}
export function restoreEngine(engine, state = {}) {
  return exclusive(engine, () => rebuildEngine(engine, state));
}
export function queryRoom(engine, roomId, supplied = null, privateView = false) {
  return exclusive(engine, () => readRoom(engine, roomId, supplied, privateView));
}
