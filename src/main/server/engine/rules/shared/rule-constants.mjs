import { immutable } from '#server/engine/rules/shared/immutable.mjs';

/** Pure rule-wide constants; animal modules never depend on assembled rule sets. */
export const GRANT_PRIORITY = immutable({ native: 0, copy: 1, symbiosis: 2 });
export const RULES_VERSION = '1013';
export const KERNEL_PARAMS = immutable({ symbiosisFirstRound: 9 });
