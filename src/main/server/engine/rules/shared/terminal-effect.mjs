/** A whole-game effect may stay untimed. Delayed grants require a real endpoint.
 * Source: architecture §4.3/§6 and stage-2 score contract, 1013/v2. */
import { need } from '#server/engine/rules/kernel/effects.mjs';
import { whole } from '#server/engine/rules/kernel/windows.mjs';

export const factEventTime = (kind, key = {}) => ({ possibleWindow: whole(), query: { kind, key } });

export function scoreAtTerminal(activation, terminal) {
  const eventTime = factEventTime('game.terminal', { kind: 'rules' });
  if (terminal.state === 'known') return { round: terminal.value, refs: terminal.refs ?? [], needs: [], eventTime };
  return { round: null, eventTime, refs: terminal.refs ?? [], needs: activation.window.from > 1
    ? [need(activation, terminal, { kind: 'game.terminal', key: { kind: 'rules' } })] : [] };
}
