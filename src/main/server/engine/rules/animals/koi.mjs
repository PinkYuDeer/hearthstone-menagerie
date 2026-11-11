/** 锦鲤：图鉴“好运来”、清单2.6，1013/v2；只读已锁定骰子。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, need } from '#server/engine/rules/kernel/effects.mjs';
import { scoreAtTerminal } from '#server/engine/rules/shared/terminal-effect.mjs';

const params = { diceCount: 2, minimumDie: 1, maximumDie: 6, negativeThrough: 2, divisor: 2, doubleMaximumReward: 6 };
export default defineAnimal({
  catalog: { id: 28, name: '锦鲤' },
  key: 'koi', status: 'released', archetype: 'postgameAction', uses: ['game.terminal'],
  interactions: { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  params, paramsSchema: { type: 'object', required: Object.keys(params), additionalProperties: false, properties: {
    diceCount: { type: 'integer', minimum: 1 }, minimumDie: { type: 'integer', minimum: 1 }, maximumDie: { type: 'integer', minimum: 1 },
    negativeThrough: { type: 'integer', minimum: 0 }, divisor: { type: 'number', minimum: 1 }, doubleMaximumReward: { type: 'number' },
  } },
  declare: { stages: ['post'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
    targets: { count: 0, allowSelf: false, directed: false },
    schema: { type: 'object', properties: {}, additionalProperties: false } },
  random: { dice: params.diceCount },
  present: { catalogKey: 'koi', formKey: 'koi_activation', texts: {
    roll: ({ dice, delta }) => `好运来：已锁定骰子 ${dice.join('、')}，得分 ${delta}`,
    outsideWindow: '好运来：终局不在本次能力有效窗口内',
  } },
  emit(activation, ctx) {
    const locks = ctx.locks.filter(lock => lock.kind === 'dice');
    const refs = locks.flatMap(lock => lock.refs ?? [])
      .toSorted((left, right) => JSON.stringify(left.identity).localeCompare(JSON.stringify(right.identity)));
    const invalid = locks.some(lock => !Array.isArray(lock.dice) || lock.dice.length !== ctx.params.diceCount
      || lock.dice.some(die => !Number.isSafeInteger(die) || die < ctx.params.minimumDie || die > ctx.params.maximumDie));
    if (!locks.length || invalid || new Set(locks.map(lock => JSON.stringify(lock.dice))).size !== 1) {
      const outcome = { state: locks.length ? 'conflict' : 'unknown', source: 'locks', refs,
        reason: locks.length ? 'dice_lock_conflict' : 'dice_lock_missing' };
      return { effects: [], needs: [need(activation, outcome,
        { kind: 'lock.dice', key: { useId: activation.use?.useId ?? null } })] };
    }
    const dice = locks[0].dice, [sign, magnitude] = dice;
    const delta = dice.every(die => die === ctx.params.maximumDie) ? ctx.params.doubleMaximumReward
      : (sign <= ctx.params.negativeThrough ? -magnitude : magnitude) / ctx.params.divisor;
    const timing = scoreAtTerminal(activation, ctx.timeline.finalRound());
    if (timing.needs.length) return { effects: [], needs: timing.needs };
    return { effects: [score(activation, 'roll', activation.instance.subject, delta,
      { round: timing.round, eventTime: timing.eventTime, refs: [...refs, ...timing.refs], label: { key: 'roll', args: { dice, delta } } })], needs: [] };
  },
});
