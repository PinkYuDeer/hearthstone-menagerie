import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { join, relative, isAbsolute } from 'node:path';
import { temporaryRoot } from '#server/paths.mjs';
import { createIngestStore } from '#server/ingest/service/store.mjs';
import { createSourceReducer, SOURCE_REDUCER_VERSION } from '#server/ingest/service/source-reducer.mjs';

test('R1.5 检查点恢复：拒绝缺少帧级证明的旧缓存，从持久原始事件重新提取', async t => {
  const root = join(temporaryRoot, 'tmp', 'ingest-checkpoint-tests');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'case-'));
  const captureId = 'checkpoint-frame-proof';
  let store;
  t.after(async () => {
    store?.close();
    const withinRoot = relative(await realpath(root), await realpath(directory));
    assert.ok(withinRoot && !withinRoot.startsWith('..') && !isAbsolute(withinRoot));
    await rm(directory, { recursive: true });
  });
  // Emulate the old summary while retaining the complete persisted event.
  const legacySourceFactory = options => {
    const source = createSourceReducer(options);
    return { ...source, snapshot() {
      const snapshot = source.snapshot();
      for (const round of Object.values(snapshot.rounds)) {
        for (const player of Object.values(round.players ?? {})) {
          for (const value of [player.latest, ...(player.observations ?? []).map(row => row.value)]) {
            if (!value) continue;
            for (const key of ['framePlayerCount', 'framePlayerIdsUnique', 'frameBoundary', 'frameQuality', 'frameComplete'])
              delete value[key];
          }
        }
      }
      return snapshot;
    } };
  };
  const open = (reducerVersion, sourceFactory = createSourceReducer) => createIngestStore({
    path: join(directory, 'ingest.sqlite'), reducerVersion, sourceFactory,
  });
  const observation = () => store.getSourceRound(captureId, 4).players[1].observations[0].value;
  store = open('source-v2-17', legacySourceFactory);
  store.createCapture({ captureId, sourceContext: { gameUuid: 'checkpoint-game', gameType: 'friendly',
    localRole: 'player', localPlayerId: 1, perspectiveOwner: 1, intervalId: 'checkpoint-interval' } });
  assert.equal(store.appendFrame(captureId, { firstSeq: 1, lastSeq: 1, events: [{
    seq: 1, kind: 'player_snapshot', gameRound: 4, phase: 'recruit', visibility: 'public',
    evidence: { eventId: 'checkpoint-frame' }, payload: { boundary: 'round_start', quality: 'observed_partial', complete: true,
      players: Array.from({ length: 8 }, (_, index) => ({ playerId: index + 1, health: 30, placement: index + 1 })) },
  }] }).ack, 1);
  store.checkpoint(captureId);
  store.close();

  store = open('source-v2-17');
  assert.equal(store.recovery[0].throughSeq, 1);
  assert.deepEqual(store.recovery[0].issues, []);
  assert.equal(observation().framePlayerCount, undefined);
  store.close();

  store = open(SOURCE_REDUCER_VERSION);
  assert.deepEqual(store.recovery, [{ captureId, throughSeq: 0, replayedThrough: 1,
    issues: [{ code: 'checkpoint_rejected', throughSeq: 1 }] }]);
  assert.equal(store.getCapture(captureId).isolatedReason, null);
  assert.equal(observation().framePlayerCount, 8);
  assert.equal(observation().framePlayerIdsUnique, true);
  assert.equal(observation().frameBoundary, 'round_start');
  assert.equal(observation().frameQuality, 'observed_partial');
  assert.equal(observation().frameComplete, true);
});
