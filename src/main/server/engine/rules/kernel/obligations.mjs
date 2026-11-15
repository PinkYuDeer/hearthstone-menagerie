/** Stable obligations, generation-bound receipts and append-only retirement.
 * Source: architecture §7 / checklist 4.3, confirmed 2026-11-05. */
/** @typedef {import('../../room/records/receipt-record-types.js').ObligationDefinition} ObligationDefinition */
/** @typedef {import('../../room/records/receipt-record-types.js').SavedObligationDefinition} SavedObligationDefinition */
/** @typedef {import('../../room/records/receipt-record-types.js').ReplayedObligationDefinition} ReplayedObligationDefinition */
/** @typedef {import('../../room/records/receipt-record-types.js').RAMProjectedObligation} RAMProjectedObligation */
/** @typedef {import('../../room/records/receipt-record-types.js').RAMProjectedObligations} RAMProjectedObligations */
/** @typedef {import('../../room/records/receipt-record-types.js').ObligationReceipt} ObligationReceipt */
import { createHash } from 'node:crypto';
import { obligationEvidenceRevision } from '#server/engine/rules/shared/receipt-records.mjs';
import { OBLIGATION_KINDS } from '#server/engine/rules/contracts.mjs';
import { canonicalText, immutable, isImmutable } from '#server/engine/rules/shared/immutable.mjs';
import { factInput, factRecordRows, factReviewState, factId, factPlayerId, factGameRound, factRequestId, factSource }
  from '#server/engine/rules/shared/fact-records.mjs';

const encodedCache = new WeakMap();
const encoded = value => {
  if (value && typeof value === 'object' && isImmutable(value)) {
    const cached = encodedCache.get(value);
    if (cached !== undefined) return cached;
    const text = canonicalText(value);
    encodedCache.set(value, text);
    return text;
  }
  return canonicalText(value);
};
const text = value => typeof value === 'string' && value.length > 0;
const identity = value => text(value) || typeof value === 'number' && Number.isFinite(value);
const ordered = values => [...new Map(values.map(value => [encoded(value), value])).entries()]
  .sort(([a], [b]) => a.localeCompare(b)).map(([, value]) => value);
const hash = value => createHash('sha256').update(encoded(value)).digest('hex');
const active = row => ['open', 'completed'].includes(row.state);
const receiptsComplete = (row, receipts) => row.receiptRole === 'audience'
  ? row.audience.every(id => receipts.some(receipt => receipt.actorId === id)) : receipts.length > 0;
const plainCache = new WeakMap();
function plainTop(value) {
  if (value && typeof value === 'object' && isImmutable(value)) {
    const cached = plainCache.get(value);
    if (cached !== undefined) return cached;
    const result = plain(value);
    plainCache.set(value, result);
    return result;
  }
  return plain(value);
}
function plain(value, ancestors = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean'
    || typeof value === 'number' && Number.isFinite(value)) return true;
  if (!value || typeof value !== 'object' || ancestors.has(value) || Object.getOwnPropertySymbols(value).length
    || !Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  const next = new Set(ancestors).add(value);
  return (Array.isArray(value) ? Array.from(value) : Object.values(value)).every(child => plain(child, next));
}

/** Identity excludes semantic content. Reordering seats never changes it. */
/** @param {Pick<import('../../room/records/receipt-record-types.js').DefinitionInput,
 * 'useId'|'instanceId'|'kind'|'audience'|'slot'>} input */
export function obligationKey(input) {
  const { useId = null, instanceId = null, kind, audience, slot = '' } = input;
  if (!text(useId ?? instanceId) || !OBLIGATION_KINDS.includes(kind) || !Array.isArray(audience)
    || !audience.length || !audience.every(identity) || typeof slot !== 'string')
    throw new TypeError('Invalid obligation identity');
  return encoded([useId ?? instanceId, kind, ordered(audience), slot]);
}

/** @template {import('../../room/records/receipt-record-types.js').ObligationContent|
 * import('../../room/records/receipt-record-types.js').HistoricalSignedObject} Content
 * @param {import('../../room/records/receipt-record-types.js').DefinitionInput<Content>} input
 * @returns {import('../../room/records/receipt-record-types.js').ObligationDefinitionEnvelope &
 * {content: Content, resolved: boolean, resolution: import('../../room/records/receipt-record-types.js').HistoricalSignedObject|null}} */
function constructDefinition(input) {
  const { useId = null, instanceId = null, kind, audience, slot = '', content,
    blocks = [], visibility = ['judge'], receiptRole = null, resolved = false, resolution = null } = input;
  const key = obligationKey({ useId, instanceId, kind, audience, slot });
  if (content == null || !plainTop(content) || !plainTop(resolution) || !Array.isArray(blocks) || !blocks.every(text) || !Array.isArray(visibility)
    || !visibility.every(identity) || ![null, 'judge', 'system', 'audience', 'evidence'].includes(receiptRole)
    || typeof resolved !== 'boolean' || resolved && resolution == null)
    throw new TypeError('Invalid obligation content or completion proof');
  const normalizedAudience = ordered(audience), normalizedBlocks = ordered(blocks), normalizedVisibility = ordered(visibility);
  // Authority and evidence revision are semantic requirements too. A permission
  // change must not silently reuse a receipt obtained under another policy.
  const digest = hash({ content, audience: normalizedAudience, receiptRole, visibility: normalizedVisibility });
  return immutable({ key, useId, instanceId, kind, slot, audience: normalizedAudience,
    blocks: normalizedBlocks, visibility: normalizedVisibility, receiptRole, content, digest, resolved, resolution });
}

/** @param {RAMProjectedObligation} row @param {'withdrawn'|'superseded'} state
 * @returns {import('../../room/records/receipt-record-types.js').RAMObligationRetirement} */
const retiredSnapshot = (row, state) => {
  const { history: _history, ...original } = row;
  return { ...original, state, previousState: row.state };
};

/** One validation per stored definition identity. Stored history rows are
 * append-only, so a validated object cannot legitimately change afterwards. */
/** @type {WeakMap<SavedObligationDefinition, SavedObligationDefinition>} */
const verifiedDefinitions = new WeakMap();
/** @type {WeakMap<SavedObligationDefinition, ReplayedObligationDefinition>} */
const storedDefinitions = new WeakMap();
/** Current definitions use finite content; historical replay keeps its original snapshot type.
 * @param {import('../../room/records/receipt-record-types.js').DefinitionInput} input
 * @returns {ObligationDefinition} */
export function defineObligation(input) {
  return constructDefinition(input);
}

/** @param {SavedObligationDefinition} input @returns {SavedObligationDefinition} */
function verifiedDefinition(input) {
  const cached = verifiedDefinitions.get(input);
  if (cached !== undefined) return cached;
  // Validate by recomputing the digest from the semantic content; trusting a
  // frozen object's digest would let a tampered stored history row pass.
  const row = constructDefinition(input);
  if (input.digest !== row.digest || input.key !== row.key)
    throw new TypeError('Obligation content does not match its digest');
  verifiedDefinitions.set(input, row);
  return row;
}
/** Replay one stored obligation definition (append-only history entry): it is
 * validated exactly once per object, then reused by later commands.
 * @param {SavedObligationDefinition} definition @returns {ReplayedObligationDefinition} */
export function verifiedStoredObligation(definition) {
  if (!definition || typeof definition !== 'object' || Array.isArray(definition))
    throw new TypeError('Stored obligation definition must be an object');
  const cached = storedDefinitions.get(definition);
  if (cached !== undefined) return cached;
  const verified = verifiedDefinition(definition);
  /** @type {ReplayedObligationDefinition} */
  const replay = immutable({ ...verified, resolved: false, resolution: null });
  verifiedDefinitions.set(replay, replay);
  storedDefinitions.set(definition, replay);
  return replay;
}

/** Pure reconciliation. Retired generations never accept delayed receipts or
 * regain their old completion when their former content reappears.
 * @param {ReadonlyArray<ObligationDefinition|ReplayedObligationDefinition>} wanted
 * @param {RAMProjectedObligations} [recorded] @returns {RAMProjectedObligations} */
export function reconcileObligations(wanted, recorded = {}) {
  if (!Array.isArray(wanted) || !recorded || typeof recorded !== 'object' || Array.isArray(recorded))
    throw new TypeError('Obligations require wanted rows and a recorded map');
  /** @type {RAMProjectedObligations} */
  const next = {};
  /** @type {Map<string, SavedObligationDefinition>} */
  const byKey = new Map();
  for (const input of wanted) {
    // A frozen definition is still validated once per object identity before it
    // is trusted; mutable callers are revalidated on every reconciliation.
    const row = isImmutable(input) ? verifiedDefinition(input) : constructDefinition(input);
    if (input.digest !== row.digest || input.key !== row.key) throw new TypeError('Obligation content does not match its digest');
    const previous = byKey.get(row.key);
    if (previous && encoded(previous) !== encoded(row)) throw new TypeError('Conflicting wanted obligation identity');
    byKey.set(row.key, row);
  }
  for (const key of ordered([...Object.keys(recorded), ...byKey.keys()])) {
    const previous = recorded[key], desired = byKey.get(key);
    if (!desired) {
      if (!previous || !active(previous)) { if (previous) next[key] = previous; continue; }
      next[key] = { ...previous, state: 'withdrawn', history: [...(previous.history ?? []), retiredSnapshot(previous, 'withdrawn')] };
      continue;
    }
    const retained = previous && active(previous) && previous.digest === desired.digest;
    const history = previous ? [...(previous.history ?? []), ...(!retained && active(previous)
      ? [retiredSnapshot(previous, 'superseded')] : [])] : [];
    const receipts = retained ? previous.receipts : [];
    // A derived conclusion is reevaluated on each command. Only an explicit
    // receipt persists until the semantic requirement changes or is withdrawn.
    const completed = desired.resolved || receiptsComplete(desired, receipts);
    next[key] = { ...desired, generation: retained ? previous.generation : (previous?.generation ?? 0) + 1,
      state: completed ? 'completed' : 'open', receipts, history };
  }
  return immutable(next);
}

/** Called after authentication. Transport identities, never display names,
 * determine audience ownership. Every receipt names its exact generation.
 * @param {RAMProjectedObligations} recorded @param {ObligationReceipt} receipt
 * @returns {RAMProjectedObligations} */
export function recordObligationReceipt(recorded, receipt) {
  const row = recorded?.[receipt?.key];
  if (!row || !active(row) || row.digest !== receipt.digest || row.generation !== receipt.generation)
    throw new RangeError('Obligation receipt is stale');
  if (!text(receipt.id) || receipt.kind !== row.kind || !text(receipt.at) || !row.receiptRole
    || row.receiptRole === 'audience' && !row.audience.includes(receipt.actorId)
    || row.receiptRole === 'evidence' && (receipt.actorRole !== 'judge' && !row.audience.includes(receipt.actorId)
      || !text(receipt.evidence?.replyId) || receipt.evidence?.evidenceRevision !== obligationEvidenceRevision(row.content)
      || !Array.isArray(receipt.evidence?.attachmentRefs) || !receipt.evidence.attachmentRefs.length
      || !receipt.evidence.attachmentRefs.every(text))
    || ['judge', 'system'].includes(row.receiptRole) && receipt.actorRole !== row.receiptRole)
    throw new TypeError('Receipt cannot complete this obligation');
  const previous = row.receipts.find(item => item.id === receipt.id);
  if (previous && encoded(previous) !== encoded(receipt)) throw new TypeError('Receipt replay conflicts with its original content');
  const receipts = previous ? row.receipts : [...row.receipts, receipt];
  return immutable({ ...recorded, [row.key]: { ...row, state: row.resolved || receiptsComplete(row, receipts) ? 'completed' : 'open', receipts } });
}

/** A need is private evidence work; public blockers project a separate category.
 * Provenance refs stay outside the digest: adding agreeing evidence is not a
 * different instruction to the judge or player. */
export function needObligations(needs) {
  return needs.map(row => defineObligation({ instanceId: row.key, kind: 'fact', audience: row.audience,
    blocks: row.blocks, visibility: ['judge'], content: { query: row.query, state: row.state, reason: row.reason },
    receiptRole: null }));
}

export const openObligations = recorded => Object.values(recorded).filter(row => row.state === 'open');

/** A missing declaration requires a current judge decision; a waiver cannot
 * transfer to a revised choice or a different copied ability. */
export function derivePreparationObligations(inputs) {
  return immutable(inputs.declarations.map(input => {
    const pending = input.uses.some(use => use.status === 'pending');
    const approved = input.uses.filter(use => use.status === 'approved').length >= input.charges && !pending;
    const blocks = [input.stage === 'pre' ? 'pregame->playing' : 'postgame->settlement',
      ...(input.stage === 'post' ? ['settlement->committed'] : [])];
    return defineObligation({ instanceId: input.instanceId, kind: 'review', slot: `declaration:${input.stage}`,
      audience: [input.ownerId], visibility: ['judge', input.ownerId], receiptRole: 'judge', blocks,
      content: { purpose: 'declaration', ...input }, resolved: approved,
      resolution: approved ? { kind: 'approvedDeclarations', useIds: input.uses.map(use => use.useId).sort() } : null });
  }));
}

/** Declaration reviews and factual blockers are shared by all animals. The owner
 * queries F/J/O here, including automatic-only pending reports; no flat review
 * rows or declaration state are reconstructed at the room boundary.
 * @param {object} input
 * @param input.room
 * @param input.records
 * @param input.links
 * @param input.needs
 * @param [input.animals]
 * @param {{blockedUseIds?: string[]}} [input.runtimeState] */
export function deriveRecordObligations({ room, records, links, needs, animals = [], runtimeState = {} }) {
  const wanted = needObligations(needs);
  const reviewCollections = /** @type {const} */ ({ combatReports: 'combatClaims', battleReports: 'battleClaims',
    damageReports: 'damageClaims', settlementFacts: 'settlementClaims' });
  for (const collection of /** @type {(keyof typeof reviewCollections)[]} */ (Object.keys(reviewCollections))) {
    const factsCollection = reviewCollections[collection];
    for (const row of factRecordRows(room, factsCollection).filter(record => factReviewState(record) === 'pending')) {
      const record = factInput(row), recordId = factId(row), versionCarrier = row.claim ?? factSource(row)?.reference ?? record;
      /** @type {import('../../room/records/receipt-record-types.js').RecordReviewContent} */
      const content = { kind: 'recordReview', authority: 'human', collection, recordId,
        useId: factRequestId(row) ?? null,
        playerId: factPlayerId(row) ?? null,
        metric: ('metric' in record ? record.metric : null) ?? null,
        gameRound: ('fact' in record && !('gameRound' in record) ? record.fact?.gameRound : factGameRound(row)) ?? null,
        ...('version' in versionCarrier ? { version: versionCarrier.version, blocks: ['settlement->committed'] } : {}) };
      wanted.push(defineObligation({ useId: `record:${collection}:${recordId}`, kind: 'review', audience: ['judge'],
        slot: 'record', receiptRole: null, content,
        blocks: content.blocks ?? ['pregame->playing', 'playing->postgame', 'playing->settlement', 'postgame->settlement', 'settlement->committed'] }));
    }
  }
  for (const use of records.declarations?.uses ?? []) {
    const link = links.links.find(row => row.use === use);
    const { review, identity } = link ?? {};
    if (!identity || identity.relationState || identity.instanceId == null || identity.animalKey == null
      || use.withdrawal?.active === true || review?.status === 'rejected' || review?.interruption
      || runtimeState.blockedUseIds?.includes(use.id)) continue;
    const approved = review?.status === 'approved' && ['human', 'system'].includes(review.reviewAuthority);
    // This exact historical witness is signed by allocation. Extra J payload,
    // evidence and audit fields must not enter the review resolution/hash.
    const resolution = approved ? { useId: use.id, instanceId: identity.instanceId, kind: 'review',
      status: review.status, authority: review.reviewAuthority, at: review.resolvedAt ?? null,
      ...(Object.hasOwn(review, 'judgeNote') ? { judgeNote: review.judgeNote } : {}) } : null;
    const stages = use.submittedPhase ? [use.submittedPhase]
      : animals.find(row => row.key === identity.animalKey)?.declare?.stages ?? ['pre', 'during', 'post'];
    const blocks = ['settlement->committed', ...(stages.includes('pre') ? ['pregame->playing'] : []),
      ...(stages.includes('post') ? ['postgame->settlement'] : []),
      ...(stages.includes('during') ? ['playing->postgame', 'playing->settlement'] : [])];
    wanted.push(defineObligation({ useId: use.id, instanceId: identity.instanceId, kind: 'review', audience: ['judge'],
      receiptRole: null, blocks, visibility: ['judge', identity.ownerId],
      content: { animalKey: identity.animalKey, payload: use.payload, revision: use.revision, stages },
      resolved: approved, resolution }));
  }
  return immutable(wanted);
}
