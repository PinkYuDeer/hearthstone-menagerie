import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput, field, roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { currentSourceClock } from '#server/engine/rules/adapters/fact-readers/source-inputs.mjs';
import { known, unknown } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { readManualFact } from '#server/engine/rules/adapters/manual-facts.mjs';

/** Actual observation time, never a declaration payload, match number or update timestamp.
 * 来源：R1.5，用户确认于2026-11-05。 */
const clockFact = defineFact({
  kind: 'game.clock', scope: 'game', shape: { gameRound: 'integer', phase: 'recruit|combat|complete' },
  lifecycle: 'round', boundary: 'recruit', coverage: null, visibility: 'judge', merge: 'humanOverAuto',
  sources: { manual: { formKey: 'game-clock', authority: 'judge' },
    ingest: { claimKinds: ['game.clock'], sections: ['boundaries'] } },
  manual: manualInput({ title: '当前实际游戏回合', value: { gameRound: roundField(),
    phase: field('enum', '实际阶段', { options: ['recruit', 'combat', 'complete'],
      optionLabels: { recruit: '招募中', combat: '战斗中', complete: '已结束' } }) } }),
  read(room) {
    const clock = currentSourceClock(room);
    return clock ? known(clock, 'game.clock') : unknown('game_clock_missing');
  },
  keys: () => [{}], sourceModule: import.meta.url,
});

/** Input adapters need this same physical clock without importing the full
 * fact catalog while a single fact module is still being initialized. */
export function readGameClock(room) {
  return readManualFact(room, clockFact) ?? clockFact.read(room);
}

export default clockFact;
