/** Artificial facts retain their original identity, scope, versions and human inputs. */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export interface FactActor { role: string; id?: string | null; name?: string | null; playerId?: string | null }
export interface FactScope { roomId: string; roomRound: number; attemptId: string | null; gameUuid: string | null }
/** Key/value pairs follow the 21 production manual fact schemas. */
export interface ManualFactValues {
  "placement.final": { key: { "playerId": string }; value: { "rank": 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 } };
  "eliminationRound": { key: { "playerId": string }; value: { "gameRound": number } };
  "kill": { key: { "victimId": string; "gameRound": number }; value: { "killerId": string; "lethal": boolean; "alivePlayerIds"?: (string)[] } };
  "damage": { key: { "playerId": string; "gameRound": number; "occurrence": number }; value: { "killerId": string; "damage": number; "outcome": "win" | "loss" | "tie" } };
  "battle.result": { key: { "playerId": string; "gameRound": number }; value: { "opponentId": string; "outcome": "win" | "loss" | "tie"; "ghost": boolean; "lethal"?: boolean } };
  "opponent.actual": { key: { "playerId": string; "gameRound": number }; value: { "opponentId": string; "ghost": boolean } };
  "board.recruitStart": { key: { "gameRound": number }; value: { "players": ({ "playerId": string; "place": 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8; "health": number })[] } };
  "armor.initial": { key: Record<string, never>; value: { "initialArmorByPlayer": Record<string, number> } };
  "armor.terminal": { key: { "playerId": string; "gameRound": number }; value: { "armor": number } };
  "survival.killable": { key: { "playerId": string; "gameRound": number }; value: { "opponentId": string; "killable": (boolean) | null; "survived": boolean; "hasIceBlock": (boolean) | null; "ghost"?: boolean } };
  "tribe.count": { key: { "playerId": string; "gameRound": number; "tribes": ("野兽" | "恶魔" | "龙" | "元素" | "机械" | "鱼人" | "畸变怪" | "海盗" | "野猪人" | "亡灵" | "中立" | "纳迦" | "图腾")[] }; value: { "opponentId": string; "selfCount": number; "opponentCount": number } };
  "tavern.upgrade": { key: { "playerId": string; "gameRound": number }; value: { "upgraded": boolean; "fromTier": (1 | 2 | 3 | 4 | 5 | 6 | 7) | null; "toTier": (1 | 2 | 3 | 4 | 5 | 6 | 7) | null; "explicitEvent": boolean } };
  "tavern.affordability": { key: { "playerId": string; "gameRound": number }; value: { "canUpgrade": boolean; "exceptionAccepted": boolean; "shortfall": (number) | null } };
  "darkGift.count": { key: { "playerId": string; "gameRound": number }; value: { "used": number } };
  "board.minionCount": { key: { "playerId": string; "gameRound": number }; value: { "count": 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7; "cannotPlay": boolean } };
  "game.terminal": { key: { "kind": "rules" }; value: { "gameRound": number } };
  "kill.coverage": { key: { "playerId": string; "metric": "kills" | "damage" | "battles" | "survival" | "courage" | "activities" | "selections"; "fromRound": number; "throughRound": number }; value: { "closed": boolean; "complete": boolean; "noTrigger": boolean } };
  "battle.courage": { key: { "playerId": string; "gameRound": number }; value: { "opponentId": string; "selfHealth": number; "opponentHealth": number; "damage": number } };
  "game.clock": { key: Record<string, never>; value: { "gameRound": number; "phase": "recruit" | "combat" | "complete" } };
  "opponent.next": { key: { "playerId": string; "gameRound": number }; value: { "opponentId": string; "ghost": boolean } };
  "board.combatStart": { key: { "playerId": string; "gameRound": number }; value: { "opponentId": string; "ghost": (boolean) | null; "friendlyBoard": ({ "tribes": ("ABERRATION" | "ALL" | "BEAST" | "DEMON" | "DRAGON" | "ELEMENTAL" | "MECHANICAL" | "MURLOC" | "NAGA" | "PIRATE" | "QUILBOAR" | "TOTEM" | "UNDEAD")[]; "tavernTier": (1 | 2 | 3 | 4 | 5 | 6 | 7) | null })[]; "opponentBoard": ({ "tribes": ("ABERRATION" | "ALL" | "BEAST" | "DEMON" | "DRAGON" | "ELEMENTAL" | "MECHANICAL" | "MURLOC" | "NAGA" | "PIRATE" | "QUILBOAR" | "TOTEM" | "UNDEAD")[]; "tavernTier": (1 | 2 | 3 | 4 | 5 | 6 | 7) | null })[] } };
}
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
export type BattleRegistration =
  | ({ animalKey: "peacock"; } & { "opponentId": string; "tribes": ("野兽" | "恶魔" | "龙" | "元素" | "机械" | "鱼人" | "畸变怪" | "海盗" | "野猪人" | "亡灵" | "中立")[]; "selfCount": number; "opponentCount": number; "ghost"?: boolean })
  | ({ animalKey: "owl"; } & { "opponentId": string; "outcome": "win" | "loss" | "tie"; "ghost"?: boolean })
  | ({ animalKey: "rooster"; metric: "courage"; } & { "opponentId": string; "selfHealth": number; "opponentHealth": number; "damage": number; "ghost"?: boolean })
  | ({ animalKey: "rooster"; metric: "armored_win"; } & { "armor": number })
  | ({ animalKey: "dog"; metric: "survival"; } & { "opponentId": string; "killable": boolean; "survived": boolean; "hasIceBlock"?: boolean; "ghost"?: boolean });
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
export type AbilityRegistration =
  | { animalKey: "rooster"; registrationId: "concession"; payload: { "conceded": boolean } }
  | { animalKey: "koala"; registrationId: "released"; payload: { "confirmed": true; "subjectAlive": true; "observedRound": 1 | 2 | 3 | 4 | 5 | 6 | 7; "boundary": "game_start" | "before_combat_3s" } }
  | { animalKey: "koala"; registrationId: "cancelled"; payload: { "confirmed": true; "subjectAlive": false; "observedRound": 1 | 2 | 3 | 4 | 5 | 6 | 7; "boundary": "game_start" | "before_combat_3s" } }
  | { animalKey: "dung-beetle"; registrationId: "ballot"; payload: { "vote": boolean } };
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
