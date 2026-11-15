/** Write-time proof coordinates. These helpers never run while deriving scores.
 * Original audit snapshots remain unchanged; a proof identifies the recorded
 * command, not the selected target or a calculated animal result. */
const own = (value, key) => value != null && Object.hasOwn(value, key);

/** @returns {value is import('./decision-record-types.js').DecisionAuditSnapshot} */
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** @param {import('./decision-record-types.js').DecisionAuditRecord} update
 * @returns {import('./decision-record-types.js').ViperRevisionBinding|null} */
function revisionBinding(update) {
  const payload = update.payload;
  if (!object(payload)) return null;
  const hits = 'hits' in payload ? payload.hits : undefined;
  const hit = Array.isArray(hits) ? hits.length === 1
    ? { ...(object(hits[0]) ? hits[0] : {}), ...Object.fromEntries(['gameRound', 'targetRank', 'targetId']
      .filter(key => own(payload, key)).map(key => [key, payload[key]])) } : hits[0] : payload;
  if (!object(hit) || !('gameRound' in hit) || !('targetRank' in hit) || !('targetId' in hit)
    || typeof hit.gameRound !== 'number' || typeof hit.targetRank !== 'number'
    || !Number.isSafeInteger(hit.gameRound) || !Number.isSafeInteger(hit.targetRank)
    || typeof hit.targetId !== 'string' || hit.targetId === '') return null;
  return { gameRound: hit.gameRound, targetRank: hit.targetRank, targetId: hit.targetId };
}

/** @param {import('./decision-record-types.js').DeclarationReview} review
 * @param {import('./decision-record-types.js').DecisionAuditRecord} update */
export function recordPandaReviewProof(review, update) {
  if (update.kind != null && ['panda_adjudication', 'request_revision'].includes(update.kind) && update.id != null)
    review.pandaRulingProof = { recordId: update.id };
}

/** @param {import('./decision-record-types.js').DeclarationReview} review
 * @param {import('./decision-record-types.js').DecisionAuditRecord} update */
export function recordViperReviewProof(review, update) {
  const payload = update.payload;
  const explicit = update.kind === 'viper_target_confirmation' || update.kind === 'request_revision'
    && (own(payload, 'targetId') || (object(payload) && 'hits' in payload && Array.isArray(payload.hits)
      && payload.hits.some(hit => own(hit, 'targetId'))));
  const revision = update.kind === 'request_revision' && update.id != null;
  if (!explicit && !revision) return;
  const proof = review.viperTargetProof ??= { explicitTargetHistory: false };
  if (explicit) proof.explicitTargetHistory = true;
  if (update.kind === 'request_revision' && update.id != null) {
    const binding = revisionBinding(update);
    proof.lastRevision = { recordId: update.id, ...(binding ? { binding } : {}) };
  }
}

/** Dispatches only at an authenticated command write, using the selected definition.
 * @param {import('./decision-record-types.js').DeclarationReview} review
 * @param {import('./decision-record-types.js').DecisionAuditRecord} update
 * @param {import('../../rules/declaration-types.js').AnimalDefinition|undefined} definition */
export function recordAnimalReviewProof(review, update, definition) {
  if (definition?.registrations?.some(row => row.command === 'adjudicate_panda')) recordPandaReviewProof(review, update);
  if (definition?.registrations?.some(row => row.command === 'confirm_viper_target')) recordViperReviewProof(review, update);
}
