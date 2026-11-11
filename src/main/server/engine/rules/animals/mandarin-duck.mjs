/** 鸳鸯：真实绑定去重，苦命奖励后按 K1 平分、反弹、再平分一次。用户确认 2026-11-05。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';


import { score, note, need, sourceOf } from '#server/engine/rules/kernel/effects.mjs';
import { contains, isEmpty } from '#server/engine/rules/kernel/windows.mjs';
import { scoreAtTerminal } from '#server/engine/rules/shared/terminal-effect.mjs';
import { rational, add, subtract, divide, sum, number } from '#server/engine/rules/shared/rational.mjs';

const identity = id => JSON.stringify(id);
const pairKey = (left, right) => JSON.stringify([left, right].sort((a, b) => identity(a).localeCompare(identity(b))));
const root = activation => `${activation.instance.instanceId}:${activation.use.useId}`;
const declarationRef = activation => ({ kind: 'declaration', identity: { useId: activation.use.useId },
  key: { instanceId: activation.instance.instanceId }, source: 'recorded', visibility: 'public' });

function binding(activation, ctx) {
  const subject = activation.instance.subject, target = activation.use?.payload.targetId;
  if (!ctx.players.some(player => player.id === target)) throw new TypeError('Invalid sharing target');
  if (subject === target) {
    if (activation.instance.origin !== 'symbiosis' || activation.use?.declaredBeforeBinding !== true)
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
    .flatMap(instance => ctx.declarations.filter(use => use.instanceId === instance.instanceId && use.kind !== 'copy'
      && use.status === 'approved' && !use.withdrawn).map(use => ({ instance, use, window: instance.grantWindow,
      source: { useId: use.useId } })));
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
    duckBindingProjection: { state: needs.some(row => row.state === 'conflict') ? 'conflict' : needs.length ? 'unknown' : 'known',
      edges: edges.map(metadata) },
    finalShares: totals.filter(row => changed.has(row.playerId)).map(row => ({ playerId: row.playerId,
      total: number(values.get(row.playerId)), effectKey: effects.find(effect => effect.recipient === row.playerId).key })) };
}

const params = { unluckyRanks: [7, 8], unluckyReward: 1 };
export default defineAnimal({
  catalog: { id: 19, name: '鸳鸯' },
  key: 'mandarin-duck', status: 'released', archetype: 'finalizer',
  uses: ['placement.final', 'game.terminal'],
  interactions: { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  params, paramsSchema: { type: 'object', required: Object.keys(params), additionalProperties: false,
    properties: { unluckyRanks: { type: 'array', items: { type: 'integer', minimum: 1 } }, unluckyReward: { type: 'number' } } },
  declare: { stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
    targets: { count: 1, allowSelf: false, directed: false, field: 'targetId', onBoundSelf: 'ineffective' },
    schema: { type: 'object', required: ['targetId'], additionalProperties: false,
      properties: { targetId: { type: 'string', minLength: 1, title: '连锁目标',
        description: '选择另一名本房间选手建立积分平分绑定。', placeholder: '请选择连锁的选手' } } } },
  present: { catalogKey: 'mandarin-duck', formKey: 'duck_declaration', inactiveNoticeKeys: ['boundSelf'], texts: {
    unlucky: '连锁：真实绑定双方分别第7、8名，先各获得苦命鸳鸯奖励',
    shared: ({ average }) => `连锁：相连成员统一平均为${average}分`,
    boundSelf: '连锁：预先指定目标后来成为共生者，本次不生效',
    outsideWindow: '连锁：终局不在本次能力有效窗口内',
  } },
  emit: emitSharing,
  finalize: { slot: 'share', apply: applySharing },
});
