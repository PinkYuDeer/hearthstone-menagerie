import { defineFact } from '#server/engine/rules/facts/define.mjs';
import fact0 from '#server/engine/rules/facts/placement-final.mjs';
import fact1 from '#server/engine/rules/facts/elimination-round.mjs';
import fact2 from '#server/engine/rules/facts/kill.mjs';
import fact3 from '#server/engine/rules/facts/damage.mjs';
import fact4 from '#server/engine/rules/facts/battle-result.mjs';
import fact5 from '#server/engine/rules/facts/opponent-actual.mjs';
import fact6 from '#server/engine/rules/facts/board-recruit-start.mjs';
import fact7 from '#server/engine/rules/facts/armor-initial.mjs';
import fact8 from '#server/engine/rules/facts/armor-terminal.mjs';
import fact9 from '#server/engine/rules/facts/survival-killable.mjs';
import fact10 from '#server/engine/rules/facts/tribe-count.mjs';
import fact11 from '#server/engine/rules/facts/tavern-upgrade.mjs';
import fact12 from '#server/engine/rules/facts/tavern-affordability.mjs';
import fact13 from '#server/engine/rules/facts/minion-play.mjs';
import fact14 from '#server/engine/rules/facts/dark-gift-count.mjs';
import fact15 from '#server/engine/rules/facts/board-minion-count.mjs';
import fact16 from '#server/engine/rules/facts/game-terminal.mjs';
import fact18 from '#server/engine/rules/facts/kill-coverage.mjs';
import fact19 from '#server/engine/rules/facts/battle-courage.mjs';
import fact20 from '#server/engine/rules/facts/kill-cause.mjs';
import fact21 from '#server/engine/rules/facts/kill-first.mjs';
import fact23 from '#server/engine/rules/facts/execution-confirmed.mjs';
import clock from '#server/engine/rules/facts/game-clock.mjs';
import nextOpponent from '#server/engine/rules/facts/opponent-next.mjs';
import darkGiftTotal from '#server/engine/rules/facts/dark-gift-total.mjs';
import combatBoard from '#server/engine/rules/facts/board-combat-start.mjs';

export { defineFact };
export const FACT_DEFINITIONS = Object.freeze([fact0, fact1, fact2, fact3, fact4, fact5, fact6, fact7, fact8, fact9, fact10, fact11, fact12, fact13, fact14, fact15, fact16, fact18, fact19, fact20, fact21, fact23, clock, nextOpponent, darkGiftTotal, combatBoard]);
export function createFactCatalog(definitions = FACT_DEFINITIONS) {
  const catalog = new Map();
  for (const value of definitions) {
    const fact = defineFact(value);
    if (catalog.has(fact.kind)) throw new TypeError('Duplicate fact kind: ' + fact.kind);
    catalog.set(fact.kind, fact);
  }
  return Object.freeze({ definitions: Object.freeze([...catalog.values()]),
    get(kind) { if (!catalog.has(kind)) throw new RangeError('Unregistered fact kind: ' + kind); return catalog.get(kind); },
  });
}
