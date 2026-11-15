import assert from 'node:assert/strict';

const own = (row, key) => row !== null && typeof row === 'object' && Object.hasOwn(row, key);
const mapping = { skills: 'declarationReceipts', ruleFactOperations: 'ruleFactOperations',
  settlementFactOperations: 'settlementFactOperations', notificationConfirmations: 'notificationConfirmations',
  executionConfirmations: 'executionConfirmations', obligationRecords: 'obligations' };
const carrierFields = ['id', 'operationId', 'replies', 'acknowledgedAt', 'obligationBindings', 'collaboration'];
const eventKeys = ['acknowledgements', 'completions', 'judgeNotificationConfirmation'];

/** One-time Q relocation after decisions extraction. Only original own leaves become receipts.
 * Optional discarded retains original collaboration projections outside the records.
 * room/roomRound are diagnostic context only, never a source of generated proof. */
export function convertReceiptsSection(section, { label, room, roomRound, discarded } = {}) {
  const context = label ?? `room ${room?.id ?? '?'} round ${roomRound ?? '?'}`;
  assert.ok(section && typeof section === 'object' && !Array.isArray(section), `${context}: invalid section`);
  if (own(section.records, 'receipts')) return false;
  assert.ok(section.records && typeof section.records === 'object' && !Array.isArray(section.records), `${context}: missing records`);
  const receipts = {};
  for (const [old, leaf] of Object.entries(mapping)) {
    if (!own(section, old)) continue;
    const value = section[old];
    // Explicit null is historical input too, not permission to initialize an empty collection.
    if (value === null) receipts[leaf] = null;
    else if (old === 'obligationRecords') {
      assert.ok(value && typeof value === 'object' && !Array.isArray(value), `${context}: invalid obligations`);
      receipts[leaf] = structuredClone(value);
    } else {
      assert.ok(Array.isArray(value), `${context}:${old}`);
      receipts[leaf] = old === 'skills' ? value.map((carrier, index) => {
        assert.ok(Object.keys(carrier).every(key => carrierFields.includes(key)), `${context}: non-Q skill carrier`);
        const result = structuredClone(carrier);
        if (!own(carrier, 'collaboration') || carrier.collaboration === null) return result;
        const collaboration = carrier.collaboration;
        assert.ok(collaboration && typeof collaboration === 'object' && !Array.isArray(collaboration), `${context}: invalid collaboration`);
        result.collaboration = {};
        for (const [key, item] of Object.entries(collaboration)) {
          if (eventKeys.includes(key)) result.collaboration[key] = structuredClone(item);
          else if (discarded) {
            discarded.push({ label: context, path: ['skills', index, 'collaboration', key], value: structuredClone(item),
              reason: 'Original legacy collaboration projection, not a bound event or a fabricated audit' });
          }
        }
        return result;
      }) : structuredClone(value);
    }
    delete section[old];
  }
  if (!Object.keys(receipts).length) return false;
  section.records.receipts = receipts;
  return true;
}
