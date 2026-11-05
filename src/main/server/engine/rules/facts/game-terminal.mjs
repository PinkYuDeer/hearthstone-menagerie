import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { known } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { unknown } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { conflict } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { keyObject } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { legacyTerminalState } from '#server/engine/rules/adapters/fact-readers/legacy-timing.mjs';
import { currentIngestGameClock } from '#server/ingest/integration/ingest-game-clock.mjs';
import { acceptedEarlyEnd } from '#server/engine/rules/adapters/fact-readers/termination.mjs';
import { manualEarlyEnd } from '#server/engine/rules/adapters/fact-readers/termination.mjs';

export function terminal(room, key = {}) {
  const { kind = 'rules' } = keyObject(key);
  if (kind === 'clock') {
    const clock = currentIngestGameClock(room);
    return clock ? known(clock, 'game.clock') : unknown('game_clock_missing');
  }
  if (kind === 'manualEarlyEnd') return manualEarlyEnd(room);
  if (kind === 'acceptedEarlyEnd') return acceptedEarlyEnd(room);
  if (kind !== 'rules') return unknown('terminal_kind_unknown');
  try {
    const { round, eliminatedWinnerId } = legacyTerminalState(room);
    return round == null ? unknown('rule_terminal_missing') : known(round, 'rule_terminal',
      eliminatedWinnerId ? { eliminatedWinnerId } : {});
  } catch { return conflict('rule_terminal_invalid'); }
}

const terminalKeys = () => ['rules', 'clock', 'manualEarlyEnd', 'acceptedEarlyEnd'].map(kind => ({ kind }));

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  manual: manualInput({ title: '本局实际终局回合', key: { kind: field('enum', '终局判定', {
    options: ['rules'], optionLabels: { rules: '本局实际终局' } }) },
    value: { gameRound: roundField('本局终局回合') }, project: value => value.gameRound }),
  ...{"kind":"game.terminal","scope":"game","shape":{"kind":"rules|clock|manualEarlyEnd|acceptedEarlyEnd","gameRound":"integer"},"boundary":"gameEnd","coverage":null,"visibility":"judge","sources":{"manual":{"formKey":"early-game-end","authority":"judge"},"ingest":{"claimKinds":["game.ended","player.ended","game.clock"],"sections":["boundaries","players"]}},"merge":"humanOverAuto"},
  read(room, key, context) {
    if ((key.kind ?? 'rules') !== 'rules') return terminal(room, key);
    const second = (room.players ?? []).find(player => context.get('placement.final', { playerId: player.id }).value === 2);
    if (!second) return unknown('rule_terminal_missing');
    return context.get('eliminationRound', { playerId: second.id });
  }, keys: terminalKeys, sourceModule: import.meta.url,
});
