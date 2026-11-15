/** Empty decisions for a new game. Never fills missing leaves on a saved record. */
/** @returns {import('./decision-record-types.js').InitializedDecisionRecords} */
export function createDecisionRecords() {
  return {
    declarationReviews: [],
    reportReviews: { combatEvents: [], combatClaims: [], battleClaims: [], damageClaims: [],
      achievementClaims: [], coverageClaims: [], settlementClaims: [] },
    coverageReviewHistory: [],
    scoreAdjustments: {}, scoreNotes: {}, pickReadinessOverride: null, godBinding: null,
    referees: [], declarationWaivers: {},
    earlyEndDecision: null, earlyEndHistory: [], earlyEndGeneration: 0,
    coverageDecisions: { current: {}, history: [] },
    ruleHistory: [],
    observationReviews: { ingestReviewDecisions: [], formalExecutionEvidence: [], ingestSettlementReviews: [] },
    phaseTransitions: [], executionPenaltyReviews: [],
  };
}
