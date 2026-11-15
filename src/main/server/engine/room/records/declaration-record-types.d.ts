import type { AnimalKey, DraftRoom, PlayerId } from './room-record-types.js';
import type { DeclarationReview } from './decision-record-types.js';

export type Die = 1 | 2 | 3 | 4 | 5 | 6;
export type Rank = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export type Tribe = '野兽' | '恶魔' | '龙' | '元素' | '机械' | '鱼人' | '畸变怪' | '海盗' | '野猪人' | '亡灵' | '中立';
type EmptyInput = Record<string, never>;
type ScheduledInput = { gameRound: number; effectiveRound?: number };
/** Keys name the resolved ability, never a second identity stored on a declaration. */
export interface DeclarationPayloadByAnimal {
  deer: { targetId: PlayerId };
  flamingo: { targetId: PlayerId };
  lark: { targetId: PlayerId };
  'mandarin-duck': { targetId: PlayerId };
  mouse: { targetId: PlayerId };
  spider: { targetId: PlayerId };
  weasel: { targetId: PlayerId };
  skunk: { targetId: string | number };
  parrot: { targetId: string | number };
  koala: { gameRound: number };
  owl: { gameRound: number };
  rabbit: ScheduledInput;
  cat: ScheduledInput;
  fox: ScheduledInput;
  lion: ScheduledInput;
  'electric-eel': ScheduledInput & { targetId: PlayerId };
  'dung-beetle': { tavernTier: 1 | 2 | 3 | 4 | 5 | 6 };
  monkey: { predictions: { playerId: PlayerId; rank: Rank }[] };
  wolf: { targetIds: [PlayerId, PlayerId, PlayerId] };
  peacock: { gameRounds: [number, number, number]; tribes: [Tribe] | [Tribe, Tribe] };
  viper: { gameRound: number; targetRank: Rank };
  goshawk: EmptyInput;
  koi: EmptyInput;
  chameleon: never;
  bear: never;
  dog: never;
  elephant: never;
  hedgehog: never;
  panda: never;
  pangolin: never;
  pufferfish: never;
  rhino: never;
  rooster: never;
  turtle: never;
}
type NonemptyPayload = Exclude<DeclarationPayloadByAnimal[keyof DeclarationPayloadByAnimal], EmptyInput>;
type UnionKeys<T> = T extends T ? keyof T : never;
type PayloadKeys = UnionKeys<NonemptyPayload>;
type EmptyPayload = { [K in PayloadKeys]?: never };
type WithAllKeys<T, Whole> = T extends T ? T & Partial<Record<Exclude<UnionKeys<Whole>, keyof T>, never>> : never;
type InputPayload = NonemptyPayload | EmptyPayload;
/** copiedAnimalKey is the recorded grant coordinate, not an inferred effective identity. */
export type DeclarationPayload = WithAllKeys<InputPayload, InputPayload> & { copiedAnimalKey?: AnimalKey };
export type ValidatedPayloadByAnimal = Omit<DeclarationPayloadByAnimal, 'rabbit' | 'cat' | 'fox' | 'lion' | 'electric-eel'> & {
  rabbit: Required<ScheduledInput>; cat: Required<ScheduledInput>; fox: Required<ScheduledInput>; lion: Required<ScheduledInput>;
  'electric-eel': Required<ScheduledInput> & { targetId: PlayerId };
};
export interface DeclarationActor { role: string; id?: string; name?: string; playerId?: PlayerId | null }
export interface DeclarationWithdrawal {
  active: boolean; at?: string; actor?: DeclarationActor; reason?: string; causeUseId?: string;
}
export interface DeclarationUse {
  id: string; playerId: PlayerId | null; ownerId: string; actorType: 'player' | 'god'; animalKey: AnimalKey;
  kind: 'use' | 'copy'; payload: DeclarationPayload; revision: number; sourceUseId?: string;
  submittedAt?: string; submittedPhase?: 'pre' | 'during' | 'post'; beforeBinding?: boolean;
  submittedGameRound?: number; withdrawal: DeclarationWithdrawal;
  origin?: 'human' | 'server'; originReason?: string;
}
export interface DiceRoll {
  useId: string; dice: [Die, Die]; authority: 'server' | 'recorded';
  id?: string; rolledAt?: string; source?: string;
}
export interface DeclarationRecords { uses: DeclarationUse[]; diceRolls: DiceRoll[] }
export type DeclarationRoom = DraftRoom;

/** Derived coordinates only: S input and J ruling remain separate original records. */
export interface AbilityRelationIdentity {
  instanceId: string | null; selectedAnimalKey: AnimalKey; animalKey: AnimalKey | null;
  origin: 'native' | 'copy' | 'symbiosis'; actorType: 'player' | 'god'; ownerId: string | null;
  subjectId: PlayerId | null; grantUseId: string | null; relationState?: 'unknown' | 'conflict';
}
export interface DeclarationIdentity extends AbilityRelationIdentity { useId: string }
/** A historical J reference is not a declaration and never acquires a useId. */
export interface AbilityReferenceIdentity extends AbilityRelationIdentity { reviewId: string }
export interface DeclarationIdentityDiagnostic {
  code: string; useId: string | null; candidateUseIds?: string[];
}
export interface AbilityReferenceIdentityDiagnostic {
  code: string; reviewId: string | null; candidateUseIds?: string[];
}
/** References, not copies or normalized declarations. Linking never adjudicates activity. */
export interface DeclarationLink {
  readonly use: DeclarationUse; readonly review: DeclarationReview | null;
  readonly identity: DeclarationIdentity | null;
}
