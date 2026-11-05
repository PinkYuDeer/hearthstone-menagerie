import { lstat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createCardDataService, validCardDataBuild } from "#server/ingest/service/card-data.ts";

const frozen = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(frozen); Object.freeze(value); }
  return value;
};
const snapshots = new WeakMap();

/** Builds come from fixed server-private evidence, never from a client request
 * for a catalog. Reading a build cannot make an uploaded profile authoritative. */
export function ruleSnapshotCardBuilds(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return [];
  if (Object.isFrozen(snapshot) && snapshots.has(snapshot)) return snapshots.get(snapshot);
  const values = new Set();
  const add = value => { if (validCardDataBuild(String(value ?? ''))) values.add(String(value)); };
  for (const source of snapshot.sources ?? []) for (const round of source.rounds ?? []) {
    for (const record of round.sections?.buildObservations ?? []) {
      add(record.value?.build); add(record.value?.gameBuild);
    }
    for (const record of round.sections?.combatOpenings ?? []) for (const field of ['friendlyBoard', 'opponentBoard'])
      for (const entity of record.value?.[field] ?? []) { add(entity.metadata?.gameBuild); add(entity.metadata?.catalogBuild); }
  }
  const result = Object.freeze([...values].sort());
  if (Object.isFrozen(snapshot)) snapshots.set(snapshot, result);
  return result;
}

/** I/O stays outside room mutations. Each captured view is immutable and can be
 * pinned across a synchronous domain transaction while another read completes. */
export function createVerifiedCardCatalogRegistry(options = {}) {
  const service = options.service ?? createCardDataService(options);
  const directory = options.cardDataDirectory ?? process.env.ZOO_CARD_DATA_DIRECTORY;
  const trustFile = options.cardDataTrustFile ?? process.env.ZOO_CARD_DATA_TRUST_FILE;
  const entries = new Map();
  let serial = Promise.resolve();
  async function stamp(path) {
    if (!path) return null;
    const parts = [];
    for (let current = resolve(path);;) {
      const info = await lstat(current);
      if (info.isSymbolicLink()) throw new Error('linked card-data path');
      parts.push(parts.length ? [info.dev, info.ino] : [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs, info.nlink]);
      const parent = dirname(current); if (parent === current) break; current = parent;
    }
    return JSON.stringify(parts);
  }
  const getVerifiedCardCatalog = build => entries.get(String(build))?.catalog ?? null;
  function prepare(builds = []) {
    const operation = serial.then(async () => {
      const changedBuilds = [];
      for (const build of [...new Set(builds.map(String))].filter(validCardDataBuild).sort()) {
        let fingerprint = null, checked = null, errorCode = null;
        const previous = entries.get(build);
        try {
          fingerprint = JSON.stringify([await stamp(directory && join(directory, build + '.json')), await stamp(trustFile)]);
          if (previous?.fingerprint === fingerprint && !previous.errorCode) continue;
          checked = await service.get(build);
        } catch (error) { errorCode = error.code === 'ENOENT' ? 'not_published' : 'invalid_package'; }
        let catalog = null;
        if (checked) {
          const cards = Object.create(null);
          for (const [cardId, profile] of checked.cards) cards[cardId] = structuredClone({
            race: profile.race, races: profile.races, tavernTier: profile.tavernTier, rarity: profile.rarity,
          });
          catalog = frozen({ build, revision: checked.payload.revision, payloadSha256: checked.payloadSha256,
            sourceSha256: checked.metadata.sourceSha256, cards });
        }
        if ((previous?.catalog?.payloadSha256 ?? null) !== (catalog?.payloadSha256 ?? null)) changedBuilds.push(build);
        entries.set(build, { fingerprint, catalog, errorCode });
        if (entries.size > 128) entries.delete(entries.keys().next().value);
      }
      return { changedBuilds };
    });
    serial = operation.catch(() => {});
    return operation;
  }
  return { prepare, getVerifiedCardCatalog,
    capture() { const view = new Map([...entries].map(([build, row]) => [build, row.catalog])); return build => view.get(String(build)) ?? null; },
    service };
}

/** Signed public packages are available before account login. No redirect,
 * mutable build alias, arbitrary file path or operator key is exposed. */
export function createCardCatalogHttp({ service }) {
  return async (request, response, url) => {
    if (!url.pathname.startsWith('/collector/v1/card-data/')) return false;
    const match = /^\/collector\/v1\/card-data\/([1-9][0-9]{0,11})$/.exec(url.pathname);
    const end = (status, error) => { response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); response.end(JSON.stringify({ error })); return true; };
    if (!match) return end(400, 'invalid_build');
    if (!['GET', 'HEAD'].includes(request.method)) return end(405, 'method_not_allowed');
    let result;
    try { result = await service.get(match[1]); } catch { return end(503, 'card_data_invalid'); }
    if (!result) return end(404, 'card_data_not_published');
    const headers = { 'content-type': 'application/json', 'cache-control': 'public, max-age=60, must-revalidate', etag: result.etag,
      'x-content-type-options': 'nosniff' };
    if (request.headers['if-none-match'] === result.etag) { response.writeHead(304, headers); response.end(); return true; }
    response.writeHead(200, { ...headers, 'content-length': result.bytes.length });
    response.end(request.method === 'HEAD' ? undefined : result.bytes);
    return true;
  };
}
