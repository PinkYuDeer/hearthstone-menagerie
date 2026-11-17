import { eliminationValues } from '#server/engine/rules/shared/fact-records.mjs';
/** 蜣螂：局后由上帝与最终前四各投一张记名票，再按终点酒馆等级独立加分。
 * 五票未齐不是零票；共生主体生效前已出局时整项无效，不要求投票。
 * 依据：主站 1107 图鉴与酒馆清道夫原规则；最后确认：2026-11-13。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need, effectKey } from '#server/engine/rules/kernel/effects.mjs';
import { factEventTime } from '#server/engine/rules/shared/terminal-effect.mjs';

// 图鉴：主站 1107 公开条目原文与照片署名逐字段保留，只改照片为动物键路径。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  id: 32,
  name: '蜣螂',
  emoji: '🪲',
  title: '玩屎大师',
  status: '新角色',
  skill: '酒馆清道夫',
  effect: '什么破烂，这是宝贝！',
  brief: '阵容再怪也有梦想！赛后由上帝和前四投票，票数决定加减分；终局酒馆等级越低，额外加分越多。',
  when: '局后申报',
  rules: '局后申报「酒馆清道夫」，裁判确认完赛后投票，须在赛后技能结算时全部投完。'
    + '上帝与最终第 1–4 名各 1 票（蜣螂在前四时也投），共 5 票，必须投、记名公开，'
    + '判定你本局是否在推粪球（包括但不限于非主流阵容、上限极低阵容）。'
    + '投票分：≥3 票 +2；2 票 0；≤1 票 −1.5。等级分：取你出局或夺冠瞬间的酒馆等级，'
    + '≤3 本 +1.5，4–5 本 +0.5，6 本 0。例：3 本、4 票 +3.5；6 本、1 票 −1.5；5 本、2 票 +0.5。',
  note: '局后登记出局或夺冠瞬间的酒馆等级；投票人在结算前完成记名投票，由裁判确认。',
  position: '别人看不上的，正是我的宝贝。',
  interactions: [
    "投票与等级只作用于实际技能主体，投票者不是技能目标；主体受免疫保护时，其投票分与等级分均被免疫；两条积分各自按护甲处理：加分减半、扣分免疫。",
    "复制取得酒馆清道夫时，以复制者为主体，单独为其阵容投票并判定等级；共生借用以共生者的阵容与等级判定；投票分、等级分分别反弹，给他人反弹者得反转后一半，不改变投票与等级事实。"
  ],
  changedVersion: '1107',
  photo: {
    id: 32,
    src: 'assets/animal-photos/dung-beetle.webp',
    source: 'https://commons.wikimedia.org/wiki/File:Flattened_Giant_Dung_Beetle_(Pachylomerus_femoralis)'
      + '_rolling_a_ball_of_elephant_dung_..._(46628617921).jpg',
    author: 'Bernard DUPONT from FRANCE',
    license: 'CC BY-SA 2.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/2.0',
    position: '50% 50%',
  },
};

// 参数：投票人数、阈值与终点等级分沿用主站，不改变加减分。
const params = {
  // 最终名次有投票资格的选手人数，单位：人。
  topVoters: 4,
  // 上帝与前四合计必须完成的记名票数，单位：票。
  voterCount: 5,
  // 终点酒馆等级下界，单位：本。
  minimumTier: 1,
  // 终点酒馆等级上界，单位：本。
  maximumTier: 6,
  // 票数达到此值时给正投票分，单位：票。
  winningVotes: 3,
  // 正投票分，单位：分。
  voteReward: 2,
  // 恰好两票的投票分，单位：分。
  voteNeutral: 0,
  // 至多一票的投票分，单位：分。
  votePenalty: -1.5,
  // 至多三本的等级分，单位：分。
  lowTierReward: 1.5,
  // 四至五本的等级分，单位：分。
  middleTierReward: 0.5,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', required: Object.keys(params), additionalProperties: false,
  properties: { topVoters: { type: 'integer', minimum: 1 }, voterCount: { type: 'integer', minimum: 1 },
    minimumTier: { type: 'integer', minimum: 1 }, maximumTier: { type: 'integer', minimum: 1 },
    winningVotes: { type: 'integer', minimum: 1 }, voteReward: { type: 'number' }, voteNeutral: { type: 'number' },
    votePenalty: { type: 'number' }, lowTierReward: { type: 'number' }, middleTierReward: { type: 'number' } } };

// 声明：局后一次申报出局或夺冠瞬间的酒馆等级，投票另记原始输入。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: ['post'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
  targets: { count: 0, allowSelf: false, directed: false },
  schema: { type: 'object', required: ['tavernTier'], additionalProperties: false, properties: {
    tavernTier: { type: 'integer', minimum: 1, maximum: 6, title: '终点酒馆等级',
      description: '出局或夺冠瞬间的酒馆等级。', placeholder: '请选择酒馆等级（1–6）' },
  } } };

// 事实：最终实际名次确定选民，真实淘汰或终局决定计分时点与共生窗口。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 八名选手完整最终名次，必须齐全后才确定前四投票人。
  'placement.final',
  // 技能主体真实淘汰回合，生效前已出局时整项不适用。
  'eliminationRound',
  // 冠军及缺少单独出局时点的原生能力使用的真实终局回合。
  'game.terminal',
];

// 交互：事实不被反弹，投票分与等级分作为独立两笔普通技能分处理。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
  armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' };

// 登记与核对：记名投票只能本人投自己的选手票，裁判可代投上帝或前四并保留审计。
function eligibleVoters(room) {
  const rankings = room.current?.rankings ?? [];
  const ids = (room.roster.players ?? []).map(player => player.id);
  if (rankings.length !== 8 || new Set(rankings).size !== 8 || rankings.some(id => !ids.includes(id))) return [];
  return [{ kind: 'god', id: room.roster?.god?.id ?? 'god' },
    ...rankings.slice(0, params.topVoters).map(id => ({ kind: 'player', id }))];
}
const ballotKey = voter => ({ registrationId: 'ballot', voterKind: voter.kind, voterId: voter.id });
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'declaration', kind: 'declaration', actors: ['owner'], phases: ['postgame'], command: 'request_skill' },
  { id: 'god-declaration', kind: 'declaration', actors: ['judge'], phases: ['postgame'], command: 'request_god_skill' },
  { id: 'ballot', kind: 'fact-record', actors: ['audience', 'judge'], phases: ['postgame', 'settlement'],
    command: 'record_animal_input', visibility: 'public',
    schema: { type: 'object', title: '酒馆清道夫 · 记名投票', required: ['vote'], additionalProperties: false,
      properties: { vote: { type: 'boolean', title: '本局阵容是否在推粪球？' } } },
    participants({ room, instance, use }) {
      const death = eliminationValues(room)[instance.subject];
      if (instance.grantWindow.from > 1 && Number.isSafeInteger(death) && death < instance.grantWindow.from) return [];
      const needs = room.current.ruleProjection?.lifecycle?.needs ?? [];
      return eligibleVoters(room).map(participant => {
        const query = { kind: 'ability.input', op: 'get', key: ballotKey(participant) };
        const key = effectKey({ instance, use }, 'need.ability.input', query);
        return { participant, blocking: needs.some(row => row.key === key) ? '结算前需要这名投票人的记名票' : null };
      });
    },
    authorize({ actor, participant }) {
      return actor.role === 'judge' || actor.role === 'player'
        && participant.kind === 'player' && actor.playerId === participant.id;
    },
    basis({ participant }) { return { voterKind: participant.kind, voterId: participant.id }; },
  },
];

// 记录：只暴露当局真实上帝席身份，票和更正仍由通用 abilityInputs 审计读取。
const records = {
  decisions(room, _use, { id }) {
    return [{ kind: 'ballotAudience', useId: id.useId, instanceId: id.instanceId, godId: room.roster?.god?.id ?? 'god' }];
  },
};

// 计分：先排除生效前淘汰，再核实完整排名、五票和终点等级；未知输入不补零。
function timingFor(activation, ctx) {
  const subject = activation.instance.subject, death = ctx.timeline.eliminationRound(subject);
  if (death.state === 'known' && death.value < activation.window.from) return { inactive: true, needs: [] };
  if (death.state === 'conflict') return { needs: [need(activation, death,
    { kind: 'eliminationRound', key: { playerId: subject } })] };
  if (death.state === 'known') return { round: death.value, refs: death.refs ?? [],
    eventTime: factEventTime('eliminationRound', { playerId: subject }), needs: [] };
  const rank = ctx.placement.rankOf(subject);
  if (activation.window.from > 1 && !(rank.state === 'known' && rank.value === 1)) return {
    needs: [need(activation, death, { kind: 'eliminationRound', key: { playerId: subject } })],
  };
  const terminal = ctx.timeline.finalRound();
  if (terminal.state !== 'known') return { needs: [need(activation, terminal,
    { kind: 'game.terminal', key: { kind: 'rules' } })] };
  if (terminal.value < activation.window.from) return { inactive: true, needs: [] };
  return { round: terminal.value, refs: terminal.refs ?? [], eventTime: factEventTime('game.terminal', { kind: 'rules' }), needs: [] };
}
function ballotFor(activation, ctx) {
  const placements = ctx.players.map(({ id }) => ({ id, outcome: ctx.placement.rankOf(id) }));
  const needs = placements.filter(row => row.outcome.state !== 'known').map(row => need(activation, row.outcome,
    { kind: 'placement.final', key: { playerId: row.id } }));
  if (needs.length) return { needs };
  const ranks = placements.map(row => row.outcome.value);
  if (placements.length !== 8 || new Set(ranks).size !== 8 || ranks.some(rank => !Number.isSafeInteger(rank) || rank < 1 || rank > 8)) {
    return { needs: [need(activation, { state: 'conflict', source: 'placement', reason: 'incomplete_ballot_rankings' },
      { kind: 'placement.final', key: {} })] };
  }
  const voters = [{ kind: 'god', id: ctx.game.godId }, ...placements.toSorted((left, right) => left.outcome.value - right.outcome.value)
    .slice(0, ctx.params.topVoters).map(row => ({ kind: 'player', id: row.id }))];
  const latest = new Map();
  for (const row of (ctx.records.facts?.abilityInputs ?? []).filter(row => row.registrationId === 'ballot'
    && row.instanceId === activation.instance.instanceId && (activation.use?.id == null || row.useId === activation.use.id))) {
    const participant = row.participant;
    if (!participant || !voters.some(voter => voter.kind === participant.kind && voter.id === participant.id)
        || row.basis?.voterKind !== participant.kind || row.basis?.voterId !== participant.id
        || row.scope?.roomId !== ctx.scope.roomId || row.scope?.roomRound !== ctx.scope.roomRound
        || (row.scope.attemptId ?? null) !== ctx.scope.attemptId || (row.scope.gameUuid ?? null) !== ctx.scope.gameUuid) continue;
    latest.set(JSON.stringify([participant.kind, participant.id]), row);
  }
  const missing = voters.filter(voter => typeof latest.get(JSON.stringify([voter.kind, voter.id]))?.payload?.vote !== 'boolean');
  if (voters.length !== ctx.params.voterCount || missing.length) return { needs: missing.map(voter =>
    need(activation, { state: 'unknown', source: 'record', reason: 'ballot_vote_missing' },
      { kind: 'ability.input', key: ballotKey(voter) })) };
  return { needs: [], yesCount: voters.filter(voter => latest.get(JSON.stringify([voter.kind, voter.id])).payload.vote).length,
    refs: [...placements.flatMap(row => row.outcome.refs ?? []), ...[...latest.values()].map(row => ({ kind: 'ability.input',
      identity: { recordId: row.id }, key: { useId: row.useId, registrationId: 'ballot', participant: row.participant },
      source: 'human', visibility: 'public' }))] };
}
export default defineAnimal({
  key: 'dung-beetle', status: 'released', archetype: 'postgameAction', catalog,
  params, paramsSchema, declare, uses, interactions, registrations, records,
  emit(activation, ctx) {
    const timing = timingFor(activation, ctx);
    if (timing.inactive) return { effects: [note(activation, 'inactive', { label: { key: 'beforeEntry' } })], needs: [] };
    if (timing.needs.length) return { effects: [], needs: timing.needs };
    const ballot = ballotFor(activation, ctx);
    if (ballot.needs.length) return { effects: [], needs: ballot.needs };
    const tier = activation.use?.payload?.tavernTier;
    if (!Number.isSafeInteger(tier) || tier < ctx.params.minimumTier || tier > ctx.params.maximumTier)
      return { effects: [], needs: [need(activation, { state: 'unknown', source: 'record', reason: 'terminal_tier_missing' },
        { kind: 'ability.input', key: { field: 'tavernTier' } })] };
    const voteScore = ballot.yesCount >= ctx.params.winningVotes ? ctx.params.voteReward
      : ballot.yesCount === 2 ? ctx.params.voteNeutral : ctx.params.votePenalty;
    const tierScore = tier <= 3 ? ctx.params.lowTierReward : tier <= 5 ? ctx.params.middleTierReward : 0;
    const options = { round: timing.round, eventTime: timing.eventTime, refs: [...timing.refs, ...ballot.refs] };
    return { effects: [score(activation, 'vote', activation.instance.subject, voteScore,
      { ...options, label: { key: 'vote', args: { yesCount: ballot.yesCount } } }),
    score(activation, 'tier', activation.instance.subject, tierScore,
      { ...options, label: { key: 'tier', args: { tier } } })], needs: [] };
  },
  // 文案与演示：原投票阈值与等级分说明，未齐票时不宣称结算完成。
  present: { catalogKey: 'dung-beetle', formKey: 'dung-beetle', texts: {
    vote: ({ yesCount }) => `酒馆清道夫·投票：${yesCount}/5 票认定在推粪球`,
    tier: ({ tier }) => `酒馆清道夫·等级：终点酒馆等级 ${tier} 本`,
    beforeEntry: '共生者在技能生效前已经出局，酒馆清道夫不生效，无需投票',
  } },
});
