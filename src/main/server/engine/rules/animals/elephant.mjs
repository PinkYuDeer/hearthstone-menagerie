/** 大象：图鉴“庇护”、架构 §10、用户D3；规则1013/v2，确认2026-11-03。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { factEventTime } from '#server/engine/rules/shared/terminal-effect.mjs';

export default defineAnimal({
  catalog: { id: 2, name: '大象' },
  key: 'elephant', archetype: 'passiveTrigger', status: 'released',
  uses: ['placement.final', 'eliminationRound'],
  interactions: { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  params: { promote: 2, minRank: 4 },
  paramsSchema: { type: 'object', required: ['promote', 'minRank'], additionalProperties: false,
    properties: { promote: { type: 'integer', minimum: 1 }, minRank: { type: 'integer', minimum: 1 } } },
  declare: { stages: [], charges: 0, acceptance: 'auto', targets: { count: 0, allowSelf: false, directed: false },
    crossGame: { noRepeatTarget: false }, schema: { type: 'object', properties: {}, additionalProperties: false } },
  present: { catalogKey: 'elephant', formKey: null, texts: {
    promote: ({ rank, promotedRank }) => `庇护：第${rank}名按第${promotedRank}名积分`,
    top: '庇护：最终名次无需提升', outsideWindow: '本次淘汰不在能力有效窗口内',
  } },
  emit(activation, ctx) {
    const subject = activation.instance.subject;
    const placement = ctx.placement.rankOf(subject);
    if (placement.state !== 'known') return { effects: [], needs: [need(activation, placement,
      { kind: 'placement.final', key: { playerId: subject } })] };
    if (placement.value < ctx.params.minRank) return { effects: [note(activation, 'promotion', { label: { key: 'top' } })], needs: [] };
    const elimination = ctx.timeline.eliminationRound(subject);
    // Native full-game promotion depends only on placement. An unknown death
    // is not an invented late round and does not introduce an unrelated gate.
    // A delayed grant needs the actual time to decide entry eligibility.
    if (activation.window.from > 1 && elimination.state !== 'known') return { effects: [], needs: [need(activation, elimination,
      { kind: 'eliminationRound', key: { playerId: subject } })] };
    const rank = placement.value, promotedRank = rank - ctx.params.promote;
    return { effects: [score(activation, 'promotion', subject,
      ctx.placement.base(promotedRank) - ctx.placement.base(rank), {
        round: elimination.state === 'known' ? elimination.value : null,
        eventTime: factEventTime('eliminationRound', { playerId: subject }),
        label: { key: 'promote', args: { rank, promotedRank } }, refs: placement.refs ?? [],
      })], needs: [] };
  },
});
