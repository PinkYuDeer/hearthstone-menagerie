import test from 'node:test';
import assert from 'node:assert/strict';
import { createIngestRoomEventConsumer } from '../../lib/ingest-room-events.mjs';

test('room event cursor advances atomically with the domain write and retries failed batches', async () => {
  let cursor = 0, fail = true, applied = [];
  const events = [{ cursor: 1, key: 'a' }, { cursor: 2, key: 'b' }];
  const consumer = createIngestRoomEventConsumer({
    read: async ({ cursor: from }) => events.filter(event => event.cursor > from),
    transaction: async operation => { if (fail) { fail = false; throw new Error('domain_failed'); } await operation(); cursor = consumer.cursor; },
    apply: async batch => { applied.push(batch.map(event => event.key)); },
  });
  await assert.rejects(consumer.drain(), /domain_failed/);
  assert.equal(consumer.cursor, 0);
  assert.equal(cursor, 0);
  assert.deepEqual(await consumer.drain(), { cursor: 2, processed: 2 });
  assert.equal(cursor, 2);
  assert.deepEqual(applied, [['a', 'b']]);
});

test('concurrent drains share one transaction loop', async () => {
  let applied = 0;
  const consumer = createIngestRoomEventConsumer({ read: async ({ cursor }) => cursor ? [] : [{ cursor: 1 }],
    transaction: async operation => operation(), apply: async () => { applied++; await new Promise(resolve => setTimeout(resolve, 2)); } });
  const [a, b] = await Promise.all([consumer.drain(), consumer.drain()]);
  assert.deepEqual(a, b); assert.equal(applied, 1); assert.equal(consumer.cursor, 1);
});

test('persisted cursor is part of the same transaction and retries after cursor failure', async () => {
  let saved = 0, fail = true, applied = 0;
  const consumer = createIngestRoomEventConsumer({
    read: async ({ cursor }) => cursor ? [] : [{ cursor: 1, key: 'fact' }],
    transaction: async operation => operation(),
    apply: async () => { applied++; },
    persistCursor: async next => { if (fail) { fail = false; throw new Error('cursor_failed'); } saved = next; },
  });
  await assert.rejects(consumer.drain(), /cursor_failed/);
  assert.equal(consumer.cursor, 0); assert.equal(saved, 0); assert.equal(applied, 1);
  assert.deepEqual(await consumer.drain(), { cursor: 1, processed: 1 });
  assert.equal(saved, 1); assert.equal(consumer.cursor, 1);
});

test('a commit failure after the callback restores the in-memory cursor', async () => {
  let fail = true, applied = 0;
  const consumer = createIngestRoomEventConsumer({
    read: async ({ cursor }) => cursor ? [] : [{ cursor: 1, key: 'fact' }],
    transaction: async operation => { await operation(); if (fail) { fail = false; throw new Error('commit_failed'); } },
    apply: () => { applied++; }, persistCursor: () => {},
  });
  await assert.rejects(consumer.drain(), /commit_failed/);
  assert.equal(consumer.cursor, 0);
  assert.deepEqual(await consumer.drain(), { cursor: 1, processed: 1 });
  assert.equal(applied, 2);
});

test('rejects every non-increasing or unsafe cursor before applying a batch', async () => {
  for (const events of [
    [{ cursor: 2 }, { cursor: 1 }],
    [{ cursor: 1 }, { cursor: 1 }],
    [{ cursor: 1 }, { cursor: Number.MAX_SAFE_INTEGER + 1 }],
  ]) {
    let transactions = 0, applications = 0;
    const consumer = createIngestRoomEventConsumer({ read: async () => events,
      transaction: async operation => { transactions++; await operation(); }, apply: () => { applications++; } });
    await assert.rejects(consumer.drain(), /room_event_cursor_regressed/);
    assert.equal(consumer.cursor, 0); assert.equal(transactions, 0); assert.equal(applications, 0);
  }
});

