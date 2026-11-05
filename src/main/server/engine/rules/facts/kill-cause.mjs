import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { killCause, causeKeys } from '#server/engine/rules/adapters/fact-readers/spider-kill.mjs';

/** A victim's actual first death and its unique attribution, independently of score. */
export default defineFact({
  kind: 'kill.cause', derived: true, scope: 'player', shape: { id: 'event', killerId: 'player', victimId: 'player', gameRound: 'integer' },
  boundary: 'combatResult', coverage: null, visibility: 'judge', merge: 'humanOverAuto',
  sources: { manual: { formKey: 'combat', authority: 'judge' },
    ingest: { claimKinds: ['kill.actor', 'battle.result'], sections: ['battles', 'eliminations'] } },
  read: killCause, keys: causeKeys, sourceModule: import.meta.url,
});
