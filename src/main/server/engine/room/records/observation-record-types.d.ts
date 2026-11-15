import type { FactScope } from './fact-record-types.js';
import type {
  ObservationSourceKind, ObservationSourceRef,
} from '../../../ingest/integration/observation-repository-types.js';

/** O holds references and original admission coordinates. Source bodies remain in the private repository. */
export type ObservationScope = FactScope;
export type ObservationReference<Kind extends ObservationSourceKind = ObservationSourceKind> =
  ObservationSourceRef & { kind: Kind };
export type SourceWatermarks = Record<string, number>;
export type SourceDigests = Record<string, string>;
export interface ObservationAttempt { id?: string; startedAt?: string }
export interface ObservationRoomEvent {
  cursor: number; roomRev: number; contextRevision: number; eventId: string; sealId: string;
}
export interface ObservationSourceDescriptor {
  sourceId: string; accountId: string; throughSeq: number; digest: string; refs: string[];
}
export interface ObservationClockRef {
  sourceId: string; seq: number; eventId: string; intervalId: string | number | null;
}
/** Older bindings may omit witnesses; missing witnesses never become a current sealed clock proof. */
export interface HistoricalObservationClockBinding {
  roomRound: number; gameUuid: string; snapshotDigest?: string; refs?: ObservationClockRef[];
}
export interface ObservationClockBinding extends HistoricalObservationClockBinding {
  snapshotDigest: string; refs: ObservationClockRef[];
}
export type CoinCapAdmissionScope = [roomId: string, roomRound: number, attemptId: string | null, gameUuid: string | null];
export interface CoinCapAdmissionWatermark { scope: CoinCapAdmissionScope; snapshotDigest: string }

/** Values are retained only when the corresponding original admission recorded them. */
export interface ObservationWatermarks {
  digest?: string; contextRevision?: number; sourceWatermarks?: SourceWatermarks; sourceDigests?: SourceDigests;
  snapshot?: ObservationReference<'sealed_snapshot'> | null; sourceDescriptors?: ObservationSourceDescriptor[];
  roomEvent?: ObservationRoomEvent; gameClockBinding?: HistoricalObservationClockBinding; gameClockRevision?: number;
  coinCap?: CoinCapAdmissionWatermark;
}
export interface SealedObservationPlayer {
  id: string; seat: number; name: string | null; accountId: string | null; fullBattleTag?: string;
}
export interface SealedSnapshotAdmission {
  document: ObservationReference<'sealed_snapshot'>;
  players: SealedObservationPlayer[];
  coinCapUpdates?: { playerId: string; reportId: string }[];
  id: string; at: string; kind: string; digest: string; contextRevision: number;
  sourceWatermarks: SourceWatermarks; sourceDigests: SourceDigests;
}
export type DirectCompanionType = 'rank' | 'set_elimination_round' | 'record_combat'
  | 'record_skill_battle' | 'report_skunk_damage';
export interface DirectCompanionAdmission {
  document: ObservationReference<'direct_companion'>;
  id: string; at: string; kind: 'companion_observation'; type: DirectCompanionType; source: 'companion';
}
export type ObservationAdmission = SealedSnapshotAdmission | DirectCompanionAdmission;

/** Each legacy field is externalized independently; a legacy body never qualifies as a new seal or receipt. */
export type LegacyAutomaticField = 'combatEvents' | 'combatReports' | 'battleReports' | 'damageReports'
  | 'achievementReports' | 'ingestSettlementLedger' | 'ingestCombatLedger' | 'ingestLionLedger'
  | 'ingestHawkLedger' | 'ingestCoinCapLedger' | 'ingestOpeningRegistrations' | 'earlyGameEndObservations'
  | 'formalExecutionEvidence' | 'formalExecutionPenalties' | 'ingestRuleObservations' | 'ingestSettlementReviews';
export type LegacyUniqueFormalField = 'enabled' | 'version' | 'roomRound' | 'gameUuid' | 'ingest'
  | 'gameClock' | 'gameClockBinding' | 'gameClockRevision' | 'gameNames' | 'leaderboards' | 'actualBattles'
  | 'battles' | 'rosterStatus' | 'coinCaps' | 'gameOver' | 'healthRounds' | 'heroRounds' | 'roundStartPlaces'
  | 'reviewCount' | 'reviews' | 'registrations' | 'upgradeAssessments' | 'executionPenalties' | 'requirements'
  | 'killObservedAt';

/** Historical missing leaves remain missing. No read-time creation, inferred authority or synthesized audit events. */
export interface ObservationRecords {
  scope?: ObservationScope | null; sources?: ObservationSourceRef[]; admissions?: ObservationAdmission[];
  watermarks?: ObservationWatermarks; attempt?: ObservationAttempt | null;
}
export type InitializedObservationRecords = Required<ObservationRecords>;
export type ObservationLeafPatch = {
  [Key in keyof ObservationRecords as `current.records.observations.${Key}`]?: ObservationRecords[Key];
};
