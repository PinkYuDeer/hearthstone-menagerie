import { authorAutomaticField } from '#test/server/support/observation-inputs.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';

const residualFields = { combatEvents: 'combatEvents', combatClaims: 'combatReports', battleClaims: 'battleReports',
  damageClaims: 'damageReports', achievementClaims: 'achievementReports', coverageClaims: 'postgameCombatChecks',
  settlementClaims: 'settlementFacts' };

/** Author the F branch directly; draft and declaration siblings remain intact. */
export function setFactInputs(room, facts = {}) {
  room.current.records ??= {};
  room.current.records.facts = { ...createFactRecords(), ...facts };
  return room;
}

/** Each author supplies the human claim, judge state and observation separately. */
export function appendReportCase(room, collection, { claim = null, review = null, observation = null }, { observationRepository, scope } = {}) {
  const field = residualFields[collection];
  if (!field) throw new TypeError('Unknown fact report collection');
  if (claim && ['status', 'withdrawn', 'ingestCombat', 'evidenceRefs'].some(key => Object.hasOwn(claim, key)))
    throw new TypeError('Human claim contains judge state or observation');
  const rows = [claim, review, observation].filter(Boolean);
  if (rows.some(row => typeof row.id !== 'string' || row.id !== rows[0].id))
    throw new TypeError('Fact report carriers require the same explicit id');
  if (claim) room.current.records.facts[collection].push(claim);
  room.current.records.decisions ??= createDecisionRecords();
  if (review) room.current.records.decisions.reportReviews[collection].push(review);
  if (observation) authorAutomaticField(room, field, [...(room.observationInputs?.automatic[field] ?? []), observation], scope, observationRepository);
  return room;
}

export function setReportCases(room, collection, cases, options = {}) {
  room.current.records.facts[collection] = [];
  room.current.records.decisions ??= createDecisionRecords();
  room.current.records.decisions.reportReviews[collection] = [];
  const field = residualFields[collection];
  if (cases.some(row => row.observation) || room.observationInputs?.automatic[field]) authorAutomaticField(room, field, [], options.scope, options.observationRepository);
  for (const record of cases) appendReportCase(room, collection, record, options);
  return room;
}
