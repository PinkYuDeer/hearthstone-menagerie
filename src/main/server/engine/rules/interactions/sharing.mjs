/** One snapshot per connected component; only real undirected edges receive pair rewards. */
import { score, note, need, sourceOf } from '#server/engine/rules/kernel/effects.mjs';
import { contains, isEmpty } from '#server/engine/rules/kernel/windows.mjs';
import { scoreAtTerminal } from '#server/engine/rules/shared/terminal-effect.mjs';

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
export function emitSharing(activation, ctx) {
  const own = binding(activation, ctx);
  if (own.inactive) return { effects: [note(activation, 'share', { label: { key: own.inactive } })], needs: [] };
  if (own.needs.length) return { effects: [], needs: own.needs };
  const peers = ctx.instances.filter(instance => instance.animalKey === activation.instance.animalKey && instance.state === 'active')
    .flatMap(instance => ctx.declarations.filter(use => use.instanceId === instance.instanceId && use.kind !== 'copy'
      && use.status === 'approved' && !use.withdrawn).map(use => ({ instance, use, window: instance.grantWindow,
      source: { useId: use.useId, legacyRequestId: use.legacyRequestId ?? null } })));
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

export function applySharing({ activations, totals, contextFor }) {
  const { edges, needs } = edgesFor(activations, contextFor), effects = [], finalShares = [];
  const byId = new Map(totals.map(row => [row.playerId, row])), neighbors = new Map(), visited = new Set();
  for (const edge of edges) for (const [left, right] of [[edge.subject, edge.target], [edge.target, edge.subject]]) {
    if (!neighbors.has(left)) neighbors.set(left, new Set());
    neighbors.get(left).add(right);
  }
  for (const first of totals.map(row => row.playerId)) {
    if (!neighbors.has(first) || visited.has(first)) continue;
    const connected = new Set([first]);
    for (const id of connected) { visited.add(id); for (const neighbor of neighbors.get(id)) connected.add(neighbor); }
    const members = totals.filter(row => connected.has(row.playerId));
    // Incomplete placement already creates a kernel need; an absent member must never be averaged as zero.
    if (members.length !== connected.size || [...connected].some(id => !byId.has(id))) continue;
    const groupEdges = edges.filter(edge => connected.has(edge.subject));
    const average = members.reduce((sum, row) => sum + row.total, 0) / members.length;
    const anchor = groupEdges[0], refs = groupEdges.flatMap(edge => edge.refs), duckBindings = groupEdges.map(metadata);
    for (const member of members) {
      const effect = score(anchor.activation, 'share', member.playerId, average - member.total,
        { tags: ['final'], round: anchor.timing.round, eventTime: anchor.timing.eventTime, refs, duckBindings,
          label: { key: 'shared', args: { average } } });
      effects.push(effect); finalShares.push({ playerId: member.playerId, total: average, effectKey: effect.key });
    }
  }
  return { effects, needs, finalShares };
}
