/**
 * Content-addressed JSON documents shared by capture storage, the observation repository and room records: one
 * canonical text per value and its SHA-256. A value that cannot be stored as JSON is refused with status 422.
 */
import { createHash } from 'node:crypto';

const invalid = code => Object.assign(new Error(code), { status: 422, code });
// Sorted-key JSON emitted directly (no intermediate sorted copies). Same
// output and the same rejections as sorting a copy and calling JSON.stringify.
const isIndexKey = key => /^(?:0|[1-9][0-9]*)$/.test(key) && Number(key) < 4294967295;
function canonicalText(x) {
  if (x === null) return 'null';
  switch (typeof x) {
    case 'string': return JSON.stringify(x);
    case 'boolean': return x ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(x)) throw invalid('invalid_number');
      return JSON.stringify(x);
    case 'object': {
      if (Array.isArray(x)) {
        let text = '[';
        for (let i = 0; i < x.length; i++) text += (i ? ',' : '') + canonicalText(x[i]);
        return text + ']';
      }
      // Match the object-rebuild semantics exactly: array-index keys keep
      // their numeric order (which Object.keys already returns first), only
      // the remaining string keys are sorted.
      const keys = Object.keys(x);
      let firstString = 0;
      while (firstString < keys.length && isIndexKey(keys[firstString])) firstString++;
      if (firstString < keys.length) {
        const rest = keys.slice(firstString).sort();
        for (let i = 0; i < rest.length; i++) keys[firstString + i] = rest[i];
      }
      let text = '{';
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i], value = x[key];
        if (value === undefined) throw invalid('undefined_field');
        text += (i ? ',' : '') + JSON.stringify(key) + ':' + canonicalText(value);
      }
      return text + '}';
    }
    default: throw invalid('invalid_json');
  }
}
export function canonicalJson(value) { return canonicalText(value); }
/** SHA-256 of an already canonical JSON text. */
export const hashJson = json => createHash('sha256').update(json).digest('hex');
export const contentHash = value => hashJson(canonicalJson(value));
// Deep-frozen plain-JSON documents whose content hash was verified once (the observation repository's bodies).
// Readers skip re-validating and re-hashing them; a changed stored body is parsed into a new, unverified object.
const verifiedDocuments = new WeakMap();
/** @template T @param {T} document @param {string} hash @returns {T} */
export const markVerifiedDocument = (document, hash) => { verifiedDocuments.set(document, hash); return document; };
/** @param {unknown} document */
export const isVerifiedDocument = document => !!document && typeof document === 'object' && verifiedDocuments.has(document);
/** @param {unknown} document */
export const documentHash = document => isVerifiedDocument(document) ? verifiedDocuments.get(document) : contentHash(document);
