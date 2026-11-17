import { placementValues } from '#server/engine/rules/shared/fact-records.mjs';
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { known } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { unknown } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { conflict } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { keyObject } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { physicalElimination } from '#server/engine/rules/facts/elimination-round.mjs';
import { readManualFact } from '#server/engine/rules/adapters/manual-facts.mjs';
import eliminationFact from '#server/engine/rules/facts/elimination-round.mjs';
import { currentSourceClock } from '#server/engine/rules/adapters/fact-readers/source-inputs.mjs';
import { acceptedEarlyEnd } from '#server/engine/rules/adapters/fact-readers/termination.mjs';
import { manualEarlyEnd } from '#server/engine/rules/adapters/fact-readers/termination.mjs';

export function terminal(room, key = {}) {
  const { kind = 'rules' } = keyObject(key);
  if (kind === 'clock') {
    const clock = currentSourceClock(room);
    return clock ? known(clock, 'game.clock') : unknown('game_clock_missing');
  }
  if (kind === 'manualEarlyEnd') return manualEarlyEnd(room);
  if (kind === 'acceptedEarlyEnd') return acceptedEarlyEnd(room);
  if (kind !== 'rules') return unknown('terminal_kind_unknown');
  const explicit = readManualFact(room, terminalFact, { kind: 'rules' });
  if (explicit) return explicit;
  const rankings = placementValues(room);
  const second = rankings[1];
  if (second == null || !(room.roster.players ?? []).some(player => player.id === second)) return unknown('physical_terminal_missing');
  if (rankings.filter(id => id === second).length !== 1) return conflict('duplicate_physical_runner_up');
  return readManualFact(room, eliminationFact, { playerId: second }) ?? physicalElimination(room, { playerId: second });
}

const terminalKeys = () => ['rules', 'clock', 'manualEarlyEnd', 'acceptedEarlyEnd'].map(kind => ({ kind }));

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

const terminalFact = defineFact({
  manual: manualInput({ title: '本局实际终局回合', key: { kind: field('enum', '终局判定', {
    options: ['rules'], optionLabels: { rules: '本局实际终局' } }) },
    value: { gameRound: roundField('本局终局回合') }, project: value => value.gameRound }),
  "kind":"game.terminal","scope":"game","shape":{"kind":"rules|clock|manualEarlyEnd|acceptedEarlyEnd","gameRound":"integer"},"boundary":"gameEnd","coverage":null,"visibility":"judge","sources":{"manual":{"formKey":"early-game-end","authority":"judge"},"ingest":{"claimKinds":["game.ended","player.ended","game.clock"],"sections":["boundaries","players"]}},"merge":"humanOverAuto",
  read(room, key, context) {
    if ((key.kind ?? 'rules') !== 'rules') return terminal(room, key);
    // Base fact queries are physical. A pipeline-local blast terminal is applied
    // through withProjection, never recovered from a persisted public ranking.
    const outcomes = (room.roster.players ?? []).map(player => ({ playerId: player.id,
      outcome: context.get('placement.final', { playerId: player.id }) }));
    const second = outcomes.filter(row => row.outcome.state === 'known' && row.outcome.value === 2);
    if (second.length > 1) return conflict('duplicate_physical_runner_up');
    if (!second.length) return unknown('physical_terminal_missing');
    return context.get('eliminationRound', { playerId: second[0].playerId });
  }, keys: terminalKeys, sourceModule: import.meta.url,
});
export default terminalFact;
