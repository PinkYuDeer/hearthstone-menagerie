import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import hitReviewAnimal from '#server/engine/rules/animals/panda.mjs';
import targetReviewAnimal from '#server/engine/rules/animals/viper.mjs';
import { resolveDeclarationIdentity, resolveAbilityReferenceIdentity } from '#server/engine/rules/kernel/declaration-inputs.mjs';
import { animalDefinitionFor } from '#server/engine/rules/shared/animal-identity.mjs';
import { recordAnimalReviewProof } from '#server/engine/room/records/animal-review-proofs.mjs';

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
  'approvedOrder', 'abilityRef', 'interruption', 'judgeUpdates', 'pandaRulingProof', 'viperTargetProof'];
const jReportFields = ['id', 'status', 'resolvedAt', 'resolvedBy', 'judgeNote', 'withdrawnAt', 'withdrawnBy',
  'revokedAt', 'revokedBy', 'manualHistory', 'eventId', 'automatic', 'sourceType', 'directEventId', 'eventSnapshot',
  'armorContext', 'reportRevision', 'manualRevisionHistory', 'revisions', 'invalidatedAt', 'invalidatedReason', 'review', 'history',
  'ingestCombat', 'sourceEligibility',
  // Main-site rows: the report a combat event came from, a historical repair tag, and old battle-report
  // measurements today's form does not have. All kept with the review as saved; nothing reads them.
  'reportId', 'historicalCorrection', 'healthArmor', 'cause', 'lostThreshold'];
const combatTriggerAudits = ['ingestPufferfishManualTrigger', 'ingestPufferfishTrigger', 'ingestPufferfish'];
const reports = { combatEvents: 'combatEvents', combatReports: 'combatClaims', battleReports: 'battleClaims',
  damageReports: 'damageClaims', achievementReports: 'achievementClaims', postgameCombatChecks: 'coverageClaims',
  settlementFacts: 'settlementClaims' };
const observationFields = ['id', 'key', 'requestId', 'playerId', 'requirement', 'hitIndex', 'gameRound', 'digest',
  'status', 'decision', 'note', 'reviewedAt', 'reviewedBy'];
const directLeaves = [['pickReadinessOverride', 'pickReadinessOverride'], ['referees', 'referees'], ['declarationWaivers', 'declarationWaivers'],
  ['manualEarlyGameEnd', 'earlyEndDecision'], ['manualEarlyGameEndHistory', 'earlyEndHistory'],
  ['manualEarlyGameEndGeneration', 'earlyEndGeneration'], ['combatCoverageLedger', 'coverageDecisions'],
  ['manualRuleHistory', 'ruleHistory'], ['postgameTransitions', 'phaseTransitions'],
  ['postgameCombatCheckHistory', 'coverageReviewHistory']];

function validateReviewProofs(review, context) {
  if (own(review, 'pandaRulingProof')) assert.ok(object(review.pandaRulingProof)
    && typeof review.pandaRulingProof.recordId === 'string', `${context}: invalid pandaRulingProof`);
  if (own(review, 'viperTargetProof')) {
    const proof = review.viperTargetProof;
    assert.ok(object(proof) && typeof proof.explicitTargetHistory === 'boolean', `${context}: invalid viperTargetProof`);
    if (own(proof, 'lastRevision')) {
      const revision = proof.lastRevision;
      assert.ok(object(revision) && typeof revision.recordId === 'string', `${context}: invalid viper lastRevision`);
      if (own(revision, 'binding')) {
        const binding = revision.binding;
        assert.ok(object(binding) && Number.isSafeInteger(binding.gameRound) && Number.isSafeInteger(binding.targetRank)
          && typeof binding.targetId === 'string' && binding.targetId !== '', `${context}: invalid viper revision binding`);
      }
    }
  }
}

function originalReviewDefinition(section, review, { room, roomRound, sectionKind }, context) {
  const uses = section.records.declarations?.uses ?? [];
  const matches = uses.filter(use => use.id === review.id);
  if (!matches.length && !review.abilityRef) return null;
  assert.ok(matches.length <= 1, `${context}: ambiguous original declaration for review ${review.id}`);
  const phase = own(room, 'phase') ? room.phase : room?.meta?.phase;
  const view = { ...room, current: section, meta: { ...room?.meta, gameNumber: roomRound, phase } };
  const resolved = matches.length ? resolveDeclarationIdentity(view, matches[0]) : resolveAbilityReferenceIdentity(view, review);
  const unresolved = !resolved.identity || resolved.identity.relationState || resolved.identity.animalKey == null;
  // A frozen archive keeps a review whose actor no longer resolves (old copy chains) as a generic review.
  if (unresolved && sectionKind === 'archive') return null;
  assert.ok(!unresolved,
    `${context}: unresolved original ability reference for review ${review.id}`);
  return animalDefinitionFor(resolved.identity.animalKey);
}

function normalizeReview(raw, context, section, options) {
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
  validateReviewProofs(review, context);
  const missingPanda = !own(review, 'pandaRulingProof'), missingViper = !own(review, 'viperTargetProof');
  const relevantUpdates = updates.some(update => ['panda_adjudication', 'request_revision', 'viper_target_confirmation'].includes(update?.kind));
  const definition = own(review, 'payload') || relevantUpdates && (missingPanda || missingViper)
    ? originalReviewDefinition(section, review, options, context) : null;
  if (relevantUpdates && (missingPanda || missingViper)) {
    const compiled = {};
    for (const update of updates) if (object(update)) Object.assign(compiled, recordAnimalReviewProof(compiled, update, definition));
    if (missingPanda && own(compiled, 'pandaRulingProof')) review.pandaRulingProof = compiled.pandaRulingProof;
    if (missingViper && own(compiled, 'viperTargetProof')) review.viperTargetProof = compiled.viperTargetProof;
  }
  return review;
}

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const scoreLeaves = { adjustments: 'scoreAdjustments', notes: 'scoreNotes' };

function scoringPlayers(section, room, sectionKind, context) {
  const validate = (ids, source) => {
    assert.ok(Array.isArray(ids) && ids.length > 0 && Array.from(ids).every(id => typeof id === 'string' && id.length > 0)
      && new Set(ids).size === ids.length, `${context}: invalid ${source} players`);
    return new Set(ids);
  };
  if (sectionKind === 'current') {
    // Sections convert before the root move, so the roster is still at the old root on a first run.
    const roster = Object.hasOwn(room ?? {}, 'players') ? room.players : room?.roster?.players;
    assert.ok(Array.isArray(roster), `${context}: invalid current players`);
    // The God seat is scored too, so a judge adjustment may name it.
    const god = Object.hasOwn(room ?? {}, 'god') ? room.god : room?.roster?.god;
    return validate([...roster.map(player => player?.id), ...(typeof god?.id === 'string' ? [god.id] : [])], 'current');
  }
  const sources = [];
  for (const field of ['results', 'rankings']) {
    if (!own(section, field) || section[field] === null) continue;
    assert.ok(Array.isArray(section[field]), `${context}: invalid archive ${field}`);
    const ids = field === 'results' ? section[field].map(row => object(row) ? row.playerId : undefined) : section[field];
    sources.push(validate(ids, `archive ${field}`));
  }
  assert.ok(sources.length, `${context}: missing archive players`);
  assert.ok(sources.every(ids => ids.size === sources[0].size && [...ids].every(id => sources[0].has(id))),
    `${context}: conflicting archive players`);
  return sources[0];
}

function normalizeScores(source, section, { room, sectionKind }, context, existing) {
  const fields = existing ? { adjustments: 'scoreAdjustments', notes: 'scoreNotes' } : { adjustments: 'adjustments', notes: 'notes' };
  const leaves = {}, audit = [], prefix = existing ? ['records', 'decisions'] : [];
  for (const [key, field] of Object.entries(fields)) {
    if (!own(source, field)) continue;
    assert.ok(object(source[field]), `${context}: invalid ${field} map`);
    leaves[scoreLeaves[key]] = {};
  }
  const adjustments = own(source, fields.adjustments) ? source[fields.adjustments] : {};
  const notes = own(source, fields.notes) ? source[fields.notes] : {};
  const ids = new Set([...Object.keys(adjustments), ...Object.keys(notes)]);
  const players = ids.size ? scoringPlayers(section, room, sectionKind, context) : null;
  for (const id of ids) {
    assert.ok(players.has(id), `${context}: unknown adjustment player ${id}`);
    const raw = own(adjustments, id) ? adjustments[id] : undefined, nested = object(raw);
    if (own(adjustments, id)) {
      const value = nested ? raw.delta ?? raw.amount ?? raw.adjustment : raw;
      assert.ok(typeof value === 'number' && Number.isFinite(value), `${context}: invalid adjustment ${id}`);
      Object.defineProperty(leaves.scoreAdjustments, id, { value, enumerable: true, configurable: true, writable: true });
      if (nested) audit.push({ path: [...prefix, fields.adjustments, id], value: structuredClone(raw), reason: 'Original legacy adjustment object' });
    }
    const note = (own(notes, id) ? notes[id] : undefined) ?? (nested ? raw.note : undefined);
    if (own(notes, id) || note != null) {
      assert.equal(typeof note, 'string', `${context}: invalid score note ${id}`);
      leaves.scoreNotes ??= {};
      Object.defineProperty(leaves.scoreNotes, id, { value: note, enumerable: true, configurable: true, writable: true });
      if (own(notes, id) && notes[id] !== note) audit.push({ path: [...prefix, fields.notes, id], value: structuredClone(notes[id]),
        reason: 'Original nullish note before legacy adjustment note fallback' });
    }
  }
  return { leaves, audit };
}

/** One-time J extraction or approval/score upgrade. The caller owns and has already cloned section.
 * Optional discarded receives original projections, never manufactured rulings or receipt events.
 * The caller explicitly identifies current/archive; saved archive membership never uses the later roster. */
function convertDecisionsWork(section, { label, room, roomRound, sectionKind, discarded } = {}) {
  const context = label ?? `room ${room?.id ?? '?'} round ${roomRound ?? '?'}`;
  assert.ok(section && typeof section === 'object' && !Array.isArray(section), `${context}: invalid section`);
  assert.ok(section.records && typeof section.records === 'object' && !Array.isArray(section.records), `${context}: missing records`);
  assert.ok(['current', 'archive'].includes(sectionKind), `${context}: missing or invalid sectionKind`);
  const discard = (path, value, reason) => {
    if (discarded) discarded.push({ label: context, path, value: structuredClone(value), reason });
  };
  const array = (name, value) => assert.ok(Array.isArray(value), `${context}:${name}`);
  if (own(section.records, 'decisions')) {
    const decisions = section.records.decisions;
    if (decisions === null) return false;
    assert.ok(object(decisions), `${context}: invalid decisions`);
    const { leaves, audit } = normalizeScores(decisions, section, { room, sectionKind }, context, true);
    const upgraded = { ...decisions, ...leaves };
    if (own(decisions, 'declarationReviews') && decisions.declarationReviews !== null) {
      array('records.decisions.declarationReviews', decisions.declarationReviews);
      upgraded.declarationReviews = decisions.declarationReviews.map(raw => normalizeReview(raw, context, section, { room, roomRound, sectionKind }));
    }
    if (isDeepStrictEqual(upgraded, decisions)) return false;
    for (const entry of audit) discard(entry.path, entry.value, entry.reason);
    for (const [index, raw] of (decisions.declarationReviews ?? []).entries()) for (const key of legacyApprovalFields) {
      if (own(raw, key)) discard(['records', 'decisions', 'declarationReviews', index, key], raw[key], 'Original legacy approval marker');
    }
    section.records.decisions = upgraded;
    return true;
  }
  // Preflight every original review and score before moving leaves or appending discarded evidence.
  if (own(section, 'skills') && section.skills !== null) array('skills', section.skills);
  const normalizedSkills = own(section, 'skills') ? (section.skills ?? []).map(raw => normalizeReview(raw, context, section, { room, roomRound, sectionKind })) : [];
  const { leaves, audit } = normalizeScores(section, section, { room, sectionKind }, context, false);
  const decisions = { ...leaves };
  for (const entry of audit) discard(entry.path, entry.value, entry.reason);
  for (const field of ['adjustments', 'notes']) if (own(section, field)) delete section[field];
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
      const animal = own(raw, 'payload') ? originalReviewDefinition(section, raw, { room, roomRound, sectionKind }, context)?.key : null;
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
      if (automatic(raw) && (collection !== 'coverageClaims' || raw.authority === 'ingest_auto'
          || raw.source === 'companion' || raw.source === 'ingest_auto')) {
        assert.ok(keepO, `${context}: unexpected automatic source for ${old}`);
        observed.push(structuredClone(raw));
        continue;
      }
      const fields = collection === 'combatEvents' ? [...jReportFields, ...combatTriggerAudits] : jReportFields;
      const review = pick(raw, fields);
      if (Object.keys(review).some(key => key !== 'id')) {
        ((decisions.reportReviews ??= {})[collection] ??= []).push(review);
      } else {
        assert.ok(section.records.facts?.[collection]?.some(row => row.id === raw.id), `${context}: residual id lacks original F claim`);
      }
      for (const key of Object.keys(raw)) assert.ok(fields.includes(key), `${context}: unexpected report field ${key}`);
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

function normalizeCoverageReviews(section, room, label, discarded) {
  const claims = section.records.facts?.coverageClaims ?? [];
  const judge = actor => actor?.role === 'judge' && (room?.judges ?? []).some(row => actor.id != null
    ? row.id === actor.id : row.name === actor.name);
  for (const [index, review] of (section.records.decisions?.reportReviews?.coverageClaims ?? []).entries()) {
    assert.ok(object(review), label + ' invalid coverage review');
    const path = ['records', 'decisions', 'reportReviews', 'coverageClaims', index];
    const discard = (field, reason) => discarded.push({ label, path: [...path, field], value: structuredClone(review[field]), reason });
    if (!own(review, 'sourceEligibility') && own(review, 'ingestCombat')) {
      const gate = review.ingestCombat;
      const eligibility = gate && (gate.authority !== 'human' || gate.state !== 'active') ? 'ineligible' : 'human-active';
      discard('ingestCombat', 'Original legacy coverage eligibility gate retained as signature-only audit metadata');
      review.sourceEligibility = eligibility;
    }
    if (own(review, 'sourceEligibility')) assert.ok(['human-active', 'ineligible'].includes(review.sourceEligibility),
      label + ' invalid coverage source eligibility');
    const matches = claims.filter(claim => claim.id === review.id);
    assert.ok(matches.length <= 1, label + ' ambiguous coverage claim for review');
    const submitted = matches[0]?.submittedBy;
    if (review.status === 'approved' && review.resolvedBy == null && judge(submitted)) {
      if (own(review, 'resolvedBy')) discard('resolvedBy', 'Original nullish resolver before the recorded judge-submitter fallback');
      review.resolvedBy = structuredClone(submitted);
    }
  }
}

/** Preflight all changes on a clone: failure never changes J or the external audit report. */
export function convertDecisionsSection(section, options = {}) {
  const work = structuredClone(section), audit = [];
  const changed = convertDecisionsWork(work, { ...options, discarded: audit });
  const judges = options.sectionKind === 'archive'
    ? work.records.decisions?.referees ?? (options.formalOwner ? options.formalOwner.judges ?? [] : options.room?.judges)
    : options.room?.judges;
  normalizeCoverageReviews(work, { judges }, options.label ?? 'section', audit);
  if (!changed && isDeepStrictEqual(work, section)) return false;
  for (const key of Object.keys(section)) delete section[key];
  Object.assign(section, work);
  if (options.discarded) options.discarded.push(...audit);
  return true;
}
