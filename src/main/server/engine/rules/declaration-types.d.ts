/** Declaration data only; runtime validators retain value ranges and cross-field rules.
 * Callable leaves intentionally do not type activation, room, context or return values.
 */
export type RuleCallback = Function;
export type DataValue = null | boolean | number | string | DataObject | readonly DataValue[];
export type DataObject = { [key: string]: DataValue };
export type Visibility = 'public' | 'judge' | 'owner_private';
export type AnimalStatus = 'draft' | 'testing' | 'released' | 'retired';
export type DeclarationStage = 'pre' | 'during' | 'post';
export type RegistrationActor = 'owner' | 'judge' | 'audience';
export type RegistrationPhase = 'pregame' | 'playing' | 'postgame' | 'settlement';
export type RegistrationKind = 'declaration' | 'execution' | 'battle-record' | 'fact-record' | 'review' | 'settlement';
export type SchemaType = 'null' | 'boolean' | 'object' | 'array' | 'number' | 'integer' | 'string';
export interface Schema {
  type?: SchemaType | readonly SchemaType[];
  required?: readonly string[];
  properties?: Record<string, Schema>;
  additionalProperties?: boolean | Schema;
  enum?: readonly DataValue[];
  minimum?: number;
  maximum?: number;
  items?: Schema;
  title?: string;
  description?: string;
  placeholder?: string;
  minItems?: number;
  maxItems?: number;
  uniqueItems?: boolean;
  minLength?: number;
  maxLength?: number;
  /** Page labels for `enum` values, keyed by the value's string form. */
  optionLabels?: Record<string, string>;
}
export interface Interactions {
  targeting: 'bearBlocks' | 'notDirected';
  immunity: 'perRecipient' | 'none';
  reflection: 'flipScore' | 'constraint' | 'none';
  armor: 'perRecipient' | 'none';
  copy: 'allowed' | 'forbidden';
  symbiosis: 'window' | 'forbidden';
}
export interface AnimalPhoto {
  id: number;
  src: string;
  source: string;
  author: string;
  license: string;
  licenseUrl: string;
  position: string;
}
export interface AnimalCatalog {
  id: number;
  name: string;
  emoji?: string;
  title: string;
  status: string;
  skill: string;
  effect: string;
  brief: string;
  when: string;
  rules: string;
  note: string;
  position: string;
  interactions: readonly string[];
  changedVersion: string;
  photo: AnimalPhoto;
}
export interface DeclarationTargets {
  count?: number;
  allowSelf?: boolean;
  directed?: boolean;
  deferred?: boolean;
  field?: string;
  onBoundSelf?: 'ineffective' | 'omitSelf';
  visibility?: Visibility;
}
export interface AnimalDeclaration {
  stages?: readonly DeclarationStage[];
  charges?: number;
  acceptance?: 'auto' | 'judge' | 'selfRegistered';
  targets?: DeclarationTargets;
  crossGame?: { noRepeatTarget: boolean };
  schema?: Schema;
  validate?: RuleCallback;
  available?: RuleCallback;
  /** Reject when this holder cannot declare now, before inspecting answers to the form. */
  requireOpportunity?: RuleCallback;
}
export interface Registration {
  id: string;
  kind: RegistrationKind;
  actors: readonly RegistrationActor[];
  phases: readonly RegistrationPhase[];
  command: string;
  factKind?: string;
  /** Prepare a human observation at this registration's fact coordinates. */
  observe?: RuleCallback;
  /** History kind for a judge ruling or confirmation of a declaration target. */
  decisionAudit?: string;
  targetConfirmationAudit?: string;
  reviewCategory?: string;
  damageAction?: 'report' | 'resolve' | 'revise';
  demoCompanionAction?: boolean;
  obligationSlot?: string;
  metric?: string;
  schema?: Schema;
  when?: { activationFromAfter?: number; subjectRank?: number };
  validate?: RuleCallback;
  authorize?: RuleCallback;
  /** Which participant coordinates exist for this input; its authority still belongs to authorize. */
  participants?: RuleCallback;
  /** A form may narrow the declared input schema to the choices available in this game. */
  form?: RuleCallback;
  basis?: RuleCallback;
  visibility?: Visibility;
}
export interface ConstraintCompliance { fact: string; check: RuleCallback; query?: RuleCallback }
export interface ConstraintException { fact: string; check: RuleCallback }
export interface ConstraintDefinition {
  rule: string;
  exempt?: boolean;
  supersedes?: readonly string[];
  onReflect: { inverse: string; redirect?: never } | { redirect: 'source'; inverse?: never };
  compliance: ConstraintCompliance;
  exceptions: readonly ConstraintException[];
  penalty: { requirement: string; delta: number };
  notice: string;
  params: Record<string, number>;
}
export interface PlacementHook { slot: 'placement'; apply: RuleCallback }
export interface InterceptionHook {
  slot: 'immunity' | 'reflection' | 'armor';
  target: RuleCallback;
  apply: RuleCallback;
}
export interface FinalizationHook { slot: 'share'; apply: RuleCallback }
export interface ExecutionNotice {
  targets: 'global' | 'actual' | 'directed' | 'aggregate';
  resolutionKind?: string;
  omitWhenClosed?: boolean;
  omitWithoutTargets?: boolean;
  firstRound?: number;
  preview?: RuleCallback;
  receipt?: { kind: string; leadRounds: number };
}
export interface AnimalExecution {
  mode?: 'notification' | 'acknowledgement' | 'two_step';
  audience?: 'affected';
  rules?: readonly string[];
  notice?: ExecutionNotice;
  applicantAcknowledges?: boolean;
  acknowledgementBlocksProgress?: boolean;
  pregameAcknowledgement?: boolean;
  obligations?: RuleCallback;
}
export interface AnimalRecords {
  archiveEffectInput?: (room: { current: import('#server/engine/room/records/room-record-types.js').DraftRound },
    request: { id: string }) => { targetId?: string | null; summary?: string };
  payloadInput?: RuleCallback;
  decisionPayload?: RuleCallback;
  decisions?: RuleCallback;
  resolutions?: RuleCallback;
  instanceResolutions?: RuleCallback;
  locks?: RuleCallback;
  preparation?: RuleCallback;
  requiredTimings?: RuleCallback;
  godEffectState?: RuleCallback;
  effectRound?: RuleCallback;
  prepareEffect?: RuleCallback;
  finishEffect?: RuleCallback;
  finishedGameRound?: RuleCallback;
  evaluateBoard?: RuleCallback;
  binding?: RuleCallback;
  armorOwner?: RuleCallback;
  renSurvivorIds?: RuleCallback;
  skillState?: RuleCallback;
  eliminationRound?: RuleCallback;
  isArmorSkill?: RuleCallback;
  reviewInputs?: RuleCallback;
  executionState?: RuleCallback;
  pendingState?: (need: { query: { kind: string } }) => 'target' | 'armor' | null;
  registrationInput?: RuleCallback;
  reviewProof?: RuleCallback;
  recordFields?: RuleCallback;
  proofMetadata?: RuleCallback;
  signaturePath?: RuleCallback;
}
export interface AnimalPresentation {
  catalogKey: string;
  formKey: string | null;
  inactiveNoticeKeys?: readonly string[];
  texts: Record<string, string | RuleCallback>;
}
export interface AnimalDemo {
  opening?: DataObject | readonly DataValue[];
  declarations?: RuleCallback;
  plans?: RuleCallback;
  lesson?: DataObject | readonly DataValue[] | RuleCallback;
}
export interface AchievementDefinition { id: string; title: string; description: string; order: number }
export interface AnimalAchievements {
  definitions: readonly AchievementDefinition[];
  roundOrder?: number;
  perRound?: RuleCallback;
  forUse?: RuleCallback;
}
export interface AnimalDefinitionBase {
  key: string;
  status: AnimalStatus;
  catalog?: AnimalCatalog;
  uses: readonly string[];
  params: DataObject;
  paramsSchema: Schema;
  interactions: Interactions;
  present: AnimalPresentation;
  draft?: { firstGameDrawable?: boolean; godCanSharePick?: boolean };
  copyProvider?: true;
  selection?: { count: number; excludeSelf: boolean; ignoreBans: boolean };
  activation?: { kind: 'passive' };
  suppression?: {
    rule?: string;
    announce?: 'declaration';
    observations?: readonly { kind: string; subjectField: string }[];
  };
  constraints?: readonly ConstraintDefinition[];
  registrations?: readonly Registration[];
  declare?: AnimalDeclaration;
  window?: RuleCallback;
  resolve?: RuleCallback;
  emit?: RuleCallback;
  placement?: PlacementHook;
  intercept?: InterceptionHook;
  finalize?: FinalizationHook;
  grants?: RuleCallback;
  execution?: AnimalExecution;
  random?: { dice: number; minimum?: number; maximum?: number };
  coverageRequests?: RuleCallback;
  records?: AnimalRecords;
  demo?: AnimalDemo;
  achievements?: AnimalAchievements;
}
/** Preset-required facets are structural; facet compatibility remains runtime-validated. */
export type AnimalDefinition = AnimalDefinitionBase & (
  | { archetype: 'auraInterceptor'; intercept: InterceptionHook }
  | { archetype: 'passiveTrigger'; emit: RuleCallback }
  | { archetype: 'passivePlacement'; placement: PlacementHook }
  | { archetype: 'declaredScore'; declare: AnimalDeclaration; emit: RuleCallback }
  | { archetype: 'declaredDeferredTarget'; declare: AnimalDeclaration; resolve: RuleCallback; emit: RuleCallback }
  | { archetype: 'timedCommand'; declare: AnimalDeclaration; resolve: RuleCallback; emit: RuleCallback; execution: AnimalExecution }
  | { archetype: 'entryConstraint'; emit: RuleCallback; execution: AnimalExecution }
  | { archetype: 'postgameAction'; declare: AnimalDeclaration; emit: RuleCallback }
  | { archetype: 'meta'; declare: AnimalDeclaration; grants: RuleCallback }
  | { archetype: 'declaredInterceptor'; declare: AnimalDeclaration; intercept: InterceptionHook }
  | { archetype: 'finalizer'; declare: AnimalDeclaration; emit: RuleCallback; finalize: FinalizationHook }
);
export type AnimalArchetype = AnimalDefinition['archetype'];
/** Fact value descriptions are intentionally extensible, not a schema-type enum. */
export type FactShapeValue = string | FactShape | readonly FactShapeValue[];
export interface FactShape { [key: string]: FactShapeValue }
export type FactScope = 'turn' | 'turnPlayer' | 'player' | 'game' | 'event';
export type FactLifecycle = 'game' | 'round';
export type FactBoundary = 'gameStart' | 'elimination' | 'gameEnd' | 'effectWindow'
  | 'recruitStart' | 'recruit' | 'combatStart' | 'combatResult';
export interface ManualFactSource { formKey: string; authority?: string; sites?: readonly string[] }
/** The sealed snapshot lists (storage's SNAPSHOT_SECTIONS) the fact reads. */
export type IngestFactSource = { sections: readonly string[]; sites?: readonly string[] };
export type FactSources = { manual: ManualFactSource; ingest?: IngestFactSource }
  | { manual?: ManualFactSource; ingest: IngestFactSource };
export type ManualFieldType = 'player' | 'playerRecord' | 'integer' | 'number'
  | 'boolean' | 'enum' | 'text' | 'object' | 'array';
export interface ManualFieldOptions {
  optional?: boolean;
  nullable?: boolean;
  min?: number;
  max?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  unique?: boolean;
  unordered?: boolean;
  items?: ManualField;
  fields?: Record<string, ManualField>;
  options?: readonly DataValue[];
  optionLabels?: Record<string, string>;
}
export interface ManualField extends ManualFieldOptions { type: ManualFieldType; label: string }
export interface ManualInputOptions {
  title: string;
  key?: Record<string, ManualField>;
  value: Record<string, ManualField>;
  check?: RuleCallback;
  queryFields?: readonly string[];
  project?: RuleCallback;
}
export interface ManualInputDefinition {
  title: string;
  fields: { key: Record<string, ManualField>; value: Record<string, ManualField> };
  queryFields: readonly string[];
  validateKey: RuleCallback;
  validate: RuleCallback;
  project: RuleCallback;
}
export interface AutomaticFactDefinition {
  extract: RuleCallback;
  merge?: RuleCallback;
  latestPerSource?: boolean;
}
export interface FactReceipt { form: { reportType: string; fields: readonly string[] } }
export interface FactDefinitionBase {
  kind: string;
  scope: FactScope;
  shape: FactShape;
  boundary: FactBoundary;
  coverage: string | null;
  lifecycle?: FactLifecycle;
  visibility: Visibility;
  merge: 'humanOverAuto';
  sources: FactSources;
  read: RuleCallback;
  keys: RuleCallback;
  readCoverage?: RuleCallback;
  sourceModule?: string;
  derived?: boolean;
  inputKinds?: readonly string[];
  receipt?: FactReceipt;
  manual?: ManualInputDefinition;
  automatic?: AutomaticFactDefinition;
}
/** Automatic extraction requires the human override adapter owned by the same fact. */
export type FactDefinition = FactDefinitionBase & (
  | { automatic: AutomaticFactDefinition; manual: ManualInputDefinition }
  | { automatic?: never }
);
export type FactMetadata = Pick<FactDefinitionBase,
  'kind' | 'scope' | 'shape' | 'boundary' | 'coverage' | 'lifecycle' | 'visibility' | 'merge' | 'sources'>;
