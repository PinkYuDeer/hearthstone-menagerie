import type { DecisionPhase } from '../records/decision-record-types.js';
import type { DataObject, Schema, RegistrationKind } from '../../rules/declaration-types.js';

export interface PageViewer { role: 'judge' | 'player' | 'observer'; id: string; playerId?: string; name?: string }
export interface PageCommand { target?: 'companion'; type: string; payload: DataObject }
export interface PhaseControl {
  next: DecisionPhase | null; command: PageCommand | null; blockers: string[];
  actions?: { id: string; title: string; confirmation: string; command: PageCommand }[];
}
export interface PageScore {
  participantId: string; placement: number | null; base: number | null; skill: number | null; adjustment: number | null;
  penalty: number | null; total: number | null;
  details: { label: string; delta: number; sourceId?: string; animalKey?: string }[]; note: string;
  correctionNote?: string; penalties?: { label: string; gameRound: number | null; delta: number }[];
}
/** A referee's earned 上帝 service tier, lowest to highest. */
export type JudgeLevel = 'apprentice' | 'junior' | 'senior' | 'master';
export type { ResultConflict } from '../records/rule-projection-types.js';
import type { ResultConflict } from '../records/rule-projection-types.js';
/** A catalog card the page can show; `cardId` is null when the catalog lacks the observed card. */
export interface PageCard { cardId: string | null; name: string; text: string; imageId: string | null }
export interface PlayingDisplay {
  clock: { gameRound: number; phase: string } | null;
  stage: { kind: string; gameRound: number | null } | null;
  observedAt: string | null; observedRound: number | null; symbiosisStatus: string | null;
  seats: { playerId: string; skill: string | null; effectiveAnimalKey: string | null; partners: string[];
    coinCap: { gameRound: number | null; amount: number | null; state: string; final: boolean } | null;
    companionConnected: boolean | null; hero: string | null; health: number | null; armor: number | null;
    tavernTier: number | null; place: number | null; board: { gameRound: number; count: number | null;
      state: 'known' | 'unknown' | 'conflict' } | null; eliminated: boolean | null; eliminationRound: number | null;
    heroCard: PageCard | null; heroPower: PageCard | null; trinkets: (PageCard & { slot: 'lesser' | 'greater' })[]; triples: number | null;
    warband: { gameRound: number; tribe: string | null; count: number | null; darkGifts: (PageCard & { count: number })[] } | null }[];
  choices: { playerId: string; category: string; status: 'offered' | 'selected'; gameRound: number; candidates: string[]; selected: string[];
    cards: (PageCard & { selected: boolean; power: PageCard | null; darkGifts: PageCard[] })[] }[];
  party: { observedAt: string; members: { playerId: string | null; name: string | null; ready: boolean; status: string; rating?: number | null }[] } | null;
  battles: { gameRound: number; playerId: string; opponentId: string | null; result: string | null; damage: number | null;
    corpse: boolean; killerId: string | null; damageTaken: number | null; damageDealt: number | null }[];
  notices: string[];
}
export interface ArchiveIdentity {
  id: string; kind: 'player' | 'god'; name: string | null; animalKey: string | null;
  formAnimalKey: string | null; copiedAnimalKey: string | null; boundPlayerId: string | null;
}
export interface PageDisplay {
  finished?: { winnerIds: string[]; highestById: Record<string, number | null> };
  draw?: { startedAt: string | null; revealAt: string | null; serverNow: string; nextChangeAt: string | null;
    pool: string[]; readinessRequired: boolean; seats: { playerId: string; confirmed: boolean; refreshedAt: string | null }[];
    refresh: { balance: number | null; remaining: number; opensAt: string | null; reason: string | null; simulated: boolean } | null;
    /** Why a seated player has no wallet at all (a 缺人测试房 uses no account coins); only on that player's own page. */
    refreshNote?: string };
  lobby?: { joinCode: string | null; seats: { seat: number; playerId: string | null; testBot: boolean }[] };
  draft?: { turnId: string | null; pool: string[]; order: { playerId: string; priority: number;
    banCount: number; status: 'waiting' | 'choosing' | 'locked' | 'ready' }[] };
  standings: { id: string; rank: number; total: number }[];
  playing?: PlayingDisplay;
  postgame?: { rolls: { id: string; dice: number[] }[] };
  settlement?: { previewStandings: PageDisplay['standings'] | null; referees: { name: string; role: 'god' | 'auxiliary' }[];
    rolls: { id: string; dice: number[] }[]; identities: ArchiveIdentity[] };
  resultConflicts: ResultConflict[];
  viewingAs: { role: PageViewer['role']; playerId: string | null };
  roomId: string; title: string; stage: DecisionPhase; gameNumber: number | null; plannedGames: number | null; revision: number;
  participants: { id: string; name: string; seat: number | null; number: number | null; connected: boolean; animalKey: string | null;
    companionConnected?: boolean | null; bans: string[]; placement: number | null; total: number; identityEffect?: 'starry' }[];
  referees: { id: string; name: string; judgeLevel?: JudgeLevel }[];
  symbiosis: { id: string; name: string; animalKey: string | null; boundPlayerId: string | null; total: number;
    identityEffect?: 'starry'; judgeLevel?: JudgeLevel } | null;
  scores: PageScore[]; history: { gameNumber: number; scores: PageScore[]; identities?: ArchiveIdentity[];
    referees?: { name: string; role: 'god' | 'auxiliary' | null }[] }[];
}
export interface PageForm extends Schema {
  properties?: Record<string, PageForm>; items?: PageForm; additionalProperties?: boolean | PageForm;
  widget?: 'attachments'; choicesFrom?: 'participants'; optionLabels?: Record<string, string>;
}
export interface PageRegistration {
  id: string; kind: RegistrationKind; title: string; status: 'required' | 'available' | 'waiting' | 'completed';
  form: PageForm; values?: DataObject; command: PageCommand | null;
  subject: { gameNumber?: number; seat?: number; playerId?: string; animalKey?: string; useId?: string; gameRound?: number; factKind?: string;
    participant?: { kind: string; id: string } };
  blocking: string | null; confirmation?: string;
}
export interface PublicRoomPage { display: PageDisplay; registrations: PageRegistration[]; control: PhaseControl }
