import { contentHash } from '#server/ingest/service/store.mjs';
import { parseLegacyObservationDocument } from '#scripts/maintenance/room-record-conversion/legacy-observation-document.mjs';
import { sameObservationScope } from '#server/engine/rules/shared/observation-inputs.mjs';
import { finalizeSourceInputs } from '#server/engine/room/records/source-inputs.mjs';
import { arrayInputs, gameNames, input, object, pick, pointers, record, scopeClaim, uniquePointers } from './source-input-rows.mjs';

/** @typedef {import('#server/ingest/integration/observation-repository-types.js').ObservationSourceRef} SourceRef */
/** @typedef {import('#server/ingest/integration/observation-repository-types.js').ObservationDocument} SourceDocument */
/** @typedef {import('#server/engine/room/records/fact-record-types.js').FactScope} Scope */
/** @typedef {{source:SourceRef,document:SourceDocument,field:string,value:unknown}} Winner */
/** @typedef {{source:SourceRef,path:(string|number)[]}} Pointer */
const automaticFields = new Set(['combatEvents', 'combatReports', 'battleReports', 'damageReports', 'achievementReports',
  'ingestCombatLedger', 'ingestSettlementLedger', 'ingestLionLedger', 'ingestHawkLedger', 'ingestCoinCapLedger', 'ingestOpeningRegistrations', 'earlyGameEndObservations',
  'formalExecutionEvidence', 'formalExecutionPenalties', 'ingestRuleObservations', 'ingestSettlementReviews']);
const formalFields = new Set(['enabled', 'version', 'roomRound', 'gameUuid', 'ingest', 'gameClock', 'gameClockBinding', 'gameClockRevision',
  'gameNames', 'leaderboards', 'actualBattles', 'battles', 'rosterStatus', 'coinCaps', 'gameOver', 'healthRounds', 'heroRounds',
  'roundStartPlaces', 'reviewCount', 'reviews', 'registrations', 'upgradeAssessments', 'executionPenalties', 'requirements', 'killObservedAt']);
const arrays = new Set(['combatEvents', 'combatReports', 'battleReports', 'damageReports', 'achievementReports',
  'ingestOpeningRegistrations', 'formalExecutionEvidence', 'upgradeAssessments']);
/** @param {Scope} scope @param {SourceRef[]} sources @param {(source:SourceRef)=>SourceDocument|null} resolve @param {boolean} allowUnboundGame */
function select(scope, sources, resolve, allowUnboundGame) {
  /** @type {Map<string,Winner>} */
  const winners = new Map();
  const seen = new Set(), invalid = new Set();
  for (const source of sources) {
    if (source.kind !== 'legacy_automatic' && source.kind !== 'legacy_unique_formal') continue;
    if (!/^[a-f0-9]{64}$/.test(source.documentHash) || Object.keys(source).sort().join(',') !== 'documentHash,kind')
      throw new TypeError('invalid_legacy_source_reference');
    const key = `${source.kind}:${source.documentHash}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const document = resolve(source);
    if (!document || document.kind !== source.kind || contentHash(document) !== source.documentHash)
      throw new TypeError('invalid_legacy_source_document');
    const payload = record(document.payload);
    if (typeof payload.field !== 'string') throw new TypeError('invalid_legacy_source_field');
    const field = payload.field, namespace = `${source.kind}:${field}`;
    if (!(source.kind === 'legacy_automatic' ? automaticFields : formalFields).has(field)) continue;
    const parsed = parseLegacyObservationDocument(document, scope, { allowUnboundGame });
    if (parsed.diagnostics.length) { invalid.add(namespace); continue; }
    winners.set(namespace, { source, document, field, value: payload.value });
  }
  if ([...invalid].some(key => !winners.has(key))) throw new TypeError('invalid_legacy_source_field');
  return winners;
}
/** @param {unknown} value */
function roundNumber(value) {
  if (typeof value === 'string') {
    if (!/^\d+$/.test(value)) throw new TypeError('invalid_legacy_elimination_round');
    return Number(value);
  }
  return value;
}
/** @param {unknown} value @param {string[]} names */
function boardLeaves(value, names) {
  return Object.fromEntries(Object.entries(pick(value, names)).map(([key, leaf]) => [key,
    leaf !== null && typeof leaf === 'object' ? { kind: 'unusable' } : leaf]));
}
/** @param {unknown} scope */
const ownScope = scope => scope === undefined ? {} : { scope: structuredClone(scope) };
/** @param {Winner} winner */
function ledgerInputs(winner) {
  const root = ['payload', 'value'];
  if (winner.value === null) return [input('settlement-attestation', {}, { source: winner.source, path: root },
    { container: 'null', scopeClaim: { kind: 'unscoped' } })];
  const ledger = record(winner.value);
  /** @type {ReturnType<typeof input>[]} */
  const result = [];
  /** @param {string} kind @param {(string|number)[]} path @param {Record<string,unknown>} row @param {unknown} data
   * @param {Parameters<typeof input>[4]} [options] */
  const add = (kind, path, row, data, options) => result.push(input(kind, row, { source: winner.source, path }, data, options));
  if (Object.hasOwn(ledger, 'automaticPlacements')) add('physical-positions', [...root, 'automaticPlacements'], {},
    { ...ownScope(ledger.scope), placements: structuredClone(ledger.automaticPlacements) });
  if (Object.hasOwn(ledger, 'automaticEliminationRounds')) add('physical-deaths', [...root, 'automaticEliminationRounds'], {},
    { ...ownScope(ledger.scope), eliminationRounds: Object.fromEntries(Object.entries(record(ledger.automaticEliminationRounds))
      .map(([player, value]) => [player, roundNumber(value)])) });
  if (object(ledger.ownership)) for (const category of ['placements', 'eliminations', 'slots']) {
    if (!Object.hasOwn(ledger.ownership, category)) continue;
    for (const [key, saved] of Object.entries(record(ledger.ownership[category]))) {
      const row = record(saved), data = { category, ...ownScope(ledger.scope), ...pick(row, ['value']) };
      if (category === 'eliminations' && Object.hasOwn(data, 'value')) data.value = roundNumber(data.value);
      if (Object.hasOwn(row, 'authority')) Object.assign(data, { sourceAuthority: row.authority === 'human' ? 'human'
        : row.authority === 'ingest_auto' ? 'automatic' : 'other' });
      add('source-ownership', [...root, 'ownership', category, key], row, data,
        { binding: category === 'slots' ? {} : { playerId: key }, reference: { identity: { key }, key: { key }, evidenceRefs: [] } });
    }
  }
  if (object(ledger.acceptedFacts)) for (const category of ['placements', 'eliminations', 'roundStartBoards']) {
    if (!Object.hasOwn(ledger.acceptedFacts, category)) continue;
    for (const [key, saved] of Object.entries(record(ledger.acceptedFacts[category]))) {
      const row = record(saved);
      if (row.authority !== 'human' && row.authority !== 'ingest_auto') throw new TypeError('invalid_legacy_accepted_authority');
      const factKind = category === 'placements' ? 'placement.final' : category === 'eliminations' ? 'eliminationRound' : 'board.recruitStart';
      const data = { factKind, ...pick(row, ['scope', 'value']) };
      if (category === 'roundStartBoards' && data.value != null) {
        const players = record(data.value).players;
        if (!Array.isArray(players)) throw new TypeError('invalid_legacy_source_board');
        data.value = { ...boardLeaves(data.value, ['gameRound', 'phase', 'boundary']),
          players: players.map(player => ({ ...pick(player, ['playerId', 'place', 'health']), ...boardLeaves(player, ['dead']) })) };
      }
      const coordinates = category === 'roundStartBoards' ? { gameRound: roundNumber(key) } : {};
      const commitment = pick(row, ['eventId', 'sealId', 'cursor', 'roomRev', 'contextRevision']);
      add('accepted-physical', [...root, 'acceptedFacts', category, key], row, data,
        { accepted: true, coordinates, binding: category === 'roundStartBoards' ? {} : { playerId: key },
          reference: { identity: { key }, key: { key }, evidenceRefs: [], commitment } });
    }
  }
  /** @type {Record<string,unknown>} */
  const data = { container: 'object', scopeClaim: scopeClaim(ledger) };
  const path = Object.hasOwn(ledger, 'proof') ? [...root, 'proof'] : root;
  if (Object.hasOwn(ledger, 'proof')) {
    const proof = record(ledger.proof);
    Object.assign(data, pick(proof, ['scope']));
    if (Object.hasOwn(proof, 'snapshotRef')) data.snapshotRef = pick(proof.snapshotRef, ['digest', 'snapshotId']);
    if (Object.hasOwn(proof, 'conflicts')) data.conflicts = pointers(winner.source, [...path, 'conflicts'], proof.conflicts);
    if (Object.hasOwn(proof, 'verifiedOutcomes')) {
      if (!Array.isArray(proof.verifiedOutcomes)) throw new TypeError('invalid_legacy_settlement_proof');
      data.verifiedOutcomes = proof.verifiedOutcomes.map((saved, index) => {
        const row = record(saved), value = pick(row, ['playerId', 'rank', 'eliminationRound']);
        if (Object.hasOwn(row, 'evidenceRefs')) value.evidenceRefs = pointers(winner.source,
          [...path, 'verifiedOutcomes', index, 'evidenceRefs'], row.evidenceRefs);
        return value;
      });
    }
  }
  add('settlement-attestation', path, {}, data);
  return result;
}
/** Decode the complete legacy O source set once, at the conversion boundary. Never mutates O/F/J/Q or a source document.
 * Modern snapshot/direct sources are handled by their producer boundary, not replayed through this decoder.
 * @param {{scope:Scope,sources:SourceRef[],resolve:(source:SourceRef)=>SourceDocument|null,records?:unknown,allowUnboundGame?:boolean}} options */
export function decodeLegacySourceSet({ scope, sources, resolve, records = null, allowUnboundGame = false }) {
  void records;
  const winners = select(scope, sources, resolve, allowUnboundGame);
  /** @type {SourceRef[]} */
  const legacySources = [];
  const seenLegacy = new Set();
  for (const source of sources) {
    if (source.kind !== 'legacy_automatic' && source.kind !== 'legacy_unique_formal') continue;
    const key = `${source.kind}:${source.documentHash}`;
    if (seenLegacy.has(key)) continue;
    seenLegacy.add(key); legacySources.push(source);
  }
  /** @type {Map<string,SourceRef>} */
  const originals = new Map();
  /** @type {ReturnType<typeof input>[]} */
  const inputs = [];
  const ledger = winners.get('legacy_automatic:ingestCombatLedger');
  /** @param {Pointer} ref */
  const dereference = ref => {
    let value = resolve(ref.source);
    /** @type {unknown} */
    let target = value;
    for (const key of ref.path) {
      if (Array.isArray(target) && typeof key === 'number') target = target[key];
      else target = record(target)[key];
    }
    return target;
  };
  for (const winner of winners.values()) {
    const { source, field, value } = winner;
    originals.set(`${source.kind}:${source.documentHash}`, source);
    /** @param {Record<string,unknown>} row @param {(string|number)[]} path */
    const evidence = (row, path) => {
      const ingest = object(row.ingestCombat) ? row.ingestCombat : {};
      const refs = [...pointers(source, [...path, 'evidenceRefs'], row.evidenceRefs),
        ...pointers(source, [...path, 'ingestCombat', 'evidenceRefs'], ingest.evidenceRefs)];
      /** @type {Pointer[]} */
      const dependencies = [];
      if (ledger && object(ledger.value) && sameObservationScope(ledger.value.scope, scope)
        && object(ledger.value.registrations)) for (const [key, saved] of Object.entries(ledger.value.registrations)) {
        if (!object(saved) || saved.recordId !== row.id || saved.logicalKey !== ingest.logicalKey || !object(saved.appliedPlan)) continue;
        const joined = pointers(ledger.source, ['payload', 'value', 'registrations', key, 'appliedPlan', 'evidenceRefs'],
          saved.appliedPlan.evidenceRefs);
        if (!joined.length) continue;
        if (row.id == null || ingest.logicalKey == null || saved.recordId == null || saved.logicalKey == null)
          throw new TypeError('ambiguous_legacy_evidence_join');
        refs.push(...joined);
        dependencies.push({ source: ledger.source, path: ['payload', 'value', 'registrations', key] });
        originals.set(`${ledger.source.kind}:${ledger.source.documentHash}`, ledger.source);
      }
      return { evidenceRefs: uniquePointers(refs, dereference), dependencies };
    };
    if (arrays.has(field)) inputs.push(...arrayInputs(field, value, source, evidence));
    else if (source.kind === 'legacy_automatic' && field === 'ingestSettlementLedger') inputs.push(...ledgerInputs(winner));
    else if (source.kind === 'legacy_automatic' && field === 'earlyGameEndObservations' && value !== null)
      inputs.push(input('early-end', {}, { source, path: ['payload', 'value'] }, pick(value, ['scope', 'knownRound'])));
  }
  const formal = ['version', 'roomRound', 'gameUuid', 'enabled', 'gameNames'];
  const context = formal.map(field => winners.get(`legacy_unique_formal:${field}`)).filter(winner => winner !== undefined);
  if (context.length) {
    const data = Object.fromEntries(context.map(winner => [winner.field,
      winner.field === 'gameNames' ? gameNames(winner.value) : winner.value])), first = context[0];
    inputs.push(input('context', {}, { source: first.source, path: ['payload', 'value'] }, data,
      { reference: { identity: {}, key: {}, evidenceRefs: [], dependencies: context.map(winner => ({ source: winner.source, path: ['payload', 'value'] })) } }));
  }
  const clocks = ['gameClock', 'gameClockBinding', 'gameClockRevision'].map(field => winners.get(`legacy_unique_formal:${field}`));
  const first = clocks.find(winner => winner !== undefined);
  if (first) {
    /** @type {Record<string,unknown>} */
    const data = {};
    if (clocks[0]) data.clock = clocks[0].value === null ? null : pick(clocks[0].value, ['gameRound', 'phase', 'evidenceFactId', 'version', 'roomRound']);
    if (clocks[1]) {
      data.binding = clocks[1].value === null ? null : pick(clocks[1].value, ['roomRound', 'gameUuid', 'snapshotDigest', 'refs']);
    }
    if (clocks[2]) data.revision = clocks[2].value;
    inputs.push(input('clock', {}, { source: first.source, path: ['payload', 'value'] }, data,
      { reference: { identity: {}, key: {}, evidenceRefs: [], dependencies: clocks.filter(winner => winner !== undefined)
        .map(winner => ({ source: winner.source, path: ['payload', 'value'] })) } }));
  }
  return finalizeSourceInputs({ scope, owner: { kind: 'conversion' }, legacySources, originals: [...originals.values()], inputs },
    { resolve, allowUnboundGame });
}
