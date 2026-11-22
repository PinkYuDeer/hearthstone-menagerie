import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import fc from 'fast-check';
import { createIngestStore } from '#server/ingest/service/store.mjs';
import { propertySettings } from '#test/server/support/property-runs.mjs';

// Storage reads only the protocol samples; it does not import the companion or any fact.
const folder = new URL('../../contracts/protocol/valid/', import.meta.url);
const samples = readdirSync(folder).filter(name => name.endsWith('.json')).sort()
  .map(name => JSON.parse(readFileSync(new URL(name, folder), 'utf8')));
const settings = propertySettings(20261118, 60);
const captureId = 'property-capture';

function observations(count) {
  return Array.from({ length: count }, (_, index) => {
    const seq = index + 1;
    const sample = structuredClone(samples[index % samples.length]);
    return { ...sample, seq, eventId: `property-${seq}`, evidence: { ...sample.evidence, eventId: `${captureId}:${seq}` } };
  });
}

function frames(events, cuts) {
  const bounds = [...new Set(cuts.map(cut => 1 + cut % (events.length - 1)))].sort((a, b) => a - b);
  const result = [];
  let start = 0;
  for (const end of [...bounds, events.length]) {
    const slice = events.slice(start, end);
    result.push({ protocol: 1, captureId, firstSeq: slice[0].seq, lastSeq: slice.at(-1).seq, events: slice });
    start = end;
  }
  return result;
}

function stored(deliveries) {
  const store = createIngestStore();
  store.createCapture({ captureId, accountId: 'property-account', gameUuid: 'property-game' });
  const replies = deliveries.map(frame => store.appendFrame(captureId, structuredClone(frame)));
  const result = { ack: store.getCapture(captureId).ack, events: store.readRoundEvents(captureId, 4), replies };
  store.close();
  return result;
}

const input = fc.record({
  count: fc.integer({ min: 2, max: 50 }),
  cuts: fc.array(fc.nat(), { maxLength: 12 }),
  order: fc.array(fc.nat(), { maxLength: 40 }),
});

// Basis: a frame is acknowledged only when it continues the stored sequence, so chunking, retries and arrival
// order cannot change what is kept once the companion resends from the acknowledged point.
test('storage property: any chunking, duplication or reordering of the same observations stores the same observations', () => {
  fc.assert(fc.property(input, ({ count, cuts, order }) => {
    const events = observations(count), chunks = frames(events, cuts);
    const baseline = stored(frames(events, []));
    const scrambled = order.map(index => chunks[index % chunks.length]);
    const result = stored([...scrambled, ...chunks]);
    assert.equal(baseline.ack, count);
    assert.equal(result.ack, baseline.ack);
    assert.deepEqual(result.events, baseline.events);
  }), settings);
});

// Basis: a missing frame leaves a hole in the sequence; nothing after it may be acknowledged or stored.
test('storage property: a missing frame always shows a gap', () => {
  fc.assert(fc.property(input, fc.nat(), ({ count, cuts, order }, pick) => {
    const chunks = frames(observations(count + 1), [...cuts, 0, count - 1]);
    const missing = 1 + pick % (chunks.length - 2);
    const delivered = [...order.map(index => chunks[index % chunks.length]), ...chunks]
      .filter(frame => frame !== chunks[missing]);
    const result = stored(delivered);
    assert.equal(result.ack, chunks[missing].firstSeq - 1);
    assert.ok(result.events.every(event => event.seq < chunks[missing].firstSeq));
    assert.ok(result.replies.some(reply => reply.gap === true && reply.expectedSeq === chunks[missing].firstSeq));
  }), settings);
});
