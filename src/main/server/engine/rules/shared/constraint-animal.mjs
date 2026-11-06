/** Generic constraint emission; animal-specific targets and times remain in definitions. */
import { constraint, need } from '#server/engine/rules/kernel/effects.mjs';
import { at, whole, intersect, until } from '#server/engine/rules/kernel/windows.mjs';

export const CONSTRAINT_INTERACTIONS = Object.freeze({ targeting: 'notDirected', immunity: 'perRecipient',
  reflection: 'constraint', armor: 'none', copy: 'allowed', symbiosis: 'window' });
export const integerParamsSchema = params => ({ type: 'object', required: Object.keys(params), additionalProperties: false,
  properties: Object.fromEntries(Object.keys(params).map(key => [key, { type: 'integer', minimum: 1 }])) });
export const timedSchema = params => ({ type: 'object', required: ['gameRound'], additionalProperties: false,
  properties: { gameRound: { type: 'integer', minimum: params.minimumRound, maximum: params.maximumRound },
    effectiveRound: { type: 'integer', minimum: params.minimumRound + 1, maximum: params.maximumEffectiveRound } } });
export function effectiveRound(activation) {
  const value = activation.use?.payload;
  const round = value?.effectiveRound ?? value?.gameRound + 1;
  if (!Number.isSafeInteger(round) || value?.gameRound != null && (!Number.isSafeInteger(value.gameRound) || round <= value.gameRound))
    throw new TypeError('A timed constraint requires a later effective round');
  return round;
}
export const timedWindow = activation => at(effectiveRound(activation));
export const waiting = (activation, kind, key, outcome = { state: 'unknown', source: 'resolution', reason: 'awaiting_target' }) =>
  ({ state: 'need', needs: [need(activation, outcome, { kind, key,
    blocks: ['playing->postgame', 'playing->settlement', 'postgame->settlement', 'settlement->committed'] })] });
export const emitTargets = (activation, rule, targets, gameRound, refs = [], throughRound = gameRound) => ({
  effects: targets.map(playerId => constraint(activation, 'restriction', playerId, rule, { round: gameRound, refs,
    discriminator: { playerId, gameRound, throughRound }, window: { fromRound: gameRound, throughRound },
    label: { key: rule } })), needs: [],
});
export function continuousConstraints(activation, ctx, rule, targets, refs = []) {
  const finish = ctx.timeline.finalRound();
  const window = intersect(activation.window, finish.state === 'known' ? until(finish.value) : whole());
  const boundaries = ctx.interactions.boundaries(window), effects = [];
  for (let index = 0; index < boundaries.length - 1; index++)
    effects.push(...emitTargets(activation, rule, targets, boundaries[index], refs, boundaries[index + 1] - 1).effects);
  return { effects, needs: [] };
}
