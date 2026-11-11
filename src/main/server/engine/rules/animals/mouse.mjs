/** 鼠鼠：图鉴“偷梁换柱”、清单2.6；1013/v2，确认2026-11-03。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { scoreAtTerminal } from '#server/engine/rules/shared/terminal-effect.mjs';

const params = { disabledRank: 8, immuneTargetRank: 1 };
function nativePriority(activation, ctx, targetId) {
  if (activation.instance.sourceUseId == null) return { reserved: false, needs: [], refs: [] };
  const natives = ctx.instances.filter(instance => instance.animalKey === 'mouse' && instance.origin === 'native'
    && instance.state === 'active' && ctx.declarations.some(use => use.instanceId === instance.instanceId
      && use.kind !== 'copy' && use.status === 'approved' && !use.withdrawn && use.payload?.targetId === targetId));
  const needs = [];
  for (const instance of natives) {
    const placement = ctx.placement.rankOf(instance.subject);
    if (placement.state !== 'known') needs.push(need(activation, placement,
      { kind: 'placement.final', key: { playerId: instance.subject }, slot: 'nativePriority' }));
    else if (placement.value !== ctx.params.disabledRank) {
      const use = ctx.declarations.find(use => use.instanceId === instance.instanceId && use.kind !== 'copy'
        && use.status === 'approved' && !use.withdrawn && use.payload?.targetId === targetId);
      return { reserved: true, needs: [], refs: [...placement.refs,
        { kind: 'declaration', identity: { useId: use.useId }, key: { instanceId: instance.instanceId },
          source: 'recorded', visibility: 'public' }] };
    }
  }
  return { reserved: false, needs, refs: [] };
}
export default defineAnimal({
  catalog: { id: 3, name: '鼠鼠' },
  key: 'mouse', status: 'released', archetype: 'declaredScore',
  uses: ['placement.final', 'game.terminal'],
  interactions: { targeting: 'bearBlocks', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  params, paramsSchema: { type: 'object', required: Object.keys(params), additionalProperties: false,
    properties: { disabledRank: { type: 'integer', minimum: 1 }, immuneTargetRank: { type: 'integer', minimum: 1 } } },
  declare: { stages: ['pre'], charges: 1, acceptance: 'auto',
    targets: { count: 1, allowSelf: false, directed: true, field: 'targetId', onBoundSelf: 'ineffective' },
    schema: { type: 'object', required: ['targetId'], additionalProperties: false,
      properties: { targetId: { type: 'string', minLength: 1, title: '互换目标',
        description: '选择另一名本房间选手，不可与前一局的目标相同。', placeholder: '请选择互换名次积分的选手' } } },
    crossGame: { noRepeatTarget: true } },
  present: { catalogKey: 'mouse', formKey: 'mouse_declaration', inactiveNoticeKeys: ['boundSelf'], texts: {
    source: ({ targetId }) => `偷梁换柱：采用${targetId}的初始名次积分`,
    target: ({ subject }) => `偷梁换柱：采用${subject}的初始名次积分`,
    champion: '偷梁换柱：目标冠军，双方保留初始名次积分',
    disabled: '偷梁换柱：技能主体位于停用名次，双方保留初始名次积分',
    nativePriority: '偷梁换柱：同目标仅按有效原生鼠鼠互换结算',
    boundSelf: '偷梁换柱：预先指定的目标后来成为共生者，本次不生效',
    outsideWindow: '偷梁换柱：终局不在本次能力有效窗口内',
  } },
  emit(activation, ctx) {
    const subject = activation.instance.subject, targetId = activation.use?.payload.targetId;
    if (!ctx.players.some(player => player.id === targetId)) throw new TypeError('Invalid mouse target');
    // Prebinding self cancels the whole swap, before any placement/time need.
    if (targetId === subject) {
      if (activation.instance.origin !== 'symbiosis' || activation.use?.declaredBeforeBinding !== true)
        throw new TypeError('Invalid mouse self target');
      return { effects: [note(activation, 'swap', { label: { key: 'boundSelf' } })], needs: [] };
    }
    const own = ctx.placement.rankOf(subject), target = ctx.placement.rankOf(targetId);
    const needs = [{ playerId: subject, outcome: own }, { playerId: targetId, outcome: target }]
      .filter(row => row.outcome.state !== 'known').map(row => need(activation, row.outcome,
        { kind: 'placement.final', key: { playerId: row.playerId } }));
    if (needs.length) return { effects: [], needs };
    if (target.value === ctx.params.immuneTargetRank || own.value === ctx.params.disabledRank) {
      const key = target.value === ctx.params.immuneTargetRank ? 'champion' : 'disabled';
      return { effects: [subject, targetId].map(recipient => note(activation, 'swap',
        { recipient, discriminator: recipient, refs: [...own.refs, ...target.refs], label: { key } })), needs: [] };
    }
    const priority = nativePriority(activation, ctx, targetId);
    if (priority.needs.length) return { effects: [], needs: priority.needs };
    const timing = scoreAtTerminal(activation, ctx.timeline.finalRound());
    if (timing.needs.length) return { effects: [], needs: timing.needs };
    const difference = ctx.placement.base(target.value) - ctx.placement.base(own.value);
    const refs = [...own.refs, ...target.refs, ...priority.refs, ...timing.refs];
    return { effects: [score(activation, 'swap', subject, difference,
      { round: timing.round, eventTime: timing.eventTime, refs, label: { key: 'source', args: { targetId } } }),
    priority.reserved ? note(activation, 'swap', { recipient: targetId, discriminator: targetId,
      refs, label: { key: 'nativePriority' } }) : score(activation, 'swap', targetId, -difference,
      { round: timing.round, eventTime: timing.eventTime, refs, label: { key: 'target', args: { subject } } })], needs: [] };
  },
});
