import type { AnimalKey, DraftRoom, PlayerId } from './room-record-types.js';
import type { DeclarationReview } from './decision-record-types.js';
import type { JsonValue } from './fact-record-types.js';

export type Die = 1 | 2 | 3 | 4 | 5 | 6;
/** Animal-owned declare.schema validates content before writing; records do not enumerate animal inputs.
 * copiedAnimalKey is the recorded grant coordinate, not an inferred effective identity. */
export type DeclarationPayload = Record<string, JsonValue> & { copiedAnimalKey?: AnimalKey };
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
