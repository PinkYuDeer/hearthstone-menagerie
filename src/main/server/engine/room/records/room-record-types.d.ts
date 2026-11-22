import type { ObservationInputs } from './observation-input-types.js';
import type { ObservationRecords, InitializedObservationRecords, ObservationLeafPatch } from './observation-record-types.js';
import type { ReceiptRecords, InitializedReceiptRecords, ReceiptLeafPatch, RAMProjectedObligations } from './receipt-record-types.js';
import type { DecisionRecords, InitializedDecisionRecords, DecisionLeafPatch, DecisionPhase } from './decision-record-types.js';
import type { FactRecords, FactLeafPatch } from './fact-record-types.js';
import type { DeclarationRecords } from './declaration-record-types.js';
import type { FactActor, FactScope, JsonValue } from './fact-record-types.js';

export type AnimalKey = string;
export type PlayerId = string;
export interface PickConfirmation { roundNumber: number; animalKey: AnimalKey; confirmedAt: string }
export interface DrawConfirmation {
  confirmedAt: string; confirmedBy: 'player' | 'judge' | 'automatic'; name?: string;
  automaticReason?: 'no_coins' | 'refresh_limit';
}
export interface RefreshReceipt {
  operationId: string; playerId: PlayerId; fromAnimalKey: AnimalKey; toAnimalKey: AnimalKey;
  createdAt: string; [auditField: string]: unknown;
}
export interface AbilitySelection {
  animalKey: AnimalKey; actorType: 'player' | 'god'; options: AnimalKey[];
  chosenAnimalKey: AnimalKey | null; status: 'drawn' | 'pending' | 'confirmed'; drawnAt: string;
  history: { animalKey: AnimalKey; actorRole: string; actorId: string; at: string }[];
  chosenAt?: string; confirmedAt?: string; confirmedBy?: string;
}
export interface DraftRecords {
  rulesVersion: string; bans: Record<PlayerId, AnimalKey[]>; banConfirmations: Record<PlayerId, boolean>;
  picks: Record<PlayerId, AnimalKey>; pickConfirmations: Record<PlayerId, PickConfirmation>;
  drawStartedAt: string | null; drawConfirmations: Record<PlayerId, DrawConfirmation>;
  refreshes: RefreshReceipt[]; abilitySelections: Record<PlayerId, AbilitySelection>;
  godAnimalKey: AnimalKey | null; godChosenAt: string | null;
}
export interface ArchivedScore {
  playerId: PlayerId; rank: number | null; baseScore: number; skillScore: number; skillDelta: number;
  adjustment: number; penaltyScore: number; finalScore: number; note: string; trace: JsonValue[];
}
export interface ArchivedGodScore extends ArchivedScore {
  kind: 'god'; judgeName: string | null; borrowedAnimalKey: AnimalKey | null; boundPlayerId: PlayerId | null; automatic?: boolean;
}
export interface ArchiveConfirmation { id: string; actor: FactActor; scope: FactScope; operationId?: string }
export interface AccountImpact {
  selfPositive: number; selfNegative: number; receivedPositive: number; receivedNegative: number;
  opponentPositive: number; opponentNegative: number; opponentCount: number; selfPositiveCount: number; opponentNegativeCount: number;
}
export interface DraftRound extends Omit<DraftRoom['current'], 'records'> {
  records: { draft: DraftRecords; declarations: DeclarationRecords; facts: FactRecords; decisions: DecisionRecords; receipts: ReceiptRecords;
    observations: ObservationRecords };
  number?: number; roundNumber?: number; rankings?: PlayerId[]; results?: ArchivedScore[]; godResult?: ArchivedGodScore | null; skillTrace?: JsonValue[];
  confirmedAt?: string; confirmation?: ArchiveConfirmation; observationInputs?: ObservationInputs;
  /** Frozen at settlement: account impacts and animal attribution, `null` where the archive cannot tell. */
  statistics?: { effects: { sourceId: PlayerId; playerId: PlayerId; delta: number }[] | null;
    impacts: Record<PlayerId, AccountImpact | null>; godImpact: AccountImpact | null };
}
export interface RoomSettings {
  orderBasis?: 'round' | 'total'; skunkDamageMode?: 'single'; automaticReferee?: boolean;
  allowedAnimalKeys?: AnimalKey[];
}
export interface RoomTestMode { live?: JsonValue; demo?: boolean; tutorial?: boolean }
export interface RoomTestConfiguration {
  enabled?: boolean; started?: boolean; fullCompanionTest?: boolean; requiredCompanions?: number; identityRound?: number | null;
}
export interface DiscardedAttempt {
  roundNumber?: number; attemptId?: string; archivedAt?: string;
  current?: { records?: Partial<DraftRound['records']>; god?: DraftRoom['current']['god'] };
}
export interface RoomMeta {
  revision?: number; gameNumber?: number | null; phase: DecisionPhase;
  plannedGames?: number; baseScores?: number[]; title?: string; joinCode?: string; createdAt?: string; settings?: RoomSettings; testMode?: RoomTestMode;
  testRoom?: RoomTestConfiguration; discardedAttempts?: DiscardedAttempt[];
  /** Set once by the data conversion when it closed a game that was still in progress. */
  closedIncomplete?: { at: string; reason: string };
}
export interface RoomCreator { name?: string; sessionToken?: string | null }
export interface RosterPlayerSnapshot {
  id: PlayerId; name: string; sessionToken?: string | null; seat?: number | null; lastSeat?: number | null;
  membership?: 'active' | 'left' | 'kicked' | 'retired'; number?: number | null; connected?: boolean; pendingSeatRelease?: boolean;
  autoDepartedAt?: string; lineageIds?: PlayerId[]; inheritedFromPlayerId?: PlayerId | null; joinedAt?: string;
  gameNameDisplay?: { mode: 'website' | 'game'; gameName: string; evidenceFactId: string };
  managed?: boolean; testBot?: boolean; betaPlaceholderName?: string; betaIdentityRound?: number;
}
export type MembershipChangeKind = 'leave' | 'kick' | 'disconnect' | 'rejoin' | 'move_seat' | 'restore_player';
export interface RosterSeatHistory {
  seat?: number; playerId?: PlayerId; name?: string; total?: number; lastRoundScore?: number | null; roundsPlayed?: number;
  departedAt?: string; reason?: MembershipChangeKind; recoveryClearedAt?: string;
  replacedByPlayerId?: PlayerId; replacedAt?: string; inheritedBy?: string;
}
export interface OfflineDeparture {
  playerId: PlayerId; name: string; seat?: number | null; departedAt: string; playerSnapshot: RosterPlayerSnapshot; total: number;
}
export interface RosterMembershipChange { type: MembershipChangeKind; playerId: PlayerId; name: string; at: string }
export interface RosterJudge { id: string; name?: string; joinedAt?: string }
export interface RosterGod { id: string; name?: string | null; automatic?: boolean }
export interface RoomRoster {
  players: RosterPlayerSnapshot[];
  god?: RosterGod | null;
  creator?: RoomCreator; hostName?: string; formerPlayers?: RosterPlayerSnapshot[]; seatHistory?: Record<string, RosterSeatHistory>;
  offlineDepartures?: Record<PlayerId, OfflineDeparture>; lastMembershipChange?: RosterMembershipChange; judges?: RosterJudge[];
}
export interface DraftRoom {
  id: string;
  meta: RoomMeta;
  roster: RoomRoster;
  observationInputs?: ObservationInputs;
  games: DraftRound[];
  current: { records: { draft: DraftRecords; declarations: DeclarationRecords; facts: FactRecords; decisions: InitializedDecisionRecords;
      receipts: InitializedReceiptRecords; observations: InitializedObservationRecords };
    god: { boundPlayerId?: string | null; boundAtGameRound?: number | null;
      alivePlayerIds?: string[]; rankingsAtBinding?: string[]; effectStartRound?: number; bindingSource?: string; judgeName?: string | null; automatic?: boolean };
    obligations?: RAMProjectedObligations;
    animalRefreshOpensAt?: string | null;
    ruleProjection?: any;
    postgameSkipped?: boolean;
    /** Judge/observation residue only; human event inputs live in records.facts. */
    combatCoverageRequirements?: any;
    earlyGameEndConfirmation?: { gameRound: number; evidenceDigest: string;
      scope?: import('./fact-record-types.js').FactScope };
    banOrder?: PlayerId[];
    pickOrder?: PlayerId[];
    lockedPickIds?: PlayerId[];
    draftTurnId?: PlayerId | null;
  };
  [roomField: string]: any;
}

/** Command bodies receive the typed committed record shape. Other command payload classes migrate separately. */
export type DraftCommandCallback<Result = unknown> = (room: DraftRoom, payload: any, context: any) => Result;
export interface DraftMutationResult { removeRoom?: boolean; sessionPatches?: object }
export type DraftLeafPatch = {
  [K in keyof DraftRecords as `current.records.draft.${K}`]?: DraftRecords[K];
};
type PendingCurrentPath = `current.${Exclude<keyof DraftRoom['current'], 'records' | 'god'> & string}`;
export type DeclarationLeafPatch = {
  'current.records.declarations.uses'?: DeclarationRecords['uses'];
  'current.records.declarations.diceRolls'?: DeclarationRecords['diceRolls'];
};
export type DraftRecordPatch = DraftLeafPatch & DeclarationLeafPatch & FactLeafPatch & DecisionLeafPatch & ReceiptLeafPatch & ObservationLeafPatch & Partial<Record<PendingCurrentPath, unknown>>
  & { 'meta.gameNumber'?: RoomMeta['gameNumber']; 'meta.plannedGames'?: RoomMeta['plannedGames']; 'meta.baseScores'?: RoomMeta['baseScores'];
    'meta.title'?: RoomMeta['title']; 'meta.joinCode'?: RoomMeta['joinCode']; 'meta.createdAt'?: RoomMeta['createdAt'];
    'meta.discardedAttempts'?: RoomMeta['discardedAttempts'];
    'meta.settings'?: RoomMeta['settings']; 'meta.testMode'?: RoomMeta['testMode']; 'meta.testRoom'?: RoomMeta['testRoom'];
    'roster.players'?: RoomRoster['players']; 'roster.creator'?: RoomRoster['creator']; 'roster.hostName'?: RoomRoster['hostName'];
    'roster.formerPlayers'?: RoomRoster['formerPlayers']; 'roster.seatHistory'?: RoomRoster['seatHistory'];
    'roster.offlineDepartures'?: RoomRoster['offlineDepartures']; 'roster.lastMembershipChange'?: RoomRoster['lastMembershipChange'];
    'roster.judges'?: RoomRoster['judges']; 'roster.god'?: RoomRoster['god'];
    current?: DraftRoom['current']; games?: DraftRound[] };
export interface DraftCommandResult { patch?: DraftRecordPatch; changed?: boolean }

