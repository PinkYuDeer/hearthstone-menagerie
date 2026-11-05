/** Temporary shadow report grouping. It never changes equality or discards a row. */
import { createHash } from 'node:crypto';
import { animalForUse } from '#server/engine/rules/kernel/grants.mjs';
import { animalKeyFor } from '#server/engine/rules/ruleset.mjs';

const unique = values => [...new Set(values)].sort();
const object = value => value != null && typeof value === 'object' && !Array.isArray(value);
const canonical = value => Array.isArray(value) ? value.map(canonical) : object(value)
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const json = value => JSON.stringify(canonical(value));

function arrayKey(left, right, path) {
  const rows = [...left, ...right];
  if (!rows.length || !rows.every(object)) return null;
  const keys = path === '$' ? ['requestId']
    : path.endsWith('.participants') ? ['kind', 'id']
      : /\.(acknowledgements|completions)$/.test(path) ? ['playerId']
        : /\.(combatChecks|armorChecks)$/.test(path) ? ['kind', 'participantId', 'skillRequestId', 'roleId']
          : path.endsWith('.pandaReviews') ? ['kind', 'id', 'requestId'] : null;
  if (!keys) return null;
  if (!rows.every(row => keys.some(key => row[key] != null))) return { diagnostic: 'missingIdentity' };
  const key = row => json(keys.map(name => row[name] ?? null));
  if ([left, right].some(items => new Set(items.map(key)).size !== items.length))
    return { diagnostic: 'duplicateIdentity' };
  return { key };
}

/** Keyed DTO arrays are aligned by identity, never by their canonical sort index.
 * Primitive arrays retain their existing comparison semantics, including order. */
export function changedFields(left, right, path = '$', context = []) {
  if (json(left) === json(right)) return [];
  if (Array.isArray(left) && Array.isArray(right)) {
    const identity = arrayKey(left, right, path), key = identity?.key;
    if (key) {
      const a = new Map(left.map(row => [key(row), row]));
      const b = new Map(right.map(row => [key(row), row]));
      const changes = unique([...a.keys(), ...b.keys()]).flatMap(id =>
        changedFields(a.get(id), b.get(id), `${path}[]`, [...context, a.get(id), b.get(id)].filter(Boolean)));
      return changes.length ? changes : [{ path: `${path}.$order`, context }];
    }
    if ([...left, ...right].some(object)) {
      const changes = Array.from({ length: Math.max(left.length, right.length) }, (_, index) =>
        changedFields(left[index], right[index], `${path}[]`, context)).flat();
      if (identity?.diagnostic) changes.push({ path: `${path}.$alignment.${identity.diagnostic}`, context });
      return changes;
    }
    return [{ path, context }];
  }
  if (object(left) && object(right)) {
    const next = [...context, left, right];
    return unique([...Object.keys(left), ...Object.keys(right)]).flatMap(key =>
      changedFields(left[key], right[key], `${path}.${key}`, next));
  }
  // Keep presence/null differences as their own path; expanding them would
  // confuse a missing ledger with a changed field inside an existing ledger.
  return [{ path, context }];
}

function contextAnimals(context, room) {
  for (const row of [...context].reverse()) {
    const requestId = row.requestId ?? row.skillRequestId;
    const use = (room.current?.skills ?? []).find(use => use.id === requestId);
    try {
      if (use) return [animalForUse(room, use)];
      if (row.roleId != null) return [animalKeyFor(row.roleId)];
      if (row.id != null && room.current?.picks?.[row.id] != null)
        return [animalKeyFor(room.current.picks[row.id])];
    } catch { /* Invalid persisted identities remain explicit in the audit. */ }
  }
  return [];
}

export function describeDifference(record, comparison, stage, candidate) {
  const room = record.kind === 'transition' ? record.input.room : record.input;
  const facts = candidate.audit?.grouping?.needs ?? [];
  const fallback = unique(facts.map(row => row.animalKey).filter(Boolean));
  const changes = changedFields(comparison.expected, comparison.actual).map(change => {
    const direct = contextAnimals(change.context, room);
    return { path: change.path, animals: direct.length ? direct : fallback,
      ...(!direct.length && fallback.length ? { indirect: true } : {}) };
  });
  const animals = unique(changes.flatMap(row => row.animals));
  if (!animals.length) animals.push(...fallback);
  const description = {
    kind: stage === 'collaboration' ? 'collaboration' : record.kind,
    paths: unique(changes.map(row => row.path)), animals,
    // Preserve which animal owns each changed path in compound snapshots.
    changes: unique(changes.map(row => json(row))).map(row => JSON.parse(row)),
    ...(record.kind === 'transition' ? { action: record.input.command.type } : {}),
    ...(changes.some(row => row.indirect) && facts.length
      ? { facts: unique(facts.map(row => `${row.animalKey ?? 'unresolved'}:${row.kind}:${row.op}`)) } : {}),
  };
  if (!description.paths.length) throw new Error('A different row must have a changed field path');
  return description;
}

export function groupDifferences(differences) {
  const groups = new Map();
  for (const row of differences) {
    if (!row.grouping) throw new Error('Difference is missing its grouping description');
    const key = json(row.grouping);
    const group = groups.get(key) ?? {
      id: createHash('sha256').update(key).digest('hex').slice(0, 12), ...row.grouping,
      count: 0, representative: { path: row.path, inputDigest: row.inputDigest }, members: [],
    };
    group.count++;
    group.members.push({ path: row.path, inputDigest: row.inputDigest });
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
}
