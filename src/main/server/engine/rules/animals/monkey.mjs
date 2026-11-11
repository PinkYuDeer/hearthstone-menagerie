/** 猴子：图鉴“火眼金睛”、D3/清单2.6，1013/v2；仅八人名次竞猜。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, need } from '#server/engine/rules/kernel/effects.mjs';
import { scoreAtTerminal } from '#server/engine/rules/shared/terminal-effect.mjs';

const params = { predictionCount: 8, hitReward: 1 };
function predictionsFor(payload, ctx) {
  const predictions = payload?.predictions, ids = ctx.players.map(player => player.id);
  if (!Array.isArray(predictions) || predictions.length !== ctx.params.predictionCount
    || ids.length !== ctx.params.predictionCount || new Set(predictions.map(row => row.playerId)).size !== predictions.length
    || new Set(predictions.map(row => row.rank)).size !== predictions.length || predictions.some(row => !ids.includes(row.playerId)
      || !Number.isSafeInteger(row.rank) || row.rank < 1 || row.rank > ctx.params.predictionCount))
    throw new TypeError('Monkey requires a complete distinct placement prediction');
  return predictions;
}
export default defineAnimal({
  catalog: { id: 14, name: '猴子' },
  key: 'monkey', status: 'released', archetype: 'declaredScore', draft: { firstGameDrawable: false },
  uses: ['placement.final', 'game.terminal'],
  interactions: { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  params, paramsSchema: { type: 'object', required: ['predictionCount', 'hitReward'], additionalProperties: false,
    properties: { predictionCount: { type: 'integer', minimum: 1 }, hitReward: { type: 'number', minimum: 0 } } },
  declare: { stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
    targets: { count: 0, allowSelf: true, directed: false },
    schema: { type: 'object', required: ['predictions'], additionalProperties: false,
      properties: { predictions: { type: 'array', minItems: params.predictionCount, maxItems: params.predictionCount, uniqueItems: true,
        title: '八人名次竞猜', description: '为八名本房间选手分别填写名次，选手和名次均不得重复。', placeholder: '请填写完整的八人名次',
        items: { type: 'object', required: ['playerId', 'rank'], additionalProperties: false,
          title: '选手名次', description: '一名选手及其预测名次。', placeholder: '请选择选手并填写名次', properties: {
            playerId: { type: 'string', minLength: 1, title: '选手', description: '本房间中的一名选手。', placeholder: '请选择选手' },
            rank: { type: 'integer', minimum: 1, maximum: params.predictionCount,
              title: '预测名次', description: '该选手的预测最终名次，每个名次只能填写一次。', placeholder: '请输入名次（1–8）' },
          } } } } },
    validate(payload, ctx) { predictionsFor(payload, ctx); } },
  present: { catalogKey: 'monkey', formKey: 'monkey_declaration', texts: {
    prediction: ({ playerId, rank, hit }) => `火眼金睛：竞猜 ${playerId} 为第 ${rank} 名，${hit ? '猜中' : '未猜中'}`,
    outsideWindow: '火眼金睛：终局不在本次能力有效窗口内',
  } },
  emit(activation, ctx) {
    const predictions = predictionsFor(activation.use?.payload, ctx);
    const observations = predictions.map(prediction => ({ prediction, outcome: ctx.placement.rankOf(prediction.playerId) }));
    const needs = observations.filter(row => row.outcome.state !== 'known').map(({ prediction, outcome }) => need(activation, outcome,
      { kind: 'placement.final', key: { playerId: prediction.playerId } }));
    const timing = scoreAtTerminal(activation, ctx.timeline.finalRound());
    if (needs.length || timing.needs.length) return { effects: [], needs: [...needs, ...timing.needs] };
    return { effects: observations.map(({ prediction, outcome }) => {
      const hit = outcome.value === prediction.rank;
      return score(activation, 'prediction', activation.instance.subject, hit ? ctx.params.hitReward : 0,
        { discriminator: prediction.playerId, round: timing.round, eventTime: timing.eventTime, refs: [...outcome.refs, ...timing.refs],
          label: { key: 'prediction', args: { ...prediction, hit } } });
    }), needs: [] };
  },
});
