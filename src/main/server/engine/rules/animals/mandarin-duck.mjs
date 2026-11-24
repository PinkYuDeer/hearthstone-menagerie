/** 鸳鸯：真实绑定去重，苦命奖励后按 K1 平分、反弹、再平分一次。
 * 相连成员统一取平均值，免疫、反弹与护甲沿原公共交互处理。
 * 依据：图鉴「连锁」、用户 K1；最后确认：2026-11-05。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need, sourceOf } from '#server/engine/rules/kernel/effects.mjs';
import { contains, isEmpty } from '#server/engine/rules/shared/windows.mjs';
import { scoreAtTerminal } from '#server/engine/rules/shared/terminal-effect.mjs';
import { rational, add, subtract, divide, sum, number } from '#server/engine/rules/shared/rational.mjs';

// 图鉴：完整保留执行后公开条目与照片署名，不改原文字。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  id: 19,
  name: '鸳鸯',
  title: '双双对对',
  status: '已调整',
  skill: '连锁',
  effect: '绑定一人，双方平分最终分',
  brief: '赛前绑定一名玩家，结算时双方平分最终得分。',
  when: '赛前申报',
  rules: '赛前绑定一名其他玩家。结算时先计入双方的其他技能分与裁判修正。若双方分别为第 7、8 名，先各额外 +1 分（苦命鸳鸯）。'
    + '最后将相连绑定成员的最终得分相加，除以成员人数，所有成员采用同一平均值；通常为两人，复制后接入同一绑定时为三人统一平分。'
    + '若组内有人被臭鼬「反弹」，顺序为先平分、再按臭鼬反弹、然后再平分一次；第二次平分不反弹、不再产生收益，'
    + '全组同分（组内有乌龟时按乌龟规则处理自己的差值）。熊不参与平分。',
  note: '平均值保留小数；同一双方不重复平均，也不重复领取苦命鸳鸯奖励。',
  position: '绑定一人，把最终得分拉到同一条线上。',
  interactions: [
    "复制取得连锁时以复制者为绑定主体，共生借用时以共生者为主体；相连绑定作为一组，按所有成员其他技能与裁判修正后的最终得分一次平分，不按绑定顺序逐对结算。",
    '其他动物技能、反弹及其收益先结算，苦命鸳鸯奖励也先计入；先平分连通组，再反弹第一次差值并计入派生收益，最后再平分一次。'
      + '给他人反弹者按本层反转后的实际变化取一半，给自己无额外收益，派生分不递归反弹；第二次平分不反弹、不再产生收益，全组同分（受护甲调整时除外）。'
  ],
  changedVersion: '1013',
  photo: {
    id: 19,
    src: 'assets/animal-photos/mandarin-duck.webp',
    source: 'https://commons.wikimedia.org/wiki/File:Mandarin.duck.arp.jpg',
    author: 'Adrian Pingstone',
    license: 'Public domain',
    licenseUrl: 'https://commons.wikimedia.org/wiki/File:Mandarin.duck.arp.jpg#Licensing',
    position: '63% 50%',
  },
};

// 参数：苦命奖励的名次组合与逐人奖励，保留原值。
const params = {
  // 真实绑定双方触发苦命奖励的最终名次，单位：名次。
  unluckyRanks: [7, 8],
  // 满足名次组合时给每位真实绑定成员的奖励，单位：分/人。
  unluckyReward: 1,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', required: Object.keys(params), additionalProperties: false,
  properties: { unluckyRanks: { type: 'array', items: { type: 'integer', minimum: 1 } }, unluckyReward: { type: 'number' } } };

// 声明：赛前一次绑定另一名选手，共生前置目标后来成为自身时原项无效。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
  targets: { count: 1, allowSelf: false, directed: true, field: 'targetId', onBoundSelf: 'ineffective' },
  schema: { type: 'object', required: ['targetId'], additionalProperties: false,
    properties: { targetId: { type: 'string', minLength: 1, title: '连锁目标',
      description: '选择另一名本房间选手建立积分平分绑定。', placeholder: '请选择连锁的选手' } } } };

// 事实：名次判断苦命奖励，终局时点限定共生窗口与平分事件。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 真实绑定成员的最终名次，用于苦命奖励的名次组合。
  'placement.final',
  // 本局真实或推导终局，用于平分计分时点及授予窗口。
  'game.terminal',
];

// 交互：每位接收者分别处理免疫、反弹和护甲，复制与共生保留独立来源。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'bearBlocks', immunity: 'perRecipient', reflection: 'flipScore',
  armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' };

// 登记与核对：沿用真实声明与基础事实命令，不添加新的平分审批。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'declaration', kind: 'declaration', actors: ['owner'], phases: ['pregame'],
    command: 'request_skill', schema: declare.schema },
  { id: 'god-declaration', kind: 'declaration', actors: ['judge'], phases: ['pregame'],
    command: 'request_god_skill', schema: declare.schema },
  { id: 'placement', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'placement.final' },
  { id: 'terminal', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'game.terminal' },
];

// 计分：先确认真实绑定与苦命奖励，再按连通组执行原精确有理数平分与 K1 第二次平分。
const identity = id => JSON.stringify(id);
const pairKey = (left, right) => JSON.stringify([left, right].sort((a, b) => identity(a).localeCompare(identity(b))));
const root = activation => `${activation.instance.instanceId}:${activation.use.id}`;
const declarationRef = activation => ({ kind: 'declaration', identity: { useId: activation.use.id },
  key: { instanceId: activation.instance.instanceId }, source: 'recorded', visibility: 'public' });

function binding(activation, ctx) {
  const subject = activation.instance.subject, target = activation.use?.payload.targetId;
  if (!ctx.players.some(player => player.id === target)) throw new TypeError('Invalid sharing target');
  if (subject === target) {
    if (activation.instance.origin !== 'symbiosis' || activation.use?.beforeBinding !== true)
      throw new TypeError('Invalid sharing self target');
    return { inactive: 'boundSelf', needs: [] };
  }
  const terminal = ctx.timeline.finalRound(), timing = scoreAtTerminal(activation, terminal);
  if (isEmpty(activation.window) || terminal.state === 'known' && !contains(activation.window, terminal.value))
    return { inactive: 'outsideWindow', needs: [] };
  return { key: pairKey(subject, target), subject, target, activation, timing,
    refs: [declarationRef(activation), ...timing.refs], needs: timing.needs };
}

function edgesFor(activations, contextFor) {
  const grouped = new Map(), needs = [];
  for (const activation of activations) {
    const row = binding(activation, contextFor(activation));
    needs.push(...row.needs);
    if (row.inactive || row.needs.length) continue;
    grouped.set(row.key, [...(grouped.get(row.key) ?? []), row]);
  }
  return { needs, edges: [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, rows]) => {
    const ordered = rows.toSorted((a, b) => root(a.activation).localeCompare(root(b.activation)));
    return { ...ordered[0], refs: ordered.flatMap(row => row.refs),
      sources: ordered.map(row => sourceOf(row.activation)) };
  }) };
}

const metadata = edge => ({ source: edge.subject, target: edge.target, sources: edge.sources });

/** Other declarations are used only to collapse the same real pair, never to invent transitive bindings. */
function emitSharing(activation, ctx) {
  const own = binding(activation, ctx);
  if (own.inactive) return { effects: [note(activation, 'share', { label: { key: own.inactive } })], needs: [] };
  if (own.needs.length) return { effects: [], needs: own.needs };
  const peers = ctx.instances.filter(instance => instance.animalKey === activation.instance.animalKey && instance.state === 'active')
    .flatMap(instance => ctx.links.links.filter(({ use, review, identity }) => identity?.instanceId === instance.instanceId
      && use.kind !== 'copy'
      && review?.status === 'approved' && !use.withdrawal?.active).map(({ use, review, identity }) => ({ instance, use, review, identity,
      window: instance.grantWindow, source: { useId: use.id } })));
  const edge = edgesFor(peers, () => ctx).edges.find(row => row.key === own.key);
  if (!edge || root(edge.activation) !== root(activation)) return { effects: [], needs: [] };
  const ranks = [edge.subject, edge.target].map(playerId => ({ playerId, outcome: ctx.placement.rankOf(playerId) }));
  const needs = ranks.filter(row => row.outcome.state !== 'known').map(row => need(activation, row.outcome,
    { kind: 'placement.final', key: { playerId: row.playerId } }));
  if (needs.length) return { effects: [], needs };
  if (!ranks.map(row => row.outcome.value).sort((a, b) => a - b).every((rank, index) => rank === ctx.params.unluckyRanks[index]))
    return { effects: [], needs: [] };
  return { effects: ranks.map(({ playerId }) => score(activation, 'unlucky', playerId, ctx.params.unluckyReward,
    { round: own.timing.round, eventTime: own.timing.eventTime, refs: [...edge.refs, ...ranks.flatMap(row => row.outcome.refs)],
      duckBindings: [metadata(edge)], label: { key: 'unlucky' } })), needs: [] };
}


/** Each component starts from the same score snapshot; reflection permits one extra pass only. */
function applySharing({ activations, totals, contextFor, interactions }) {
  const { edges, needs } = edgesFor(activations, contextFor);
  const effects = [], triggered = [], groups = [], neighbors = new Map(), visited = new Set();
  const values = new Map(totals.map(row => [row.playerId, row.exactTotal ?? rational(row.total)]));
  const changed = new Set(), reflectedGroups = new Set();
  for (const edge of edges) {
    for (const [left, right] of [[edge.subject, edge.target], [edge.target, edge.subject]]) {
      if (!neighbors.has(left)) neighbors.set(left, new Set());
      neighbors.get(left).add(right);
    }
  }
  for (const { playerId } of totals) {
    if (!neighbors.has(playerId) || visited.has(playerId)) continue;
    const connected = new Set([playerId]);
    for (const id of connected) {
      visited.add(id);
      for (const neighbor of neighbors.get(id)) connected.add(neighbor);
    }
    if ([...connected].some(id => !values.has(id))) continue;
    const groupEdges = edges.filter(edge => connected.has(edge.subject));
    const anchor = groupEdges[0];
    const members = [];
    // Bear is excluded before calculating both sum and denominator.
    for (const id of connected) {
      const probe = score(anchor.activation, 'share-protection', id, 0, { tags: ['final'],
        round: anchor.timing.round, eventTime: anchor.timing.eventTime, refs: anchor.refs });
      const protection = interactions.protectionFor(probe);
      needs.push(...protection.needs);
      if (!protection.protected && !protection.needs.length) members.push(id);
    }
    if (members.length < 2) continue;
    groups.push({ members: totals.map(row => row.playerId).filter(id => members.includes(id)), anchor,
      refs: groupEdges.flatMap(edge => edge.refs), duckBindings: groupEdges.map(metadata), reflected: false });
  }
  function collect(result) {
    needs.push(...result.needs);
    triggered.push(...result.triggered);
    effects.push(result.effect);
    const effect = result.effect;
    // A derived reward can reach a player whose total is not known yet (mid-game). That player is in
    // no share group, so only known totals carry into the snapshot; the reward effect still applies.
    if (values.has(effect.recipient))
      values.set(effect.recipient, add(values.get(effect.recipient), effect.exactDelta ?? rational(effect.delta)));
    changed.add(effect.recipient);
  }
  function share(group, snapshot, second = false) {
    const average = divide(sum(group.members.map(id => snapshot.get(id))), group.members.length);
    for (const id of group.members) {
      const exactDelta = subtract(average, snapshot.get(id));
      const effect = score(group.anchor.activation, second ? 'share-second' : 'share', id, number(exactDelta),
        { tags: ['final'], exactDelta, round: group.anchor.timing.round, eventTime: group.anchor.timing.eventTime,
          refs: group.refs, duckBindings: group.duckBindings,
          label: { key: 'shared', args: { average: number(average) } } });
      const result = interactions.applyFinal(effect, { reflection: !second });
      collect(result);
      if (result.effect.reflected) reflectedGroups.add(group);
      // Rewards are intercepted once as derived scores, then included in pass two.
      for (const reward of result.derived) collect(interactions.apply(reward));
    }
  }
  const original = new Map(values);
  for (const group of groups) share(group, original);
  const afterFirst = new Map(values);
  for (const group of groups) if (reflectedGroups.has(group)) share(group, afterFirst, true);
  return { effects, needs, triggered, intercepted: true,
    shareBindingProjection: { state: needs.some(row => row.state === 'conflict') ? 'conflict' : needs.length ? 'unknown' : 'known',
      edges: edges.map(metadata) },
    finalShares: totals.filter(row => changed.has(row.playerId)).map(row => ({ playerId: row.playerId,
      total: number(values.get(row.playerId)), effectKey: effects.find(effect => effect.recipient === row.playerId).key })) };
}

export default defineAnimal({
  catalog, key: 'mandarin-duck', status: 'released', archetype: 'finalizer',
  uses, interactions, params, paramsSchema, declare, registrations,
  emit: emitSharing,
  finalize: { slot: 'share', apply: applySharing },
  // 成就：只认归档里完整的真实绑定轨迹，不从最终总分反推配对。
  achievements: {
    definitions: [
      { id: 'unlucky_mandarin_ducks', title: '苦命鸳鸯',
        description: '与绑定对象分列第 7、8 名，触发苦命鸳鸯。每次触发时，鸳鸯二人各自 +1 分。', order: 4 },
      { id: 'flying_together_mandarin_ducks', title: '比翼双飞',
        description: '与实际绑定对象在同一局分列第 1、2 名。', order: 5 },
    ],
    roundOrder: 2,
    perRound({ round, players, ranks, helpers }) {
      const groups = new Map();
      for (const result of round.results) for (const entry of helpers.rawTrace(result)) {
        if (!helpers.traceEntryAllowed(entry) || entry.animalKey !== 'mandarin-duck' || !entry.requestId) continue;
        const id = /^(?:上帝共生 · )?鸳鸯·苦命鸳鸯：/.test(entry.label ?? '') ? 'unlucky_mandarin_ducks'
          : /^(?:上帝共生 · )?鸳鸯·连锁：与 .+ (?:平均初始名次积分|平分最终得分)（/.test(entry.label ?? '')
            ? 'flying_together_mandarin_ducks' : null;
        if (!id) continue;
        const bindings = id === 'flying_together_mandarin_ducks' && Array.isArray(entry.duckBindings)
          ? entry.duckBindings : [entry];
        for (const binding of bindings) {
          if (binding.targetId != null && entry.playerId !== binding.sourceId && entry.playerId !== binding.targetId) continue;
          const key = JSON.stringify([id, binding.actorType === 'god' ? 'god' : 'player',
            binding.ownerId, binding.sourceId, binding.requestId]);
          if (!groups.has(key)) groups.set(key, { entry: binding, id, recipients: new Set() });
          groups.get(key).recipients.add(entry.playerId);
        }
      }
      const awards = [];
      for (const { entry, id, recipients } of groups.values()) {
        if (!recipients.has(entry.sourceId)) continue;
        const sourceRank = ranks.get(entry.sourceId), firstRank = id === 'unlucky_mandarin_ducks' ? 7 : 1;
        const target = [...recipients].find(playerId => playerId !== entry.sourceId
          && Math.min(sourceRank, ranks.get(playerId)) === firstRank
          && Math.max(sourceRank, ranks.get(playerId)) === firstRank + 1);
        if (!target) continue;
        const names = [helpers.nameOf(players.get(entry.sourceId)?.name), helpers.nameOf(players.get(target)?.name)];
        if (entry.actorType === 'god' && round.godResult?.boundPlayerId === entry.sourceId
          && (!entry.ownerId || entry.ownerId === round.godResult.playerId)) {
          names.push(helpers.nameOf(round.godResult.judgeName));
        }
        for (const name of names.filter(Boolean)) awards.push({ name, id });
      }
      return awards;
    },
  },
  // 文案与演示：保留原模板与失效提示，无专属演示数据。
  present: { catalogKey: 'mandarin-duck', formKey: 'duck_declaration', inactiveNoticeKeys: ['boundSelf'], texts: {
    unlucky: '连锁：真实绑定双方分别第7、8名，先各获得苦命鸳鸯奖励',
    shared: ({ average }) => `连锁：相连成员统一平均为${average}分`,
    boundSelf: '连锁：预先指定目标后来成为共生者，本次不生效',
    outsideWindow: '连锁：终局不在本次能力有效窗口内',
  } },
  // 演示：原独立教学的候选与顺序，不参与真实计分或采集。
  demo: { declarations({ others }) { return others.map(targetId => ({ targetId })); } },
});
