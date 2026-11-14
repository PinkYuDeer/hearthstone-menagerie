/** Non-record imports are opaque at the staged record type boundary; command bodies are checked in full. */
declare module '#server/engine/room/authority.mjs' { export function reject(message: string, status?: number): never; }
declare module '#server/engine/room/*';
declare module '#server/engine/rules/*';
declare module '#server/tournament/*';
declare module '#server/accounts/*';
declare module '#server/engine/standings.mjs';
declare module '#server/engine/record-readers.mjs';
declare module '#server/engine/settlement-facts.mjs';
declare module 'node:util' { export function isDeepStrictEqual(left: unknown, right: unknown): boolean; }
declare module 'node:crypto' {
  export function randomInt(max: number): number;
  export function createHash(algorithm: string): { update(data: string): { digest(encoding: 'hex'): string } };
}
