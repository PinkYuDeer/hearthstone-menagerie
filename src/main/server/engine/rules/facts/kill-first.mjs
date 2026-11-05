import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { firstKill, firstKillKeys } from '#server/engine/rules/adapters/fact-readers/first-kill.mjs';

export default defineFact({
  kind: 'kill.first', derived: true, scope: 'player',
  shape: { id: 'event|null', playerId: 'player', gameRound: 'integer|null', alivePlayerIds: 'players' },
  boundary: 'combatResult', coverage: null, visibility: 'judge', merge: 'humanOverAuto',
  sources: { manual: { formKey: 'combat', authority: 'judge' },
    ingest: { claimKinds: ['kill.actor', 'battle.result'], sections: ['battles', 'eliminations'] } },
  read: firstKill, keys: firstKillKeys, sourceModule: import.meta.url,
});
