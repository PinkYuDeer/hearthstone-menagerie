import type {
  FactScope, FactKind, ManualFactValues, CombatEvent, CombatClaim, BattleClaim, DamageClaim, AchievementClaim,
  FactActor,
} from './fact-record-types.js';
import type {
  ObservationReference, HistoricalObservationClockBinding, LegacyAutomaticField,
  LegacyUniqueFormalField, DirectCompanionType,
} from './observation-record-types.js';
import type { JudgeExecutionDetails } from './decision-record-types.js';
import type { SealedSnapshotAdmission } from './observation-record-types.js';
import type { SourceInput, SourceInputsDocument, SourceValueRef } from './source-input-types.js';
import type { ObservationJson, ObservationSourceRef } from '../../../ingest/integration/observation-repository-types.js';

/** JSON is opaque only at an original external source body, never a modern proof or a live room field bag. */
export type OriginalObservationValue = ObservationJson;
export type ObservationPhase = 'hero_select' | 'recruit' | 'combat' | 'complete';
export type SnapshotProof = {
  eventId: string; sourceEventId?: string; observedAt?: string; sessionId?: string; sourceId?: string;
  sourceSequence?: number; seq?: number; fromSeq?: number; throughSeq?: number; offset?: number;
  lineStart?: number; lineEnd?: number;
};
export type SnapshotContext = {
  gameUuid: string; gameType: string; localRole: 'player'; localPlayerId: string; perspectiveOwner: string;
  intervalId?: string | number;
};
export type SnapshotRecord = {
  seq: number; playerId: string; phase: ObservationPhase | null; observedRound: number | null;
  sourceContext: SnapshotContext; proof: SnapshotProof; value: OriginalObservationValue; missing: string[];
};
export type SnapshotSection = 'publicCombats' | 'coinCaps' | 'combatResults' | 'outcomes' | 'pairings'
  | 'combatOpenings' | 'protections' | 'affordability' | 'activities' | 'selections' | 'recruitment'
  | 'buildObservations' | 'boundaries' | 'continuity';
export type SnapshotRound = {
  round: number; closed: boolean; sections: Partial<Record<SnapshotSection, SnapshotRecord[]>>;
  players: SnapshotRecord[]; sectionCoverage: Partial<Record<SnapshotSection | 'players', { observed: number | null; accepted: number }>>;
  firstSeq?: number; lastSeq?: number; confirmedBy?: SnapshotProof;
};
export type SnapshotSource = { sourceId: string; accountId: string; throughSeq: number; rounds: SnapshotRound[] };
export type SnapshotIssue = {
  sourceId: string; round?: number | null; section?: string; seq?: number | null; reason: string;
  refs?: OriginalObservationValue[]; valueDigests?: string[];
};
/** This is the original sealed body. Reading it never recalculates or replaces digest. */
export type SealedRuleSnapshot = {
  version: 1; roomId: string; roomRound: number; gameUuid: string; attemptId: string | null;
  contextRevision: number; rosterDigest: string; sourceWatermarks: Record<string, number>;
  sources: SnapshotSource[]; missing: SnapshotIssue[]; conflicts: SnapshotIssue[]; digest: string;
};
export type SnapshotObservationIdentity = {
  sourceId: string; seq: number; eventId: string | null; intervalId: string | number | null;
};
export type DirectObservationIdentity = { recordId: string; entry: number };
export type ObservationFactReference = {
  source: 'automatic'; authority: 'automatic' | 'companion';
  identity: SnapshotObservationIdentity | DirectObservationIdentity; at?: string;
  kind?: FactKind; key?: ManualFactValues[FactKind]['key'];
  evidenceRefs?: (SnapshotObservationIdentity & { snapshotDigest: string })[];
};
export type AutomaticObservationOf<Kind extends FactKind> = {
  kind: Kind; key: ManualFactValues[Kind]['key']; source: 'automatic'; refs: ObservationFactReference[];
} & (
  { state: 'known'; value: ManualFactValues[Kind]['value'] }
  | { state: 'unknown' | 'conflict'; value: null; reason: string; partial?: Partial<ManualFactValues[Kind]['value']> | null }
);
export type AutomaticObservation = { [Kind in FactKind]: AutomaticObservationOf<Kind> }[FactKind];
/** Optional metadata follows the actual direct-only pool, which may have no seal or context revision. */
export type AutomaticFactPool = {
  scope: FactScope; snapshotDigest: string; contextRevision?: number; sourceWatermarks: Record<string, number>;
  facts: AutomaticObservation[];
};
export type DirectFactKind = 'placement.final' | 'eliminationRound' | 'kill' | 'damage' | 'battle.result';
export type DirectValidatedObservation = {
  [Kind in DirectFactKind]: { kind: Kind; key: ManualFactValues[Kind]['key']; state: 'known' | 'unknown';
    value: ManualFactValues[Kind]['value'] | Partial<ManualFactValues[Kind]['value']> }
}[DirectFactKind];
export type DirectTransportBase = { revision?: number; operationId?: string; ingestEvidenceVersion?: number };
export type DirectAbilityCoordinates = { skillRequestId?: string; playerId?: string; actorType?: 'player' | 'god'; ownerId?: string };
export type DirectCompanionRaw = DirectTransportBase & (
  { type: 'rank'; playerId: string; rank: number }
  | { type: 'set_elimination_round'; playerId: string; gameRound: number }
  | { type: 'record_combat'; killerId: string; victimId: string; gameRound: number; damage?: number;
    lethal: boolean; alivePlayerIds?: string[] }
  | ({ type: 'record_skill_battle'; opponentId: string; gameRound: number; outcome?: 'win' | 'loss' | 'tie';
    won?: boolean; ghost?: boolean; lethal?: boolean } & DirectAbilityCoordinates)
  | ({ type: 'report_skunk_damage'; noTrigger: boolean; entries: {
    killerId: string; gameRound: number; damage: number; outcome: 'win' | 'loss' | 'tie' }[] } & DirectAbilityCoordinates)
);
export type DirectCompanionHistory = {
  id: string; at: string; kind: 'companion_observation'; type: DirectCompanionType; source: 'companion';
  raw: DirectCompanionRaw; observations: DirectValidatedObservation[];
};
export type ObservationSourceScope = { roomId: string; roomRound: number; attemptId: string | null; gameUuid: string | null };
export type DirectCompanionPayload = {
  scope: ObservationSourceScope; raw: DirectCompanionRaw; observations: AutomaticObservation[]; history: DirectCompanionHistory;
};
/** Each legacy value remains a complete original field, including omitted subfields and extra original audit data. */
export type LegacyAutomaticDocument = {
  kind: 'legacy_automatic'; payload: { scope: ObservationSourceScope; field: LegacyAutomaticField; value: OriginalObservationValue };
};
export type LegacyFormalDocument = {
  kind: 'legacy_unique_formal'; payload: { scope: ObservationSourceScope; field: LegacyUniqueFormalField; value: OriginalObservationValue };
};
export type ObservationSourceDocument = { kind: 'sealed_snapshot'; payload: SealedRuleSnapshot }
  | { kind: 'direct_companion'; payload: DirectCompanionPayload } | LegacyAutomaticDocument | LegacyFormalDocument
  | PenaltyInputDocument | RegistrationInputDocument | SourceInputsDocument;

/** These are historical input views, not assertions that an old row meets a current admission schema. */
export type HistoricalAutomaticMetadata = {
  id?: string; scope?: FactScope; status?: string; withdrawn?: boolean; authority?: string;
  source?: string; createdAt?: string; updatedAt?: string; submittedBy?: FactActor;
  resolvedAt?: string; reviewedAt?: string; resolvedBy?: FactActor; evidenceDigest?: string;
  evidenceRefs?: OriginalObservationValue[]; ingestCombat?: { authority?: string; state?: string; refs?: OriginalObservationValue[] };
};
export type HistoricalAutomaticInputField = 'id' | 'killerId' | 'victimId' | 'gameRound' | 'lethal' | 'damage'
  | 'alivePlayerIds' | 'killable' | 'survivedKillable' | 'couldBeKilled' | 'hasIceBlock' | 'skillRequestId' | 'playerId'
  | 'actorType' | 'ownerId' | 'subjectId' | 'animalKey' | 'opponentId' | 'outcome' | 'ghost' | 'metric' | 'tribes'
  | 'selfCount' | 'opponentCount' | 'selfHealth' | 'opponentHealth' | 'survived' | 'armor' | 'noTrigger'
  | 'entries' | 'eventIds' | 'coinCap' | 'revision' | 'playerName' | 'reportIds' | 'directRecorded';
export type HistoricalAutomaticRow<Input> = Input extends object
  ? Partial<Pick<Input, Extract<HistoricalAutomaticInputField, keyof Input>>> & HistoricalAutomaticMetadata : never;
export type HistoricalAcceptedFact<Value> = {
  scope?: FactScope; status?: string; authority?: string; value?: Value | null; dispute?: OriginalObservationValue;
  eventId?: string; sealId?: string; cursor?: number; roomRev?: number; contextRevision?: number;
};
export type HistoricalSettlementProof = {
  scope?: FactScope; snapshotRef?: { digest?: string; snapshotId?: string }; conflicts?: OriginalObservationValue[];
  verifiedOutcomes?: { playerId?: string; rank?: number; eliminationRound?: number; evidenceRefs?: OriginalObservationValue[] }[];
};
export type HistoricalSettlementLedger = {
  scope?: FactScope; automaticPlacements?: (string | null)[]; automaticEliminationRounds?: Record<string, number | string | null>;
  ownership?: { placements?: Record<string, { authority?: string; value?: number | null }>;
    slots?: Record<string, { authority?: string; value?: string | null }>;
    eliminations?: Record<string, { authority?: string; value?: number | string | null }> };
  acceptedFacts?: { placements?: Record<string, HistoricalAcceptedFact<number>>;
    eliminations?: Record<string, HistoricalAcceptedFact<number>>;
    roundStartBoards?: Record<string, HistoricalAcceptedFact<ManualFactValues['board.recruitStart']['value']>> };
  proof?: HistoricalSettlementProof; registrations?: Record<string, OriginalObservationValue>;
};
export type HistoricalScopedLedger = {
  scope?: FactScope; evaluations?: OriginalObservationValue[]; registrations?: OriginalObservationValue;
};
export type HistoricalOpeningRegistration = HistoricalAutomaticMetadata & {
  playerId?: string; gameRound?: number; requestId?: string; conclusion?: { opponentId?: string; ghost?: boolean };
};
export type HistoricalExecutionEvidence = HistoricalAutomaticMetadata & {
  playerId?: string; gameRound?: number; requestId?: string; requirement?: string; observedAt?: string;
  verdict?: 'satisfied' | 'violation' | 'withdrawn' | 'unknown' | 'pending_evidence' | 'conflict';
  details?: JudgeExecutionDetails;
};
export type HistoricalExecutionPenalty = HistoricalAutomaticMetadata & {
  identity?: string; playerId?: string; gameRound?: number; requirement?: string; delta?: number; active?: boolean;
  sourceRequestIds?: string[]; animalKey?: string; sourceAnimalKeys?: string[];
  obligationBindings?: OriginalObservationValue[]; observationDigest?: string;
};
/** Normalized once by the original writer or conversion; no scope guessing at derivation. */
export type CanonicalExecutionPenalty = Pick<HistoricalExecutionPenalty,
  'id' | 'identity' | 'playerId' | 'gameRound' | 'requirement' | 'delta' | 'active' | 'source'
  | 'sourceRequestIds' | 'createdAt' | 'obligationBindings' | 'observationDigest' | 'evidenceRefs'
  | 'animalKey' | 'sourceAnimalKeys'> & { authority: 'human' | 'automatic' };
export type PenaltyInputDocument = { kind: 'penalty_inputs'; payload: {
  version: 1; scope: ObservationSourceScope; source: ObservationSourceRef & { kind: 'legacy_automatic' };
  field: 'formalExecutionPenalties'; value: CanonicalExecutionPenalty[];
} };
/** Historical flags are audit-only: candidate variants, not these fields, drive current rules. */
export type PandaRegistrationProof = {
  recordType: 'settlementRegistration'; recordId: ObservationJson;
  status?: OriginalObservationValue; automatic?: OriginalObservationValue; initialized?: OriginalObservationValue;
  reviewedDigest?: OriginalObservationValue;
};
export type ViperRegistrationProof = {
  recordType: 'settlementRegistration'; recordId: ObservationJson;
  status?: OriginalObservationValue; manual?: OriginalObservationValue; automatic?: OriginalObservationValue;
  withdrawn?: OriginalObservationValue; appliedValue?: OriginalObservationValue; declarationDigest?: OriginalObservationValue;
  appliedDigest?: OriginalObservationValue; reviewedDigest?: OriginalObservationValue;
};
export type PandaRegistrationInput = {
  kind: 'panda'; useId: string; registrationKey: string; withdrawn: boolean; proof: PandaRegistrationProof;
  /** Historical source truthiness blocks a ruling independently of strict output withdrawal. */
  sourceWithdrawal: 'live' | 'withdrawn';
  // Original JSON value leaves: the animal still validates arrays, players and delta ranges.
  input: { source: 'recorded-human'; overrides: ObservationJson; simultaneousPlayerIds: ObservationJson }
    | { source: 'review-payload' } | { source: 'unattested-automatic' };
};
export type ViperRegistrationInput = {
  kind: 'viper'; useId: string; hitIndex: 0; registrationKey: string; withdrawn: boolean; proof: ViperRegistrationProof;
  source: 'manual-registration' | 'automatic-binding' | 'legacy-registration';
  /** Original seen values for strict comparisons; these do not assert a valid declaration or S coordinate. */
  declarationDigest?: ObservationJson;
  applied?: { requestId?: ObservationJson; hitIndex?: ObservationJson; gameRound?: ObservationJson;
    targetRank?: ObservationJson; targetId?: ObservationJson };
};
export type RegistrationInput = PandaRegistrationInput | ViperRegistrationInput;
export type RegistrationInputDocument = { kind: 'registration_inputs'; payload: {
  version: 1; scope: ObservationSourceScope; source: ObservationSourceRef & { kind: 'legacy_automatic' };
  field: 'ingestSettlementLedger'; value: RegistrationInput[];
} };
export type ObservationScopeTuple = [roomId: string, roomRound: number, attemptId: string | null, gameUuid: string | null];
export type AutomaticObservationValues = {
  combatEvents: HistoricalAutomaticRow<CombatEvent>[]; combatReports: HistoricalAutomaticRow<CombatClaim>[];
  battleReports: HistoricalAutomaticRow<BattleClaim>[]; damageReports: HistoricalAutomaticRow<DamageClaim>[];
  achievementReports: HistoricalAutomaticRow<AchievementClaim>[]; ingestSettlementLedger: HistoricalSettlementLedger;
  ingestCombatLedger: HistoricalScopedLedger; ingestLionLedger: HistoricalScopedLedger; ingestHawkLedger: HistoricalScopedLedger;
  ingestCoinCapLedger: { scope?: ObservationScopeTuple; snapshotDigest?: string };
  ingestOpeningRegistrations: HistoricalOpeningRegistration[]; earlyGameEndObservations: { scope?: FactScope; knownRound?: number };
  formalExecutionEvidence: HistoricalExecutionEvidence[]; formalExecutionPenalties: HistoricalExecutionPenalty[];
  ingestRuleObservations: OriginalObservationValue; ingestSettlementReviews: OriginalObservationValue[];
};
export type HistoricalFormalClock = {
  gameRound?: number; phase?: ObservationPhase; evidenceFactId?: string; version?: number; roomRound?: number;
};
export type FormalObservationValues = {
  enabled: boolean; version: number; roomRound: number; gameUuid: string | null; ingest: OriginalObservationValue;
  gameClock: HistoricalFormalClock; gameClockBinding: HistoricalObservationClockBinding; gameClockRevision: number;
  gameNames: Record<string, { gameName?: string; evidenceFactId?: string }>;
  leaderboards: OriginalObservationValue; actualBattles: OriginalObservationValue;
  battles: OriginalObservationValue; rosterStatus: OriginalObservationValue; coinCaps: OriginalObservationValue;
  gameOver: OriginalObservationValue; healthRounds: OriginalObservationValue; heroRounds: OriginalObservationValue;
  roundStartPlaces: OriginalObservationValue; reviewCount: number; reviews: OriginalObservationValue;
  registrations: OriginalObservationValue; upgradeAssessments: OriginalObservationValue; executionPenalties: OriginalObservationValue;
  requirements: OriginalObservationValue; killObservedAt: OriginalObservationValue;
};
export type ObservationDiagnosticCode = 'observation_inputs_missing' | 'observation_scope_missing' | 'observation_scope_mismatch'
  | 'observation_snapshot_scope_mismatch' | 'observation_pool_missing' | 'observation_pool_scope_mismatch'
  | 'observation_automatic_field_missing' | 'observation_formal_field_missing' | 'observation_document_missing'
  | 'observation_document_invalid' | 'observation_legacy_value_unparsed' | 'observation_penalty_inputs_invalid'
  | 'observation_registration_inputs_invalid' | 'observation_source_inputs_invalid';
export type ObservationDiagnostic = {
  code: ObservationDiagnosticCode; reference?: ObservationSourceRef; field?: LegacyAutomaticField | LegacyUniqueFormalField;
  expectedScope?: FactScope; actualScope?: FactScope | null;
};
/** Boundary-derived clock values are independent of the original saved revision and legacy formal clock. */
export type DerivedObservationClock = {
  clock: { gameRound: number; phase: 'recruit' | 'combat' | 'complete'; evidenceFactId: string } | null;
  refs: SnapshotObservationIdentity[]; snapshotDigest: string | null;
};
/** Validated RAM-only boundary. No live legacy field bag or materialized fact pool is exposed. */
export type ObservationInputs = {
  scope: FactScope | null; snapshot: SealedRuleSnapshot | null;
  selectedSnapshotAdmission: SealedSnapshotAdmission | null;
  readonly admittedSnapshotAdmissions: { snapshot: SealedRuleSnapshot; admission: SealedSnapshotAdmission }[];
  /** null rejects referenced originals without a valid, exact compiled counterpart. */
  sourceInputs: SourceInput[] | null;
  /** Non-enumerable, immutable and restricted to validated canonical originals. */
  readonly resolveSourceValue: (pointer: SourceValueRef) => unknown;
  readonly getVerifiedCardCatalog?: (...args: unknown[]) => unknown;
  penalties: CanonicalExecutionPenalty[] | null;
  registrations: RegistrationInput[] | null;
  diagnostics: ObservationDiagnostic[];
};
export type ObservationInputRoom = { observationInputs?: ObservationInputs };
export type ObservationInputResult<Value> = { value: Value | null; diagnostics: ObservationDiagnostic[] };
export type ObservationFieldResult<Value> = { value: Value | undefined; diagnostics: ObservationDiagnostic[] };
export type SealedSnapshotReference = ObservationReference<'sealed_snapshot'>;

export type ObservationValueGuard<Value> = (value: unknown) => value is Value;
export type AutomaticObservationGuards = {
  [Field in keyof AutomaticObservationValues]: ObservationValueGuard<AutomaticObservationValues[Field]>;
};
export type FormalObservationGuards = {
  [Field in keyof FormalObservationValues]: ObservationValueGuard<FormalObservationValues[Field]>;
};
export type ParsedLegacyObservationDocument = {
  automatic?: { [Field in keyof AutomaticObservationValues]?: AutomaticObservationValues[Field] | null };
  formal?: { [Field in keyof FormalObservationValues]?: FormalObservationValues[Field] | null };
  diagnostics: ObservationDiagnostic[];
};
