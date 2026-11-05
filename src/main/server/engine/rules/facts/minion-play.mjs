/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';

export default defineFact({
  derived: true, inputKinds: ['board.minionCount'],
  ...{"kind":"minion.play","scope":"turnPlayer","shape":{"present":"boolean","count":"integer","cannotPlay":"boolean"},"boundary":"combatStart","coverage":null,"visibility":"owner_private","sources":{"manual":{"formKey":"minion-board","authority":"judge"},"ingest":{"claimKinds":["battle.pair"],"sections":["combatOpenings"]}},"merge":"humanOverAuto"},
  read(_room, key, context) {
    const outcome = context.get('board.minionCount', key);
    return outcome.state === 'known' ? { ...outcome, value: { ...outcome.value, present: outcome.value.count > 0 } } : outcome;
  },
  keys(_room, context) {
    const observations = context.observe('board.minionCount', context.window, context.query);
    const keys = observations.items.map(row => {
      const coordinate = row.value ?? row.refs.find(ref => ref.key?.playerId != null)?.key ?? {};
      return { playerId: coordinate.playerId, gameRound: coordinate.gameRound };
    });
    return [...new Map(keys.map(key => [JSON.stringify(key), key])).values()];
  }, sourceModule: import.meta.url,
});
