/** Connected bindings settle once from the same pre-sharing totals. */
export function duckSharingGroups(pairs, rankings) {
  const neighbors = new Map();
  for (const { source, target } of pairs) {
    if (!neighbors.has(source)) neighbors.set(source, new Set());
    if (!neighbors.has(target)) neighbors.set(target, new Set());
    neighbors.get(source).add(target);
    neighbors.get(target).add(source);
  }
  const visited = new Set();
  const groups = [];
  for (const first of rankings) {
    if (!neighbors.has(first) || visited.has(first)) continue;
    const connected = new Set([first]);
    for (const id of connected) {
      visited.add(id);
      for (const neighbor of neighbors.get(id)) connected.add(neighbor);
    }
    groups.push({ members: rankings.filter(id => connected.has(id)), pairs: pairs.filter(pair => connected.has(pair.source)) });
  }
  return groups;
}
