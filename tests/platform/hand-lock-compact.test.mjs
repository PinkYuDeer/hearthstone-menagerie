import test from 'node:test';
import assert from 'node:assert/strict';
import { COMPACT_EVENT_FIELDS, COMPACT_EVENT_KINDS, decodeCompactEvents } from '../../services/platform/compact-events.ts';
import { validateObservationBatch } from '../../services/platform/contracts.ts';

const code = field => String(COMPACT_EVENT_FIELDS.indexOf(field) + 1);
const pack = value => Array.isArray(value) ? value.map(pack) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).map(([field, item]) => [code(field), pack(item)])) : value;
const stamp = '2026-10-20T08:00:00Z';
const card = (entityId, cardType, flags) => ({ entityId, cardId: `HAND_${entityId}`, cardType, zone: 'HAND', tags: {},
  ...(flags === undefined ? {} : { keywordFlags: flags }) });

test('five-digit hand-lock bitmaps and explicit clears survive the actual platform compact decoder', () => {
  assert.equal(code('keywordFlags'), '192');
  const hands = [
    [card(10, 'MINION', '10000'), card(11, 'BATTLEGROUND_SPELL', '18002'), card(12, 'SPELL')],
    [card(10, 'MINION', null), card(11, 'BATTLEGROUND_SPELL'), card(12, 'SPELL')],
    [card(10, 'MINION', '10002'), card(11, 'BATTLEGROUND_SPELL', '10000')],
  ];
  const payload = { v: 1, p: 'hand-lock-test/1', c: [['hand-game', 'hand-source', 'recruit']],
    e: hands.map((hand, index) => [`hand-lock-${index + 1}`, String(index + 1), index + 1, stamp, String(index + 1),
      3, 0, COMPACT_EVENT_KINDS.indexOf('recruitment_snapshot') + 1, pack({ round: 3, viewPlayerId: 1, board: [], hand, shop: [] })]) };
  const decoded = validateObservationBatch(decodeCompactEvents(payload));
  assert.deepEqual(decoded.map(row => row.payload.event.data.hand), hands);
  assert.equal(decoded[0].payload.event.data.hand[0].keywordFlags, '10000');
  assert.equal(decoded[0].payload.event.data.hand[1].keywordFlags, '18002');
  assert.equal(decoded[1].payload.event.data.hand[0].keywordFlags, null);
  assert.equal(Object.hasOwn(decoded[1].payload.event.data.hand[1], 'keywordFlags'), false);
  assert.equal(JSON.stringify(payload).includes('keywordFlags'), false);
  assert.equal(JSON.stringify(payload).includes('UNPLAYABLE_VISUALS'), false);
});
