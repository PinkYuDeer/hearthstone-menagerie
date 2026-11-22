import { FACT_DEFINITIONS, createFactCatalog } from '#server/engine/rules/facts/catalog.mjs';
import { immutable, frozenInPlace } from '#server/engine/rules/shared/immutable.mjs';
import { createTimeline } from '#server/engine/rules/kernel/timeline.mjs';
import { whole, contains, isEmpty } from '#server/engine/rules/shared/windows.mjs';
import { known, unknown, conflict, integer, requestedBounds, keyObject, canonicalFactKey, uniqueRefs } from '#server/engine/rules/facts/support/common.mjs';
import { manualFactKeys, readManualFact, hasManualCoordinates, readManualCoverage } from '#server/engine/rules/facts/support/manual-facts.mjs';
import { hasIngestFactPool, ingestFactKeys, readIngestFact } from '#server/engine/rules/shared/ingest-fact-readers.mjs';
import { recordedCoverage } from '#server/engine/rules/kernel/coverage-records.mjs';
import { executionConfirmation, executionConfirmationKeys } from '#server/engine/rules/kernel/execution-confirmation.mjs';

const copy = value => frozenInPlace(value);
const inside = (definition, key, window) => key.gameRound == null || contains(window, key.gameRound, definition.boundary);
function result(value) {
  if (!value || !['known', 'unknown', 'conflict'].includes(value.state) || !Object.hasOwn(value, 'value')
    || !Object.hasOwn(value, 'source')) throw new TypeError('Fact reader must return a three-state result');
  return copy(value);
}
function referenced(value, fact, key) {
  const coordinates = (fact.manual || fact.derived)
    ? Object.fromEntries(Object.entries(keyObject(key)).filter(([name]) => name !== 'requestId')) : keyObject(key);
  const fallbackIdentity = Object.fromEntries(Object.entries(coordinates).filter(([name]) => name !== 'entry'));
  const refs = value.refs?.length ? value.refs : [{ identity: fallbackIdentity, key: coordinates, source: value.source,
    ...(value.evidenceRefs ? { evidenceRefs: value.evidenceRefs } : {}) }];
  // uniqueRefs() canonicalizes the whole reference (including identity/key), so
  // normalizing those sub-objects first would serialize every ref three times.
  return result({ ...value, refs: uniqueRefs(refs.map(ref => ({ source: value.source, ...ref, kind: ref.kind ?? fact.kind, visibility: fact.visibility,
    identity: ref.identity ?? fallbackIdentity, key: ref.key ?? keyObject(key) }))) });
}
/** Judge records whose proof needs kernel checks; fact readers receive them as context.recorded. */
export const recordedServices = room => Object.freeze({
  coverage: (bounds, key) => recordedCoverage(room, bounds, key),
  executionConfirmation: key => executionConfirmation(room, key),
  executionConfirmationKeys: () => executionConfirmationKeys(room),
});
/** Snapshot at construction: queries never modify or retain a live room reference. */
export function createRoomFacts(room, { catalog = FACT_DEFINITIONS, uses = null } = {}) {
  // immutable() already deep-copies; cloning first would copy the whole room twice.
  const snapshot = { ...immutable(room) }, registry = createFactCatalog(catalog);
  // The immutable records are data; the resolved observation capability is an
  // exact, non-enumerable RAM boundary and must not be lost in a data copy.
  if (Object.hasOwn(room, 'observationInputs')) Object.defineProperty(snapshot, 'observationInputs',
    { value: room.observationInputs, enumerable: false });
  return factFacade(frozenInPlace(snapshot), registry, uses === null ? null : new Set(uses));
}
function factFacade(snapshot, registry, allowed, scope = {}, projection = {}) {
  // One facade lives for one derivation: the snapshot and projection are fixed,
  // so identical queries can share their already-immutable result.
  const queryCache = new Map(), valueText = new WeakMap();
  const textFor = value => {
    if (!value || typeof value !== 'object') return JSON.stringify(value);
    const cached = valueText.get(value);
    if (cached !== undefined) return cached;
    const text = JSON.stringify(canonicalFactKey(value));
    valueText.set(value, text);
    return text;
  };
  const cacheKey = (kind, key, window, mode) => kind + '|' + mode + '|' + textFor(key) + '|' + textFor(window);
  let baseFacade = null;
  const recorded = recordedServices(snapshot);
  const definition = kind => {
    if (allowed && !allowed.has(kind)) throw new RangeError('Undeclared fact dependency: ' + kind);
    return registry.get(kind);
  };
  const checkKey = key => {
    if (Object.hasOwn(keyObject(key), 'compatibility')) throw new RangeError('Fact queries require canonical coordinates');
  };
  const context = (window, query, mode = 'get') => {
    // Derived facts own their base dependencies. Consumers can only query the
    // declared derived kind; its internal reads use the full physical catalog.
    if (!baseFacade) baseFacade = allowed ? factFacade(snapshot, registry, null, scope, projection) : { get, observe, coverage };
    const base = baseFacade;
    return { ...scope, window, query, mode, get: base.get, observe: base.observe, coverage: base.coverage, projection, recorded,
      automatic: (kind, key) => readIngestFact(snapshot, registry.get(kind), key) };
  };
  const physicalQuery = (fact, key) => (fact.manual || fact.derived)
    ? Object.fromEntries(Object.entries(keyObject(key)).filter(([name]) => name !== 'requestId')) : key;
  const sourceContext = (fact, window, key, mode) => {
    const ctx = context(window, key, mode);
    return (fact.manual || fact.derived) ? { ...ctx, requestId: null } : ctx;
  };
  const remember = (identity, value) => { queryCache.set(identity, value); return value; };
  const suppression = scope.suppression ?? {};
  const observationPolicy = kind => (suppression.observations ?? []).find(row => row.kind === kind);
  const suppressed = (kind, key, outcome) => {
    const policy = observationPolicy(kind);
    if (!policy) return false;
    const coordinate = name => key[name] ?? outcome.value?.[name] ?? outcome.partial?.[name];
    return coordinate(policy.subjectField) === suppression.subjectId
      && (suppression.rounds ?? []).includes(coordinate('gameRound'));
  };
  const coverageRounds = (kind, key) => {
    if (keyObject(key).playerId !== suppression.subjectId) return [];
    const direct = observationPolicy(kind);
    const matchingMetric = (suppression.observations ?? []).some(row =>
      registry.get(row.kind).coverage != null && registry.get(row.kind).coverage === keyObject(key).metric);
    return direct || matchingMetric ? suppression.rounds ?? [] : [];
  };
  const get = (kind, key = {}, window = whole(), mode = 'get') => {
    const fact = definition(kind); checkKey(key);
    const identity = cacheKey(kind, key, window, mode), cached = queryCache.get(identity);
    if (cached !== undefined) return cached;
    const query = keyObject(key);
    const projected = kind === 'placement.final' ? projection.placements?.find(row => row.playerId === query.playerId)?.outcome
      : kind === 'eliminationRound' ? projection.eliminations?.find(row => row.playerId === query.playerId)?.outcome
        : kind === 'game.terminal' && (query.kind ?? 'rules') === 'rules' ? projection.terminal : null;
    if (projected) return remember(identity, referenced(projected, fact, key));
    const manual = readManualFact(snapshot, fact, query);
    if (manual) return remember(identity, referenced(manual, fact, key));
    const recorded = fact.read(snapshot, physicalQuery(fact, key), sourceContext(fact, window, key, mode));
    const automatic = recorded.source === 'human' ? null : readIngestFact(snapshot, fact, query);
    const outcome = automatic && fact.automatic.merge ? fact.automatic.merge(recorded, automatic) : automatic ?? recorded;
    return remember(identity, referenced(outcome, fact, key));
  };
  const coverage = (kind, window = whole(), key = {}) => {
    const fact = definition(kind); checkKey(key);
    const identity = cacheKey(kind, key, window, 'coverage'), cached = queryCache.get(identity);
    if (cached !== undefined) return cached;
    const finish = value => remember(identity, referenced(value, fact, { ...keyObject(key), window }));
    if (isEmpty(window)) return finish(known({ closed: true, complete: true, empty: true }, 'empty_window'));
    const excluded = coverageRounds(kind, key).filter(gameRound => contains(window, gameRound));
    if (excluded.length) {
      const segments = [];
      let start = null;
      for (let gameRound = window.from; gameRound <= window.until + 1; gameRound++) {
        const included = gameRound <= window.until && contains(window, gameRound) && !excluded.includes(gameRound);
        if (included && start == null) start = gameRound;
        if (!included && start != null) {
          segments.push({ from: start, until: gameRound - 1, rounds: null, boundaries: window.boundaries }); start = null;
        }
      }
      const outcomes = segments.map(segment => coverage(kind, segment, key));
      const refs = uniqueRefs(outcomes.flatMap(row => row.refs ?? []));
      const incomplete = outcomes.some(row => row.value?.closed !== true || row.value?.complete !== true);
      const disputed = outcomes.find(row => row.state === 'conflict') ?? outcomes.find(row => row.state !== 'known')
        ?? (incomplete ? unknown('coverage_incomplete') : null);
      return finish(disputed ? { ...disputed, refs }
        : { ...known({ closed: true, complete: true, empty: !segments.length }, 'suppression_window'), refs });
    }
    const coverageFact = registry.definitions.find(row => row.kind === 'kill.coverage');
    if (fact.coverage && coverageFact) {
      const manual = readManualCoverage(snapshot, coverageFact, window,
        { ...keyObject(key), metric: kind === 'kill.coverage' ? keyObject(key).metric ?? fact.coverage : fact.coverage });
      if (manual) return finish(manual);
    }
    if (fact.readCoverage) return finish(fact.readCoverage(snapshot, window, key, context(window, key)));
    if (!fact.coverage) return finish(unknown('coverage_not_defined'));
    const observed = get(kind, key);
    if (observed.state !== 'known') return remember(identity, observed);
    const value = observed.value;
    const bounds = requestedBounds(window), first = value?.fromRound ?? value?.gameRound, last = value?.throughRound ?? value?.gameRound;
    if (value?.closed !== true || !integer(first) || !integer(last) || last < first || first > bounds.from || last < bounds.until)
      return finish({ ...unknown('coverage_incomplete'), refs: observed.refs });
    return finish({ ...known({ ...value, complete: true }, observed.source), refs: observed.refs });
  };
  const observations = (kind, window = whole(), key = {}, includeCoverage = true) => {
    const fact = definition(kind); checkKey(key);
    const identity = cacheKey(kind, key, window, includeCoverage ? 'list' : 'observe'), cached = queryCache.get(identity);
    if (cached !== undefined) return cached;
    const finish = value => remember(identity, result(value));
    if (isEmpty(window)) return remember(identity, referenced(known([], 'empty_window', { items: [] }), fact, key));
    const poolActive = hasIngestFactPool(snapshot, fact);
    const recordedKeys = fact.keys(snapshot, sourceContext(fact, window, physicalQuery(fact, key)))
      .filter(value => !hasManualCoordinates(snapshot, fact, value)
        && (!poolActive || fact.read(snapshot, value, sourceContext(fact, window, value)).source === 'human'));
    const automaticKeys = ingestFactKeys(snapshot, fact).filter(value => !hasManualCoordinates(snapshot, fact, value));
    const distinct = new Map();
    for (const observation of [...recordedKeys, ...automaticKeys, ...manualFactKeys(snapshot, fact)]) {
      const coordinates = observation;
      const value = poolActive ? Object.fromEntries(Object.keys(fact.manual.fields.key)
        .map(name => [name, coordinates[name]])) : observation;
      if (inside(fact, value, window)) distinct.set(JSON.stringify(value), value);
    }
    const keys = [...distinct.values()];
    const rows = keys.map(value => ({ key: value, outcome: get(kind, value, window, includeCoverage ? 'list' : 'observe') }))
      .filter(row => !suppressed(kind, row.key, row.outcome))
      .filter(row => Object.entries(key).every(([name, expected]) => expected == null
        || fact.manual && (name === 'requestId' || fact.manual.queryFields.includes(name))
        || JSON.stringify(row.key[name] ?? row.outcome.value?.[name]) === JSON.stringify(expected)))
      .map(row => row.outcome);
    const metadata = { items: rows, refs: uniqueRefs(rows.flatMap(row => row.refs)) };
    if (rows.some(row => row.state === 'conflict')) return finish({ ...conflict('list_contains_conflict', kind), ...metadata });
    if (rows.some(row => row.state === 'unknown')) return finish({ ...unknown('list_contains_unknown', kind), ...metadata });
    if (rows.length) return finish(known(rows.map(row => row.value), kind, metadata));
    if (!includeCoverage) return finish({ ...unknown('list_unobserved', kind), items: [], refs: [] });
    const complete = coverage(kind, window, key);
    return finish({ ...(complete.state === 'known' ? known([], complete.source) : unknown('list_unobserved', kind)),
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
