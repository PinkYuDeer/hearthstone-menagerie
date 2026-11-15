import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import hitReviewAnimal from '#server/engine/rules/animals/panda.mjs';
import targetReviewAnimal from '#server/engine/rules/animals/viper.mjs';

const own = (row, key) => row !== null && typeof row === 'object' && Object.hasOwn(row, key);
const pick = (row, keys) => Object.fromEntries(keys.filter(key => own(row, key)).map(key => [key, structuredClone(row[key])]));
const automatic = row => row?.authority === 'ingest_auto' || row?.ingestCombat?.authority === 'ingest_auto'
  || row?.source === 'companion' || row?.source === 'ingest_auto';
const meaningful = value => Array.isArray(value) ? value.length > 0 : value && typeof value === 'object'
  ? Object.keys(value).length > 0 : value != null && value !== '';
const qFields = ['operationId', 'replies', 'acknowledgedAt', 'obligationBindings', 'collaboration'];
const legacyApprovalFields = ['autoAccepted', 'automatic'];
const automaticApprovalKinds = ['automatic_confirmation', 'automatic_acceptance', 'automatic_passive', 'automatic_entry_notice'];
const jSkillFields = ['id', 'status', 'resolvedAt', 'approvedAt', 'reviewAuthority', 'judgeNote', 'evidenceRequired', 'evidenceRevision',
  'approvedOrder', 'abilityRef', 'interruption', 'judgeUpdates'];
const jReportFields = ['id', 'status', 'resolvedAt', 'resolvedBy', 'judgeNote', 'withdrawnAt', 'withdrawnBy',
  'revokedAt', 'revokedBy', 'manualHistory', 'eventId', 'automatic', 'sourceType', 'directEventId', 'eventSnapshot',
  'armorContext', 'reportRevision', 'manualRevisionHistory', 'revisions', 'invalidatedAt', 'invalidatedReason', 'review', 'history'];
const reports = { combatEvents: 'combatEvents', combatReports: 'combatClaims', battleReports: 'battleClaims',
  damageReports: 'damageClaims', achievementReports: 'achievementClaims', postgameCombatChecks: 'coverageClaims',
  settlementFacts: 'settlementClaims' };
const observationFields = ['id', 'key', 'requestId', 'playerId', 'requirement', 'hitIndex', 'gameRound', 'digest',
  'status', 'decision', 'note', 'reviewedAt', 'reviewedBy'];
const directLeaves = [['adjustments', 'scoreAdjustments'], ['notes', 'scoreNotes'],
  ['pickReadinessOverride', 'pickReadinessOverride'], ['referees', 'referees'], ['declarationWaivers', 'declarationWaivers'],
  ['manualEarlyGameEnd', 'earlyEndDecision'], ['manualEarlyGameEndHistory', 'earlyEndHistory'],
  ['manualEarlyGameEndGeneration', 'earlyEndGeneration'], ['combatCoverageLedger', 'coverageDecisions'],
  ['manualRuleHistory', 'ruleHistory'], ['postgameTransitions', 'phaseTransitions'],
  ['postgameCombatCheckHistory', 'coverageReviewHistory']];

function normalizeReview(raw, context) {
  const review = structuredClone(raw);
  assert.ok(review && typeof review === 'object' && !Array.isArray(review), `${context}: invalid declaration review`);
  assert.equal(typeof review.id, 'string', `${context}: skill id`);
  const updates = Array.isArray(review.judgeUpdates) ? review.judgeUpdates : [];
  if (own(review, 'reviewAuthority')) {
    assert.ok(['human', 'system'].includes(review.reviewAuthority), `${context}: invalid reviewAuthority`);
  } else if (['approved', 'rejected'].includes(review.status)) {
    review.reviewAuthority = review.autoAccepted === true || review.automatic === true
      || updates.some(update => automaticApprovalKinds.includes(update?.kind))
      ? 'system' : 'human';
  }
  const approvedAt = review.approvedAt ?? (review.status === 'approved' ? review.resolvedAt ?? null
    : updates.find(update => update?.kind === 'withdrawal' && update.previousStatus === 'approved')?.previousState?.approvedAt ?? null);
  if (approvedAt != null) review.approvedAt = structuredClone(approvedAt);
  for (const key of legacyApprovalFields) delete review[key];
  return review;
}

/** One-time J extraction or approval upgrade. The caller owns and has already cloned section.
 * Optional discarded receives original projections, never manufactured rulings or receipt events.
 * room/roomRound are diagnostic context only; neither supplies missing historical evidence. */
export function convertDecisionsSection(section, { label, room, roomRound, discarded } = {}) {
  const context = label ?? `room ${room?.id ?? '?'} round ${roomRound ?? '?'}`;
  assert.ok(section && typeof section === 'object' && !Array.isArray(section), `${context}: invalid section`);
  assert.ok(section.records && typeof section.records === 'object' && !Array.isArray(section.records), `${context}: missing records`);
  const discard = (path, value, reason) => {
    if (discarded) discarded.push({ label: context, path, value: structuredClone(value), reason });
  };
  const array = (name, value) => assert.ok(Array.isArray(value), `${context}:${name}`);
  if (own(section.records, 'decisions')) {
    const decisions = section.records.decisions;
    if (!own(decisions, 'declarationReviews') || decisions.declarationReviews === null) return false;
    array('records.decisions.declarationReviews', decisions.declarationReviews);
    const reviews = decisions.declarationReviews.map(raw => normalizeReview(raw, context));
    if (isDeepStrictEqual(reviews, decisions.declarationReviews)) return false;
    for (const [index, raw] of decisions.declarationReviews.entries()) for (const key of legacyApprovalFields) {
      if (own(raw, key)) discard(['records', 'decisions', 'declarationReviews', index, key], raw[key], 'Original legacy approval marker');
    }
    decisions.declarationReviews = reviews;
    return true;
  }
  // Preflight every original row before moving any J leaf or appending discarded evidence.
  if (own(section, 'skills') && section.skills !== null) array('skills', section.skills);
  const normalizedSkills = own(section, 'skills') ? (section.skills ?? []).map(raw => normalizeReview(raw, context)) : [];
  const decisions = {};
  for (const [from, to] of directLeaves) {
    if (!own(section, from)) continue;
    decisions[to] = structuredClone(section[from]);
    delete section[from];
  }
  if (own(section.god, 'manualBinding')) {
    decisions.godBinding = structuredClone(section.god.manualBinding);
    delete section.god.manualBinding;
  }
  if (own(section, 'ingestReviewDecisions')) {
    decisions.observationReviews = { ingestReviewDecisions: structuredClone(section.ingestReviewDecisions) };
    delete section.ingestReviewDecisions;
  }
  if (own(section, 'skills') && section.skills !== null) {
    array('skills', section.skills);
    const skills = section.skills;
    decisions.declarationReviews = [];
    section.skills = [];
    for (const [index, raw] of skills.entries()) {
      const review = pick(normalizedSkills[index], jSkillFields);
      const use = section.records.declarations?.uses?.find(row => row.id === raw.id);
      const animal = use?.animalKey ?? raw.abilityRef?.animalKey;
      if (own(raw, 'payload') && (animal === hitReviewAnimal.key || animal === targetReviewAnimal.key)) {
        const keys = animal === hitReviewAnimal.key ? ['overrides', 'simultaneousPlayerIds'] : ['targetId'];
        review.payload = raw.payload === null ? null : pick(raw.payload, keys);
        for (const key of Object.keys(raw.payload ?? {})) {
          if (!keys.includes(key)) discard(['skills', index, 'payload', key], raw.payload[key], 'Original resolved animal projection');
        }
      } else if (own(raw, 'payload')) {
        discard(['skills', index, 'payload'], raw.payload, 'Legacy resolved animal payload/cache; original input and audits stay separate');
      }
      decisions.declarationReviews.push(review);
      // An id or an empty placeholder is not an acknowledgement or execution receipt.
      if (qFields.some(key => own(raw, key) && meaningful(raw[key]))) {
        section.skills.push({ id: raw.id, ...pick(raw, qFields) });
      } else {
        for (const key of qFields) {
          if (own(raw, key)) discard(['skills', index, key], raw[key], 'Empty legacy Q placeholder; no event or operation exists');
        }
      }
      for (const key of Object.keys(raw)) {
        if (![...jSkillFields, ...qFields, 'payload'].includes(key)) {
          discard(['skills', index, key], raw[key], legacyApprovalFields.includes(key) ? 'Original legacy approval marker'
            : 'Legacy derived state/provenance projection, not a J ruling or Q receipt');
        }
      }
    }
  }
  for (const [old, collection] of Object.entries(reports)) {
    if (!own(section, old)) continue;
    const keepO = !['postgameCombatChecks', 'settlementFacts'].includes(old);
    if (section[old] === null) {
      if (!keepO) {
        (decisions.reportReviews ??= {})[collection] = null;
        delete section[old];
      }
      continue;
    }
    array(old, section[old]);
    const observed = [];
    for (const [index, raw] of section[old].entries()) {
      if (automatic(raw)) {
        assert.ok(keepO, `${context}: unexpected automatic source for ${old}`);
        observed.push(structuredClone(raw));
        continue;
      }
      const review = pick(raw, jReportFields);
      if (Object.keys(review).some(key => key !== 'id')) {
        ((decisions.reportReviews ??= {})[collection] ??= []).push(review);
      } else {
        assert.ok(section.records.facts?.[collection]?.some(row => row.id === raw.id), `${context}: residual id lacks original F claim`);
      }
      for (const key of Object.keys(raw)) {
        if (jReportFields.includes(key)) continue;
        assert.equal(old, 'combatEvents', `${context}: unexpected report field ${key}`);
        assert.equal(key, 'ingestPufferfishManualTrigger', `${context}: unexpected combat event field ${key}`);
        discard([old, index, key], raw[key], 'Original pufferfish manual-trigger projection marker');
      }
    }
    if (keepO) section[old] = observed;
    else delete section[old];
  }
  if (own(section, 'formalExecutionEvidence') && section.formalExecutionEvidence !== null) {
    array('formalExecutionEvidence', section.formalExecutionEvidence);
    const evidence = section.formalExecutionEvidence;
    section.formalExecutionEvidence = [];
    for (const [index, raw] of evidence.entries()) {
      if (raw.source === 'judge') {
        const review = structuredClone(raw);
        if (own(raw, 'currentIngestEvidence')) {
          discard(['formalExecutionEvidence', index, 'currentIngestEvidence'], raw.currentIngestEvidence,
            'Original current-ingest display projection, not an independent observation or ruling');
          delete review.currentIngestEvidence;
        }
        ((decisions.observationReviews ??= {}).formalExecutionEvidence ??= []).push(review);
      } else {
        assert.ok(automatic(raw), `${context}: unclassified formal execution evidence provenance`);
        section.formalExecutionEvidence.push(structuredClone(raw));
      }
    }
  }
  if (own(section, 'ingestSettlementReviews') && section.ingestSettlementReviews !== null) {
    array('ingestSettlementReviews', section.ingestSettlementReviews);
    section.ingestSettlementReviews = section.ingestSettlementReviews.map(raw => {
      const observed = structuredClone(raw);
      if (raw.reviewedBy) {
        ((decisions.observationReviews ??= {}).ingestSettlementReviews ??= []).push(pick(raw, observationFields));
        for (const key of ['status', 'decision', 'note', 'reviewedAt', 'reviewedBy']) delete observed[key];
      }
      return observed;
    });
  }
  if (own(section, 'formalExecutionPenalties') && section.formalExecutionPenalties !== null) {
    array('formalExecutionPenalties', section.formalExecutionPenalties);
    section.formalExecutionPenalties = section.formalExecutionPenalties.map(raw => {
      const source = structuredClone(raw);
      const decisionFields = ['reviews', 'reviewedAt', 'version', 'obligationReview', 'obligationReviewHistory'];
      const review = pick(raw, ['id', ...decisionFields]);
      if (own(raw, 'active') && (raw.reviews?.length || raw.obligationReview)) review.active = structuredClone(raw.active);
      (decisions.executionPenaltyReviews ??= []).push(review);
      for (const key of decisionFields) delete source[key];
      return source;
    });
  }
  section.records.decisions = decisions;
  return true;
}
