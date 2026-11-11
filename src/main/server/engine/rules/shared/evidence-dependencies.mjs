/** Definition-only evidence permissions. No registry loading, readers or transport I/O. */
const sorted = values => [...new Set(values)].sort();
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};

export function deriveEvidenceDependencies(animals, facts) {
  const byKind = new Map();
  for (const fact of facts) {
    if (byKind.has(fact.kind)) throw new TypeError(`Duplicate fact dependency: ${fact.kind}`);
    byKind.set(fact.kind, fact);
  }
  const result = {};
  for (const animal of animals) {
    if (Object.hasOwn(result, animal.key)) throw new TypeError(`Duplicate animal dependency: ${animal.key}`);
    const visited = new Set(), visiting = new Set();
    function visit(kind) {
      if (visiting.has(kind)) throw new TypeError(`Cyclic fact dependency: ${kind}`);
      if (visited.has(kind)) return;
      const fact = byKind.get(kind);
      if (!fact) throw new RangeError(`Unknown fact dependency: ${kind}`);
      visiting.add(kind);
      for (const input of fact.inputKinds ?? []) visit(input);
      visiting.delete(kind);
      visited.add(kind);
    }
    for (const kind of animal.uses) visit(kind);
    const descriptions = [...visited].sort().map(kind => {
      const fact = byKind.get(kind), ingest = fact.sources?.ingest;
      return { kind, boundary: fact.boundary, visibility: fact.visibility,
        claimKinds: sorted(ingest?.claimKinds ?? []), sections: sorted(ingest?.sections ?? []) };
    });
    result[animal.key] = {
      claimKinds: sorted(descriptions.flatMap(fact => fact.claimKinds)),
      sections: sorted(descriptions.flatMap(fact => fact.sections)),
      facts: descriptions,
    };
  }
  return freeze(result);
}
