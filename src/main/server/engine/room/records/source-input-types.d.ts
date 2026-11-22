import type { FactScope, ManualFactValues, CombatInput } from './fact-record-types.js';
import type { JudgeExecutionDetails } from './decision-record-types.js';
import type { ObservationSourceRef } from '../../../ingest/integration/observation-repository-types.js';

/** This protocol describes saved source measurements, never a rule verdict or a materialized fact pool. */
export type SourcePath = (string | number)[];
export type SourceRawRef = ObservationSourceRef & { kind: 'sealed_snapshot' | 'direct_companion' | 'legacy_automatic' | 'legacy_unique_formal' };
export interface SourceValueRef { source: SourceRawRef; path: SourcePath }
export type SourceStatus = 'accepted' | 'approved' | 'pending' | 'rejected' | 'withdrawn' | 'conflict'
  | 'suspended' | 'superseded' | 'revoked' | 'neutral' | null;
export interface SourceState {
  activity: 'active' | 'inactive'; status: SourceStatus; withdrawal: 'live' | 'withdrawn';
  reportedDispute: 'none' | 'always' | 'without-status';
}
export interface SourceCoordinates { gameRound?: number | null; hitIndex?: number | null; occurrence?: number | null }
export interface SourceBinding {
  useId?: string | null; instanceId?: string | null; actorType?: 'player' | 'god' | null;
  ownerId?: string | null; subjectId?: string | null; playerId?: string | null;
  requestId?: string | null; animalKey?: string | null;
}
/** Original O coordinates only. A current F claim supplies its own identity/key at query time. */
export interface DamageIdentity { killerId?: string | null; gameRound?: number | null; damage?: number | null; outcome?: 'win' | 'loss' | 'tie' | null }
export interface SourceReferenceKey {
  id?: string | null; eventId?: string | null; reportId?: string | null; entryId?: string | null;
  requestId?: string | null; entry?: string | number | DamageIdentity | null; entryIdentity?: DamageIdentity | null;
  factCollection?: string | null; key?: string | null; playerId?: string | null;
  killerId?: string | null; victimId?: SourceScalar; opponentId?: string | null;
  gameRound?: number | null; occurrence?: number | null; metric?: string | null;
}
export interface SourceCommitment {
  eventId?: string | null; sealId?: string | null; cursor?: number | null;
  roomRev?: number | null; contextRevision?: number | null;
}
export interface SourceReference {
  identity: SourceReferenceKey; key: SourceReferenceKey;
  /** Pointers retain the original evidence objects/signature domains without rewriting labels. */
  evidenceRefs: SourceValueRef[]; dependencies?: SourceValueRef[]; commitment?: SourceCommitment; version?: number;
}
export interface SourceMetadata {
  createdAt?: string | null; updatedAt?: string | null;
  submittedBy?: { id?: string | null; name?: string | null; role?: string | null; playerId?: string | null } | null;
}
export interface SourceInputBase<Kind extends string, Data> {
  kind: Kind; origin: SourceValueRef; authority: 'human' | 'automatic'; sourceState: SourceState;
  coordinates: SourceCoordinates; binding: SourceBinding; reference: SourceReference; metadata?: SourceMetadata;
  missing: string[]; data: Data;
}
export type CombatMeasurement = Partial<Pick<CombatInput, 'killerId' | 'victimId' | 'lethal' | 'damage'
  | 'alivePlayerIds' | 'killable' | 'survivedKillable' | 'couldBeKilled' | 'hasIceBlock'>> & {
  ingestEvidenceVersion?: number; ingestKillCoverageThroughRound?: number;
};
/** Original archive-only trigger proof; no eligibility or explosion result is stored. */
export interface SourceTriggerEvidence {
  manual: boolean;
  trigger?: false | 0 | '' | null | { alivePlayerIds: string | SourceScalar[] } | { kind: 'unusable' };
  marker?: null | { state?: SourceOriginalLeaf; authority?: SourceOriginalLeaf; scopeKey?: SourceOriginalLeaf } | { kind: 'unusable' };
  combatMarker?: { authority?: SourceOriginalLeaf };
}
export type CombatEventInput = SourceInputBase<'combat-event', CombatMeasurement & {
  reportIds?: string[]; directRecorded?: boolean; outcome?: 'win' | 'loss' | 'tie' | null; triggerEvidence?: SourceTriggerEvidence;
}>;
export type CombatClaimInput = SourceInputBase<'combat-claim', CombatMeasurement>;
export interface BattleMeasurement {
  opponentId?: string; outcome?: 'win' | 'loss' | 'tie'; corpse?: boolean;
  metric?: 'courage' | 'armored_win' | 'survival'; tribes?: string[];
  selfCount?: number; opponentCount?: number; selfHealth?: number; opponentHealth?: number;
  damage?: number; survived?: boolean; killable?: boolean; hasIceBlock?: boolean; armor?: number;
}
export interface DamageMeasurement {
  id?: string; gameRound?: number | null; killerId?: string; targetId?: string; damage?: number | null;
  reference: { identity: SourceReferenceKey; key: SourceReferenceKey };
  outcome?: 'win' | 'loss' | 'tie'; occurrence?: number;
}
export type BattleReportInput = SourceInputBase<'battle-report', BattleMeasurement>;
export type DamageReportInput = SourceInputBase<'damage-report', {
  noTrigger?: boolean; entries?: DamageMeasurement[]; eventIds?: string[]; reportRevision?: number;
}>;
export type CoinCapInput = SourceInputBase<'coin-cap', {
  coinCap?: number; revision?: number; playerName?: string; replaySeed?: boolean; evidenceDigest?: string;
}>;export type OpeningObservationInput = SourceInputBase<'opening-observation', { opponentId?: string; corpse?: boolean }>;
export type PhysicalPositionsInput = SourceInputBase<'physical-positions', { scope?: FactScope | null; placements?: (string | null)[] | null }>;
export type PhysicalDeathsInput = SourceInputBase<'physical-deaths', { scope?: FactScope | null; eliminationRounds?: Record<string, number | null> | null }>;
export type OwnershipMeasurement = { category: 'placements' | 'eliminations'; value?: number | null }
  | { category: 'slots'; value?: string | null };
export type SourceOwnershipInput = SourceInputBase<'source-ownership', OwnershipMeasurement & {
  scope?: FactScope | null; sourceAuthority?: 'human' | 'automatic' | 'other';
}>;
/** Original named qualification leaves retain scalars; non-scalar originals remain in the raw proof. */
export type SourceScalar = string | number | boolean | null;
export type SourceOriginalLeaf = SourceScalar | { kind: 'unusable' };
export type SourceBoardLeaf = SourceOriginalLeaf;
export interface SourceAcceptedBoard {
  gameRound?: SourceBoardLeaf; phase?: SourceBoardLeaf; boundary?: SourceBoardLeaf;
  players: (ManualFactValues['board.recruitStart']['value']['players'][number] & { dead?: SourceBoardLeaf })[];
}
export type AcceptedPhysicalMeasurement = {
  factKind: 'placement.final' | 'eliminationRound'; value?: number | null; scope?: FactScope | null;
} | { factKind: 'board.recruitStart'; value?: SourceAcceptedBoard | null; scope?: FactScope | null };
export type AcceptedPhysicalInput = SourceInputBase<'accepted-physical', AcceptedPhysicalMeasurement>;
export interface SettlementAttestation {
  container: 'null' | 'object'; scopeClaim: SourceScopeClaim;
  scope?: FactScope | null; snapshotRef?: { digest?: string; snapshotId?: string } | null;
  conflicts?: SourceValueRef[];
  verifiedOutcomes?: { playerId?: string; rank?: number; eliminationRound?: number; evidenceRefs?: SourceValueRef[] }[];
}
export type SettlementAttestationInput = SourceInputBase<'settlement-attestation', SettlementAttestation>;
export type ExecutionRequirement = 'upgrade_tavern' | 'do_not_upgrade_tavern' | 'maximum_six_minions'
  | 'play_minion' | 'do_not_play_minion' | 'maximum_two_dark_gifts';
export type SourceScopeClaim = { kind: 'unscoped' } | { kind: 'coordinates'; value: FactScope } | { kind: 'unusable' };
export type ExecutionAssessmentInput = SourceInputBase<'execution-assessment', {
  scopeClaim: SourceScopeClaim; terminationStatus: SourceStatus;
  requirement?: ExecutionRequirement | { kind: 'other' } | { kind: 'unusable' };
  details?: JudgeExecutionDetails; observedAt?: string; lethal?: SourceScalar; victimId?: SourceScalar;
}>;
export interface UpgradeAssessment {
  scopeClaim: SourceScopeClaim;
  upgradeCost?: number | null; availableCoins?: number | null; boardMinionCount?: number | null;
  handMinionCount?: number | null; coinSpellCount?: number | null; bloodCoinSpellCount?: number | null;
  corruptedCoinSpellCount?: number | null; tavernTier?: number | null; maximumTavernTier?: number | null;
  atMaximumTier?: boolean | null; trigger?: string | null; quality?: string | null;
  evidenceDigest?: string | null; evidenceFactIds?: string[]; acceptedCannotUpgrade?: boolean;
  reviewedEvidenceDigest?: string | null; suspended?: boolean; invalidatedAt?: string | null;
}
export type UpgradeAssessmentInput = SourceInputBase<'upgrade-assessment', UpgradeAssessment>;
export type EarlyEndInput = SourceInputBase<'early-end', { scope?: FactScope | null; knownRound?: number }>;
export interface SourceClock {
  gameRound?: number; phase?: 'hero_select' | 'recruit' | 'combat' | 'complete';
  evidenceFactId?: string; version?: number; roomRound?: number;
}
export interface SourceClockBinding {
  roomRound: number; gameUuid: string; snapshotDigest?: string;
  refs?: { sourceId: string; seq: number; eventId: string; intervalId: string | number | null }[];
}
export type ClockInput = SourceInputBase<'clock', { clock?: SourceClock | null; binding?: SourceClockBinding | null; revision?: number | null }>;
export type ContextInput = SourceInputBase<'context', {
  version?: number | null; roomRound?: number | null; gameUuid?: string | null; enabled?: boolean | null;
  gameNames?: Record<string, { gameName?: string; evidenceFactId?: string }> | null;
}>;

/** Finite snapshot payloads preserve the authenticated measurement layout; no fact-pool cache is persisted. */
export interface SourceSnapshotProof {
  eventId: string; sourceEventId?: string; observedAt?: string; sessionId?: string; sourceId?: string;
  sourceSequence?: number; seq?: number; fromSeq?: number; throughSeq?: number; offset?: number; lineStart?: number; lineEnd?: number;
}
export interface SourceSnapshotEntity {
  entityId?: number; position?: number; dbId?: number; cardId?: string; cardType?: string; zone?: string;
  race?: string; tribe?: string; keywordFlags?: string; attack?: number | null; health?: number | null;
  maxHealth?: number | null; damage?: number | null; armor?: number | null; tier?: number | null; tavernTier?: number | null;
  golden?: boolean | null; premium?: boolean | null; definitionComplete?: boolean | null;
  races?: string[]; tribes?: string[]; darkGifts?: string[]; controller?: string | null;
  tags?: Partial<Record<'TAUNT' | 'DIVINE_SHIELD' | 'WINDFURY' | 'MEGA_WINDFURY' | 'REBORN' | 'POISONOUS'
    | 'VENOMOUS' | 'STEALTH' | 'IMMUNE' | 'HAS_DARK_GIFT' | 'CANT_ATTACK' | 'PREMIUM' | 'TECH_LEVEL' | 'CARDRACE', null | string | number | boolean>>;
  effects?: { kind?: string; cardId?: string; entityId?: number; sourceEntityId?: number }[];
  metadata?: { race?: string | null; raceSource?: string | null; tavernTierSource?: string | null;
    catalogBuild?: string | null; catalogSourceSha256?: string | null; gameBuild?: string | null;
    catalogVersionStatus?: string | null; races?: string[]; tavernTier?: number | null };
}
export interface SourceSnapshotCommon {
  quality?: string | null; trigger?: string | null; boundary?: string | null; reason?: string | null;
  kind?: string | null; phase?: string | null; source?: string | null; round?: number | null;
  observedRound?: number | null; complete?: boolean | null; playerId?: string | null;
  localPlayerId?: string | null; viewPlayerId?: string | null; opponentPlayerId?: string | null;
}
export interface SourceSnapshotPlayer extends SourceSnapshotCommon {
  framePlayerCount?: number; framePlayerIdsUnique?: boolean; frameBoundary?: string | null; frameQuality?: string | null;
  frameComplete?: boolean | null; placement?: number | null; leaderboardPlace?: number | null;
  health?: number | null; armor?: number | null; endHealth?: number | null; tavernTier?: number | null; damageCap?: number | null;
  endHealthConfirmed?: boolean | null; immune?: boolean | null; iceBlock?: boolean | null; damageCapEnabled?: boolean | null;
  final?: boolean | null; eliminated?: boolean | null; eliminationRound?: number;
  eliminationEvidence?: SourceSnapshotValues['outcomes']['eliminationEvidence'];
  playState?: string | null; placementStatus?: string | null; terminalEvidence?: string | null;
  evidence?: string | string[] | null; iceBlockEntityIds?: number[];
}
export interface SourceSnapshotContext {
  gameUuid?: string | null; gameType?: string | null; gameTypeRaw?: string | null; localRole?: string | null;
  role?: string | null; localPlayerId?: string | null; perspectiveOwner?: string | null;
}
export interface SourceSnapshotResourceProof {
  version?: number; validated?: boolean; complete?: boolean; missing?: string[]; inputDigest?: string;
  playerId?: string | null; localPlayerId?: string | null; viewPlayerId?: string | null; opponentPlayerId?: string | null;
  counts?: { boardMinionCount?: number; handMinionCount?: number; coinSpellCount?: number; bloodCoinSpellCount?: number; corruptedCoinSpellCount?: number } | null;
  inputProof?: Partial<SourceSnapshotProof>;
}
export interface SourceSnapshotValues {
  players: SourceSnapshotPlayer;
  publicCombats: SourceSnapshotCommon & { gameRound?: number; damageTaken?: number; damageDealt?: number; ghost?: boolean };
  coinCaps: SourceSnapshotCommon & { coinCap?: number | null; coinCapEvidence?: string | null; stateQuality?: string; final?: boolean };
  combatResults: Omit<SourceSnapshotCommon, 'source'> & {
    pairingScope?: string | null; outcome?: string | null; healthLost?: number | null; armorLost?: number | null;
    damageApplied?: number | null; attackValue?: number | null; damageCap?: number | null;
    attackerEntityId?: number | null; defenderEntityId?: number | null; lethal?: boolean | null; ghost?: boolean | null; issues?: string[];
    source?: { kind?: string; evidence?: string }; perspective?: { isSpectating?: boolean | null; source?: string | null; watchedPlayerId?: string | null };
    resultBoundaryProven?: boolean;
  };
  outcomes: SourceSnapshotCommon & { rank?: number; placementStatus?: string | null; playState?: string | null;
    terminalEvidence?: string | null; eliminated?: boolean | null; final?: boolean | null; eliminationRound?: number; outcomeEvidence?: string[];
    settlement?: { id?: string; observationRound?: number; players?: { playerId: string | null; rank?: number; previousRank?: number; eliminationRound?: number }[] } | null;
    eliminationEvidence?: { heroEntityId?: number; transitionRound?: number; transitionLine?: number; confirmationRound?: number;
      confirmationLine?: number; healthBefore?: number; healthAfter?: number; transitionTag?: string; confirmationBoundary?: string };
  };
  pairings: SourceSnapshotCommon & { pairingScope?: string | null; ghost?: boolean | null; players?: { playerId: string | null; health?: number | null; playState?: string | null }[] };
  combatOpenings: SourceSnapshotCommon & { localBoardComplete?: boolean | null; friendlyBoardComplete?: boolean | null; opponentBoardComplete?: boolean | null;
    players?: { playerId: string | null; health?: number | null; armor?: number | null; tavernTier?: number | null }[];
    board?: SourceSnapshotEntity[] | null; friendlyBoard?: SourceSnapshotEntity[] | null; opponentBoard?: SourceSnapshotEntity[] | null };
  protections: SourceSnapshotPlayer & { players?: SourceSnapshotPlayer[]; localProtection?: SourceSnapshotPlayer; opponentProtection?: SourceSnapshotPlayer };
  affordability: SourceSnapshotCommon & { canUpgrade?: boolean | null; boardComplete?: boolean | null; handComplete?: boolean | null;
    upgradeCost?: number | null; availableCoins?: number | null; boardMinionCount?: number | null; handMinionCount?: number | null;
    coinSpellCount?: number | null; bloodCoinSpellCount?: number | null; corruptedCoinSpellCount?: number | null;
    tavernTier?: number | null; maximumTavernTier?: number | null; shortfall?: number | null; evidence?: string[]; resourceProof?: SourceSnapshotResourceProof | null };
  activities: SourceSnapshotCommon & { action?: string; evidence?: string; fromValue?: number | null; toValue?: number | null; fromTier?: number | null; toTier?: number | null };
  selections: Omit<SourceSnapshotCommon, 'source'> & { choiceId?: string | number; selectionId?: string | number; category?: string; choiceType?: string;
    countMin?: number | null; countMax?: number | null; candidates?: SourceSnapshotEntity[] | (string | number)[] | string | number | null;
    selected?: SourceSnapshotEntity[] | (string | number)[] | string | number | null;
    source?: SourceSnapshotEntity; origin?: { kind?: string; sourceCardId?: string; sourceEntityId?: number; round?: number; order?: number };
    opportunity?: { buttonEntityId?: number | null; remaining?: number | null; used?: number | null;
      playerId?: string | null; localPlayerId?: string | null; viewPlayerId?: string | null; opponentPlayerId?: string | null } };
  recruitment: SourceSnapshotCommon & { tavernTier?: number | null; boardComplete?: boolean | null;
    board?: SourceSnapshotEntity[] | null; friendlyBoard?: SourceSnapshotEntity[] | null; opponentBoard?: SourceSnapshotEntity[] | null };
  buildObservations: SourceSnapshotCommon & Partial<Record<'build' | 'catalogBuild' | 'catalogHash' | 'catalogStatus' | 'catalogSourceSha256'
    | 'gameBuild' | 'catalogVersionStatus', string | number | null>>;
  boundaries: SourceSnapshotCommon & { gameUuid?: string | null; gameType?: string | null; terminalEvidence?: string | null };
  continuity: SourceSnapshotCommon & { from?: number | null; to?: number | null; lastCompleteSeq?: number | null;
    appliesFromSeq?: number | null; appliesThroughSeq?: number | null; beforeContext?: SourceSnapshotContext; afterContext?: SourceSnapshotContext };
}
export interface SourceSnapshotRecord<K extends keyof SourceSnapshotValues> {
  seq: number; playerId: string | null; phase: 'hero_select' | 'recruit' | 'combat' | 'complete' | null; observedRound: number | null;
  sourceContext: { gameUuid: string; gameType: string; localRole: 'player'; localPlayerId: string | null; perspectiveOwner: string | null; intervalId?: string | number };
  proof: SourceSnapshotProof; value: SourceSnapshotValues[K]; missing: string[];
}
export type SourceSnapshotSections = { [K in Exclude<keyof SourceSnapshotValues, 'players'>]?: SourceSnapshotRecord<K>[] };
export interface SourceSnapshotIssue { sourceId: string; round?: number | null; section?: string; seq?: number | null; reason: string; refs?: string[]; valueDigests?: string[] }
export interface SourceSnapshot {
  version: 1; roomId: string; roomRound: number; gameUuid: string; attemptId: string | null; contextRevision: number; rosterDigest: string;
  sourceWatermarks: Record<string, number>; missing: SourceSnapshotIssue[]; conflicts: SourceSnapshotIssue[]; digest: string;
  sources: { sourceId: string; accountId: string; throughSeq: number; rounds: { round: number; closed: boolean;
    sections: SourceSnapshotSections; players: SourceSnapshotRecord<'players'>[];
    sectionCoverage: Partial<Record<keyof SourceSnapshotValues, { observed: number | null; accepted: number }>>;
    firstSeq?: number; lastSeq?: number; confirmedBy?: SourceSnapshotProof }[] }[];
}
export type SnapshotInput = SourceInputBase<'snapshot', SourceSnapshot>;
/** Only authenticated direct raw measurements may author this union; never a derived fact-pool row. */
export type PhysicalMeasurementInput = { [K in keyof ManualFactValues]: SourceInputBase<'physical-measurement', {
  factKind: K; key: Partial<ManualFactValues[K]['key']>; value?: Partial<ManualFactValues[K]['value']> | null;
}> }[keyof ManualFactValues];
export type SourceInput = PhysicalMeasurementInput | CombatEventInput | CombatClaimInput | BattleReportInput | DamageReportInput | CoinCapInput
  | OpeningObservationInput | PhysicalPositionsInput | PhysicalDeathsInput | SourceOwnershipInput | AcceptedPhysicalInput
  | SettlementAttestationInput | ExecutionAssessmentInput | UpgradeAssessmentInput | EarlyEndInput | ClockInput | ContextInput | SnapshotInput;
export type SourceInputsOwner = { kind: 'conversion' } | { kind: 'admission'; id: string; document: SourceRawRef };
export type SourceLegacyRef = SourceRawRef & { kind: 'legacy_automatic' | 'legacy_unique_formal' };
export type SourceInputsDraft = { scope: FactScope; originals: SourceRawRef[]; inputs: SourceInput[] } & (
  { owner: { kind: 'conversion' }; legacySources: SourceLegacyRef[] }
  | { owner: { kind: 'admission'; id: string; document: SourceRawRef }; legacySources?: never }
);
export interface SourceInputsDocument { kind: 'source_inputs'; payload: SourceInputsDraft & { version: 1 } }
