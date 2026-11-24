import type { AbilityInterruption, PenaltyReviewedSource } from './decision-record-types.js';
import type { ArchivedGodScore, ArchivedScore } from './room-record-types.js';
import type { FactKind, FactScope, JsonValue } from './fact-record-types.js';
import type { CombatReviewEvent, FactNeedContent, RAMProjectedObligations } from './receipt-record-types.js';

interface PlacementMeasurement { playerId: string; rank: number | null; gameRound: number }
export type ResultConflict = { code: 'winner_eliminated'; playerId: string; rank: number; gameRound: number }
  | ({ code: 'elimination_after_terminal'; terminalRound: number } & PlacementMeasurement)
  | { code: 'elimination_order_disagrees'; earlier: PlacementMeasurement; later: PlacementMeasurement };

export type ObservedNumber = { state: 'known'; value: number; reason?: string | null }
  | { state: 'unknown' | 'conflict'; value?: null; reason?: string | null };
type Reading = { playerId: string; outcome: ObservedNumber };
type SettlementState = 'ready' | 'partial' | 'blocked';
export interface PostgameCheck {
  useId: string; instanceId: string; ownerId: string; subjectId: string; animalKey: string; actorType: 'god' | 'player';
  scope: FactScope; fromRound: number; throughRound: number; fingerprint: string; hasTrigger: boolean; hasPendingCombat: boolean;
  observedState: ObservedNumber['state']; terminalState: ObservedNumber['state']; targetState: ObservedNumber['state'] | null;
  triggerEvents: CombatReviewEvent[]; refs: JsonValue[]; obligationKey: string; digest: string; generation: number;
}
export interface SkillNotice {
  requestId: string; targetIds?: string[]; immune?: boolean; ineffective?: boolean; forecast?: boolean; windowClosed?: boolean;
  effectStartRound?: number; effectiveFromRound?: number; summary?: string; receiptWindow?: { kind: string; receiptRequired: boolean };
}
export type ExecutionStatus = 'ineffective' | 'awaiting_target' | 'conflict' | 'awaiting_armor' | 'immune' | 'pending_evidence'
  | 'window_closed' | 'awaiting_notification' | 'awaiting_execution' | 'no_effect' | 'confirmed' | 'violation' | 'not_applicable';
export interface ExecutionState extends SkillNotice {
  requestId: string; useId: string; instanceId: string; ownerId: string; origin: string; subjectId: string | null;
  animalKey: string; effectiveAnimalKey: string; targetIds: string[]; executionStatus: ExecutionStatus; executionConfirmed: boolean;
  awaitingBinding: boolean; effectStartRound: number; effectStatus: 'active' | 'awaiting_binding' | 'ineffective';
  ineffectiveReason: string; immune: boolean; ineffective: boolean; awaitingTarget: boolean; awaitingArmor: boolean;
  windowClosed: boolean; awaitingAcknowledgement: boolean; evidenceRequired: boolean; requiredEvidenceFromIds: string[];
  collaboration?: { playerIds: string[]; evidencePlayerIds: string[]; acknowledgedPlayerIds: string[];
    completedPlayerIds: string[]; completedAt: string | null; requireEvidence: boolean } | null;
}
export interface IngestReviewCandidate {
  id: string; digest: string; category: string; kind: FactKind; key: Record<string, JsonValue>; scope: FactScope;
  snapshotDigest: string; observationDigest: string; state: ObservedNumber['state']; reason: string;
  currentValue?: JsonValue; retainedValue?: JsonValue; manualFactId?: string; manualVersion?: number;
  canUseCurrent: boolean; canKeep: boolean; automaticRefs: JsonValue[]; refs: JsonValue[];
}
export interface IngestProjection {
  ingestReviews: IngestReviewCandidate[];
  targetBindingConflicts: { requestId: string; hitIndex: number; instanceId: string; gameRound: number; targetRank: number;
    confirmedTargetId: string; observedTargetId: string; state: 'mismatch'; reason: string; scope: FactScope;
    snapshotDigest?: string; refs: JsonValue[] }[];
  coinCaps?: { playerId: string; coinCap: number | null; gameRound: number | null; final: boolean;
    state: 'final' | 'observed' | 'conflict' | 'pending_evidence'; source: 'automatic' }[];
}
export interface RuleProjection extends IngestProjection {
  terminal: ObservedNumber; gates: Record<string, { ok: boolean; blockers: { category: string; code: string; message: string; id?: string }[] }>;
  executionStates: Record<string, ExecutionState>; settlementState: SettlementState;
  suppression: { scope: FactScope | null; interruptions: Omit<AbilityInterruption, 'audit'>[];
    windows: { sourceUseId: string; sourceInstanceId: string; targetId: string; gameRound: number; scope: FactScope }[]; needs: FactNeedContent[] };
  lifecycle: { placements: Reading[]; terminal: ObservedNumber; needs: FactNeedContent[]; diagnostics: { code: string }[];
    physicalConflicts?: (ResultConflict & { registrations: JsonValue[] })[]; preparationInputs: { bindingNotRequired: boolean; requiredTimings: Reading[]; selections: { confirmed: boolean }[] };
    settlement: { state: SettlementState; results: ArchivedScore[] | null } };
  settlementArchive: { results: ArchivedScore[]; godResult: ArchivedGodScore | null; skillTrace: JsonValue[] };
  postgameChecks: PostgameCheck[];
  executionPenalties: { id: string; playerId: string; gameRound: number; requirement: string; delta: number; active: boolean; source: string;
    scope?: FactScope; sourceRequestIds?: string[]; version?: number; obligationBindings?: Pick<PenaltyReviewedSource, 'key' | 'digest' | 'generation' | 'source'>[] }[];
  needs: { kind: string; state: string; reason: string }[]; diagnostics: { code: string }[];
  god: { boundPlayerId: string | null; boundAtGameRound: number | null; bindingSource: string | null;
    alivePlayerIds: string[] | null; rankingsAtBinding: string[] | null; pendingEvidence: { state: string; reason: string }[] };
  physicalEliminations: Reading[]; physicalPlacements: Reading[];
  refreshRestrictions: { useId: string; animalKey: string; targetIds: string[]; originalTargetIds: string[]; unknown: boolean }[];
  obligations: RAMProjectedObligations;
}
