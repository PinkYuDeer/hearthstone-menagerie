import { FACT_DEFINITIONS, createFactCatalog } from '#server/engine/rules/facts/catalog.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { createTimeline } from '#server/engine/rules/kernel/timeline.mjs';
import { whole, contains, isEmpty } from '#server/engine/rules/kernel/windows.mjs';
import { known, unknown, conflict, integer, requestedBounds, keyObject, canonicalFactKey, uniqueRefs } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { manualFactKeys, readManualFact, hasManualCoordinates, readManualCoverage } from '#server/engine/rules/adapters/manual-facts.mjs';
import { hasIngestFactPool, ingestFactKeys, readIngestFact } from '#server/engine/rules/adapters/ingest-facts.mjs';

const copy = value => immutable(value);
const inside = (definition, key, window) => key.gameRound == null || contains(window, key.gameRound, definition.boundary);
function result(value) {
  if (!value || !['known', 'unknown', 'conflict'].includes(value.state) || !Object.hasOwn(value, 'value')
    || !Object.hasOwn(value, 'source')) throw new TypeError('Fact reader must return a three-state result');
  return copy(value);
}
function referenced(value, fact, key) {
  const coordinates = (fact.manual || fact.derived) && !keyObject(key).compatibility
    ? Object.fromEntries(Object.entries(keyObject(key)).filter(([name]) => name !== 'requestId')) : keyObject(key);
  const fallbackIdentity = Object.fromEntries(Object.entries(coordinates).filter(([name]) => name !== 'entry'));
  const refs = value.refs?.length ? value.refs : [{ identity: fallbackIdentity, key: coordinates, source: value.source,
    ...(value.evidenceRefs ? { evidenceRefs: value.evidenceRefs } : {}) }];
  return result({ ...value, refs: uniqueRefs(refs.map(ref => ({ source: value.source, ...ref, kind: ref.kind ?? fact.kind, visibility: fact.visibility,
    identity: canonicalFactKey(ref.identity ?? fallbackIdentity), key: canonicalFactKey(ref.key ?? keyObject(key)) }))) });
}
/** Snapshot at construction: queries never modify or retain a live room reference. */
export function createRoomFacts(room, { catalog = FACT_DEFINITIONS, uses = null } = {}) {
  const snapshot = immutable(structuredClone(room)), registry = createFactCatalog(catalog);
  return factFacade(snapshot, registry, uses === null ? null : new Set(uses));
}
function factFacade(snapshot, registry, allowed, scope = {}, projection = {}) {
  const definition = kind => {
    if (allowed && !allowed.has(kind)) throw new RangeError('Undeclared fact dependency: ' + kind);
    return registry.get(kind);
  };
  const checkKey = key => {
    if (allowed && keyObject(key).compatibility === true) throw new RangeError('Compatibility facts are not available to declared consumers');
  };
  const context = (window, query, mode = 'get') => {
    // Derived facts own their base dependencies. Consumers can only query the
    // declared derived kind; its internal reads use the full physical catalog.
    const base = allowed ? factFacade(snapshot, registry, null, scope, projection) : { get, observe, coverage };
    return { ...scope, window, query, mode, get: base.get, observe: base.observe, coverage: base.coverage, projection,
      automatic: (kind, key) => readIngestFact(snapshot, registry.get(kind), key) };
  };
  const physicalQuery = (fact, key) => (fact.manual || fact.derived)
    ? Object.fromEntries(Object.entries(keyObject(key)).filter(([name]) => name !== 'requestId')) : key;
  const sourceContext = (fact, window, key, mode) => {
    const ctx = context(window, key, mode);
    return (fact.manual || fact.derived) ? { ...ctx, requestId: null } : ctx;
  };
  const get = (kind, key = {}, window = whole(), mode = 'get') => {
    const fact = definition(kind); checkKey(key);
    const query = keyObject(key);
    const projected = kind === 'placement.final' ? projection.placements?.find(row => row.playerId === query.playerId)?.outcome
      : kind === 'eliminationRound' ? projection.eliminations?.find(row => row.playerId === query.playerId)?.outcome
        : kind === 'game.terminal' && (query.kind ?? 'rules') === 'rules' ? projection.terminal : null;
    if (projected) return referenced(projected, fact, key);
    const manual = readManualFact(snapshot, fact, query);
    if (manual) return referenced(manual, fact, key);
    const legacy = fact.read(snapshot, physicalQuery(fact, key), sourceContext(fact, window, key, mode));
    const automatic = legacy.source === 'human' ? null : readIngestFact(snapshot, fact, query);
    const outcome = automatic && fact.automatic.merge ? fact.automatic.merge(legacy, automatic) : automatic ?? legacy;
    return referenced(outcome, fact, key);
  };
  const coverage = (kind, window = whole(), key = {}) => {
    const fact = definition(kind); checkKey(key);
    const finish = value => referenced(value, fact, { ...keyObject(key), window });
    if (isEmpty(window)) return finish(known({ closed: true, complete: true, empty: true }, 'empty_window'));
    const coverageFact = registry.definitions.find(row => row.kind === 'kill.coverage');
    if (fact.coverage && coverageFact) {
      const manual = readManualCoverage(snapshot, coverageFact, window,
        { ...keyObject(key), metric: kind === 'kill.coverage' ? keyObject(key).metric ?? fact.coverage : fact.coverage });
      if (manual) return finish(manual);
    }
    if (fact.readCoverage) return finish(fact.readCoverage(snapshot, window, key, context(window, key)));
    if (!fact.coverage) return finish(unknown('coverage_not_defined'));
    const observed = get(kind, key);
    if (observed.state !== 'known') return observed;
    const value = observed.value;
    const bounds = requestedBounds(window), first = value?.fromRound ?? value?.gameRound, last = value?.throughRound ?? value?.gameRound;
    if (value?.closed !== true || !integer(first) || !integer(last) || last < first || first > bounds.from || last < bounds.until)
      return finish({ ...unknown('coverage_incomplete'), refs: observed.refs });
    return finish({ ...known({ ...value, complete: true }, observed.source), refs: observed.refs });
  };
  const observations = (kind, window = whole(), key = {}, includeCoverage = true) => {
    const fact = definition(kind); checkKey(key);
    if (isEmpty(window)) return referenced(known([], 'empty_window', { items: [] }), fact, key);
    const poolActive = hasIngestFactPool(snapshot, fact);
    const legacyKeys = fact.keys(snapshot, sourceContext(fact, window, physicalQuery(fact, key)))
      .filter(value => !hasManualCoordinates(snapshot, fact, value)
        && (!poolActive || fact.read(snapshot, value, sourceContext(fact, window, value)).source === 'human'));
    const automaticKeys = ingestFactKeys(snapshot, fact).filter(value => !hasManualCoordinates(snapshot, fact, value));
    const distinct = new Map();
    for (const observation of [...legacyKeys, ...automaticKeys, ...manualFactKeys(snapshot, fact)]) {
      const coordinates = fact.manual?.legacyKey(observation);
      const value = poolActive ? Object.fromEntries(Object.keys(fact.manual.fields.key)
        .map(name => [name, coordinates[name]])) : observation;
      if (inside(fact, value, window)) distinct.set(JSON.stringify(value), value);
    }
    const keys = [...distinct.values()];
    const rows = keys.map(value => ({ key: value, outcome: get(kind, value, window, includeCoverage ? 'list' : 'observe') }))
      .filter(row => Object.entries(key).every(([name, expected]) => expected == null
        || fact.manual && (name === 'requestId' || fact.manual.queryFields.includes(name))
        || JSON.stringify(row.key[name] ?? row.outcome.value?.[name]) === JSON.stringify(expected)))
      .map(row => row.outcome);
    const metadata = { items: rows, refs: uniqueRefs(rows.flatMap(row => row.refs)) };
    if (rows.some(row => row.state === 'conflict')) return result({ ...conflict('list_contains_conflict', kind), ...metadata });
    if (rows.some(row => row.state === 'unknown')) return result({ ...unknown('list_contains_unknown', kind), ...metadata });
    if (rows.length) return result(known(rows.map(row => row.value), kind, metadata));
    if (!includeCoverage) return result({ ...unknown('list_unobserved', kind), items: [], refs: [] });
    const complete = coverage(kind, window, key);
    return result({ ...(complete.state === 'known' ? known([], complete.source) : unknown('list_unobserved', kind)),
      items: [], refs: complete.refs });
  };
  const observe = (kind, window, key) => observations(kind, window, key, false);
  const restrict = (uses, binding = scope) => {
    const next = new Set(uses);
    for (const kind of next) definition(kind);
    return factFacade(snapshot, registry, next, copy(binding), projection);
  };
  const withProjection = updates => factFacade(snapshot, registry, allowed, scope, copy({ ...projection, ...updates }));
  return Object.freeze({ get, list: (kind, window, key) => observations(kind, window, key),
    observe, coverage, restrict, withProjection, definitions: registry.definitions });
}

export function buildRoomTimeline(room, { facts = createRoomFacts(room) } = {}) {
  return createTimeline(facts);
}
