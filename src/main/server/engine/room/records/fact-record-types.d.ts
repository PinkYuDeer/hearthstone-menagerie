/** Artificial facts retain their original identity, scope, versions and human inputs. */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type FactActor = { role: string; id?: string | null; name?: string | null; playerId?: string | null };
export interface FactScope { roomId: string; roomRound: number; attemptId: string | null; gameUuid: string | null }
type Definition = ReturnType<typeof import('#server/engine/rules/facts/definitions.mjs').factDefinitions>[number];
type ManualDefinition = Extract<Definition, { manual: unknown }>;
type Schema = import('../../rules/declaration-types.js').ManualField;
type SchemaFields = Record<string, Schema>;
type FieldValue<Field extends Schema> = (
  Field extends { type: 'enum' | 'integer' | 'number'; options: readonly (infer Choice)[] } ? Choice
  : Field extends { type: 'player' | 'text' } ? string
  : Field extends { type: 'integer' | 'number' } ? number
  : Field extends { type: 'boolean' } ? boolean
  : Field extends { type: 'array'; items: infer Item extends Schema } ? FieldValue<Item>[]
  : Field extends { type: 'playerRecord'; items: infer Item extends Schema } ? Record<string, FieldValue<Item>>
  : Field extends { type: 'object'; fields: infer Children extends SchemaFields } ? EntryFields<Children>
  : never
) | (Field extends { nullable: true } ? null : never);
type EntryFields<Fields extends SchemaFields> = {
  -readonly [Name in keyof Fields as Fields[Name] extends { optional: true } ? never : Name]: FieldValue<Fields[Name]>;
} & {
  -readonly [Name in keyof Fields as Fields[Name] extends { optional: true } ? Name : never]?: FieldValue<Fields[Name]>;
};
/** Each fact owns its key and value, including enum choices and optional fields. */
export type ManualFactValues = {
  [Fact in ManualDefinition as Fact['kind']]: {
    key: EntryFields<Fact['manual']['fields']['key']>;
    value: EntryFields<Fact['manual']['fields']['value']>;
  };
};
export type FactKind = keyof ManualFactValues;
export type FactState = 'accepted' | 'pending' | 'withdrawn' | 'conflict';
export type FactHistory<K extends FactKind> = ManualFactValues[K] & {
  version: number; status: FactState; actor: FactActor; at: string; note: string; operationId: string;
};
export interface HumanBoardMigrationProvenance {
  kind: 'legacy-human-board'; sourcePath: string;
  originalHumanBoard: {
    board: { gameRound: number; phase: 'recruit'; boundary: 'round_start';
      players: ManualFactValues['board.recruitStart']['value']['players'] };
    scope: FactScope; boardDigest: string; authority: 'human'; recordedAt: string;
    recordedBy: FactActor | null; note: string;
  };
  originalJAudit: {
    sourcePath: string; declarationId: string;
    record: import('./decision-record-types.js').DecisionAuditRecord;
  };
  identity: {
    namespace: 'migration:human-board'; storageKeyCreatedByMigration: true;
    originalFactId: { present: false }; originalVersion: { present: false }; initialLedgerVersion: 1;
  };
}
export type FactEntryOf<K extends FactKind> = ManualFactValues[K] & {
  id: string; kind: K; scope: FactScope; version: number; status: FactState; authority: 'human';
  createdAt: string; updatedAt?: string; history: FactHistory<K>[];
  migrationProvenance?: K extends 'board.recruitStart' ? HumanBoardMigrationProvenance : never;
};
export type FactEntry = { [K in FactKind]: FactEntryOf<K> }[FactKind];
export interface HumanOwnership<Value> { authority: 'human'; value: Value | null; at?: string; actor?: FactActor }
export interface SettlementOwnership {
  scope: FactScope | null; placements: Record<string, HumanOwnership<number>>;
  slots: Record<string, HumanOwnership<string>>; eliminations: Record<string, HumanOwnership<number>>;
}
export interface CombatInput {
  killerId: string; victimId: string; gameRound: number; lethal: boolean; damage?: number;
  alivePlayerIds?: string[]; killable?: boolean; survivedKillable?: boolean; couldBeKilled?: boolean; hasIceBlock?: boolean;
}
export interface FactSubmission { id: string; createdAt?: string; updatedAt?: string; submittedBy?: FactActor; note?: string }
export interface CombatEvent extends CombatInput {
  id: string; createdAt?: string; reportIds?: string[]; directRecorded?: boolean; recordedBy?: FactActor;
  /** Finite original archive proof, compiled once; never a cached trigger/terminal decision. */
  triggerEvidence?: import('./source-input-types.js').SourceTriggerEvidence;
  manualHistory?: { id: string; kind: string; at: string; actor: FactActor; previous?: CombatInput }[];
}
export interface CombatClaim extends CombatInput, FactSubmission {
  skillRequestId?: string | null; playerId?: string; sourceType?: 'directCombatWithdrawal'; directEventId?: string;
  eventSnapshot?: CombatEvent;
}
export interface AbilityClaimSource {
  skillRequestId: string | null; playerId: string; actorType: 'player' | 'god'; ownerId: string; subjectId?: string;
}
/** Animal-owned registration.schema/validate checks these flat JSON measurements before writing. */
export type BattleRegistration = Record<string, JsonValue> & { animalKey: string };
export type BattleClaim = FactSubmission & AbilityClaimSource & { gameRound: number } & BattleRegistration;
export interface DamageEntry { gameRound: number; targetId: string; damage: number }
export interface DamageClaim extends FactSubmission, AbilityClaimSource {
  noTrigger: boolean; entries: DamageEntry[]; eventIds: string[]; reportRevision?: number;
  manualRevisionHistory?: { id: string; decision: 'revise' | 'withdraw'; actor: FactActor; at: string; note: string;
    previous: { entries: DamageEntry[]; noTrigger: boolean; reportRevision?: number } }[];
}
export interface AchievementClaim extends FactSubmission {
  playerId: string; playerName: string; coinCap: number; revision: number; authority?: 'human';
  revisions?: (null | { coinCap: number; authority?: 'human'; submittedBy?: FactActor; updatedAt?: string;
    replacedAt?: string; replacedBy?: FactActor })[];
}
export interface CoverageClaim extends FactSubmission, AbilityClaimSource {
  instanceId: string; noTrigger: boolean; fingerprint: string; fromRound: number; throughRound: number;
  coverageBaseline: { checkId: string; requestId: string; scope: FactScope; fingerprint: string };
  history?: CoverageClaim[];
}
export type SettlementInput = { subjectId: string; gameRound: number; note: string } & (
  { type: 'kill'; targetId: string; value: 1; occurrence: 1 }
  | { type: 'health_loss' | 'armor_loss'; targetId: string | null; value: number; occurrence: number }
);
export interface SettlementClaim extends FactSubmission {
  schema: 1; source: 'player_supplement'; roundNumber: number; rulesVersion: string;
  submitter: FactActor; fact: SettlementInput; version: number; scope?: FactScope;
  history?: { id: string; kind: string; version: number; fact: SettlementInput; actor: FactActor; at: string; note: string }[];
}
/** The selected animal owns the registration id and validates its JSON object payload at admission. */
export interface AbilityRegistration {
  animalKey: string; registrationId: string; payload: Record<string, JsonValue>;
}
export type AbilityInput = AbilityRegistration & {
  id: string; instanceId: string; useId: string | null; participant: { kind: string; id: string } | null;
  scope: FactScope; basis: JsonValue; actor: FactActor; recordedAt: string; supersedesId: string | null;
};
/** Ability-specific archived input never acts as an accepted physical armor fact. */
export interface AbilityArmorInput { useId: string; initialArmorByPlayer: Record<string, number>; recordedAt?: string; actor?: FactActor }
/** Proof-only original signature payload; no business reader may consume these patches. */
export interface FactSignatureOriginal {
  path: (string | number)[];
  original: { present: boolean; value?: import('./observation-input-types.js').OriginalObservationValue };
  normalized: { present: boolean; value?: import('./observation-input-types.js').OriginalObservationValue };
}
export interface FactRecords {
  signatureOriginals?: FactSignatureOriginal[];
  physicalPlacements: (string | null)[]; eliminationRounds: Record<string, number | null>;
  settlementOwnership: SettlementOwnership; combatEvents: CombatEvent[]; combatClaims: CombatClaim[];
  battleClaims: BattleClaim[]; damageClaims: DamageClaim[]; achievementClaims: AchievementClaim[];
  coverageClaims: CoverageClaim[]; entries: FactEntry[]; settlementClaims: SettlementClaim[];
  abilityInputs: AbilityInput[]; abilityArmorInputs: AbilityArmorInput[];
}
export type FactLeafPatch = { [K in keyof FactRecords as `current.records.facts.${K}`]?: FactRecords[K] };
