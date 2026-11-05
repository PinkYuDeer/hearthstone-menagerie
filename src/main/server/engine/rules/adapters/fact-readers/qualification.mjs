/** Evidence qualification shared by bound fact readers; never a scoring rule. */
import { active, uniqueRefs, keyObject } from '#server/engine/rules/adapters/fact-readers/common.mjs';

export const currentRecord = row => active(row) && !row.withdrawn
  && !['rejected', 'withdrawn', 'superseded', 'suspended', 'revoked'].includes(row.status);
export const inRequest = (row, context = {}, { physical = false } = {}) => physical || context.requestId == null
  || (row.skillRequestId ?? row.requestId) === context.requestId;
export const scopedKey = (key, context = {}) => ({ ...keyObject(key),
  ...(keyObject(key).requestId == null && context.requestId != null ? { requestId: context.requestId } : {}) });
export const factRefs = uniqueRefs;
export const factIdentity = item => [...new Set((item.refs ?? []).map(ref =>
  ref.identity?.reportId ?? ref.identity?.recordId ?? ref.identity?.eventId ?? ref.key?.id)
  .filter(id => id != null))].sort((left, right) => String(left).localeCompare(String(right)))[0] ?? null;
