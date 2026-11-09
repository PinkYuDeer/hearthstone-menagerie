/** Lion evidence helpers used by the ingest ledger. Scope comes from the
 * shared fact-reader helper so saved evidence and fact readers agree.
 * Source: beta-completion 02-engine-switch step 1 missing interface. */
import { createHash } from 'node:crypto';
import { lionScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { canonicalText } from '#server/engine/rules/shared/immutable.mjs';

export const lionEvidenceDigest = value => createHash('sha256').update(canonicalText(value)).digest('hex');
export const sameLionScope = (room, scope) => !!scope
  && Object.entries(lionScope(room)).every(([key, value]) => scope[key] === value);
export { lionScope };
