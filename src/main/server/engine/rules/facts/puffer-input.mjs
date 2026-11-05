import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { pufferInput, pufferInputKeys } from '#server/engine/rules/adapters/fact-readers/puffer-input.mjs';

/** Independent physical inputs; this fact never reads the rule placement/terminal projection. */
export default defineFact({
  kind: 'puffer.input', derived: true, scope: 'player',
  shape: { events: 'lethal candidates with qualification and boundary outcomes[]', initialRankings: 'player|null[]',
    finalRankings: 'player|null[]', eliminations: 'physical timing outcomes[]', terminal: 'physical terminal outcome', physicalEvents: 'qualified physical death coordinates[]' },
  boundary: 'lethalCombat', coverage: null, visibility: 'judge', merge: 'humanOverAuto',
  sources: { manual: { formKey: 'puffer-board', authority: 'judge' },
    ingest: { claimKinds: ['kill.actor', 'battle.result', 'leaderboard.snapshot', 'placement.final', 'elimination.round'],
      sections: ['battles', 'players', 'placements', 'eliminations'] } },
  read: pufferInput, keys: pufferInputKeys, sourceModule: import.meta.url,
});
