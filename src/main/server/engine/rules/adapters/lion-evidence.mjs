/** Lion evidence helpers used by the ingest ledger. Scope comes from the
 * shared fact-reader helper so saved evidence and fact readers agree.
 * Source: beta-completion 02-engine-switch step 1 missing interface. */
import { createHash } from 'node:crypto';
import { lionScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';

const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().filter(key => value[key] !== undefined)
    .map(key => [key, canonical(value[key])])) : value;

export const lionEvidenceDigest = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
export const sameLionScope = (room, scope) => !!scope
  && Object.entries(lionScope(room)).every(([key, value]) => scope[key] === value);
export { lionScope };
