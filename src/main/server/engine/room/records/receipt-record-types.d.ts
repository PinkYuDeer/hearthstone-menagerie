import type { FactScope, JsonValue } from './fact-record-types.js';
import type { DeclarationPayload } from './declaration-record-types.js';
import type { ReviewStatus } from './decision-record-types.js';

/** Q stores original events and proofs. Historical absence never implies acknowledgement or completion. */
export type ReceiptIdentity = string | number;
export type ReceiptScope = FactScope;
export type ReceiptActorRole = 'player' | 'judge' | 'system';
export type ObligationKind = 'review' | 'notify' | 'acknowledge' | 'confirmExecution'
  | 'evidence' | 'fact' | 'postgameCheck' | 'decide';
export type ObligationState = 'open' | 'completed' | 'withdrawn' | 'superseded';
export type ObligationReceiptRole = 'judge' | 'system' | 'audience' | 'evidence' | null;
export type ExecutionMode = 'notification' | 'acknowledgement' | 'two_step';
export type ReceiptPhaseEdge = 'pregame->playing' | 'playing->postgame' | 'playing->settlement'
  | 'postgame->settlement' | 'settlement->committed';
export type AuthenticatedReceiptActor =
  | { role: 'judge'; id: string; playerId?: string }
  | { role: 'player'; id: string; playerId: string }
  | { role: 'system'; id: string };

export interface ObligationBinding {
  key: string; digest: string; generation: number; useId: string | null; instanceId: string | null;
  scope: ReceiptScope; audience: ReceiptIdentity[];
}
export type ExecutionRange = {
  kind: 'untilGameEnd'; fromRound: number;
} & ({ state: 'known'; throughRound: number } | { state: 'unknown' | 'conflict'; throughRound: null });
export type FiniteExecutionRange = Extract<ExecutionRange, { state: 'known' }>;
export interface EvidenceReceiptProof { replyId: string; evidenceRevision: number; attachmentRefs: string[] }
export interface ObligationReceiptReference { key: string; digest: string; generation: number; kind: ObligationKind }
/** Transport input has no actor, time, scope or audience; the authenticated transaction adds them. */
export type CommandReceiptInput = ObligationReceiptReference & (
  | { kind: 'evidence'; evidence: EvidenceReceiptProof }
  | { kind: Exclude<ObligationKind, 'evidence'>; evidence?: never }
);
export type DeliveryReceiptInput = ObligationReceiptReference & { kind: 'notify' };
export interface ObligationReceiptBase extends ObligationBinding {
  id: string; at: string; actorId: ReceiptIdentity; actorRole: ReceiptActorRole;
  source?: 'notify_skill' | 'commandDelivery' | 'commandAcknowledgement' | 'commandExecution' | 'evidence';
  sourceDeliveryId?: string; confirmationEventIds?: string[]; executionRange?: FiniteExecutionRange;
}
/** A modern receipt always has the original authenticated identity and exact generation binding. */
export type ObligationReceipt = ObligationReceiptBase & (
  | { kind: 'evidence'; evidence: EvidenceReceiptProof }
  | { kind: Exclude<ObligationKind, 'evidence'>; evidence?: never }
  | { kind: 'review'; actorRole: 'judge'; reason: 'declaredNotUsed'; waiverId: string; evidence?: never }
);
export interface ExecutionConfirmationKey {
  requestId?: string | null; playerId?: ReceiptIdentity; obligationKey?: string; obligationDigest?: string;
  obligationGeneration?: number; instanceId?: string | null;
}
export type AuthenticatedCommandEvent = ObligationBinding & { executionRange?: ExecutionRange } & (
  | { kind: 'notify' | 'acknowledge' }
  | { kind: 'notificationConfirmation'; allPlayersInformed: true }
  | { kind: 'confirmExecution'; playerIds: ReceiptIdentity[] }
  | { kind: 'evidence'; replyId: string }
);
export interface EvidenceBinding {
  requestId: string | null; replyId: string; obligationBindings: ObligationBinding[];
}
export interface AuthenticatedCommandEventResult {
  obligations: RAMProjectedObligations; notificationConfirmations: NotificationConfirmation[];
  executionConfirmations: ExecutionConfirmationEvent[]; evidenceBindings: EvidenceBinding[];
}
export interface NotificationConfirmation extends ObligationBinding {
  id: string; at: string; kind: 'notificationConfirmation'; state?: 'active';
  actor: Exclude<AuthenticatedReceiptActor, { role: 'system' }>;
  source: 'confirm_skill_notification'; allPlayersInformed: true;
}
export interface ExecutionConfirmationBase extends ObligationBinding {
  id: string; at: string; kind: 'executionConfirmation';
  actor: Extract<AuthenticatedReceiptActor, { role: 'judge' }>;
  source: 'complete_skill_collaboration'; playerIds: ReceiptIdentity[]; executionRange?: FiniteExecutionRange;
}
export type ExecutionConfirmation = ExecutionConfirmationBase & (
  | { state: 'active'; retiredAt?: never; retiredBy?: never }
  | { state: 'withdrawn' | 'superseded'; retiredAt: string; retiredBy: string }
);

/** Authenticated early events remain audit only until an original finite range exists. */
export type PendingExecutionConfirmation = Omit<ExecutionConfirmationBase,'executionRange'> & {
  executionRange: Exclude<ExecutionRange,{state:'known'}>;
} & ({state:'active';retiredAt?:never;retiredBy?:never}
  | {state:'withdrawn'|'superseded';retiredAt:string;retiredBy:string});
export type ExecutionConfirmationEvent = ExecutionConfirmation | PendingExecutionConfirmation;

/** Metadata actually returned by the attachment resolver; upload storage's createdAt is not copied into a reply. */
export type AttachmentUploader =
  | { name: string; role: 'judge'; playerId: null }
  | { name: string; role: 'player'; playerId: string };
export interface ReceiptAttachment {
  id: string; name: string; url: string; mimeType: string; size: number; requestId: string;
  uploadedBy: AttachmentUploader;
}
export interface DeclarationReply {
  id: string; actorId: string; playerId: string | null; name: string; role: 'player' | 'judge'; note: string;
  attachments: ReceiptAttachment[]; evidenceForIds: string[]; evidenceRevision: number; createdAt: string;
  obligationBindings: ObligationBinding[];
}
/** Original older replies may lack transport identity and bindings. They cannot satisfy a modern receipt contract. */
export interface HistoricalDeclarationReply {
  id: string; actorId?: string; playerId?: string | null; name?: string; role?: string; note?: string;
  attachments?: (Partial<ReceiptAttachment> | string)[]; evidenceForIds?: ReceiptIdentity[]; evidenceRevision?: number; createdAt?: string;
  obligationBindings?: ObligationBinding[];
}
export interface HistoricalReceiptActor { name?: string; role?: string; playerId?: string | null; id?: string }
export interface HistoricalEventBinding {
  id?: string; scope?: ReceiptScope; key?: string; digest?: string; generation?: number;
  evidenceRevision?: number; obligationBindings?: ObligationBinding[];
}
export interface HistoricalAcknowledgement extends HistoricalEventBinding {
  playerId: ReceiptIdentity; acknowledgedAt: string; automatic?: boolean; reason?: string;
}
export interface HistoricalCompletion extends HistoricalEventBinding {
  playerId: ReceiptIdentity; completedAt: string; completedBy?: HistoricalReceiptActor;
  automatic?: boolean; reason?: string;
}
export interface HistoricalNotificationConfirmation extends HistoricalEventBinding {
  confirmedAt: string; confirmedBy?: HistoricalReceiptActor; missingPlayerIds?: ReceiptIdentity[];
}
/** Original event snapshots only, never synthesized from collaboration aggregate arrays. */
export interface HistoricalCollaborationEvent extends HistoricalEventBinding {
  kind?: string; type?: string; at?: string; createdAt?: string; playerId?: ReceiptIdentity;
  actor?: HistoricalReceiptActor; automatic?: boolean; reason?: string;
}
export interface HistoricalCollaboration {
  acknowledgements?: HistoricalAcknowledgement[]; completions?: HistoricalCompletion[];
  events?: HistoricalCollaborationEvent[]; judgeNotificationConfirmation?: HistoricalNotificationConfirmation;
}
export interface DeclarationReceipt {
  id: string; operationId?: string; replies?: (DeclarationReply | HistoricalDeclarationReply)[];
  acknowledgedAt?: string; obligationBindings?: ObligationBinding[]; collaboration?: HistoricalCollaboration;
}

export interface FingerprintedFactOperation { id: string; actorKey: string; digest: string; factId: string; actor?: never }
/** pendingArmor really records an actor, not an actorKey/digest. Missing hashes must not be manufactured. */
export interface PendingArmorOperation {
  id: string; actor: { role: 'player'; name: string; playerId: string }; factId: string;
  actorKey?: never; digest?: never;
}
export type RuleFactOperation = FingerprintedFactOperation | PendingArmorOperation;
export type SettlementFactOperation = FingerprintedFactOperation;

export interface ObligationWindow { from: number; until: number; rounds: number[] | null; boundaries: string[] | null }
export interface ExecutionSource {
  instanceId?: string; animalKey?: string; origin?: 'native' | 'copy' | 'symbiosis';
  ownerId?: ReceiptIdentity; subjectId?: ReceiptIdentity | null; useId?: string | null;
  grantUseId?: string | null; legacyRequestId?: string | null;
}
export interface InstructionLayer { key: string; nonScoreReward: number; selfReflection: boolean; source: ExecutionSource }
export interface ExecutionInstruction {
  playerId: ReceiptIdentity; rule: string; gameRound: number; layers: InstructionLayer[];
}
export interface NotificationInstruction {
  playerId: ReceiptIdentity; rule: string; fromRound: number; throughRound: number | null; layers: InstructionLayer[];
}
export interface ExecutionGodBinding {
  boundPlayerId: string; bindingSource?: string | null; boundAtGameRound?: number | null;
}
export interface ExecutionContent {
  originalRecipient: ReceiptIdentity; instructions: (ExecutionInstruction | NotificationInstruction)[];
  evidenceRevision: number; requireEvidence: boolean; mode: ExecutionMode; mechanical: boolean;
  godBinding?: ExecutionGodBinding; executionRange?: ExecutionRange; playerId?: ReceiptIdentity;
}
/** Inputs to the actual execution-obligation constructor; distinct from durable Q. */
export interface ExecutionDeclarationInput {
  useId: string; instanceId: string; evidenceRevision?: number; requireEvidence?: boolean; mechanical?: boolean;
  godBinding?: ExecutionGodBinding; notificationConfirmations?: NotificationConfirmation[]; judgeIds?: string[];
}
export interface ExecutionEffectSource extends ExecutionSource { instanceId: string }
export interface ExecutionEffect {
  kind: string; source: ExecutionEffectSource; recipient: ReceiptIdentity; originalRecipient?: ReceiptIdentity;
  rule: string; round: number; key: string; immune?: boolean; reflected?: boolean; originalRule?: string;
  window?: {fromRound:number;throughRound:number|null}; windowClosed?: boolean; executionRange?: ExecutionRange;
  notificationWindow?: {fromRound:number;throughRound:number|null}; reflectionLayers?: InstructionLayer[];
}
export interface ExecutionActivation {
  instance: {instanceId:string;owner:ReceiptIdentity;origin:'native'|'copy'|'symbiosis';
    definition:{execution?:import('../../rules/declaration-types.js').AnimalExecution;uses:readonly string[]}};
  use?: {useId:string;status:ReviewStatus}; source?: ExecutionSource; window: ObligationWindow;
}
export type ExecutionFactResult<Value> = {state:'known';value:Value;refs:JsonValue[]}
  | {state:'unknown'|'conflict';value:null;refs:JsonValue[]};
export interface ExecutionFacts {
  get(kind:'game.clock'): ExecutionFactResult<{gameRound:number;phase:string}>;
  get(kind:'execution.confirmed',key:{requestId:string;obligationKey:string;obligationDigest:string;
    playerId:ReceiptIdentity}): ExecutionFactResult<{confirmed:boolean}>;
}
export interface ExecutionContext {facts:ExecutionFacts;scope:ReceiptScope}
export interface ExecutionGroup {
  key:string;owner:ExecutionActivation;originalRecipient:ReceiptIdentity;forecast:boolean;effects:ExecutionEffect[];
}
export interface ExecutionDerivationInput {
  effects:ExecutionEffect[];announcements?:ExecutionEffect[];activations:ExecutionActivation[];
  contextFor:(owner:ExecutionActivation)=>ExecutionContext;
  constraints:readonly import('../../rules/declaration-types.js').ConstraintDefinition[];
  executionInputs?:ExecutionDeclarationInput[];recorded?:RAMProjectedObligations;
}
export interface ObligationFactQuery {
  kind: string; op: 'get' | 'events' | 'coverage'; key: { [coordinate: string]: JsonValue }; window?: ObligationWindow;
}
export interface FactNeedContent { query: ObligationFactQuery; state: 'unknown' | 'conflict'; reason: string }
export interface DeclarationPreparationContent {
  purpose: 'declaration'; instanceId: string; ownerId: ReceiptIdentity; animalKey: string;
  origin: 'native' | 'copy' | 'symbiosis'; stage: 'pre' | 'post'; kind: 'use' | 'copy'; charges: number; enforced: boolean;
  uses: { useId: string; status: ReviewStatus }[];
}
export interface RecordReviewContent {
  kind: 'recordReview'; authority: 'human'; collection: 'combatReports' | 'battleReports' | 'damageReports' | 'settlementFacts';
  recordId: string; useId: string | null; playerId: ReceiptIdentity | null; metric: string | null;
  gameRound: number | null; version?: number; blocks?: ReceiptPhaseEdge[];
}
export interface DeclarationReviewContent {
  animalKey: string; payload: DeclarationPayload; revision: number; stages: ('pre' | 'during' | 'post')[];
}
export interface CombatReviewEvent {
  id?: string; killerId: ReceiptIdentity; victimId: ReceiptIdentity; gameRound: number;
  lethal?: boolean; damage?: number; alivePlayerIds?: ReceiptIdentity[];
}
export interface OutcomeSnapshot<Value> { state: 'known' | 'unknown' | 'conflict'; value: Value | null }
export interface AnimalReviewContent {
  animalKey: string; subjectId: ReceiptIdentity | null; window: ObligationWindow;
  terminal: number | null; death?: number | null; subjectDeath?: number | null; targetId?: ReceiptIdentity;
  first?: OutcomeSnapshot<CombatReviewEvent>;
  review: { triggerEvents: CombatReviewEvent[]; pending: { victimId?: ReceiptIdentity; killerId?: ReceiptIdentity;
    beforeRound?: number | null }; ineffectiveKey?: string | null };
  observations?: OutcomeSnapshot<CombatReviewEvent>[];
}
export interface AnimalArmorContent { animalKey: string; subjectId: ReceiptIdentity | null; terminal: number | null; rank: number }
export interface PlacementDecisionContent {
  animalKey: string; subjectId: ReceiptIdentity | null; placements: { playerId: ReceiptIdentity; rank: number | null }[];
}
export interface AnnouncementDecisionContent { gameRound: number; boundary: 'game_start' | 'before_combat_3s'; reason: string }
export type ObligationContent = ExecutionContent | FactNeedContent | DeclarationPreparationContent | RecordReviewContent
  | DeclarationReviewContent | AnimalReviewContent | AnimalArmorContent | PlacementDecisionContent | AnnouncementDecisionContent;

/** Historical polymorphic conclusions are signed snapshots, not accepted command payloads or execution evidence. */
export type HistoricalSignedValue = null | boolean | number | string | readonly HistoricalSignedValue[] | HistoricalSignedObject;
export interface HistoricalSignedObject { readonly [originalField: string]: HistoricalSignedValue }
export interface ObligationDefinitionEnvelope {
  key: string; useId: string | null; instanceId: string | null; kind: ObligationKind; slot: string;
  audience: ReceiptIdentity[]; blocks: string[]; visibility: ReceiptIdentity[];
  receiptRole: ObligationReceiptRole; digest: string;
}
/** Real kernel definitions must use one of the finite content variants before allocation writes their snapshot. */
export interface ObligationDefinition extends ObligationDefinitionEnvelope {
  content: ObligationContent; resolved: boolean; resolution: HistoricalSignedObject | null;
}
/** Original signed historical content/resolution is preserved byte-for-byte in meaning, never rehashed or promoted to a receipt. */
export interface SavedObligationDefinition extends ObligationDefinitionEnvelope {
  content: ObligationContent | HistoricalSignedObject;
  resolved: boolean; resolution: HistoricalSignedObject | null;
}
/** Constructor input for current finite content; historical replay does not use this contract. */
export type DefinitionInput<Content = ObligationContent> = Pick<ObligationDefinitionEnvelope, 'kind' | 'audience'> & {
  useId?: string | null; instanceId?: string | null; slot?: string; content: Content; blocks?: string[];
  visibility?: ReceiptIdentity[]; receiptRole?: ObligationReceiptRole; resolved?: boolean;
  resolution?: HistoricalSignedObject | null;
};
export type ReplayedObligationDefinition = SavedObligationDefinition & { resolved: false; resolution: null };
export interface DefinedObligationEvent {
  id: string; kind: 'defined'; at: string; scope: ReceiptScope; generation: number; definition: SavedObligationDefinition;
}
export interface RetiredObligationEvent { id: string; kind: 'retired'; at: string; generation: number; digest: string }
export type DurableObligationHistoryEvent = DefinedObligationEvent | RetiredObligationEvent;
/** The complete persisted obligation shape. State, content and current resolution belong to RAM, not this record. */
export interface DurableObligationRecord { generation: number; receipts: ObligationReceipt[]; history: DurableObligationHistoryEvent[] }
export type DurableObligationRecords = Record<string, DurableObligationRecord>;

/** RAM reconciliation owns this shape independently. It is never a subtype of DurableObligationRecord. */
export interface RAMObligationRetirement extends ObligationDefinitionEnvelope {
  content: ObligationContent | HistoricalSignedObject; resolved: boolean; resolution: HistoricalSignedObject | null;
  generation: number; state: 'withdrawn' | 'superseded'; previousState: ObligationState; receipts: ObligationReceipt[];
}
export interface RAMProjectedObligation extends ObligationDefinitionEnvelope {
  content: ObligationContent | HistoricalSignedObject; resolved: boolean; resolution: HistoricalSignedObject | null;
  generation: number; state: ObligationState; receipts: ObligationReceipt[]; history: RAMObligationRetirement[];
}
export type RAMProjectedObligations = Record<string, RAMProjectedObligation>;

/** Projection options are detached from durable Q and never create receipt timestamps. */
export interface CollaborationProjectionOptions {
  at?: string; prompt?: string; executionConfirmations?: ExecutionConfirmationEvent[]; roomScope?: ReceiptScope;
  judgeIds?: string[]; receiptWindow?: {kind:string;firstRound:number;lastRound:number;gameRound:number|null;
    state:'closed'|'unknown'|'upcoming'|'expired'|'active';receiptRequired:boolean;blocksProgress:boolean};
}
/** Each optional leaf reflects actual missing historical input; readers must never create missing receipts. */
export interface ReceiptRecords {
  declarationReceipts?: DeclarationReceipt[];
  ruleFactOperations?: RuleFactOperation[];
  settlementFactOperations?: SettlementFactOperation[];
  notificationConfirmations?: NotificationConfirmation[];
  executionConfirmations?: ExecutionConfirmationEvent[];
  obligations?: DurableObligationRecords;
}
/** New games only. No restore/conversion function may silently apply this initializer to saved records. */
export type InitializedReceiptRecords = Required<ReceiptRecords>;
export type ReceiptLeafPatch = { [K in keyof ReceiptRecords as `current.records.receipts.${K}`]?: ReceiptRecords[K] };
