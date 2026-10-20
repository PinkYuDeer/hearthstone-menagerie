import test from 'node:test';
import assert from 'node:assert/strict';
import { COMPACT_EVENT_FIELDS, COMPACT_EVENT_KINDS, decodeCompactEvents } from '../../services/platform/compact-events.ts';
import { validateObservationBatch } from '../../services/platform/contracts.ts';

const pack = value => Array.isArray(value) ? value.map(pack) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).map(([key, item]) => [COMPACT_EVENT_FIELDS.includes(key)
    ? String(COMPACT_EVENT_FIELDS.indexOf(key) + 1) : '_' + key, pack(item)])) : value;

test('round-zero hero choices and phase cross the compact transport without adding or inventing candidates', () => {
  for (const count of [2, 4]) {
    const candidates = Array.from({ length: count }, (_, index) => ({ entityId: 101 + index,
      cardId: `OBSERVED_HERO_${index + 1}`, cardType: 'HERO', zone: 'HAND' }));
    const choices = { choiceId: 1, category: 'hero_selection', playerId: 1, candidates, selected: [],
      countMin: 1, countMax: 1, quality: 'disclosed_candidates', evidence: 'gamestate_entity_choices' };
    const records = [
      ['round_changed', { turn: 0, round: 0, phase: 'hero_selection' }],
      ['selection_snapshot', choices],
      ['selection_picked', { ...choices, selected: [candidates[0]], quality: 'server_confirmed', evidence: 'gamestate_entities_chosen' }],
    ];
    const body = { v: 1, p: 'hero-wire-test/1', c: [['current-game', 'source-session', 'hero_selection']],
      e: records.map(([kind, data], index) => [`hero-${index + 1}`, String(index + 1), index + 1,
        '2026-10-20T08:00:00Z', String(index * 100), 0, 0, COMPACT_EVENT_KINDS.indexOf(kind) + 1, pack(data)]) };
    const decoded = validateObservationBatch(decodeCompactEvents(body)).map(row => row.payload.event);
    assert.ok(decoded.every(event => event.gameRound === 0 && event.phase === 'hero_selection'));
    assert.deepEqual(decoded[1].data.candidates, candidates);
    assert.equal(decoded[1].data.selected.length, 0);
    assert.deepEqual(decoded[2].data.selected, [candidates[0]]);
    assert.equal(decoded[2].data.candidates.length, count);
  }
});

test('a confirmed hero without disclosed candidates stays unknown through compact transport', () => {
  const data = { choiceId: 1, category: 'hero_selection', playerId: 1, candidates: [],
    selected: [{ entityId: 121, cardId: 'BG35_HERO_001', cardType: 'HERO', zone: 'HAND' }],
    countMin: null, countMax: null, quality: 'server_confirmed', evidence: 'gamestate_entities_chosen' };
  const body = { v: 1, p: 'hero-wire-test/1', c: [['current-game', 'source-session', 'hero_selection']],
    e: [['hero-only-confirmed', '1', 1, '2026-10-20T08:00:00Z', '0', 0, 0,
      COMPACT_EVENT_KINDS.indexOf('selection_picked') + 1, pack(data)]] };
  const decoded = validateObservationBatch(decodeCompactEvents(body))[0].payload.event;
  assert.deepEqual(decoded.data, data);
  assert.equal(decoded.gameRound, 0);
});
