/** 刺猬：单回合达标伤害，每名实际攻击者在本能力内只扣一次。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { intersect, until } from '#server/engine/rules/kernel/windows.mjs';
import { canonicalText } from '#server/engine/rules/shared/immutable.mjs';
const params = { minDamage: 10, penalty: -1 };
const refsOf = refs => [...new Map(refs.map(ref => [canonicalText(ref), ref])).entries()]
  .sort(([a], [b]) => a.localeCompare(b)).map(([, ref]) => ref);
export default defineAnimal({
  catalog: { id: 21, name: '刺猬' },
  key: 'hedgehog', status: 'released', archetype: 'passiveTrigger', uses: ['damage', 'game.terminal'],
  interactions: { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  params, paramsSchema: { type: 'object', required: Object.keys(params), additionalProperties: false,
    properties: { minDamage: { type: 'number', minimum: 0 }, penalty: { type: 'number', maximum: 0 } } },
  declare: { stages: [], charges: 0, acceptance: 'auto', targets: { count: 0, allowSelf: false, directed: false },
    crossGame: { noRepeatTarget: false }, schema: { type: 'object', properties: {}, additionalProperties: false } },
  present: { catalogKey: 'hedgehog', formKey: null, texts: {
    hit: ({ subject, minDamage }) => `反甲：对${subject}单回合造成至少${minDamage}伤害，同一攻击者本能力仅扣一次`,
    noTrigger: '反甲：完整证据确认没有符合条件的单回合伤害', outsideWindow: '反甲：伤害不在能力有效窗口内',
  } },
  emit(activation, ctx) {
    const subject = activation.instance.subject, terminal = ctx.timeline.finalRound();
    if (terminal.state === 'conflict') return { effects: [], needs: [need(activation, terminal,
      { kind: 'game.terminal', key: { kind: 'rules' } })] };
    const window = terminal.state === 'known' ? intersect(activation.window, until(terminal.value)) : activation.window;
    const key = { playerId: subject }, observed = ctx.facts.observe('damage', window, key), grouped = new Map(), needs = [];
    for (const item of observed.items) {
      if (item.state !== 'known') { needs.push(need(activation, item, { kind: 'damage', op: 'list', window, key })); continue; }
      const hit = item.value;
      if (hit.outcome != null && hit.outcome !== 'loss') continue;
      if (!Number.isFinite(hit.damage)) {
        needs.push(need(activation, { ...item, state: 'unknown', value: null, reason: 'damage_value_missing' },
          { kind: 'damage', op: 'list', window, key })); continue;
      }
      if (hit.damage < ctx.params.minDamage) continue;
      const previous = grouped.get(hit.killerId), rounds = [previous?.gameRound, hit.gameRound].filter(value => value != null);
      grouped.set(hit.killerId, { ...hit, gameRound: rounds.length ? Math.min(...rounds) : null,
        refs: refsOf([...(previous?.refs ?? []), ...item.refs]) });
    }
    if (needs.length) return { effects: [], needs };
    if (grouped.size) return { effects: [...grouped.values()].map(hit => score(activation, 'damage', hit.killerId,
      ctx.params.penalty, { round: hit.gameRound, refs: hit.refs, ...(hit.gameRound == null ? { timing: hit.timing } : {}),
        label: { key: 'hit', args: { subject, minDamage: ctx.params.minDamage } } })), needs: [] };
    const coverage = ctx.facts.coverage('damage', window, key);
    if (coverage.state !== 'known') return { effects: [], needs: [need(activation, coverage,
      { kind: 'damage', op: 'coverage', window, key })] };
    return { effects: [note(activation, 'no-trigger', { refs: refsOf([...observed.refs, ...coverage.refs]),
      label: { key: 'noTrigger' } })], needs: [] };
  },
});
