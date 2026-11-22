/** Non-record imports are opaque at the staged record type boundary; command bodies are checked in full. */
declare module '#server/engine/room/*';
declare module '#server/engine/rules/*';
declare module '#server/tournament/*';
declare module '#server/accounts/*';
declare module '#server/engine/standings.mjs';
declare module '#server/engine/settlement-facts.mjs';
declare module 'node:util' { export function isDeepStrictEqual(left: unknown, right: unknown): boolean; }
declare module 'node:crypto' {
  export function randomUUID(): string;
  export function randomBytes(size: number): { toString(encoding: 'hex' | 'base64url'): string };
  export function randomInt(max: number): number;
  export function createHash(algorithm: string): { update(data: string): { digest(encoding: 'hex'): string } };
}

/** The physical clock is a later record class; this is its concrete query contract. */
declare module '#server/engine/rules/facts/game-clock.mjs' {
  export function readGameClock(room: import('../../src/main/server/engine/room/records/declaration-record-types.js').DeclarationRoom):
    { state: 'known'; value: { gameRound: number; phase: 'recruit' | 'combat' | 'complete' } }
    | { state: 'unknown' | 'conflict' };
  export function readAdmittedSnapshotClock(snapshot: { digest: string }, room: unknown): {
    clock: { gameRound: number; phase: 'recruit' | 'combat' | 'complete'; evidenceFactId: string } | null;
    refs: { sourceId: string; seq: number; eventId: string; intervalId: string | null }[];
    snapshotDigest: string;
  };
}

/** Exact pure document hash API; observation repository source is checked in full. */
declare module '#server/protocol/documents.mjs' {
  export function canonicalJson(value: unknown): string;
  export function contentHash(value: unknown): string;
  export function markVerifiedDocument<T>(document: T, hash: string): T;
  export function isVerifiedDocument(document: unknown): boolean;
  export function documentHash(document: unknown): string;
}
