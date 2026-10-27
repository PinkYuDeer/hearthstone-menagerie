import test from 'node:test';
import assert from 'node:assert/strict';
import { createFrameDecoder } from '../../services/ingest/codec.mjs';
import { createIngestStreamEncoder, streamHeaders } from '../../tools/ingest/loadgen-stream.mjs';

const snapshot = (seq, players) => ({ seq, kind: 'player_snapshot', gameRound: 1, phase: 'recruit',
  observedAt: '2026-10-26T00:00:00.000Z', visibility: 'public', subjectPlayerId: 1,
  payload: { boundary: `event-${seq}`, players }, evidence: { eventId: `capture:${seq}` } });

test('loadgen stream matches state-delta-v1 field and new-player semantics', async t => {
  let epoch = 0;
  const encoder = createIngestStreamEncoder({ epochFactory: () => `epoch-${++epoch}` });
  const decoder = createFrameDecoder();
  t.after(() => { encoder.close(); decoder.close(); });
  const first = await encoder.encode({ captureId: 'capture', firstSeq: 1,
    events: [snapshot(1, [{ playerId: 1, health: 40, armor: 5 }])] });
  assert.equal(first.reset, true); assert.equal(first.chunk, 0);
  assert.deepEqual(first.frame.stateBaselines.players, []);
  assert.equal(first.frame.events[0].payload.stateDelta.full, true);
  const restoredFirst = await decoder.decode('capture', first.body, streamHeaders(first));
  assert.deepEqual(restoredFirst.events[0].payload.players, [{ playerId: 1, health: 40, armor: 5 }]);

  const second = await encoder.encode({ captureId: 'capture', firstSeq: 2,
    events: [snapshot(2, [{ playerId: 1, health: 39 }])] });
  assert.equal(Object.hasOwn(second.frame, 'stateBaselines'), false);
  assert.deepEqual(second.frame.events[0].payload.stateDelta.players,
    [{ playerId: 1, set: { health: 39 }, unset: ['armor'] }]);
  const restoredSecond = await decoder.decode('capture', second.body, streamHeaders(second));
  assert.deepEqual(restoredSecond.events[0].payload.players, [{ playerId: 1, health: 39 }]);

  const third = await encoder.encode({ captureId: 'capture', firstSeq: 3,
    events: [snapshot(3, [{ playerId: 1, health: 39 }, { playerId: 2, health: 40 }])] });
  assert.equal(third.frame.events[0].payload.stateDelta.full, true);
  assert.equal(third.frame.events[0].payload.stateDelta.players.length, 2);
});

test('loadgen stream starts a reset epoch after every 64 frames with the pre-frame baseline', async t => {
  let epoch = 0;
  const encoder = createIngestStreamEncoder({ epochFactory: () => `epoch-${++epoch}` });
  t.after(() => encoder.close());
  let encoded;
  for (let seq = 1; seq <= 65; seq++) encoded = await encoder.encode({ captureId: 'capture', firstSeq: seq,
    events: [snapshot(seq, [{ playerId: 1, health: 41 - seq }])] });
  assert.equal(encoded.epoch, 'epoch-2'); assert.equal(encoded.chunk, 0); assert.equal(encoded.reset, true);
  assert.deepEqual(encoded.frame.stateBaselines.players, [{ playerId: 1, health: -23 }]);
  assert.equal(encoded.frame.events[0].payload.stateDelta.players[0].set.health, -24);
});
