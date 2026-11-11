/** 猫头鹰：白昼失利与黑夜胜利计分，黄昏不产生事件。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { GAME_ROUND_MAX } from '#server/engine/rules/contracts.mjs';
import { score, need } from '#server/engine/rules/kernel/effects.mjs';
import { intersect, until, rounds, isEmpty } from '#server/engine/rules/kernel/windows.mjs';

const params = { minBoundaryRound: 6, dayPenalty: -0.5, nightReward: 0.5 };
function declaration(payload, ctx) {
  if (!Number.isSafeInteger(payload?.gameRound) || payload.gameRound < ctx.params.minBoundaryRound || payload.gameRound > GAME_ROUND_MAX)
    throw new TypeError('Invalid owl declaration');
  return payload.gameRound;
}
export default defineAnimal({
  catalog: { id: 23, name: '猫头鹰' },
  key: 'owl', status: 'released', archetype: 'declaredScore', uses: ['battle.result', 'game.terminal'],
  interactions: { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  params, paramsSchema: { type: 'object', required: Object.keys(params), additionalProperties: false,
    properties: { minBoundaryRound: { type: 'integer', minimum: 1 }, dayPenalty: { type: 'number', maximum: 0 },
      nightReward: { type: 'number', minimum: 0 } } },
  declare: { stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
    targets: { count: 0, allowSelf: true, directed: false },
    schema: { type: 'object', required: ['gameRound'], additionalProperties: false,
      properties: { gameRound: { type: 'integer', minimum: params.minBoundaryRound, maximum: GAME_ROUND_MAX,
        title: '黄昏回合', description: '选择第6回合或更晚的黄昏回合；之前为白昼，之后为黑夜，黄昏本身不计分。',
        placeholder: '请输入黄昏回合（6–100）' } } }, validate(payload, ctx) { declaration(payload, ctx); } },
  present: { catalogKey: 'owl', formKey: 'owl_declaration', texts: {
    battle: ({ gameRound, day, outcome }) => `梦呓：第${gameRound}回合${day ? '白昼' : '黑夜'}，战斗结果${outcome}`,
    outsideWindow: '梦呓：战斗不在能力有效窗口内',
  } },
  emit(activation, ctx) {
    const boundary = declaration(activation.use?.payload, ctx), terminal = ctx.timeline.finalRound();
    const terminalNeed = () => need(activation, terminal, { kind: 'game.terminal', key: { kind: 'rules' } });
    const active = terminal.state === 'known' ? intersect(activation.window, until(terminal.value)) : activation.window;
    const window = intersect(active, rounds(Array.from({ length: GAME_ROUND_MAX }, (_, index) => index + 1).filter(round => round !== boundary)));
    if (isEmpty(window)) return { effects: [], needs: [] };
    const key = { requestId: activation.use.useId, playerId: activation.instance.subject };
    const reports = ctx.facts.list('battle.result', window, key);
    if (reports.state !== 'known') return { effects: [], needs: [need(activation, reports,
      { kind: 'battle.result', key, op: 'list', window }), ...(terminal.state === 'known' ? [] : [terminalNeed()])] };
    const effects = [];
    for (const item of reports.items ?? []) {
      const battle = item.value, subject = activation.instance.subject;
      if (typeof battle.id !== 'string' || !battle.id || battle.playerId !== subject || battle.opponentId === subject
        || !ctx.players.some(player => player.id === battle.opponentId)
        || !Number.isSafeInteger(battle.gameRound) || !['win', 'loss', 'tie'].includes(battle.outcome))
        throw new TypeError('Invalid owl battle fact');
      // Preserve the current v2 combat proof's exclusion of ghost opponents.
      // The observed battle remains in the fact pool without 梦呓 scoring.
      if (battle.ghost === true) continue;
      const day = battle.gameRound < boundary;
      const delta = day && battle.outcome === 'loss' ? ctx.params.dayPenalty : !day && battle.outcome === 'win' ? ctx.params.nightReward : 0;
      for (const recipient of [subject, battle.opponentId]) effects.push(score(activation, 'battle', recipient, delta,
        { discriminator: { id: battle.id, recipient }, round: battle.gameRound,
          refs: [...item.refs, ...terminal.refs], label: { key: 'battle', args: { ...battle, day } } }));
    }
    // An all-zero 梦呓 leaves no trace entries; its irrelevant endpoint is not a gate.
    if (!effects.some(effect => effect.delta !== 0)) return { effects: [], needs: [] };
    if (terminal.state !== 'known') return { effects: [], needs: [terminalNeed()] };
    return { effects, needs: [] };
  },
});
