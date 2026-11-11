/** 蝮蛇：图鉴“毒液”、D3/清单2.6；1013/v2，只读已确认目标。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';

const params = { hitCount: 1, minimumRound: 1, maximumRound: 100, minimumRank: 1, maximumRank: 8,
  selfReward: 2, otherPenalty: -2 };
function declaredHit(payload, ctx) {
  const hits = payload?.hits;
  const hit = Array.isArray(hits) && hits.length === ctx.params.hitCount ? { ...hits[0],
    ...(payload.gameRound == null ? {} : { gameRound: payload.gameRound }),
    ...(payload.targetRank == null ? {} : { targetRank: payload.targetRank }) } : payload;
  if (Array.isArray(hits) && hits.length !== ctx.params.hitCount || !hit
    || !Number.isSafeInteger(hit.gameRound) || hit.gameRound < ctx.params.minimumRound || hit.gameRound > ctx.params.maximumRound
    || !Number.isSafeInteger(hit.targetRank) || hit.targetRank < ctx.params.minimumRank || hit.targetRank > ctx.params.maximumRank)
    throw new TypeError('Viper requires one valid round and contemporaneous rank');
  return { gameRound: hit.gameRound, targetRank: hit.targetRank };
}
export default defineAnimal({
  catalog: { id: 13, name: '蝮蛇' },
  key: 'viper', status: 'released', archetype: 'declaredDeferredTarget', uses: [],
  interactions: { targeting: 'bearBlocks', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  params, paramsSchema: { type: 'object', required: Object.keys(params), additionalProperties: false, properties: {
    hitCount: { type: 'integer', minimum: 1, maximum: 1 }, minimumRound: { type: 'integer', minimum: 1 },
    maximumRound: { type: 'integer', minimum: 1 }, minimumRank: { type: 'integer', minimum: 1 },
    maximumRank: { type: 'integer', minimum: 1 }, selfReward: { type: 'number', minimum: 0 },
    otherPenalty: { type: 'number', maximum: 0 },
  } },
  declare: { stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
    targets: { count: 1, allowSelf: true, directed: true, deferred: true },
    schema: { type: 'object', required: ['gameRound', 'targetRank'], additionalProperties: false, properties: {
      gameRound: { type: 'integer', minimum: params.minimumRound, maximum: params.maximumRound,
        title: '命中回合', description: '指定毒液命中的游戏回合。', placeholder: '请输入游戏回合（1–100）' },
      targetRank: { type: 'integer', minimum: params.minimumRank, maximum: params.maximumRank,
        title: '当时名次', description: '指定该回合排行榜上的名次，目标按真实榜单确定。', placeholder: '请选择当时名次（1–8）' },
    } }, validate: declaredHit },
  present: { catalogKey: 'viper', formKey: 'viper_declaration', inactiveNoticeKeys: ['beforeEntry'], texts: {
    hit: ({ gameRound, targetRank }) => `毒液：确认第${gameRound}回合当时第${targetRank}名`,
    self: ({ gameRound, targetRank }) => `毒液：第${gameRound}回合当时第${targetRank}名为自己，改为加分`,
    beforeEntry: '毒液：声明回合早于共生生效，不产生分数',
    outsideWindow: '毒液：命中不在本次能力有效窗口内',
  } },
  resolve(activation, ctx) {
    const hit = declaredHit(activation.use?.payload, ctx), rows = ctx.resolutions.filter(row => row.kind === 'viperTarget' && row.hitIndex === 0);
    const refs = rows.flatMap(row => row.refs ?? []);
    // An early declaration is already inactive and must not ask for its target.
    if (hit.gameRound < activation.window.from) return { state: 'bound', value: { inactive: true, refs } };
    if (rows.length === 1 && rows[0].pastGameEnd) return { state: 'notApplicable' };
    const row = rows[0], invalidDeclaration = row && (row.gameRound !== hit.gameRound || row.targetRank !== hit.targetRank);
    if (rows.length !== 1 || invalidDeclaration || row.state !== 'known') {
      const outcome = { state: rows.length > 1 || invalidDeclaration || row?.state === 'conflict' ? 'conflict' : 'unknown',
        source: 'resolution', reason: rows.length > 1 ? 'viper_target_ambiguous' : invalidDeclaration ? 'declaration_changed'
          : row?.reason ?? 'awaiting_target', refs };
      return { state: 'need', needs: [need(activation, outcome, { kind: 'viper.target',
        key: { useId: activation.use.useId, hitIndex: 0, ...hit },
        blocks: ['playing->postgame', 'playing->settlement', 'postgame->settlement', 'settlement->committed'] })] };
    }
    if (!ctx.players.some(player => player.id === row.targetId)) throw new TypeError('Invalid viper target');
    return { state: 'bound', value: { ...hit, targetId: row.targetId, refs } };
  },
  emit(activation, ctx, resolved) {
    if (resolved.inactive) return { effects: [note(activation, 'poison',
      { refs: resolved.refs, label: { key: 'beforeEntry' } })], needs: [] };
    const self = resolved.targetId === activation.instance.subject;
    return { effects: [score(activation, 'poison', resolved.targetId, self ? ctx.params.selfReward : ctx.params.otherPenalty,
      { round: resolved.gameRound, refs: resolved.refs, label: { key: self ? 'self' : 'hit',
        args: { gameRound: resolved.gameRound, targetRank: resolved.targetRank } } })], needs: [] };
  },
});
