import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { battleCourage, courageKeys } from '#server/engine/rules/adapters/fact-readers/courage.mjs';
import { metricCoverage } from '#server/engine/rules/adapters/fact-readers/combat.mjs';

/** Raw opening health and actual loss; the animal owns their scoring comparison. */
export default defineFact({
  kind: 'battle.courage', scope: 'event',
  shape: { playerId: 'player', opponentId: 'player', gameRound: 'integer',
    selfHealth: 'number', opponentHealth: 'number', damage: 'number', eligibility: 'fact' },
  boundary: 'combatResult', coverage: 'courage', visibility: 'judge', merge: 'humanOverAuto',
  sources: { manual: { formKey: 'battle-courage', authority: 'judge' },
    ingest: { claimKinds: ['battle.damage', 'player.health_observed'], sections: ['battles', 'combatOpenings'] } },
  read: battleCourage, keys: courageKeys, readCoverage: metricCoverage('courage'), sourceModule: import.meta.url,
});
