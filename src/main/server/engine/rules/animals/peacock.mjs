/** 孔雀：按声明回合与双方种族数量计算开屏得分。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { GAME_ROUND_MIN, GAME_ROUND_MAX } from '#server/engine/rules/contracts.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';

const params = { roundCount: 3, minTribes: 1, maxTribes: 2, minCount: 2, maxCount: 100, reward: 1, penalty: -1,
  tribes: ['野兽', '恶魔', '龙', '元素', '机械', '鱼人', '畸变怪', '海盗', '野猪人', '亡灵', '中立'] };
function declaration(payload, ctx) {
  const rounds = payload?.gameRounds, tribes = payload?.tribes;
  if (!Array.isArray(rounds) || rounds.length !== ctx.params.roundCount || new Set(rounds).size !== rounds.length
    || rounds.some(round => !Number.isSafeInteger(round) || round < GAME_ROUND_MIN || round > GAME_ROUND_MAX)
    || !Array.isArray(tribes) || tribes.length < ctx.params.minTribes || tribes.length > ctx.params.maxTribes
    || new Set(tribes).size !== tribes.length || tribes.some(tribe => !ctx.params.tribes.includes(tribe)))
    throw new TypeError('Invalid peacock declaration');
  return rounds.toSorted((left, right) => left - right);
}
export default defineAnimal({
  catalog: { id: 22, name: '孔雀' },
  key: 'peacock', status: 'released', archetype: 'declaredScore',
  uses: ['tribe.count', 'game.terminal'],
  interactions: { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  params, paramsSchema: { type: 'object', required: Object.keys(params), additionalProperties: false,
    properties: { roundCount: { type: 'integer', minimum: 1 }, minTribes: { type: 'integer', minimum: 1 },
      maxTribes: { type: 'integer', minimum: 1 }, minCount: { type: 'integer', minimum: 1 }, maxCount: { type: 'integer', minimum: 1 },
      reward: { type: 'number', minimum: 0 }, penalty: { type: 'number', maximum: 0 },
      tribes: { type: 'array', items: { type: 'string' } } } },
  declare: { stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
    targets: { count: 0, allowSelf: true, directed: false },
    schema: { type: 'object', required: ['gameRounds', 'tribes'], additionalProperties: false, properties: {
      gameRounds: { type: 'array', minItems: params.roundCount, maxItems: params.roundCount, uniqueItems: true,
        title: '开屏回合', description: '选择三个互不相同的游戏回合。', placeholder: '请选择三个开屏回合',
        items: { type: 'integer', minimum: GAME_ROUND_MIN, maximum: GAME_ROUND_MAX,
          title: '游戏回合', description: '一个开屏生效的游戏回合。', placeholder: '请输入游戏回合（1–100）' } },
      tribes: { type: 'array', minItems: params.minTribes, maxItems: params.maxTribes, uniqueItems: true,
        title: '开屏种族', description: '选择一至两个不同的随从种族。', placeholder: '请选择一至两个种族',
        items: { type: 'string', enum: params.tribes, title: '随从种族',
          description: '计入开屏数量的随从种族。', placeholder: '请选择种族' } },
    } }, validate(payload, ctx) { declaration(payload, ctx); } },
  present: { catalogKey: 'peacock', formKey: 'peacock_declaration', inactiveNoticeKeys: ['inactive'], texts: {
    battle: ({ gameRound, selfCount, opponentCount }) => `开屏：第${gameRound}回合，双方所选种族随从合计${selfCount}、${opponentCount}个`,
    inactive: '开屏：声明回合均不在本局计分窗口内', outsideWindow: '开屏：战斗不在能力有效窗口内',
  } },
  emit(activation, ctx) {
    const rounds = declaration(activation.use?.payload, ctx).filter(round => round >= activation.window.from && round <= activation.window.until);
    // All declared rounds can predate entry even when the terminal is unknown.
    if (!rounds.length) return { effects: [note(activation, 'inactive', { label: { key: 'inactive' } })], needs: [] };
    const terminal = ctx.timeline.finalRound();
    if (terminal.state !== 'known') return { effects: [], needs: [need(activation, terminal,
      { kind: 'game.terminal', key: { kind: 'rules' } })] };
    // D6: only scoring is suspended; the adapter's original report remains intact.
    const eligible = rounds.filter(round => round <= terminal.value), effects = [], needs = [];
    for (const gameRound of eligible) {
      const key = { playerId: activation.instance.subject, gameRound, tribes: activation.use.payload.tribes.toSorted() };
      const fact = ctx.facts.get('tribe.count', key);
      if (fact.state !== 'known') { needs.push(need(activation, fact, { kind: 'tribe.count', key })); continue; }
      const battle = fact.value, subject = activation.instance.subject;
      if (typeof battle.id !== 'string' || !battle.id || battle.playerId !== subject || battle.gameRound !== gameRound || battle.opponentId === subject
        || !ctx.players.some(player => player.id === battle.opponentId)
        || !Number.isSafeInteger(battle.selfCount) || battle.selfCount < 0 || battle.selfCount > ctx.params.maxCount
        || !Number.isSafeInteger(battle.opponentCount) || battle.opponentCount < 0 || battle.opponentCount > ctx.params.maxCount)
        throw new TypeError('Invalid peacock battle fact');
      const selfMet = battle.selfCount >= ctx.params.minCount, opponentMet = battle.opponentCount >= ctx.params.minCount;
      for (const [recipient, met] of [[subject, selfMet], [battle.opponentId, opponentMet]])
        effects.push(score(activation, 'battle', recipient, selfMet && opponentMet ? ctx.params.reward : met ? 0 : ctx.params.penalty,
          { discriminator: { id: battle.id, recipient }, round: gameRound,
            refs: [...fact.refs, ...terminal.refs], label: { key: 'battle', args: battle } }));
    }
    if (needs.length) return { effects: [], needs };
    return { effects: effects.length ? effects : [note(activation, 'inactive', { label: { key: 'inactive' }, refs: terminal.refs })], needs: [] };
  },
});
