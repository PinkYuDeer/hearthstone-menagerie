import type { FactActor, FactKind, FactScope, JsonValue, ManualFactValues } from './fact-record-types.js';
import type { DeclarationPayloadByAnimal } from './declaration-record-types.js';

/** J contains recorded rulings. Missing historical leaves stay missing; factories create new games only. */
export type ReviewStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn' | 'revoked';
export type ReviewDecision = 'confirm' | 'withdraw';
export type ObservationDecision = 'keep' | 'withdraw' | 'use_current';
export type DecisionActor = FactActor;
export type DecisionScope = FactScope;
export type DecisionMetric = ManualFactValues['kill.coverage']['key']['metric'];
export type DecisionPhase = 'lobby' | 'ban' | 'pick' | 'pregame' | 'playing' | 'postgame' | 'settlement' | 'finished';

/** JSON extensions belong to immutable audit snapshots only, never current J payloads or Q receipts. */
export type DecisionAuditValue = JsonValue | DecisionActor | DecisionScope | PandaOverride
  | DecisionAuditSnapshot | DecisionAuditValue[];
export interface DecisionAuditSnapshot { [auditField: string]: DecisionAuditValue | undefined }
export interface DecisionAuditPreviousState extends DecisionAuditSnapshot {
  status?: ReviewStatus; approvedAt?: string | null; evidenceRevision?: number;
}
export interface DecisionAuditRecord extends DecisionAuditSnapshot {
  id?: string; kind?: string; type?: string; createdAt?: string; at?: string; source?: string;
  actor?: DecisionActor; recordedBy?: DecisionActor; withdrawnBy?: DecisionActor;
  instanceId?: string; scope?: DecisionScope; previousStatus?: ReviewStatus;
  previousState?: DecisionAuditPreviousState;
}

export interface PandaOverride { playerId: string; delta: -1 | 0 | 1; reason: string }
/** Only actual animal adjudications are allowed here; declarations and calculated ability state are separate. */
export interface DeclarationReviewPayloadByAnimal {
  panda: { overrides?: PandaOverride[]; simultaneousPlayerIds?: string[]; targetId?: never };
  viper: { targetId: string; overrides?: never; simultaneousPlayerIds?: never };
}
export type ReviewAnimal = keyof DeclarationPayloadByAnimal;
export type DeclarationReviewPayload<K extends ReviewAnimal> =
  K extends keyof DeclarationReviewPayloadByAnimal ? DeclarationReviewPayloadByAnimal[K] : never;
export interface AbilityReviewReference {
  animalKey: string; playerId: string; ownerId?: string; actorType?: 'player' | 'god';
  /** Original historical copy FK only; absence is never inferred from current grants. */
  sourceUseId?: string;
}
export interface AbilityInterruption {
  useId: string; instanceId: string | null; sourceUseId: string; sourceInstanceId: string;
  targetId: string; gameRound: number; scope: DecisionScope; consumesCharge: true;
  audit: { id: string; at: string; actor: DecisionActor };
}
export interface PandaRulingProof { recordId: string }
export interface ViperRevisionBinding { gameRound: number; targetRank: number; targetId: string }
export interface ViperTargetProof {
  explicitTargetHistory: boolean;
  lastRevision?: { recordId: string; binding?: ViperRevisionBinding };
}
export interface DeclarationReviewState {
  id: string; status?: ReviewStatus; resolvedAt?: string | null; approvedAt?: string | null;
  judgeNote?: string; evidenceRequired?: boolean; evidenceRevision?: number;
  /** Approval path, not the identity of the last editor. Missing on some historical records. */
  reviewAuthority?: 'human' | 'system';
  approvedOrder?: number; abilityRef?: AbilityReviewReference;
  interruption?: AbilityInterruption;
  pandaRulingProof?: PandaRulingProof; viperTargetProof?: ViperTargetProof;
  /** Immutable original audit snapshots may include prior S/J/Q/O; they are never current inputs or receipts. */
  judgeUpdates?: DecisionAuditRecord[];
}
export type DeclarationReview<K extends ReviewAnimal = ReviewAnimal> = DeclarationReviewState & {
  payload?: DeclarationReviewPayload<K>;
};

/** A review may qualify either a same-id human claim or a same-id automatic observation, or both.
 * No current automatic authority, source or evidenceRefs is copied into a J review. */
export interface ReportReview {
  id: string; status?: ReviewStatus; resolvedAt?: string | null; resolvedBy?: DecisionActor | null;
  judgeNote?: string; withdrawnAt?: string; withdrawnBy?: DecisionActor;
  revokedAt?: string; revokedBy?: DecisionActor;
  /** Immutable original signature-domain audit only; no business reader may qualify from this leaf. */
  ingestCombat?: import('./observation-input-types.js').OriginalObservationValue;
}
export interface ReportManualHistory {
  id: string; kind: string; at: string; actor: DecisionActor;
  /** Original previous F/J/O snapshot only, never promoted to a current observation. */
  previous?: JsonValue;
}
export interface CombatEventReview extends ReportReview {
  manualHistory?: ReportManualHistory[]; observationHistory?: ReportManualHistory[];
  /** Unmodified original signature/audit carriers only; business reads use F.triggerEvidence. */
  ingestPufferfishManualTrigger?: import('./observation-input-types.js').OriginalObservationValue;
  ingestPufferfishTrigger?: import('./observation-input-types.js').OriginalObservationValue;
  ingestPufferfish?: import('./observation-input-types.js').OriginalObservationValue;
}
export interface CombatClaimReview extends ReportReview {
  eventId?: string | null; automatic?: boolean; sourceType?: 'directCombatWithdrawal'; directEventId?: string;
  /** A withdrawal's frozen review/observation snapshot; the physical input remains in F. */
  eventSnapshot?: { review: JsonValue; observation: JsonValue };
  manualHistory?: ReportManualHistory[];
}
export interface BattleClaimReview extends ReportReview {
  armorContext?: string; manualHistory?: ReportManualHistory[]; observationHistory?: ReportManualHistory[];
}
export interface DamageReviewHistory {
  id: string; decision: 'revise' | 'withdraw'; actor: DecisionActor; at: string; note: string;
  previous: { status?: ReviewStatus; reportRevision?: number; judgeNote?: string };
}
export interface DamageObservationHistory extends Omit<DamageReviewHistory, 'previous'> { previous: JsonValue }
export interface DamageClaimReview extends ReportReview {
  reportRevision?: number; manualRevisionHistory?: DamageReviewHistory[];
  observationHistory?: DamageObservationHistory[];
}
export interface AchievementReviewRevision {
  status?: ReviewStatus; resolvedAt?: string | null; resolvedBy?: DecisionActor | null; judgeNote?: string;
  replacedAt?: string; replacedBy?: DecisionActor;
}
export interface AchievementClaimReview extends ReportReview {
  observationRevisions?: JsonValue[];
  /** Prior automatic revisions remain immutable audit snapshots, not current J observations. */
  revisions?: (AchievementReviewRevision | JsonValue)[];
}
export interface CoverageClaimReview extends ReportReview {
  /** Stored result of the original human/active source gate; absence means no original gate. */
  sourceEligibility?: 'human-active' | 'ineligible';
  invalidatedAt?: string; invalidatedReason?: string;
}
export interface CoverageReviewHistory extends CoverageClaimReview { replacedAt?: string }
export interface SettlementFactReview { actor: DecisionActor; at: string; note: string; factVersion: number }
export interface SettlementClaimReview extends ReportReview {
  review?: SettlementFactReview;
  history?: { id: string; status?: ReviewStatus; review?: SettlementFactReview }[];
}
export interface ReportReviews {
  combatEvents?: CombatEventReview[]; combatClaims?: CombatClaimReview[]; battleClaims?: BattleClaimReview[];
  damageClaims?: DamageClaimReview[]; achievementClaims?: AchievementClaimReview[];
  coverageClaims?: CoverageClaimReview[]; settlementClaims?: SettlementClaimReview[];
}

export interface PickReadinessOverride { playerIds: string[]; forcedAt: string; judgeName: string }
export interface GodBindingDecision {
  playerId: string; gameRound: number; alivePlayerIds: string[]; rankings?: string[]; actor?: DecisionActor; at?: string;
}
export interface RefereeRecord { id: string; name: string; joinedAt?: string; role: 'god' | 'auxiliary' }
/** Signed approval of an edge is a judge decision; it is not an execution receipt. */
export interface WaivedRequirement { key: string; digest: string; generation: number; active: boolean }
export interface DeclarationWaiver {
  id: string; at?: string; actorRole?: string; actorId?: string; playerIds?: string[];
  edge?: 'pregame->playing' | 'postgame->settlement' | 'settlement->committed'; scope?: WaivedRequirement[];
}
export interface EarlyEndDecision {
  id: string; authority?: 'human'; scope?: DecisionScope; gameRound?: number; evidenceDigest?: string;
  decision: ReviewDecision; note?: string; reviewedAt?: string; reviewedBy?: DecisionActor;
}

/** These dependencies and params are the exact snapshot covered by the original signature. */
export interface CoverageDependencies {
  requestId: string; grantUseId?: string | null; instanceId?: string; factKinds?: FactKind[];
  params?: JsonValue; definitionVersion?: string; source?: 'postgameCombatCheck';
}
export interface CoverageDecision {
  id: string; requestId: string; slot: string; decision: ReviewDecision;
  metric?: DecisionMetric; animalKey?: string; ownerId?: string; actorType?: 'player' | 'god'; subjectId?: string;
  fromRound?: number; throughRound?: number; noTrigger?: boolean; canConfirm?: boolean; reason?: string | null;
  scope?: DecisionScope; fingerprint?: string; dependencies?: CoverageDependencies; digest?: string;
  coverageVersion?: number; previousConfirmationId?: string | null; sourceCheckId?: string; confirmed?: boolean;
  note?: string; reviewedAt?: string; reviewedBy?: DecisionActor;
}
export interface CoverageDecisions { current?: Record<string, CoverageDecision>; history?: CoverageDecision[] }

export interface IngestObservationReviewBase {
  id: string; at?: string; type?: string;
  category?: 'rule' | 'combat' | 'battle' | 'settlement' | 'board' | 'combat_evidence';
  reviewId?: string; scope?: DecisionScope; snapshotDigest?: string; observationDigest?: string; candidateDigest?: string;
  decision: ObservationDecision; actor?: DecisionActor; note?: string; factId?: string | null;
  /** Exact original evidence references that the judge reviewed, never a raw current observation pool. */
  refs?: JsonValue[];
}
export type IngestObservationReview = { [K in FactKind]: IngestObservationReviewBase & {
  kind: K; key: ManualFactValues[K]['key']; value?: ManualFactValues[K]['value'];
} }[FactKind];
export interface JudgeExecutionDetails {
  upgraded?: boolean; fromTier?: number | null; toTier?: number | null; explicitEvent?: boolean;
  windowClosed?: boolean; cannotUpgrade?: boolean; boardComplete?: boolean; observedCount?: number; cannotPlay?: boolean;
  used?: number; effectFromRound?: number; observedThroughRound?: number;
}
/** Only the original explicit source=judge ruling belongs here. Companion rows stay in O. */
export interface JudgeExecutionEvidence {
  id?: string; identity?: string; requestId: string; source: 'judge'; playerId?: string; gameRound?: number;
  requirement?: string; verdict?: 'satisfied' | 'violation' | 'withdrawn' | 'unknown' | 'pending_evidence' | 'conflict';
  status?: ReviewStatus; withdrawn?: boolean; scope?: DecisionScope; details?: JudgeExecutionDetails;
  note?: string; reviewedAt?: string; reviewedBy?: DecisionActor; reviewNote?: string; reviewedConflictDigest?: string;
}
export interface SettlementObservationReview {
  id: string; key?: string; requirement?: string; playerId?: string; requestId?: string; digest?: string;
  hitIndex?: number; gameRound?: number; status?: 'resolved'; decision?: ObservationDecision;
  reviewedAt?: string; reviewedBy?: DecisionActor; note?: string;
}
export interface ObservationReviews {
  ingestReviewDecisions?: IngestObservationReview[];
  formalExecutionEvidence?: JudgeExecutionEvidence[];
  ingestSettlementReviews?: SettlementObservationReview[];
}
export interface PhaseTransition {
  id: string; at?: string; from: DecisionPhase; to: DecisionPhase; action: string;
  actor?: DecisionActor; scope?: DecisionScope;
}

export type ReviewedObligationState = 'open' | 'completed' | 'withdrawn' | 'superseded';
export interface PenaltySourceIdentity { useId: string; instanceId: string; originalRecipient: string }
/** These are frozen references reviewed by a judge, not Q obligationBindings or generated receipts. */
export interface PenaltyReviewedSource {
  key: string; digest: string; generation: number; source?: PenaltySourceIdentity;
  currentDigest: string | null; currentGeneration: number | null; currentState: ReviewedObligationState | 'absent';
  currentSources: { key: string; digest: string; generation: number; state: ReviewedObligationState }[];
}
export interface ExecutionPenaltyAdjudication {
  id: string; at: string; actorRole: 'judge'; actorId?: string; active: boolean; note: string;
  scope?: DecisionScope; sources: PenaltyReviewedSource[];
}
/** Original human audit only; missing actors, times and signed sources are never filled from it. */
export interface ExecutionPenaltyHistoricalReview {
  id?: string; active?: boolean; previousActive?: boolean; reviewedAt?: string; reviewedBy?: DecisionActor; note?: string;
}
export interface ExecutionPenaltyReview {
  id: string; active?: boolean; version?: number; reviewedAt?: string;
  reviews?: ExecutionPenaltyHistoricalReview[];
  obligationReview?: ExecutionPenaltyAdjudication; obligationReviewHistory?: ExecutionPenaltyAdjudication[];
}

/** Optional means absent in an original saved record; conversion must not add a value or confirmation. */
export interface DecisionRecords {
  declarationReviews?: DeclarationReview[];
  reportReviews?: ReportReviews;
  coverageReviewHistory?: CoverageReviewHistory[];
  scoreAdjustments?: Record<string, number>;
  scoreNotes?: Record<string, string>;
  pickReadinessOverride?: PickReadinessOverride | null;
  godBinding?: GodBindingDecision | null;
  referees?: RefereeRecord[];
  declarationWaivers?: Record<string, DeclarationWaiver>;
  earlyEndDecision?: EarlyEndDecision | null;
  earlyEndHistory?: EarlyEndDecision[];
  earlyEndGeneration?: number;
  coverageDecisions?: CoverageDecisions;
  /** Unmodified original audit records, including their historical snapshots only. */
  ruleHistory?: DecisionAuditRecord[];
  observationReviews?: ObservationReviews;
  phaseTransitions?: PhaseTransition[];
  executionPenaltyReviews?: ExecutionPenaltyReview[];
}
/** Fully initialized only by createDecisionRecords for a new current game. Historical records stay optional. */
export type InitializedDecisionRecords = Omit<Required<DecisionRecords>,
  'reportReviews' | 'observationReviews' | 'coverageDecisions'> & {
  reportReviews: Required<ReportReviews>;
  observationReviews: Required<ObservationReviews>;
  coverageDecisions: Required<CoverageDecisions>;
};
export type DecisionLeafPatch = { [K in keyof DecisionRecords as `current.records.decisions.${K}`]?: DecisionRecords[K] };
