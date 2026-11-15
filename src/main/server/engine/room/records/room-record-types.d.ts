import type { ReceiptRecords, InitializedReceiptRecords, ReceiptLeafPatch, RAMProjectedObligations } from './receipt-record-types.js';
import type { DecisionRecords, InitializedDecisionRecords, DecisionLeafPatch } from './decision-record-types.js';
import type { FactRecords, FactLeafPatch } from './fact-record-types.js';
import type { DeclarationRecords } from './declaration-record-types.js';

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
/** Other record classes are migrated in their own commits. */
export interface DraftRound extends Omit<DraftRoom['current'], 'records'> {
  records: { draft: DraftRecords; declarations: DeclarationRecords; facts: FactRecords; decisions: DecisionRecords; receipts: ReceiptRecords };
  number?: number; roundNumber?: number; rankings?: PlayerId[]; results?: any[]; godResult?: any; skillTrace?: any[];
  confirmedAt?: string; confirmation?: any;
}
export interface DraftRoom {
  rounds: DraftRound[];
  current: { records: { draft: DraftRecords; declarations: DeclarationRecords; facts: FactRecords; decisions: InitializedDecisionRecords;
      receipts: InitializedReceiptRecords };
    god: { boundPlayerId?: string | null; boundAtGameRound?: number | null;
      alivePlayerIds?: string[]; rankingsAtBinding?: string[]; effectStartRound?: number; bindingSource?: string; judgeName?: string | null; automatic?: boolean };
    obligations?: RAMProjectedObligations;
    animalRefreshOpensAt?: any;
    ruleProjection?: any;
    postgameSkipped?: any;
    companionAttemptId?: any;
    companionAttemptStartedAt?: any;
    /** Judge/observation residue only; human event inputs live in records.facts. */
    combatEvents?: any;
    combatReports?: any;
    battleReports?: any;
    damageReports?: any;
    achievementReports?: any;
    combatCoverageRequirements?: any;
    earlyGameEndConfirmation?: { gameRound: number; evidenceDigest: string;
      scope?: import('./fact-record-types.js').FactScope };
    earlyGameEndObservations?: any;
    ingestRuleObservations?: any;
    ingestFactPool?: any;
    ingestEvidence?: any;
    ingestCoinCapLedger?: any;
    formalExecutionEvidence?: any;
    ingestSettlementReviews?: any;
    formalExecutionPenalties?: any;
    ingestSettlementLedger?: any;
    banOrder?: any;
    pickOrder?: any;
    lockedPickIds?: any;
    draftTurnId?: any;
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
type PendingRootPath = 'title' | 'joinCode' | 'judgeName' | 'judgeSessionToken' | 'plannedRounds' | 'baseScores'
  | 'orderBasis' | 'roundNumber' | 'createdAt' | 'settings' | 'players' | 'formerPlayers' | 'judges' | 'god'
  | 'seatHistory' | 'offlineDepartures' | 'lastMembershipChange' | 'lastJudgeChange' | 'hostPlayerName' | 'betaTest'
  | 'betaGameAttempts' | 'formalCompanion';
export type DeclarationLeafPatch = {
  'current.records.declarations.uses'?: DeclarationRecords['uses'];
  'current.records.declarations.diceRolls'?: DeclarationRecords['diceRolls'];
};
export type DraftRecordPatch = DraftLeafPatch & DeclarationLeafPatch & FactLeafPatch & DecisionLeafPatch & ReceiptLeafPatch & Partial<Record<PendingCurrentPath | PendingRootPath, unknown>>
  & { current?: DraftRoom['current']; rounds?: DraftRound[] };
export interface DraftCommandResult { patch?: DraftRecordPatch; changed?: boolean }

