/** 熊猫：名次低于主体者加分，高于主体者扣分，自己夺冠时额外加分。
 * 同时出局与逐人修正仅采用当前裁判裁定，默认不等待额外裁定。
 * 依据：图鉴「团宠」、用户 D5 与清单 2.6；最后确认：2026-11-03。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { scoreAtTerminal, factEventTime } from '#server/engine/rules/shared/terminal-effect.mjs';
import { animalObligation } from '#server/engine/rules/shared/postgame-obligations.mjs';

// 图鉴：完整保留执行后公开条目与照片署名，不改原文字。
const catalog = {
  id: 20,
  name: '熊猫',
  title: '一代宗师',
  status: '',
  skill: '团宠',
  effect: '熊猫护佑，名次两侧有奖有罚',
  brief: '名次低于你者 +1 分，高于你者 −1 分。',
  when: '进入对局自动生效',
  rules: '进入对局自动生效。最终名次低于你的其他玩家各 +1 分，高于你的其他玩家各 −1 分；自己为第 1 名时额外 +1 分，否则自身不加减分。',
  note: '默认按最终名次判断先后；只有裁判主动登记同时出局时另行裁定，无需等待时点确认。',
  position: '国宝控场不带怕的。',
  interactions: [
    '团宠按每位积分接收者分别处理熊「巨型」免疫、乌龟「玄甲回响」和臭鼬「反弹」；0 分不反转。',
    '首局上帝「共生」借用团宠时，不追溯共生生效前已淘汰者的团宠积分。',
  ],
  changedVersion: '1007',
  photo: {
    id: 20,
    src: 'assets/animal-photos/20.webp',
    source: 'https://commons.wikimedia.org/wiki/File:Ailuropoda_melanoleuca.jpg',
    author: '20041027 tatsu',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    position: '50% 65%',
  },
};

// 参数：夺冠条件与逐人团宠分，保持原数值。
const params = {
  // 技能主体触发自身额外奖励的最终名次，单位：名次。
  winnerRank: 1,
  // 名次较低者或夺冠主体的奖励，单位：分/人。
  reward: 1,
  // 名次较高者的惩罚，单位：分/人。
  penalty: -1,
};
const paramsSchema = { type: 'object', required: Object.keys(params), additionalProperties: false,
  properties: { winnerRank: { type: 'integer', minimum: 1 }, reward: { type: 'number', minimum: 0 },
    penalty: { type: 'number', maximum: 0 } } };

// 声明：进入对局自动生效，不接受主动申请或目标。
const declare = { stages: [], charges: 0, acceptance: 'auto', targets: { count: 0, allowSelf: false, directed: false },
  crossGame: { noRepeatTarget: false }, schema: { type: 'object', properties: {}, additionalProperties: false } };

// 事实：真实名次决定分数方向，淘汰与终局时点决定晚授予是否生效。
const uses = [
  // 主体与各接收者的真实最终名次，用于高低关系与自身夺冠判断。
  'placement.final',
  // 各接收者的真实淘汰回合，用于排除共生生效前已出局者。
  'eliminationRound',
  // 真实或推导终局，为冠军及主体提供原计分时点。
  'game.terminal',
];

// 交互：团宠逐个接收者处理免疫、反弹和护甲，复制与共生各保留来源。
const interactions = { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
  armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' };

// 登记与核对：原基础事实账本与可选裁判裁定，不把未裁定伪造为已确认。
const registrations = [
  { id: 'placement', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'placement.final' },
  { id: 'elimination', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'eliminationRound', when: { activationFromAfter: 1 } },
  { id: 'terminal', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'game.terminal' },
  { id: 'simultaneous-ruling', kind: 'review', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'adjudicate_panda' },
];

// 计分：先读取当前有效裁定，再按每位真实接收者的名次与生效窗口分别发出分数。
function rulingFor(activation, ctx) {
  // Optional rulings that no longer belong to the current scope are audit
  // history. Default placement scoring does not wait for a new ruling.
  const rows = ctx.resolutions.filter(row => row.kind === 'pandaRuling' && row.state !== 'unknown');
  if (rows.length > 1) return { needs: [need(activation,
    { state: 'conflict', source: 'resolution', reason: 'panda_ruling_ambiguous' }, { kind: 'panda.ruling' })] };
  const row = rows[0];
  if (row && row.state !== 'known') return { needs: [need(activation, { ...row, source: 'resolution' },
    { kind: 'panda.ruling', key: { instanceId: activation.instance.instanceId } })] };
  const overrides = row?.overrides ?? [], simultaneous = row?.simultaneousPlayerIds ?? [];
  const valid = id => ctx.players.some(player => player.id === id);
  if (!Array.isArray(overrides) || !Array.isArray(simultaneous) || simultaneous.some(id => !valid(id))
    || new Set(simultaneous).size !== simultaneous.length || new Set(overrides.map(item => item.playerId)).size !== overrides.length
    || overrides.some(item => !valid(item.playerId) || item.playerId === activation.instance.subject
      || ![ctx.params.penalty, 0, ctx.params.reward].includes(item.delta))) throw new TypeError('Invalid panda ruling');
  const refs = row?.refs ?? [];
  return { needs: [], overrides: new Map(overrides.map(item => [item.playerId, item])), simultaneous: new Set(simultaneous), refs };
}
export default defineAnimal({
  catalog, key: 'panda', status: 'released', archetype: 'passiveTrigger',
  uses, interactions, params, paramsSchema, declare, registrations,
  execution: { obligations(activation, ctx) {
    const ruling = ctx.resolutions.find(row => row.kind === 'pandaRuling' && row.state === 'known'
      && !row.withdrawn && row.provenance?.recordType === 'judgeUpdate');
    return [animalObligation(activation, { kind: 'decide', slot: 'simultaneous', audience: ['judge'], blocks: [],
      content: { placements: ctx.players.map(({ id }) => ({ playerId: id, rank: ctx.placement.rankOf(id).value })) },
      resolved: !!ruling, resolution: ruling ?? null })];
  } },
  emit(activation, ctx) {
    const subject = activation.instance.subject, own = ctx.placement.rankOf(subject), ruling = rulingFor(activation, ctx);
    if (own.state !== 'known') return { effects: [], needs: [need(activation, own,
      { kind: 'placement.final', key: { playerId: subject } })] };
    if (ruling.needs.length) return { effects: [], needs: ruling.needs };
    const delayed = activation.window.from > 1;
    // Entry membership is per recipient; one terminal round cannot decide it.
    const entry = delayed && Array.isArray(ctx.binding?.confirmedAlivePlayerIds) ? new Set(ctx.binding.confirmedAlivePlayerIds) : null;
    const effects = [], needs = [];
    for (const { id } of ctx.players) {
      const rank = ctx.placement.rankOf(id), death = ctx.timeline.eliminationRound(id);
      if (rank.state !== 'known') { needs.push(need(activation, rank, { kind: 'placement.final', key: { playerId: id } })); continue; }
      if (delayed && (entry && !entry.has(id) || death.state === 'known' && death.value < activation.window.from)) {
        effects.push(note(activation, 'placement', { recipient: id, discriminator: id, refs: [...rank.refs, ...(death.refs ?? [])],
          label: { key: 'beforeEntry' } })); continue;
      }
      if (id !== subject && ruling.simultaneous.has(id) && !ruling.overrides.has(id)) {
        effects.push(note(activation, 'placement', { recipient: id, discriminator: id, refs: ruling.refs, label: { key: 'simultaneous' } })); continue;
      }
      let delta, label, round = death.state === 'known' ? death.value : null, eventTime = factEventTime('eliminationRound', { playerId: id }),
        refs = [...own.refs, ...(id === subject ? [] : rank.refs), ...(death.refs ?? []), ...ruling.refs];
      const override = ruling.overrides.get(id);
      if (override) { delta = override.delta; label = 'ruling'; }
      else if (id === subject) { delta = own.value === ctx.params.winnerRank ? ctx.params.reward : 0; label = delta ? 'winner' : 'own'; }
      else { delta = rank.value > own.value ? ctx.params.reward : ctx.params.penalty; label = rank.value > own.value ? 'below' : 'above'; }
      // The winner is never eliminated: its placement happens at the game end, whatever the window
      // (an elimination-round time would stay unknown and leave a partial interceptor undecidable).
      if (id === subject || rank.value === ctx.params.winnerRank) {
        const timing = scoreAtTerminal(activation, ctx.timeline.finalRound());
        if (timing.needs.length) { needs.push(...timing.needs); continue; }
        round = timing.round; eventTime = timing.eventTime; refs = [...refs, ...timing.refs];
      } else if (delayed && death.state !== 'known') {
        needs.push(need(activation, death, { kind: 'eliminationRound', key: { playerId: id } })); continue;
      }
      effects.push(score(activation, 'placement', id, delta, { round, eventTime, refs, label: { key: label },
        ...(id === subject ? {} : { displayRound: death.state === 'known' ? death.value : null }) }));
    }
    return { effects, needs };
  },
  // 文案与演示：保留原提示函数与文字，无专属演示数据。
  present: { catalogKey: 'panda', formKey: null, texts: {
    below: '团宠：最终名次低于技能主体', above: '团宠：最终名次高于技能主体',
    winner: '团宠：自己夺冠', own: '团宠：自己未夺冠，不自动加减分',
    simultaneous: '团宠：裁判确认同时出局', ruling: '团宠：采用裁判更正',
    beforeEntry: '团宠：共生生效前已淘汰，不追溯积分', outsideWindow: '团宠：本次不在能力有效窗口内',
  } },
});
