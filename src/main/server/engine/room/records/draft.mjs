/** New-game draft records. This constructor never reads a stored room. */
import { RULES_VERSION } from '#server/engine/rules/ruleset.mjs';

/** @param {{ rulesVersion?: string }} [options]
 * @returns {import('./room-record-types.js').DraftRecords} */
export function createDraftRecords({ rulesVersion = RULES_VERSION } = {}) {
  return { rulesVersion, bans: {}, banConfirmations: {}, picks: {}, pickConfirmations: {},
    drawStartedAt: null, drawConfirmations: {}, refreshes: [], abilitySelections: {},
    godAnimalKey: null, godChosenAt: null };
}

/** Retain only explicitly named inputs when starting another attempt.
 * @template {keyof import('./room-record-types.js').DraftRecords} K
 * @param {import('./room-record-types.js').DraftRecords} target
 * @param {import('./room-record-types.js').DraftRecords} source
 * @param {readonly K[]} keys */
export function copyDraftFields(target, source, keys) {
  for (const key of keys) target[key] = structuredClone(source[key]);
}
