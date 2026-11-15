/** Compatibility export for the admission validator. The live physical
 * algorithm has one owner; no saved pool or legacy source translation lives here. */
export { extractAutomaticFactPool as buildIngestFactPool } from '#server/engine/rules/automatic-observations.mjs';
