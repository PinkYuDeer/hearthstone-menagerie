import type { DecisionPhase } from '../records/decision-record-types.js';
import type { DataObject, Schema, RegistrationKind } from '../../rules/declaration-types.js';

export interface PageViewer { role: 'judge' | 'player' | 'observer'; id: string; playerId?: string; name?: string }
export interface PageCommand { type: string; payload: DataObject }
export interface PhaseControl { next: DecisionPhase | null; command: PageCommand | null; blockers: string[] }
export interface PageScore {
  participantId: string; placement: number | null; base: number | null; skill: number | null; adjustment: number | null;
  penalty: number | null; total: number | null;
  details: { label: string; delta: number }[]; note: string;
}
interface PlacementMeasurement { playerId: string; rank: number | null; gameRound: number }
export type ResultConflict = { code: 'winner_eliminated'; playerId: string; rank: number; gameRound: number }
  | ({ code: 'elimination_after_terminal'; terminalRound: number } & PlacementMeasurement)
  | { code: 'elimination_order_disagrees'; earlier: PlacementMeasurement; later: PlacementMeasurement };
export interface PageDisplay {
  resultConflicts: ResultConflict[];
  viewingAs: { role: PageViewer['role']; playerId: string | null };
  roomId: string; title: string; stage: DecisionPhase; gameNumber: number | null; plannedGames: number | null; revision: number;
  participants: { id: string; name: string; seat: number | null; number: number | null; connected: boolean; animalKey: string | null;
    bans: string[]; placement: number | null; total: number }[];
  referees: { id: string; name: string }[];
  symbiosis: { id: string; name: string; animalKey: string | null; boundPlayerId: string | null; total: number } | null;
  scores: PageScore[]; history: { gameNumber: number; scores: PageScore[] }[];
}
export interface PageForm extends Schema {
  properties?: Record<string, PageForm>; items?: PageForm; additionalProperties?: boolean | PageForm;
  widget?: 'attachments'; choicesFrom?: 'participants'; optionLabels?: Record<string, string>;
}
export interface PageRegistration {
  id: string; kind: RegistrationKind; title: string; status: 'required' | 'available' | 'waiting' | 'completed';
  form: PageForm; values?: DataObject; command: PageCommand | null;
  subject: { playerId?: string; animalKey?: string; useId?: string; gameRound?: number; factKind?: string;
    participant?: { kind: string; id: string } };
  blocking: string | null; confirmation?: string;
}
export interface PublicRoomPage { display: PageDisplay; registrations: PageRegistration[]; control: PhaseControl }
