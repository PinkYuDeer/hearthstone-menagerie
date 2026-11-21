import { canonicalJson, contentHash, markVerifiedDocument } from '#server/ingest/service/store.mjs';

/** @typedef {import('./observation-repository-types.js').ObservationDocument} ObservationDocument */
/** @typedef {import('./observation-repository-types.js').ObservationSourceRef} ObservationSourceRef */
/** @typedef {import('./observation-repository-types.js').ObservationRepository} ObservationRepository */
/** @typedef {import('./observation-repository-types.js').ObservationSqlite} ObservationSqlite */
const kinds = new Set(['sealed_snapshot', 'direct_companion', 'legacy_automatic', 'legacy_unique_formal',
  'penalty_inputs', 'registration_inputs', 'source_inputs']);
/** @param {string} reason @returns {never} */
const invalid = reason => { throw new Error(`invalid_observation_source:${reason}`); };
/** @template T @param {T} value @returns {T} */
const immutable = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(immutable); Object.freeze(value); }
  return value;
};
const DURABLE_CACHE_CHARACTERS = 96_000_000;
/** @param {ObservationSourceRef} reference */
function validReference(reference) {
  return reference && kinds.has(reference.kind) && /^[a-f0-9]{64}$/.test(reference.documentHash)
    && Object.keys(reference).sort().join(',') === 'documentHash,kind';
}
/** @param {unknown} input @returns {asserts input is import('./observation-repository-types.js').ObservationJson} */
function assertSourceJson(input) {
  const ancestors = new Set();
  /** @param {unknown} value */
  function visit(value) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
    if (typeof value === 'number' && Number.isFinite(value)) return;
    if (!value || typeof value !== 'object' || ancestors.has(value)) invalid('json');
    const array = Array.isArray(value), prototype = Object.getPrototypeOf(value);
    if (!array && prototype !== Object.prototype && prototype !== null) invalid('json');
    if (Object.getOwnPropertySymbols(value).length) invalid('json');
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const names = Object.getOwnPropertyNames(value).filter(name => !array || name !== 'length');
    if (array && (names.length !== value.length || names.some((name, index) => name !== String(index)))) invalid('json');
    ancestors.add(value);
    for (const name of names) {
      const descriptor = descriptors[name];
      if (!descriptor.enumerable || !('value' in descriptor)) invalid('json');
      visit(descriptor.value);
    }
    ancestors.delete(value);
  }
  visit(input);
}
/** @template {import('./observation-repository-types.js').ObservationSourceKind} Kind
 * @param {{kind:Kind,payload:unknown}} document @returns {ObservationSourceRef & {kind:Kind}} */
function referenceFor(document) {
  assertSourceJson(document);
  if (!document || !kinds.has(document.kind) || Object.keys(document).sort().join(',') !== 'kind,payload') invalid('document');
  return immutable({ kind: document.kind, documentHash: contentHash(document) });
}
/**
 * Exact, immutable source lookup. Staged bodies remain private to a command until
 * commit; an outer HTTP rollback restores the pending checkpoint. SQLite writes
 * happen only in persistReferences(), inside the room persistence transaction.
 * @param {{db?: ObservationSqlite | null}} [options]
 * @returns {ObservationRepository}
 */
export function createObservationRepository({ db = null } = {}) {
  if (db) db.exec(`CREATE TABLE IF NOT EXISTS room_observation_sources (
    document_hash TEXT PRIMARY KEY, kind TEXT NOT NULL, payload_json TEXT NOT NULL
  )`);
  const find = db?.prepare('SELECT kind,payload_json FROM room_observation_sources WHERE document_hash=?');
  const put = db?.prepare('INSERT OR IGNORE INTO room_observation_sources(document_hash,kind,payload_json) VALUES(?,?,?)');
  /** @type {Map<string, ObservationDocument>} */
  const pending = new Map();
  /** @type {string[]} */
  const pendingOrder = [];
  const persistenceAttempted = new Set();
  // Verified durable bodies by hash, kept while their stored text is unchanged; least recently used are dropped.
  /** @type {Map<string, {text: string, document: ObservationDocument}>} */
  const durable = new Map();
  let durableCharacters = 0;
  /** @param {string} hash @param {string} text @param {ObservationDocument} document */
  function remember(hash, text, document) {
    const previous = durable.get(hash);
    if (previous) { durable.delete(hash); durableCharacters -= previous.text.length; }
    durable.set(hash, { text, document }); durableCharacters += text.length;
    for (const [oldest, entry] of durable) {
      if (durableCharacters <= DURABLE_CACHE_CHARACTERS || oldest === hash) break;
      durable.delete(oldest); durableCharacters -= entry.text.length;
    }
  }
  /** @param {ObservationSourceRef} reference @returns {ObservationDocument | null} */
  function resolve(reference) {
    if (!validReference(reference)) invalid('reference');
    // Never let a warm pending entry hide changed persisted bytes.
    const row = find?.get(reference.documentHash);
    if (row === undefined || row === null) {
      if (persistenceAttempted.has(reference.documentHash)) return null;
      const staged = pending.get(reference.documentHash);
      if (staged && staged.kind !== reference.kind) invalid('kind');
      return staged ?? null;
    }
    if (typeof row !== 'object' || !('payload_json' in row) || typeof row.payload_json !== 'string') invalid('stored_document');
    const cached = durable.get(reference.documentHash);
    if (cached && cached.text === row.payload_json && 'kind' in row && row.kind === reference.kind
      && cached.document.kind === reference.kind) {
      remember(reference.documentHash, cached.text, cached.document);
      return cached.document;
    }
    let document;
    try { document = JSON.parse(row.payload_json); }
    catch (error) { if (error instanceof SyntaxError) invalid('stored_json'); throw error; }
    const actual = referenceFor(document);
    if (actual.documentHash !== reference.documentHash || actual.kind !== reference.kind
      || !('kind' in row) || row.kind !== reference.kind) invalid('content_hash');
    markVerifiedDocument(immutable(document), actual.documentHash);
    remember(reference.documentHash, row.payload_json, document);
    return document;
  }
  function begin() {
    /** @type {Map<string, ObservationDocument>} */
    const staged = new Map();
    let committed = false;
    return {
      /** @template {import('./observation-repository-types.js').ObservationSourceKind} Kind
       * @param {{kind:Kind,payload:unknown}} document @returns {ObservationSourceRef & {kind:Kind}} */
      stage(document) {
        if (committed) invalid('closed_transaction');
        const reference = referenceFor(document);
        // Canonical encoding validates JSON before cloning; it cannot silently
        // drop undefined fields, turn non-finite numbers into null, or add dates.
        const body = immutable(JSON.parse(canonicalJson(document)));
        markVerifiedDocument(body, reference.documentHash);
        staged.set(reference.documentHash, body);
        return reference;
      },
      /** @param {ObservationSourceRef} reference @returns {ObservationDocument | null} */
      resolve(reference) {
        if (!validReference(reference)) invalid('reference');
        const body = staged.get(reference.documentHash);
        if (body && body.kind !== reference.kind) invalid('kind');
        return body ?? resolve(reference);
      },
      commit() {
        if (committed) invalid('closed_transaction');
        for (const [hash, body] of staged) if (!pending.has(hash)) {
          pending.set(hash, body);
          pendingOrder.push(hash);
        }
        committed = true;
      },
    };
  }
  return {
    begin, resolve,
    checkpoint: () => pendingOrder.length,
    rollback(checkpoint) {
      if (!Number.isSafeInteger(checkpoint) || checkpoint < 0 || checkpoint > pendingOrder.length) invalid('checkpoint');
      while (pendingOrder.length > checkpoint) {
        const hash = /** @type {string} */ (pendingOrder.pop());
        pending.delete(hash);
        persistenceAttempted.delete(hash);
      }
    },
    persistReferences(references) {
      const seen = new Set();
      for (const reference of references) {
        if (!validReference(reference)) invalid('reference');
        const document = resolve(reference);
        if (!document) invalid('missing_document');
        if (seen.has(reference.documentHash)) continue;
        if (put) {
          put.run(reference.documentHash, reference.kind, canonicalJson(document));
          persistenceAttempted.add(reference.documentHash);
        }
        seen.add(reference.documentHash);
      }
    },
  };
}
